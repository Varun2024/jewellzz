import type Database from 'better-sqlite3';
import { fineWeightUg, purityFactorBp } from '../shared/purity';
import type { PartyPots, ConversionInput, PaymentInput, DepositInput } from '../shared/party-ledger';

type Row = { kind: 'cash' | 'metal'; category: string | null; stamp: string | null; net: number };

// Derived read: fine is computed from gross per (category, stamp), never stored.
// parties.opening_metal_ug is deliberately not folded in (stamp-less, no purity);
// opening metal must be entered as a proper party_ledger metal row.
export function partyPots(db: Database.Database, partyId: number): PartyPots {
  const rows = db
    .prepare(
      `SELECT kind, category, stamp, SUM(debit - credit) AS net
         FROM party_ledger WHERE party_id = ? GROUP BY kind, category, stamp`,
    )
    .all(partyId) as Row[];
  const opening = db.prepare('SELECT opening_cash FROM parties WHERE id = ?').get(partyId) as
    | { opening_cash: number }
    | undefined;

  const pots: PartyPots = { goldFineUg: 0, silverFineUg: 0, cashPaise: opening?.opening_cash ?? 0, byStamp: [] };
  for (const r of rows) {
    if (r.kind === 'cash') {
      pots.cashPaise += r.net;
      continue;
    }
    if ((r.category !== 'gold' && r.category !== 'silver') || !r.stamp) continue;
    const fineUg = fineWeightUg(r.net, r.category, r.stamp);
    pots.byStamp.push({ category: r.category, stamp: r.stamp, grossUg: r.net, fineUg });
    if (r.category === 'gold') pots.goldFineUg += fineUg;
    else pots.silverFineUg += fineUg;
  }
  return pots;
}

