import type Database from 'better-sqlite3';
import { returnMoney, type SaleCancelInput, type SaleReturnInput, type SaleReturned } from '../shared/salefix';

// Fixing a posted bill. Nothing here edits or deletes a ledger row: a cancel appends a contra row for
// every row the bill wrote, and a return appends its own rows. Each function is one transaction.

type SaleRow = {
  id: number; bill_no: string; party_id: number; cancelled_at: number | null;
  discount_paise: number; total_paise: number; discount_pre_tax: number; round_off_paise: number;
  paid_cash_paise: number; paid_bank_paise: number; old_gold_value_paise: number; balance_paise: number;
};

/** What is still unpaid on this one bill: its balance when posted, less what earlier returns already set against it. */
export function billDue(db: Database.Database, saleId: number, balancePaise: number): number {
  const prior = db.prepare('SELECT COALESCE(SUM(credit_paise), 0) AS n FROM sale_returns WHERE sale_id = ?').get(saleId) as { n: number };
  return Math.max(0, balancePaise - prior.n);
}

const AUDIT_INSERT = `INSERT INTO audit_log (actor, entity, entity_id, action, before, after) VALUES (?, ?, ?, ?, ?, ?)`;

type LineRow = {
  id: number; item_id: number; category: string; stamp: string | null; qty: number; weight_ug: number;
  taxable_paise: number; cgst_paise: number; sgst_paise: number; igst_paise: number; total_paise: number;
  piece_id: number | null; lot_id: number | null; return_id: number | null;
};

const STOCK_INSERT = `INSERT INTO stock_ledger (actor, item_id, lot_id, piece_id, ref_type, ref_id, delta_wt_ug, delta_qty, note)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`;

/** Put a sold tagged piece back on the shelf. Throws if it is no longer "sold on this bill". */
function restorePiece(db: Database.Database, pieceId: number, saleId: number): { item_id: number; gross_wt_ug: number; qty: number; tag_code: string } {
  const p = db.prepare('SELECT item_id, gross_wt_ug, qty, tag_code FROM pieces WHERE id = ?').get(pieceId) as
    | { item_id: number; gross_wt_ug: number; qty: number; tag_code: string } | undefined;
  if (!p) throw new Error(`piece ${pieceId} not found`);
  const r = db.prepare(
    `UPDATE pieces SET status = 'in_stock', status_ref_type = NULL, status_ref_id = NULL, updated_at = unixepoch()
      WHERE id = ? AND status = 'sold' AND status_ref_type = 'sale' AND status_ref_id = ?`).run(pieceId, saleId);
  if (r.changes !== 1) throw new Error(`piece ${p.tag_code} is no longer marked as sold on this bill`);
  return p;
}

const restoreLot = (db: Database.Database, lotId: number, ug: number): void => {
  const r = db.prepare(`UPDATE stock_lots SET remaining_wt_ug = remaining_wt_ug + ?, status = 'available' WHERE id = ?`).run(ug, lotId);
  if (r.changes !== 1) throw new Error(`lot ${lotId} not found`);
};

// The legacy per-design counter postSale still decrements on every line.
const restoreCounter = (db: Database.Database, l: { item_id: number; qty: number; weight_ug: number }): void => {
  db.prepare('UPDATE items SET stock_qty = stock_qty + ?, stock_wt_ug = stock_wt_ug + ?, updated_at = unixepoch() WHERE id = ?')
    .run(l.qty, l.weight_ug, l.item_id);
};

function loadSale(db: Database.Database, id: number): SaleRow {
  const sale = db.prepare(
    `SELECT id, bill_no, party_id, cancelled_at, discount_paise, total_paise, discount_pre_tax, round_off_paise,
            paid_cash_paise, paid_bank_paise, old_gold_value_paise, balance_paise FROM sales WHERE id = ?`).get(id) as SaleRow | undefined;
  if (!sale) throw new Error(`bill ${id} not found`);
  if (sale.cancelled_at !== null) throw new Error(`bill ${sale.bill_no} is already cancelled`);
  return sale;
}

