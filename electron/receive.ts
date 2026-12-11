import type Database from 'better-sqlite3';
import { fineWeightUg } from '../shared/purity';
import type { ReceiveInput } from '../shared/receive';

// Unified non-GST Receive: lots + party/metal/cash ledger legs in ONE txn, append-only.
// party_ledger metal is GROSS µg per category|stamp (fine is derived by partyPots, never stored).
// debit = party owes shop, credit = shop owes party. Each leg is mirrored into the shop metal/cash ledger.
export function postReceive(
  db: Database.Database,
  input: ReceiveInput,
  actor = 'system',
): { billId: number; lotIds: number[] } {
  return db.transaction(() => {
    const billId = Number(
      db
        .prepare('INSERT INTO purchase_bills (party_id, bill_no, doc_type, bill_date) VALUES (?, ?, ?, ?)')
        .run(input.partyId, input.billNo, input.docType, input.billDate).lastInsertRowid,
    );
    const note = `bill ${input.billNo} (${input.settlement.method})`;
    const getItem = db.prepare('SELECT category FROM items WHERE id = ?');
    const insLot = db.prepare(
      `INSERT INTO stock_lots (item_id, purchase_bill_id, stamp, received_wt_ug, remaining_wt_ug, panni_wt_ug,
                               fine_wt_ug, purchase_date, purchase_bhav_paise, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'available')`,
    );
    const insStock = db.prepare(
      `INSERT INTO stock_ledger (actor, item_id, lot_id, ref_type, ref_id, delta_wt_ug, delta_qty, note)
       VALUES (?, ?, ?, 'purchase', ?, ?, 0, ?)`,
    );
    const insParty = db.prepare(
      `INSERT INTO party_ledger (party_id, ref_type, ref_id, kind, category, stamp, debit, credit, note)
       VALUES (?, 'receive', ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insMetal = db.prepare(
      `INSERT INTO metal_ledger (ref_type, ref_id, party_id, category, stamp, debit_ug, credit_ug, note)
       VALUES ('receive', ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insCash = db.prepare(
      `INSERT INTO cash_ledger (ref_type, ref_id, party_id, debit_paise, credit_paise, note)
       VALUES ('receive', ?, ?, ?, ?, ?)`,
    );
    // direction: 'debit' = party owes shop (metal into shop / cash owed), 'credit' = shop owes party.
    const metalLeg = (category: string, stamp: string, ug: number, dir: 'debit' | 'credit') => {
      const d = dir === 'debit' ? ug : 0;
      const c = dir === 'credit' ? ug : 0;
      insParty.run(input.partyId, billId, 'metal', category, stamp, d, c, note);
      insMetal.run(billId, input.partyId, category, stamp, d, c, note);
    };
    const cashLeg = (paise: number, dir: 'debit' | 'credit') => {
      const d = dir === 'debit' ? paise : 0;
      const c = dir === 'credit' ? paise : 0;
      insParty.run(input.partyId, billId, 'cash', null, null, d, c, note);
      insCash.run(billId, input.partyId, d, c, note);
    };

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
      insStock.run(actor, l.itemId, lotId, billId, l.receivedWtUg, `bill ${input.billNo}`);
      lotIds.push(lotId);

      if (input.settlement.includeMetal && isMetal) {
        metalLeg(item.category, stamp!, l.receivedWtUg - l.panniWtUg, 'debit');
      }
      if (l.makingPaise > 0) cashLeg(l.makingPaise, 'debit');
    }

    if (input.settlement.includeMetal) {
      for (const m of input.settlement.metalGiven) metalLeg(m.category, m.stamp, m.grossUg, 'credit');
    }
    if (input.settlement.cashPaidPaise > 0) cashLeg(input.settlement.cashPaidPaise, 'credit');

    db.prepare(`INSERT INTO audit_log (actor, entity, entity_id, action, before, after) VALUES (?, 'receive_bill', ?, 'post', NULL, ?)`)
      .run(actor, billId, JSON.stringify({ billNo: input.billNo, lotIds }));
    return { billId, lotIds };
  })();
}
