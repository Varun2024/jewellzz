import type Database from 'better-sqlite3';
import { fineWeightUg } from '../shared/purity';
import type { PurchaseBillInput } from '../shared/inventory';

// Purchase inflow: one bill -> one untagged bulk lot per line. Single transaction, append-only ledger.
// Lot net (for fine metal) = received - panni (panni is packing/impurity weight, not metal).
export function postPurchaseBill(
  db: Database.Database,
  input: PurchaseBillInput,
  actor = 'system',
): { billId: number; lotIds: number[] } {
  return db.transaction(() => {
    const billId = Number(
      db
        .prepare('INSERT INTO purchase_bills (party_id, bill_no, doc_type, bill_date) VALUES (?, ?, ?, ?)')
        .run(input.partyId, input.billNo, input.docType, input.billDate).lastInsertRowid,
    );
    const getItem = db.prepare('SELECT category FROM items WHERE id = ?');
    const insLot = db.prepare(
      `INSERT INTO stock_lots (item_id, purchase_bill_id, stamp, received_wt_ug, remaining_wt_ug, panni_wt_ug,
                               fine_wt_ug, purchase_date, purchase_bhav_paise, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'available')`,
    );
    const insLedger = db.prepare(
      `INSERT INTO stock_ledger (actor, item_id, lot_id, ref_type, ref_id, delta_wt_ug, delta_qty, note)
       VALUES (?, ?, ?, 'purchase', ?, ?, 0, ?)`,
    );
    const lotIds: number[] = [];
    for (const l of input.lines) {
      const item = getItem.get(l.itemId) as { category: string } | undefined;
      if (!item) throw new Error(`item ${l.itemId} not found`);
      const isMetal = item.category === 'gold' || item.category === 'silver';
      const stamp = l.stamp?.trim() || null;
      if (isMetal && !stamp) throw new Error(`stamp required for ${item.category} lot (item ${l.itemId})`);
      if (!isMetal && stamp) throw new Error(`stamp not allowed for ${item.category} lot (item ${l.itemId})`);
      if (l.panniWtUg >= l.receivedWtUg) throw new Error('panni weight must be less than received weight');
      const fine = isMetal ? fineWeightUg(l.receivedWtUg - l.panniWtUg, item.category, stamp!) : 0;
      if (isMetal && fine === 0) throw new Error(`unknown stamp '${stamp}' for ${item.category}`);
      const lotId = Number(
        insLot.run(l.itemId, billId, stamp, l.receivedWtUg, l.receivedWtUg, l.panniWtUg, fine, l.purchaseDate, l.purchaseBhavPaise)
          .lastInsertRowid,
      );
      insLedger.run(actor, l.itemId, lotId, billId, l.receivedWtUg, `bill ${input.billNo}`);
      lotIds.push(lotId);
    }
    db.prepare(`INSERT INTO audit_log (actor, entity, entity_id, action, before, after) VALUES (?, 'purchase_bill', ?, 'post', NULL, ?)`)
      .run(actor, billId, JSON.stringify({ billNo: input.billNo, lotIds }));
    return { billId, lotIds };
  })();
}
