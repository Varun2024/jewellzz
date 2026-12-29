import type Database from 'better-sqlite3';
import { z } from 'zod';
import { purityFactorBp } from '../shared/purity';
import { KarigarIssueInput, KarigarReceiptInput, KarigarPayInput, type KarigarBalance } from '../shared/karigar';

// Workshop. Each function is one SQLite transaction that moves real stock:
//   issue   : metal leaves an untagged lot (or a piece of old metal) and the karigar owes it
//   receipt : finished work comes back as a new untagged lot; wastage and labour settle the account
//   pay     : labour is paid from the drawer and / or the bank
// The shop's metal_ledger and stock_ledger are written alongside the karigar's own ledger, and every
// call leaves an audit_log row.

type Issue = z.infer<typeof KarigarIssueInput>;
type Receipt = z.infer<typeof KarigarReceiptInput>;
type Pay = z.infer<typeof KarigarPayInput>;

const AUDIT = `INSERT INTO audit_log (actor, entity, entity_id, action, before, after) VALUES (?, ?, ?, ?, NULL, ?)`;

function nextSlipNo(db: Database.Database, prefix: string, key: string): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  const n = row ? parseInt(row.value, 10) : 1;
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(n + 1));
  return `${prefix}${String(n).padStart(4, '0')}`;
}

function karigarName(db: Database.Database, id: number): string {
  const k = db.prepare('SELECT name FROM karigars WHERE id = ?').get(id) as { name: string } | undefined;
  if (!k) throw new Error(`karigar ${id} not found`);
  return k.name;
}

/** Purity of a ledger bucket in basis points: a stamp from the purity table, or a tested label such as '87.5%'. */
export function bucketPurityBp(category: string, stamp: string): number {
  const known = purityFactorBp(category, stamp);
  if (known > 0) return known;
  const m = /^(\d+(?:\.\d+)?)%$/.exec(stamp.trim());
  return m ? Math.min(10_000, Math.round(Number(m[1]) * 100)) : 0;
}

// ── ISSUE: shop → karigar ───────────────────────────────────────────────
export function postKarigarIssue(db: Database.Database, input: KarigarIssueInput | Issue, actor = 'system'): { id: number; slipNo: string; totalUg: number } {
  const p = KarigarIssueInput.parse(input);
  return db.transaction(() => {
    const name = karigarName(db, p.karigarId);
    const slipNo = nextSlipNo(db, 'KI-', 'karigar_issue_next_no');
    const ts = p.ts ?? Math.floor(Date.now() / 1000);
    const note = `issue ${slipNo} to ${name}`;
    const id = Number(db.prepare('INSERT INTO karigar_issues (slip_no, ts, karigar_id, purpose, notes) VALUES (?, ?, ?, ?, ?)')
      .run(slipNo, ts, p.karigarId, p.purpose, p.notes).lastInsertRowid);

    const insLine = db.prepare('INSERT INTO karigar_issue_items (issue_id, category, stamp, weight_ug, note, lot_id, old_metal_id) VALUES (?, ?, ?, ?, ?, ?, ?)');
    const shopMetal = db.prepare(
      `INSERT INTO metal_ledger (ts, ref_type, ref_id, party_id, category, stamp, debit_ug, credit_ug, note) VALUES (?, 'karigar_issue', ?, NULL, ?, ?, 0, ?, ?)`);
    const owes = db.prepare(
      `INSERT INTO karigar_ledger (ts, karigar_id, ref_type, ref_id, kind, category, stamp, debit, credit, note) VALUES (?, ?, 'karigar_issue', ?, 'metal', ?, ?, ?, 0, ?)`);
    let totalUg = 0;
    const seenLots = new Set<number>();

    for (const l of p.lines) {
      let category: string; let stamp: string; let ug: number;
      if (l.lotId !== undefined) {
        if (seenLots.has(l.lotId)) throw new Error(`lot #${l.lotId} is listed twice`);
        seenLots.add(l.lotId);
        const lot = db.prepare(
          `SELECT l.id, l.item_id, l.stamp, l.remaining_wt_ug, i.category FROM stock_lots l JOIN items i ON i.id = l.item_id WHERE l.id = ?`).get(l.lotId) as
          | { id: number; item_id: number; stamp: string | null; remaining_wt_ug: number; category: string } | undefined;
        if (!lot) throw new Error(`lot ${l.lotId} not found`);
        ug = l.weightUg!;
        if (ug > lot.remaining_wt_ug) throw new Error(`lot #${lot.id} holds only ${lot.remaining_wt_ug / 1_000_000} g`);
        const left = lot.remaining_wt_ug - ug;
        db.prepare('UPDATE stock_lots SET remaining_wt_ug = ?, status = ? WHERE id = ?').run(left, left === 0 ? 'exhausted' : 'available', lot.id);
        db.prepare(
          `INSERT INTO stock_ledger (ts, actor, item_id, lot_id, piece_id, ref_type, ref_id, delta_wt_ug, delta_qty, note) VALUES (?, ?, ?, ?, NULL, 'karigar_issue', ?, ?, 0, ?)`)
          .run(ts, actor, lot.item_id, lot.id, id, -ug, note);
        category = lot.category; stamp = lot.stamp ?? '';
      } else {
        const o = db.prepare('SELECT id, category, stamp, gross_ug FROM old_metal WHERE id = ?').get(l.oldMetalId) as
          | { id: number; category: string; stamp: string; gross_ug: number } | undefined;
        if (!o) throw new Error(`old metal ${l.oldMetalId} not found`);
        const r = db.prepare(`UPDATE old_metal SET status = 'out', out_ts = ?, out_note = ?, out_actor = ? WHERE id = ? AND status = 'in_stock'`).run(ts, note, actor, o.id);
        if (r.changes !== 1) throw new Error(`old metal ${o.id} is no longer in stock`);
        category = o.category; stamp = o.stamp; ug = o.gross_ug;
      }
      insLine.run(id, category, stamp, ug, l.note, l.lotId ?? null, l.oldMetalId ?? null);
      shopMetal.run(ts, id, category, stamp, ug, note);
      owes.run(ts, p.karigarId, id, category, stamp, ug, note);
      totalUg += ug;
    }
    db.prepare(AUDIT).run(actor, 'karigar_issue', id, 'post', JSON.stringify({ slipNo, karigar: name, totalUg, lines: p.lines.length, purpose: p.purpose }));
    return { id, slipNo, totalUg };
  })();
}

