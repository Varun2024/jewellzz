import type Database from 'better-sqlite3';
import { wastageGrossUg } from '../shared/purity';
import type { ReceiveCancelInput, ReceiveReturnInput, ReceiveAddGstInput, ReceiveBillRow, ReceiveBillLot, ReceiveBillDetail } from '../shared/receive';

// Fixing a received bill. As with sales, no ledger row is edited or deleted: a cancel appends a contra
// row for every row the bill wrote, a return and a late GST charge append their own. One transaction each.

type Bill = { id: number; bill_no: string; party_id: number; doc_type: string; cancelled_at: number | null; gst_paise: number };
type LotRow = { id: number; item_id: number; category: string; stamp: string | null; received_wt_ug: number; remaining_wt_ug: number; wastage_bp: number };

const AUDIT = `INSERT INTO audit_log (actor, entity, entity_id, action, before, after) VALUES (?, 'receive_bill', ?, ?, ?, ?)`;
const STOCK = `INSERT INTO stock_ledger (actor, item_id, lot_id, piece_id, ref_type, ref_id, delta_wt_ug, delta_qty, note) VALUES (?, ?, ?, NULL, ?, ?, ?, 0, ?)`;
const LOTS = `SELECT l.id, l.item_id, i.category, l.stamp, l.received_wt_ug, l.remaining_wt_ug, l.wastage_bp
                FROM stock_lots l JOIN items i ON i.id = l.item_id WHERE l.purchase_bill_id = ? ORDER BY l.id`;

function loadBill(db: Database.Database, id: number): Bill {
  const b = db.prepare('SELECT id, bill_no, party_id, doc_type, cancelled_at, gst_paise FROM purchase_bills WHERE id = ?').get(id) as Bill | undefined;
  if (!b) throw new Error(`received bill ${id} not found`);
  if (b.cancelled_at !== null) throw new Error(`bill ${b.bill_no} is already cancelled`);
  return b;
}

/** True when the bill's metal was booked to the party (it can be received "metal not tracked on this bill"). */
const billHasMetal = (db: Database.Database, billId: number): boolean =>
  !!db.prepare(`SELECT 1 FROM party_ledger WHERE ref_type = 'receive' AND ref_id = ? AND kind = 'metal' LIMIT 1`).get(billId);

// Cancel: only while every lot is still whole — once stock from the bill has been tagged, sold,
// adjusted or returned, the remainder goes back with a return instead.
export function cancelReceive(db: Database.Database, input: ReceiveCancelInput, actor = 'system'): { id: number; billNo: string } {
  return db.transaction(() => {
    const bill = loadBill(db, input.id);
    const returns = db.prepare('SELECT COUNT(*) AS n FROM purchase_returns WHERE bill_id = ?').get(bill.id) as { n: number };
    if (returns.n > 0) throw new Error(`bill ${bill.bill_no} has a return against it and cannot be cancelled`);
    const lots = db.prepare(LOTS).all(bill.id) as LotRow[];
    const used = lots.find((l) => l.remaining_wt_ug !== l.received_wt_ug);
    if (used) throw new Error(`stock from bill ${bill.bill_no} has already been tagged, sold or adjusted (lot #${used.id}) — return what is left instead`);
    const note = `cancel bill ${bill.bill_no}`;

    const stock = db.prepare(STOCK);
    for (const l of lots) {
      db.prepare(`UPDATE stock_lots SET remaining_wt_ug = 0, status = 'exhausted' WHERE id = ?`).run(l.id);
      stock.run(actor, l.item_id, l.id, 'purchase_cancel', bill.id, -l.received_wt_ug, note);
    }
    // contra rows, debit and credit swapped
    db.prepare(
      `INSERT INTO party_ledger (party_id, ref_type, ref_id, kind, category, stamp, debit, credit, note, reverses_id)
       SELECT party_id, 'receive-cancel', ref_id, kind, category, stamp, credit, debit, ?, id FROM party_ledger WHERE ref_type = 'receive' AND ref_id = ?`).run(note, bill.id);
    db.prepare(
      `INSERT INTO metal_ledger (ref_type, ref_id, party_id, category, stamp, debit_ug, credit_ug, note, reverses_id)
       SELECT 'receive-cancel', ref_id, party_id, category, stamp, credit_ug, debit_ug, ?, id FROM metal_ledger WHERE ref_type = 'receive' AND ref_id = ?`).run(note, bill.id);
    for (const t of ['cash_ledger', 'bank_ledger']) {
      db.prepare(
        `INSERT INTO ${t} (ref_type, ref_id, party_id, debit_paise, credit_paise, note, reverses_id)
         SELECT 'receive-cancel', ref_id, party_id, credit_paise, debit_paise, ?, id FROM ${t} WHERE ref_type = 'receive' AND ref_id = ?`).run(note, bill.id);
    }
    db.prepare('UPDATE purchase_bills SET cancelled_at = unixepoch(), cancelled_by = ?, cancel_reason = ? WHERE id = ?').run(actor, input.reason, bill.id);
    db.prepare(AUDIT).run(actor, bill.id, 'cancel', JSON.stringify({ billNo: bill.bill_no }), JSON.stringify({ billNo: bill.bill_no, reason: input.reason, lots: lots.length }));
    return { id: bill.id, billNo: bill.bill_no };
  })();
}

