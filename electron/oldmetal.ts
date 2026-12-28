import type Database from 'better-sqlite3';
import { purityFactorBp } from '../shared/purity';
import type { OldMetalOutInput, OldMetalRow } from '../shared/oldmetal';

// Old gold / silver stock: one row per piece taken in on a bill (written by postSale), each with
// its own tested purity. Leaving stock is a status change plus a metal_ledger credit.

type Raw = Omit<OldMetalRow, 'purityBp' | 'fineUg'> & { purityBp: number | null };

export function listOldMetal(db: Database.Database, status: 'in_stock' | 'out'): OldMetalRow[] {
  const rows = db.prepare(
    `SELECT o.id, o.ts, o.sale_id AS saleId, s.bill_no AS billNo, p.name AS partyName, o.category, o.stamp,
            o.purity_bp AS purityBp, o.gross_ug AS grossUg, o.rate_paise AS ratePaise, o.value_paise AS valuePaise,
            o.status, o.out_ts AS outTs, o.out_note AS outNote
       FROM old_metal o LEFT JOIN sales s ON s.id = o.sale_id LEFT JOIN parties p ON p.id = o.party_id
      WHERE o.status = ? ORDER BY o.id DESC LIMIT 1000`).all(status) as Raw[];
  return rows.map((r) => {
    const purityBp = r.purityBp ?? purityFactorBp(r.category, r.stamp);
    return { ...r, purityBp, fineUg: Math.round((r.grossUg * purityBp) / 10_000) };
  });
}

/** Take pieces out of old-metal stock (to the refinery, melted, exchanged). One transaction. */
export function takeOutOldMetal(db: Database.Database, input: OldMetalOutInput, actor = 'system'): { count: number; grossUg: number } {
  return db.transaction(() => {
    if (new Set(input.ids).size !== input.ids.length) throw new Error('a piece is listed twice');
    const get = db.prepare('SELECT id, category, stamp, gross_ug, party_id FROM old_metal WHERE id = ?');
    const mark = db.prepare(`UPDATE old_metal SET status = 'out', out_ts = unixepoch(), out_note = ?, out_actor = ? WHERE id = ? AND status = 'in_stock'`);
    const metal = db.prepare(
      `INSERT INTO metal_ledger (ref_type, ref_id, party_id, category, stamp, debit_ug, credit_ug, note) VALUES ('old-metal-out', ?, NULL, ?, ?, 0, ?, ?)`);
    let grossUg = 0;
    for (const id of input.ids) {
      const r = get.get(id) as { id: number; category: string; stamp: string; gross_ug: number } | undefined;
      if (!r) throw new Error(`old metal ${id} not found`);
      if (mark.run(input.note, actor, id).changes !== 1) throw new Error(`old metal ${id} is no longer in stock`);
      metal.run(id, r.category, r.stamp, r.gross_ug, `old metal out · ${input.note}`);
      grossUg += r.gross_ug;
    }
    db.prepare(`INSERT INTO audit_log (actor, entity, entity_id, action, before, after) VALUES (?, 'old_metal', NULL, 'take_out', NULL, ?)`)
      .run(actor, JSON.stringify({ ids: input.ids, grossUg, note: input.note }));
    return { count: input.ids.length, grossUg };
  })();
}