// Cancel a whole bill: stock back, and a contra row (reverses_id set) for every cash / metal / party
// ledger row the bill wrote. Cash (and bank money) taken on the bill therefore leaves the drawer (or bank) again; a corrected
// bill takes it back in when it is posted. The bill keeps its number and stays in the books.
export function cancelSale(db: Database.Database, input: SaleCancelInput, actor = 'system'): { id: number; billNo: string } {
  return db.transaction(() => {
    const sale = loadSale(db, input.id);
    const returned = db.prepare('SELECT COUNT(*) AS n FROM sale_returns WHERE sale_id = ?').get(sale.id) as { n: number };
    if (returned.n > 0) throw new Error(`bill ${sale.bill_no} has a return against it and cannot be cancelled`);
    const note = `cancel ${sale.bill_no}`;
    // old gold taken in on the bill goes back to the customer — impossible once it has left the shop
    const gone = db.prepare(`SELECT COUNT(*) AS n FROM old_metal WHERE sale_id = ? AND status = 'out'`).get(sale.id) as { n: number };
    if (gone.n > 0) throw new Error(`old gold taken on bill ${sale.bill_no} has already left old-metal stock, so the bill cannot be cancelled`);
    db.prepare(`UPDATE old_metal SET status = 'cancelled' WHERE sale_id = ? AND status = 'in_stock'`).run(sale.id);

    // stock: undo exactly what the bill's own stock_ledger rows did
    const moved = db.prepare(`SELECT item_id, lot_id, piece_id, delta_wt_ug, delta_qty FROM stock_ledger WHERE ref_type = 'sale' AND ref_id = ?`)
      .all(sale.id) as { item_id: number; lot_id: number | null; piece_id: number | null; delta_wt_ug: number; delta_qty: number }[];
    const insStock = db.prepare(STOCK_INSERT);
    for (const m of moved) {
      if (m.piece_id !== null) restorePiece(db, m.piece_id, sale.id);
      else if (m.lot_id !== null) restoreLot(db, m.lot_id, -m.delta_wt_ug);
      insStock.run(actor, m.item_id, m.lot_id, m.piece_id, 'sale_cancel', sale.id, -m.delta_wt_ug, -m.delta_qty, note);
    }
    const lines = db.prepare('SELECT item_id, qty, weight_ug FROM sale_items WHERE sale_id = ?').all(sale.id) as { item_id: number; qty: number; weight_ug: number }[];
    for (const l of lines) restoreCounter(db, l);

    // ledgers: contra rows, debit and credit swapped
    db.prepare(
      `INSERT INTO cash_ledger (ref_type, ref_id, party_id, debit_paise, credit_paise, note, reverses_id)
       SELECT 'sale-cancel', ref_id, party_id, credit_paise, debit_paise, ?, id FROM cash_ledger WHERE ref_type = 'sale' AND ref_id = ?`).run(note, sale.id);
    db.prepare(
      `INSERT INTO bank_ledger (ref_type, ref_id, party_id, debit_paise, credit_paise, note, reverses_id)
       SELECT 'sale-cancel', ref_id, party_id, credit_paise, debit_paise, ?, id FROM bank_ledger WHERE ref_type = 'sale' AND ref_id = ?`).run(note, sale.id);
    db.prepare(
      `INSERT INTO metal_ledger (ref_type, ref_id, party_id, category, stamp, debit_ug, credit_ug, note, reverses_id)
       SELECT 'sale-cancel', ref_id, party_id, category, stamp, credit_ug, debit_ug, ?, id FROM metal_ledger
        WHERE ref_type IN ('sale', 'sale-old-gold') AND ref_id = ?`).run(note, sale.id);
    db.prepare(
      `INSERT INTO party_ledger (party_id, ref_type, ref_id, kind, category, stamp, debit, credit, note, reverses_id)
       SELECT party_id, 'sale-cancel', ref_id, kind, category, stamp, credit, debit, ?, id FROM party_ledger WHERE ref_type = 'sale' AND ref_id = ?`).run(note, sale.id);

    db.prepare('UPDATE sales SET cancelled_at = unixepoch(), cancelled_by = ?, cancel_reason = ? WHERE id = ?').run(actor, input.reason, sale.id);
    // one audit row per thing that moved, so the trail reads as steps
    const log = db.prepare(AUDIT_INSERT);
    const step = (action: string, after: object): void => { log.run(actor, 'sale', sale.id, action, null, JSON.stringify({ billNo: sale.bill_no, ...after })); };
    log.run(actor, 'sale', sale.id, 'cancel', JSON.stringify({ billNo: sale.bill_no, totalPaise: sale.total_paise }),
      JSON.stringify({ billNo: sale.bill_no, totalPaise: sale.total_paise, reason: input.reason }));
    if (sale.paid_cash_paise > 0) step('cash_back_out', { cashPaise: sale.paid_cash_paise, note: 'cash taken on the bill reversed out of the drawer' });
    if (sale.paid_bank_paise > 0) step('bank_back_out', { bankPaise: sale.paid_bank_paise, note: 'bank / UPI money taken on the bill reversed out of the bank ledger' });
    if (sale.old_gold_value_paise > 0) step('old_gold_back_out', { valuePaise: sale.old_gold_value_paise });
    if (sale.balance_paise !== 0) step('balance_cleared', { balancePaise: sale.balance_paise });
    return { id: sale.id, billNo: sale.bill_no };
  })();
}