function nextReturnNo(db: Database.Database): string {
  const row = db.prepare(`SELECT value FROM settings WHERE key = 'purchase_return_next_no'`).get() as { value: string } | undefined;
  const n = Math.max(1, Math.trunc(Number(row?.value)) || 1);
  db.prepare(`INSERT INTO settings (key, value) VALUES ('purchase_return_next_no', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(String(n + 1));
  return `PR-${String(n).padStart(4, '0')}`;
}

// Return: weight goes back to the supplier out of the bill's own lots. The metal (and its wastage)
// comes off what the shop owes; cashPaise is the labour / stones / GST no longer owed.
export function returnReceive(db: Database.Database, input: ReceiveReturnInput, actor = 'system'): { id: number; returnNo: string; returnedUg: number } {
  return db.transaction(() => {
    const bill = loadBill(db, input.billId);
    const lots = new Map((db.prepare(LOTS).all(bill.id) as LotRow[]).map((l) => [l.id, l]));
    if (new Set(input.lines.map((l) => l.lotId)).size !== input.lines.length) throw new Error('a lot is listed twice');
    const hasMetal = billHasMetal(db, bill.id);
    const returnNo = nextReturnNo(db);
    const note = `return ${returnNo} on bill ${bill.bill_no}`;
    const returnId = Number(db.prepare('INSERT INTO purchase_returns (return_no, bill_id, party_id, cash_paise, note, actor) VALUES (?, ?, ?, ?, ?, ?)')
      .run(returnNo, bill.id, bill.party_id, input.cashPaise, input.note, actor).lastInsertRowid);

    const stock = db.prepare(STOCK);
    const party = db.prepare(`INSERT INTO party_ledger (party_id, ref_type, ref_id, kind, category, stamp, debit, credit, note) VALUES (?, 'receive-return', ?, ?, ?, ?, ?, 0, ?)`);
    let returnedUg = 0;
    for (const line of input.lines) {
      const l = lots.get(line.lotId);
      if (!l) throw new Error(`lot ${line.lotId} is not on bill ${bill.bill_no}`);
      if (line.returnUg > l.remaining_wt_ug) throw new Error(`lot #${l.id} holds only ${l.remaining_wt_ug / 1_000_000} g`);
      const left = l.remaining_wt_ug - line.returnUg;
      db.prepare('UPDATE stock_lots SET remaining_wt_ug = ?, status = ? WHERE id = ?').run(left, left === 0 ? 'exhausted' : 'available', l.id);
      stock.run(actor, l.item_id, l.id, 'purchase_return', returnId, -line.returnUg, note);
      const metal = hasMetal && (l.category === 'gold' || l.category === 'silver') && !!l.stamp;
      const wastage = metal ? wastageGrossUg(line.returnUg, l.category, l.stamp!, l.wastage_bp) : 0;
      if (metal) {
        db.prepare(`INSERT INTO metal_ledger (ref_type, ref_id, party_id, category, stamp, debit_ug, credit_ug, note) VALUES ('receive-return', ?, ?, ?, ?, 0, ?, ?)`)
          .run(returnId, bill.party_id, l.category, l.stamp, line.returnUg, note);
        party.run(bill.party_id, returnId, 'metal', l.category, l.stamp, line.returnUg, note);
        if (wastage > 0) party.run(bill.party_id, returnId, 'metal', l.category, l.stamp, wastage, `${note} · wastage`);
      }
      db.prepare('INSERT INTO purchase_return_lines (return_id, lot_id, return_ug, wastage_ug) VALUES (?, ?, ?, ?)').run(returnId, l.id, line.returnUg, wastage);
      returnedUg += line.returnUg;
    }
    if (input.cashPaise > 0) party.run(bill.party_id, returnId, 'cash', null, null, input.cashPaise, `${note} · labour / stones / GST not owed`);
    db.prepare(AUDIT).run(actor, bill.id, 'return', null, JSON.stringify({ returnNo, billNo: bill.bill_no, returnedUg, cashPaise: input.cashPaise, note: input.note }));
    return { id: returnId, returnNo, returnedUg };
  })();
}

