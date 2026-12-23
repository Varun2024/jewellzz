import type Database from 'better-sqlite3';
import { fineWeightUg, wastageGrossUg } from '../shared/purity';
import type { ReceiveInput } from '../shared/receive';

const RECEIVE_NO_KEY = 'receive_next_no';
const readReceiveNo = (db: Database.Database): number =>
  Math.max(1, Math.trunc(Number((db.prepare('SELECT value FROM settings WHERE key = ?').get(RECEIVE_NO_KEY) as { value: string } | undefined)?.value)) || 1);
const fmtReceiveNo = (n: number): string => `RCV-${String(n).padStart(4, '0')}`;

/** The number the next blank-numbered receive will get. Read-only preview for the form. */
export const peekReceiveNo = (db: Database.Database): string => fmtReceiveNo(readReceiveNo(db));

// Issued inside the receive transaction, so a failed post never burns a number.
function nextReceiveNo(db: Database.Database): string {
  // skip any number someone already typed by hand, so the running series never repeats a bill number
  const taken = db.prepare('SELECT 1 FROM purchase_bills WHERE bill_no = ?');
  let n = readReceiveNo(db);
  while (taken.get(fmtReceiveNo(n))) n += 1;
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(RECEIVE_NO_KEY, String(n + 1));
  return fmtReceiveNo(n);
}

// Unified Receive (challan or GST bill): lots + party/metal/cash ledger legs in ONE txn, append-only.
// party_ledger metal is GROSS µg per category|stamp (fine is derived by partyPots, never stored).
// party_ledger: credit = shop owes party, debit = party owes shop (matches postPurchase). Shop metal_ledger/cash_ledger
// record physical movement only, so they move opposite to the party side on a receive.
export function postReceive(
  db: Database.Database,
  input: ReceiveInput,
  actor = 'system',
): { billId: number; billNo: string; lotIds: number[] } {
  return db.transaction(() => {
    const billNo = input.billNo.trim() || nextReceiveNo(db);
    const gst = input.docType === 'gst' ? input.gst : undefined;
    if (input.docType === 'gst') {
      if (!gst) throw new Error('a GST bill needs its taxable value and GST rate');
      const party = db.prepare('SELECT gstin FROM parties WHERE id = ?').get(input.partyId) as { gstin: string | null } | undefined;
      if (!party?.gstin?.trim()) throw new Error('a GST bill needs the supplier\'s GSTIN — add it to the party first');
    }
    const gstPaise = gst ? Math.round((gst.taxablePaise * gst.gstBp) / 10000) : 0;
    // a correction only links to a bill that really was cancelled
    const replaces = input.replacesBillId !== undefined
      && db.prepare('SELECT 1 FROM purchase_bills WHERE id = ? AND cancelled_at IS NOT NULL').get(input.replacesBillId) ? input.replacesBillId : null;
    const billId = Number(
      db
        .prepare('INSERT INTO purchase_bills (party_id, bill_no, doc_type, bill_date, taxable_paise, gst_bp, gst_paise, replaces_bill_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(input.partyId, billNo, input.docType, input.billDate, gst?.taxablePaise ?? 0, gst?.gstBp ?? 0, gstPaise, replaces).lastInsertRowid,
    );
    const note = `bill ${billNo} (${input.settlement.method})`;
    const getItem = db.prepare('SELECT category FROM items WHERE id = ?');
    const insLot = db.prepare(
      `INSERT INTO stock_lots (item_id, purchase_bill_id, stamp, received_wt_ug, remaining_wt_ug, panni_wt_ug,
                               fine_wt_ug, purchase_date, purchase_bhav_paise, stone_wt_ug, stone_paise, status,
                               making_paise, wastage_bp, stone_unit, stone_pcs, stone_shape, stone_colour, stone_clarity)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'available', ?, ?, ?, ?, ?, ?, ?)`,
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
        insLot.run(l.itemId, billId, stamp, l.receivedWtUg, l.receivedWtUg, l.panniWtUg, fine, l.purchaseDate, l.purchaseBhavPaise,
          l.stoneWtUg ?? 0, l.stonePaise ?? 0,
          l.makingPaise, isMetal ? l.wastageBp ?? 0 : 0, l.stoneUnit ?? 'ct', l.stonePcs ?? 0,
          l.stoneShape?.trim() || null, l.stoneColour?.trim() || null, l.stoneClarity?.trim() || null)
          .lastInsertRowid,
      );
      insStock.run(actor, l.itemId, lotId, billId, l.receivedWtUg, `bill ${billNo}`);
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
      // stones bought with the line are owed as cash too
      if ((l.stonePaise ?? 0) > 0) insParty.run(input.partyId, billId, 'cash', null, null, 0, l.stonePaise, `${note} · stones`);
    }
    if (gstPaise > 0) insParty.run(input.partyId, billId, 'cash', null, null, 0, gstPaise, `${note} · GST ${gst!.gstBp / 100}%`);

    if (input.settlement.includeMetal) {
      for (const m of input.settlement.metalGiven) {
        metalMove(m.category, m.stamp, m.grossUg, 'out');
        partyLeg('metal', m.category, m.stamp, m.grossUg, 'debit');
      }
    }
    // cash and bank can both be paid on one bill. method 'bank' is the older single-amount form:
    // there cashPaidPaise is the bank amount.
    const viaBank = input.settlement.method === 'bank';
    const cashPaid = viaBank ? 0 : input.settlement.cashPaidPaise;
    const bankPaid = (input.settlement.bankPaidPaise ?? 0) + (viaBank ? input.settlement.cashPaidPaise : 0);
    if (cashPaid > 0) {
      if (input.settlement.method === 'cash') cashOut(cashPaid); // physical cash out of the drawer
      partyLeg('cash', null, null, cashPaid, 'debit');
    }
    if (bankPaid > 0) {
      db.prepare(`INSERT INTO bank_ledger (ref_type, ref_id, party_id, debit_paise, credit_paise, note) VALUES ('receive', ?, ?, 0, ?, ?)`)
        .run(billId, input.partyId, bankPaid, `bill ${billNo} (bank / UPI)`);
      insParty.run(input.partyId, billId, 'cash', null, null, bankPaid, 0, `bill ${billNo} (bank / UPI)`);
    }

    db.prepare(`INSERT INTO audit_log (actor, entity, entity_id, action, before, after) VALUES (?, 'receive_bill', ?, 'post', NULL, ?)`)
      .run(actor, billId, JSON.stringify({ billNo, lotIds, gstPaise }));
    return { billId, billNo, lotIds };
  })();
}