function nextReturnNo(db: Database.Database): string {
  const row = db.prepare(`SELECT value FROM settings WHERE key = 'return_next_no'`).get() as { value: string } | undefined;
  const n = Math.max(1, Math.trunc(Number(row?.value)) || 1);
  db.prepare(`INSERT INTO settings (key, value) VALUES ('return_next_no', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(String(n + 1));
  return `CN-${String(n).padStart(4, '0')}`;
}

// Return whole lines of a bill. Value = the line totals on the bill (which already carry the line's
// share of any discount; for bills from before discount-before-tax the share is taken off here), less any deduction the shop keeps back. The party is credited the full value; whatever is refunded now is debited
// straight back, so only the unrefunded part remains as credit.
// ponytail: whole lines only — a part-weight return is a cancel-and-correct of the bill.
export function returnSale(db: Database.Database, input: SaleReturnInput, actor = 'system'): SaleReturned {
  return db.transaction(() => {
    const sale = loadSale(db, input.saleId);
    const all = db.prepare('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id').all(sale.id) as LineRow[];
    const ids = new Set(input.lineIds);
    if (ids.size !== input.lineIds.length) throw new Error('a line is listed twice');
    const lines = all.filter((l) => ids.has(l.id));
    if (lines.length !== ids.size) throw new Error(`a line does not belong to bill ${sale.bill_no}`);
    const done = lines.find((l) => l.return_id !== null);
    if (done) throw new Error('a line on this return was already returned');

    const billLines = all.reduce((s, l) => s + l.total_paise, 0);
    const sum = (k: 'taxable_paise' | 'cgst_paise' | 'sgst_paise' | 'igst_paise' | 'total_paise') => lines.reduce((s, l) => s + l[k], 0);
    // newer bills carry the discount inside each line already; older ones took it off after tax
    const discountShare = sale.discount_pre_tax || billLines === 0 ? 0 : Math.round((sale.discount_paise * sum('total_paise')) / billLines);
    // the bill's round-off goes back with the return that brings in its last line, so a bill
    // returned in full comes to exactly the bill total
    const completes = all.every((l) => l.return_id !== null || ids.has(l.id));
    const roundOff = completes ? sale.round_off_paise : 0;
    const gross = sum('total_paise') - discountShare;
    if (input.deductionPaise > gross + roundOff) throw new Error('the deduction cannot be more than the value returned');
    // settlement is per bill: other bills and the customer's running account do not change the cap
    const due = billDue(db, sale.id, sale.balance_paise);
    const { total, maxRefund } = returnMoney(gross, roundOff, input.deductionPaise, due);
    if (input.refundPaise > total) throw new Error('the refund cannot be more than the value given back');
    if (input.refundPaise > maxRefund) {
      throw new Error(`₹${(due / 100).toFixed(2)} of this bill was never paid, which this return clears first — at most ₹${(maxRefund / 100).toFixed(2)} can be refunded`);
    }
    const credit = total - input.refundPaise;

    const returnNo = nextReturnNo(db);
    const note = `return ${returnNo} on ${sale.bill_no}`;
    const returnId = Number(db.prepare(
      `INSERT INTO sale_returns (return_no, sale_id, party_id, taxable_paise, cgst_paise, sgst_paise, igst_paise,
                                 deduction_paise, total_paise, refund_paise, refund_method, credit_paise, note, actor)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(returnNo, sale.id, sale.party_id, sum('taxable_paise'), sum('cgst_paise'), sum('sgst_paise'), sum('igst_paise'),
      input.deductionPaise, total, input.refundPaise, input.refundMethod, credit, input.note, actor).lastInsertRowid);

    const insStock = db.prepare(STOCK_INSERT);
    const insMetal = db.prepare(
      `INSERT INTO metal_ledger (ref_type, ref_id, party_id, category, stamp, debit_ug, credit_ug, note) VALUES ('sale-return', ?, ?, ?, ?, ?, 0, ?)`);
    const mark = db.prepare('UPDATE sale_items SET return_id = ? WHERE id = ? AND return_id IS NULL');
    for (const l of lines) {
      if (mark.run(returnId, l.id).changes !== 1) throw new Error('a line on this return was already returned');
      if (l.piece_id !== null) {
        const p = restorePiece(db, l.piece_id, sale.id);
        insStock.run(actor, l.item_id, null, l.piece_id, 'sale_return', returnId, p.gross_wt_ug, p.qty, `${note} ${p.tag_code}`);
      } else if (l.lot_id !== null) {
        restoreLot(db, l.lot_id, l.weight_ug);
        insStock.run(actor, l.item_id, l.lot_id, null, 'sale_return', returnId, l.weight_ug, l.qty, note);
      }
      restoreCounter(db, l);
      // metal physically back in the shop — mirrors the credit postSale wrote for the line
      if (l.weight_ug > 0 && (l.category === 'gold' || l.category === 'silver' || l.category === 'stone')) {
        insMetal.run(returnId, sale.party_id, l.category, l.stamp ?? '', l.weight_ug, note);
      }
    }

    const insParty = db.prepare(
      `INSERT INTO party_ledger (party_id, ref_type, ref_id, kind, debit, credit, note) VALUES (?, 'sale-return', ?, 'cash', ?, ?, ?)`);
    insParty.run(sale.party_id, returnId, 0, total, input.deductionPaise > 0 ? `${note} · less deduction ${input.deductionPaise / 100}` : note);
    if (input.refundPaise > 0) {
      insParty.run(sale.party_id, returnId, input.refundPaise, 0, `${note} · refund (${input.refundMethod})`);
      // the refund leaves the drawer or the bank, whichever it was paid from
      db.prepare(`INSERT INTO ${input.refundMethod === 'cash' ? 'cash_ledger' : 'bank_ledger'} (ref_type, ref_id, party_id, debit_paise, credit_paise, note) VALUES ('sale-return', ?, ?, 0, ?, ?)`)
        .run(returnId, sale.party_id, input.refundPaise, note);
    }
    const log = db.prepare(AUDIT_INSERT);
    log.run(actor, 'sale_return', returnId, 'post', null, JSON.stringify({
      returnNo, billNo: sale.bill_no, valuePaise: total, deductionPaise: input.deductionPaise, roundOffPaise: roundOff,
      billUnpaidPaise: due, lineIds: input.lineIds }));
    if (input.refundPaise > 0) log.run(actor, 'sale_return', returnId, input.refundMethod === 'cash' ? 'cash_refund' : 'bank_refund', null,
      JSON.stringify({ returnNo, billNo: sale.bill_no, refundPaise: input.refundPaise }));
    if (credit > 0) log.run(actor, 'sale_return', returnId, 'credit', null,
      JSON.stringify({ returnNo, billNo: sale.bill_no, creditPaise: credit, note: due > 0 ? `clears ₹${(Math.min(due, credit) / 100).toFixed(2)} unpaid on the bill, any rest to the customer account` : 'to the customer account' }));
    return { id: returnId, returnNo, deductionPaise: input.deductionPaise, totalPaise: total, refundPaise: input.refundPaise, creditPaise: credit };
  })();
}