/** A challan becomes a GST bill: the tax is added to what the shop owes the supplier. */
export function addGstToReceive(db: Database.Database, input: ReceiveAddGstInput, actor = 'system'): { gstPaise: number } {
  return db.transaction(() => {
    const bill = loadBill(db, input.billId);
    if (bill.doc_type === 'gst') throw new Error(`bill ${bill.bill_no} is already a GST bill`);
    const party = db.prepare('SELECT gstin FROM parties WHERE id = ?').get(bill.party_id) as { gstin: string | null } | undefined;
    if (!party?.gstin?.trim()) throw new Error('a GST bill needs the supplier\'s GSTIN — add it to the party first');
    const gstPaise = Math.round((input.taxablePaise * input.gstBp) / 10_000);
    db.prepare(`UPDATE purchase_bills SET doc_type = 'gst', taxable_paise = ?, gst_bp = ?, gst_paise = ?, gst_added_at = unixepoch() WHERE id = ?`)
      .run(input.taxablePaise, input.gstBp, gstPaise, bill.id);
    // ref_type 'receive' so a later cancel of the bill reverses this row with the rest
    if (gstPaise > 0) {
      db.prepare(`INSERT INTO party_ledger (party_id, ref_type, ref_id, kind, category, stamp, debit, credit, note) VALUES (?, 'receive', ?, 'cash', NULL, NULL, 0, ?, ?)`)
        .run(bill.party_id, bill.id, gstPaise, `bill ${bill.bill_no} · GST ${input.gstBp / 100}% added later`);
    }
    db.prepare(AUDIT).run(actor, bill.id, 'gst_added', JSON.stringify({ docType: 'challan' }), JSON.stringify({ billNo: bill.bill_no, taxablePaise: input.taxablePaise, gstBp: input.gstBp, gstPaise }));
    return { gstPaise };
  })();
}

const BILL_SELECT = `
  SELECT b.id, b.bill_no AS billNo, b.bill_date AS billDate, b.party_id AS partyId, p.name AS partyName, b.doc_type AS docType,
         b.taxable_paise AS taxablePaise, b.gst_paise AS gstPaise,
         (SELECT COALESCE(SUM(received_wt_ug), 0) FROM stock_lots WHERE purchase_bill_id = b.id) AS receivedUg,
         (SELECT COALESCE(SUM(remaining_wt_ug), 0) FROM stock_lots WHERE purchase_bill_id = b.id) AS remainingUg,
         (SELECT COALESCE(SUM(rl.return_ug), 0) FROM purchase_return_lines rl JOIN purchase_returns r ON r.id = rl.return_id WHERE r.bill_id = b.id) AS returnedUg,
         (SELECT COUNT(*) FROM stock_lots WHERE purchase_bill_id = b.id) AS lots,
         b.cancelled_at AS cancelledAt, b.cancel_reason AS cancelReason,
         (SELECT o.bill_no FROM purchase_bills o WHERE o.id = b.replaces_bill_id) AS replacesBillNo,
         (SELECT n.bill_no FROM purchase_bills n WHERE n.replaces_bill_id = b.id ORDER BY n.id DESC LIMIT 1) AS replacedByBillNo
    FROM purchase_bills b JOIN parties p ON p.id = b.party_id`;

export function listReceiveBills(db: Database.Database, r: { fromTs?: number; toTs?: number }): ReceiveBillRow[] {
  return db.prepare(`${BILL_SELECT} WHERE b.bill_date >= ? AND b.bill_date <= ? ORDER BY b.bill_date DESC, b.id DESC LIMIT 500`)
    .all(r.fromTs ?? 0, r.toTs ?? 4_102_444_800) as ReceiveBillRow[];
}

export function getReceiveBill(db: Database.Database, id: number): ReceiveBillDetail | null {
  const bill = db.prepare(`${BILL_SELECT} WHERE b.id = ?`).get(id) as ReceiveBillRow | undefined;
  if (!bill) return null;
  const lots = db.prepare(
    `SELECT l.id, l.item_id AS itemId, i.name AS itemName, i.category, l.stamp, l.received_wt_ug AS receivedWtUg, l.remaining_wt_ug AS remainingWtUg,
            l.panni_wt_ug AS panniWtUg, l.purchase_bhav_paise AS purchaseBhavPaise, l.making_paise AS makingPaise, l.wastage_bp AS wastageBp,
            l.stone_wt_ug AS stoneWtUg, l.stone_paise AS stonePaise, l.stone_unit AS stoneUnit, l.stone_pcs AS stonePcs,
            l.stone_shape AS stoneShape, l.stone_colour AS stoneColour, l.stone_clarity AS stoneClarity
       FROM stock_lots l JOIN items i ON i.id = l.item_id WHERE l.purchase_bill_id = ? ORDER BY l.id`).all(id) as ReceiveBillLot[];
  const party = db.prepare('SELECT gstin FROM parties WHERE id = ?').get(bill.partyId) as { gstin: string | null } | undefined;
  return { bill, lots, hasMetal: billHasMetal(db, id), partyGstin: party?.gstin?.trim() || null };
}