const PL_INSERT = `INSERT INTO party_ledger (party_id, ref_type, kind, category, stamp, debit, credit, note)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;
const AUDIT_INSERT = `INSERT INTO audit_log (actor, entity, entity_id, action, before, after) VALUES (?, 'party', ?, ?, NULL, ?)`;

// Reclassifies value between a party's metal pot and cash pot at the caller's rate.
// party_ledger ONLY: no physical movement, so no metal_ledger/cash_ledger rows.
// The pair of legs follows the SOURCE pot's sign, so it works for either kind of party:
//   shop owes the source (pot ≤ 0): debit the source, credit the other pot (the shop now owes that instead);
//   party owes the source (pot > 0): credit the source, debit the other pot (the party now owes that instead).
export function postConversion(db: Database.Database, input: ConversionInput, actor = 'system'): void {
  db.transaction(() => {
    const amount = Math.round((fineWeightUg(input.grossUg, input.category, input.stamp) * input.ratePaisePerG) / 1_000_000);
    if (amount === 0) throw new Error(`unknown stamp '${input.stamp}' for ${input.category}`);
    const pots = partyPots(db, input.partyId);
    const toCash = input.direction === 'metalToCash';
    const source = toCash ? (input.category === 'gold' ? pots.goldFineUg : pots.silverFineUg) : pots.cashPaise;
    const receivable = source > 0;
    // which pot each leg debits: for a payable the source is debited, for a receivable it is credited
    const metalDebit = toCash !== receivable;
    const ins = db.prepare(PL_INSERT);
    const note = `convert ${input.direction} @ ${input.ratePaisePerG}/g fine`;
    ins.run(input.partyId, 'convert', 'metal', input.category, input.stamp, metalDebit ? input.grossUg : 0, metalDebit ? 0 : input.grossUg, note);
    ins.run(input.partyId, 'convert', 'cash', null, null, metalDebit ? 0 : amount, metalDebit ? amount : 0, note);
    db.prepare(AUDIT_INSERT).run(actor, input.partyId, 'convert', JSON.stringify({ ...input, amountPaise: amount, receivable }));
  })();
}

// Party deposit: a physical hand-over (metal_ledger / cash_ledger) PLUS a party_ledger
// credit of the deposit's value in the OTHER denomination at the live rate. The credit
// is sign-emergent — it draws down a party who owes the shop, or builds the advance of a
// party the shop owes — so no direction is needed. Deliberately not blocked by pot sign
// since a deposit is valid against any balance.
export function postDeposit(db: Database.Database, input: DepositInput, actor = 'system'): void {
  db.transaction(() => {
    const ins = db.prepare(PL_INSERT);
    if (input.metalGrossUg !== undefined) {
      const fine = fineWeightUg(input.metalGrossUg, input.category, input.stamp);
      if (fine === 0) throw new Error(`unknown stamp '${input.stamp}' for ${input.category}`);
      const amount = Math.round((fine * input.ratePaisePerG) / 1_000_000);
      const note = `deposit ${input.category} ${input.stamp} metal → cash @ ${input.ratePaisePerG}/g fine`;
      // physical: metal into the shop (debit_ug = in)
      db.prepare(`INSERT INTO metal_ledger (ref_type, party_id, category, stamp, debit_ug, credit_ug, note) VALUES ('deposit', ?, ?, ?, ?, 0, ?)`)
        .run(input.partyId, input.category, input.stamp, input.metalGrossUg, note);
      // balance: credit the party the cash value
      ins.run(input.partyId, 'deposit', 'cash', null, null, 0, amount, note);
    } else {
      const cash = input.cashPaise!;
      const purBp = purityFactorBp(input.category, input.stamp);
      if (purBp === 0) throw new Error(`unknown stamp '${input.stamp}' for ${input.category}`);
      const fineUg = Math.round((cash * 1_000_000) / input.ratePaisePerG);
      const grossUg = Math.round((fineUg * 10_000) / purBp);
      const note = `deposit cash → ${input.category} ${input.stamp} metal @ ${input.ratePaisePerG}/g fine`;
      // physical: cash into the drawer (debit_paise = in)
      db.prepare(`INSERT INTO cash_ledger (ref_type, party_id, debit_paise, credit_paise, note) VALUES ('deposit', ?, ?, 0, ?)`)
        .run(input.partyId, cash, note);
      // balance: credit the party the metal equivalent (gross µg; fine is derived by partyPots)
      ins.run(input.partyId, 'deposit', 'metal', input.category, input.stamp, 0, grossUg, note);
    }
    db.prepare(AUDIT_INSERT).run(actor, input.partyId, 'deposit', JSON.stringify(input));
  })();
}

// A payment between the shop and a party, in either direction. Balances may cross zero: paying a
// party more than is owed leaves them owing the shop, and the reverse.
//   out: shop pays the party  — party_ledger debit, cash/metal leaves the shop.
//   in : party pays the shop  — party_ledger credit, cash/metal enters the shop.
export function recordPayment(db: Database.Database, input: PaymentInput, actor = 'system'): void {
  db.transaction(() => {
    const ins = db.prepare(PL_INSERT);
    const out = input.direction !== 'in';
    const note = out ? 'payment' : 'receipt';
    if (input.cashPaise > 0) {
      ins.run(input.partyId, 'payment', 'cash', null, null, out ? input.cashPaise : 0, out ? 0 : input.cashPaise, note);
      db.prepare(`INSERT INTO cash_ledger (ref_type, party_id, debit_paise, credit_paise, note) VALUES ('payment', ?, ?, ?, ?)`)
        .run(input.partyId, out ? 0 : input.cashPaise, out ? input.cashPaise : 0, note);
    }
    const bank = input.bankPaise ?? 0;
    if (bank > 0) {
      ins.run(input.partyId, 'payment', 'cash', null, null, out ? bank : 0, out ? 0 : bank, `${note} (bank)`);
      db.prepare(`INSERT INTO bank_ledger (ref_type, party_id, debit_paise, credit_paise, note) VALUES ('payment', ?, ?, ?, ?)`)
        .run(input.partyId, out ? 0 : bank, out ? bank : 0, note);
    }
    if (input.metal) {
      const { category, stamp, grossUg } = input.metal;
      if (fineWeightUg(grossUg, category, stamp) === 0) throw new Error(`unknown stamp '${stamp}' for ${category}`);
      // the metal leg may run the other way from the cash leg in the same payment
      const mOut = (input.metalDirection ?? input.direction) !== 'in';
      const mNote = mOut ? 'payment' : 'receipt';
      ins.run(input.partyId, 'payment', 'metal', category, stamp, mOut ? grossUg : 0, mOut ? 0 : grossUg, mNote);
      db.prepare(`INSERT INTO metal_ledger (ref_type, party_id, category, stamp, debit_ug, credit_ug, note) VALUES ('payment', ?, ?, ?, ?, ?, ?)`)
        .run(input.partyId, category, stamp, mOut ? 0 : grossUg, mOut ? grossUg : 0, mNote);
    }
    db.prepare(AUDIT_INSERT).run(actor, input.partyId, 'payment', JSON.stringify(input));
  })();
}