// ── RECEIPT: karigar → shop ─────────────────────────────────────────────
export function postKarigarReceipt(db: Database.Database, input: KarigarReceiptInput | Receipt, actor = 'system'): { id: number; slipNo: string; lotIds: number[] } {
  const p = KarigarReceiptInput.parse(input);
  return db.transaction(() => {
    const name = karigarName(db, p.karigarId);
    if (p.relatedIssueId) {
      const iss = db.prepare('SELECT id FROM karigar_issues WHERE id = ? AND karigar_id = ?').get(p.relatedIssueId, p.karigarId);
      if (!iss) throw new Error(`issue ${p.relatedIssueId} not found for this karigar`);
    }
    const slipNo = nextSlipNo(db, 'KR-', 'karigar_receipt_next_no');
    const ts = p.ts ?? Math.floor(Date.now() / 1000);
    const note = `receipt ${slipNo} from ${name}`;
    const id = Number(db.prepare('INSERT INTO karigar_receipts (slip_no, ts, karigar_id, related_issue_id, labour_paise, notes) VALUES (?, ?, ?, ?, ?, ?)')
      .run(slipNo, ts, p.karigarId, p.relatedIssueId ?? null, p.labourPaise, p.notes).lastInsertRowid);

    const insLine = db.prepare(
      'INSERT INTO karigar_receipt_items (receipt_id, item_id, category, stamp, qty, weight_ug, wastage_ug, note, lot_id) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)');
    const lotIds: number[] = [];
    for (const l of p.lines) {
      const item = db.prepare('SELECT category FROM items WHERE id = ?').get(l.itemId) as { category: string } | undefined;
      if (!item) throw new Error(`design ${l.itemId} not found`);
      if (item.category !== 'gold' && item.category !== 'silver') throw new Error('finished work comes back as a gold or silver design');
      const bp = purityFactorBp(item.category, l.stamp);
      if (bp === 0) throw new Error(`unknown stamp '${l.stamp}' for ${item.category}`);
      let lotId: number | null = null;
      if (l.weightUg > 0) {
        // the work comes back as an untagged lot of the design, to be tagged like any other
        lotId = Number(db.prepare(
          `INSERT INTO stock_lots (item_id, purchase_bill_id, stamp, received_wt_ug, remaining_wt_ug, panni_wt_ug, fine_wt_ug,
                                   purchase_date, purchase_bhav_paise, status, karigar_receipt_id)
           VALUES (?, NULL, ?, ?, ?, 0, ?, ?, 0, 'available', ?)`)
          .run(l.itemId, l.stamp, l.weightUg, l.weightUg, Math.round((l.weightUg * bp) / 10_000), ts, id).lastInsertRowid);
        lotIds.push(lotId);
        db.prepare(
          `INSERT INTO stock_ledger (ts, actor, item_id, lot_id, piece_id, ref_type, ref_id, delta_wt_ug, delta_qty, note) VALUES (?, ?, ?, ?, NULL, 'karigar_receipt', ?, ?, 0, ?)`)
          .run(ts, actor, l.itemId, lotId, id, l.weightUg, note);
        db.prepare(
          `INSERT INTO metal_ledger (ts, ref_type, ref_id, party_id, category, stamp, debit_ug, credit_ug, note) VALUES (?, 'karigar_receipt', ?, NULL, ?, ?, ?, 0, ?)`)
          .run(ts, id, item.category, l.stamp, l.weightUg, note);
      }
      insLine.run(id, l.itemId, item.category, l.stamp, l.weightUg, l.wastageUg, l.note, lotId);
      // the karigar's account is settled by what came back plus what was lost in the work
      db.prepare(
        `INSERT INTO karigar_ledger (ts, karigar_id, ref_type, ref_id, kind, category, stamp, debit, credit, note) VALUES (?, ?, 'karigar_receipt', ?, 'metal', ?, ?, 0, ?, ?)`)
        .run(ts, p.karigarId, id, item.category, l.stamp, l.weightUg + l.wastageUg, l.wastageUg > 0 ? `${note} · incl. wastage ${l.wastageUg / 1_000_000} g` : note);
    }
    if (p.labourPaise > 0) {
      db.prepare(
        `INSERT INTO karigar_ledger (ts, karigar_id, ref_type, ref_id, kind, debit, credit, note) VALUES (?, ?, 'karigar_labour', ?, 'cash', 0, ?, ?)`)
        .run(ts, p.karigarId, id, p.labourPaise, `labour for ${slipNo}`);
    }
    db.prepare(AUDIT).run(actor, 'karigar_receipt', id, 'post', JSON.stringify({ slipNo, karigar: name, lotIds, labourPaise: p.labourPaise }));
    return { id, slipNo, lotIds };
  })();
}

