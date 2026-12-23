import type Database from 'better-sqlite3';
import { fineWeightUg, wastageGrossUg } from '../shared/purity';
import type { ReceiveInput } from '../shared/receive';

// Unified non-GST Receive: lots + party/metal/cash ledger legs in ONE txn, append-only.
// party_ledger metal is GROSS µg per category|stamp (fine is derived by partyPots, never stored).
// party_ledger: credit = shop owes party, debit = party owes shop (matches postPurchase). Shop metal_ledger/cash_ledger
// record physical movement only, so they move opposite to the party side on a receive.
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
    // party_ledger tracks the obligation (credit = shop owes party, debit = party owes shop; same as postPurchase).
    // metal_ledger / cash_ledger track physical movement (metal_ledger debit = metal into shop; cash_ledger credit = cash out).
    const partyLeg = (kind: 'metal' | 'cash', category: string | null, stamp: string | null, amt: number, dir: 'debit' | 'credit') =>
      insParty.run(input.partyId, billId, kind, category, stamp, dir === 'debit' ? amt : 0, dir === 'credit' ? amt : 0, note);
    const metalMove = (category: string, stamp: string, ug: number, dir: 'in' | 'out') =>
      insMetal.run(billId, input.partyId, category, stamp, dir === 'in' ? ug : 0, dir === 'out' ? ug : 0, note);
    const cashOut = (paise: number) => insCash.run(billId, input.partyId, 0, paise, note);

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
        const gross = l.receivedWtUg - l.panniWtUg;
        metalMove(item.category, stamp!, gross, 'in');
        partyLeg('metal', item.category, stamp!, gross, 'credit');
        // Wastage is owed as metal, not cash: fine owed = net × (purity + wastage). It is an
        // obligation only (no metal physically moved), so party_ledger only — as gross-equivalent
        // of the same stamp, since party_ledger stores gross and partyPots derives fine.
        const wastageBp = l.wastageBp ?? 0;
        const wastage = wastageGrossUg(gross, item.category, stamp!, wastageBp);
        if (wastage > 0) {
          insParty.run(input.partyId, billId, 'metal', item.category, stamp, 0, wastage, `${note} · wastage ${wastageBp / 100}%`);
        }
      }
      // unpaid making is an obligation only, not a cash movement: party_ledger only
      if (l.makingPaise > 0) partyLeg('cash', null, null, l.makingPaise, 'credit');
    }

    if (input.settlement.includeMetal) {
      for (const m of input.settlement.metalGiven) {
        metalMove(m.category, m.stamp, m.grossUg, 'out');
        partyLeg('metal', m.category, m.stamp, m.grossUg, 'debit');
      }
    }
    if (input.settlement.cashPaidPaise > 0) {
      // only physical cash hits the drawer; bank/UPI reduces the obligation but writes no cash_ledger row (matches postPurchase)
      if (input.settlement.method === 'cash') cashOut(input.settlement.cashPaidPaise);
      partyLeg('cash', null, null, input.settlement.cashPaidPaise, 'debit');
    }

    db.prepare(`INSERT INTO audit_log (actor, entity, entity_id, action, before, after) VALUES (?, 'receive_bill', ?, 'post', NULL, ?)`)
      .run(actor, billId, JSON.stringify({ billNo: input.billNo, lotIds }));
    return { billId, lotIds };
  })();
}