// ── PAY: labour paid in cash, by bank, or both ──────────────────────────
export function payKarigar(db: Database.Database, input: KarigarPayInput | Pay, actor = 'system'): { paidPaise: number } {
  const p = KarigarPayInput.parse(input);
  return db.transaction(() => {
    const name = karigarName(db, p.karigarId);
    const ts = Math.floor(Date.now() / 1000);
    const note = p.note || `labour paid to ${name}`;
    const settle = db.prepare(
      `INSERT INTO karigar_ledger (ts, karigar_id, ref_type, ref_id, kind, debit, credit, note) VALUES (?, ?, 'karigar_pay', NULL, 'cash', ?, 0, ?)`);
    if (p.cashPaise > 0) {
      db.prepare(`INSERT INTO cash_ledger (ts, ref_type, ref_id, party_id, debit_paise, credit_paise, note) VALUES (?, 'karigar_pay', ?, NULL, 0, ?, ?)`)
        .run(ts, p.karigarId, p.cashPaise, note);
      settle.run(ts, p.karigarId, p.cashPaise, note);
    }
    if (p.bankPaise > 0) {
      db.prepare(`INSERT INTO bank_ledger (ts, ref_type, ref_id, party_id, debit_paise, credit_paise, note) VALUES (?, 'karigar_pay', ?, NULL, 0, ?, ?)`)
        .run(ts, p.karigarId, p.bankPaise, note);
      settle.run(ts, p.karigarId, p.bankPaise, `${note} (bank / UPI)`);
    }
    db.prepare(AUDIT).run(actor, 'karigar', p.karigarId, 'pay', JSON.stringify({ karigar: name, cashPaise: p.cashPaise, bankPaise: p.bankPaise }));
    return { paidPaise: p.cashPaise + p.bankPaise };
  })();
}

// ── READS ───────────────────────────────────────────────────────────────
export function listKarigarBalances(db: Database.Database): KarigarBalance[] {
  const ks = db.prepare('SELECT id, name, phone FROM karigars ORDER BY name').all() as { id: number; name: string; phone: string | null }[];
  const rows = db.prepare(
    `SELECT karigar_id AS k, kind, COALESCE(category, '') AS category, COALESCE(stamp, '') AS stamp, SUM(debit - credit) AS net
       FROM karigar_ledger GROUP BY karigar_id, kind, category, stamp`).all() as { k: number; kind: string; category: string; stamp: string; net: number }[];
  return ks.map((k) => {
    const out: KarigarBalance = { ...k, cashBalance: 0, goldFineUg: 0, silverFineUg: 0, buckets: [] };
    for (const r of rows) {
      if (r.k !== k.id) continue;
      if (r.kind === 'cash') { out.cashBalance += r.net; continue; }
      if (r.net === 0) continue;
      const fineUg = Math.round((r.net * bucketPurityBp(r.category, r.stamp)) / 10_000);
      out.buckets.push({ category: r.category, stamp: r.stamp, grossUg: r.net, fineUg });
      if (r.category === 'gold') out.goldFineUg += fineUg; else if (r.category === 'silver') out.silverFineUg += fineUg;
    }
    return out;
  });
}

export function readKarigarLedger(db: Database.Database, karigarId: number): any[] {
  const rows = db.prepare(
    `SELECT id, ts, ref_type as refType, ref_id as refId, kind, category, stamp, debit, credit, note
       FROM karigar_ledger WHERE karigar_id = ? ORDER BY ts, id`).all(karigarId) as any[];
  const bals = { cash: 0, metal: new Map<string, number>() };
  return rows.map((r: any) => {
    if (r.kind === 'cash') {
      bals.cash += r.debit - r.credit;
      return { ...r, balance: bals.cash };
    }
    const k = `${r.category ?? ''}|${r.stamp ?? ''}`;
    const b = (bals.metal.get(k) ?? 0) + r.debit - r.credit;
    bals.metal.set(k, b);
    return { ...r, balance: b };
  });
}
