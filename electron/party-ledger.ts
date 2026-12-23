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
// ponytail: fixed debit/credit pair assumes a party the shop owes (supplier/karigar);
// a receivable-direction party needs the opposite pair.
export function postConversion(db: Database.Database, input: ConversionInput, actor = 'system'): void {
  db.transaction(() => {
    const amount = Math.round((fineWeightUg(input.grossUg, input.category, input.stamp) * input.ratePaisePerG) / 1_000_000);
    const ins = db.prepare(PL_INSERT);
    const note = `convert ${input.direction} @ ${input.ratePaisePerG}/g fine`;
    const toCash = input.direction === 'metalToCash';
    ins.run(input.partyId, 'convert', 'metal', input.category, input.stamp, toCash ? input.grossUg : 0, toCash ? 0 : input.grossUg, note);
    ins.run(input.partyId, 'convert', 'cash', null, null, toCash ? 0 : amount, toCash ? amount : 0, note);
    db.prepare(AUDIT_INSERT).run(actor, input.partyId, 'convert', JSON.stringify({ ...input, amountPaise: amount }));
  })();
}

// Party deposit: a physical hand-over (metal_ledger / cash_ledger) PLUS a party_ledger
// credit of the deposit's value in the OTHER denomination at the live rate. The credit
// is sign-emergent — it draws down a party who owes the shop, or builds the advance of a
// party the shop owes — so no direction is needed. Deliberately not blocked by pot sign
// (unlike postConversion/recordPayment), since a deposit is valid against any balance.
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

// Shop pays the party: debit reduces the shop-owes pot, and the real outflow hits the shop ledgers.
export function recordPayment(db: Database.Database, input: PaymentInput, actor = 'system'): void {
  db.transaction(() => {
    const ins = db.prepare(PL_INSERT);
    if (input.cashPaise > 0) {
      ins.run(input.partyId, 'payment', 'cash', null, null, input.cashPaise, 0, 'payment');
      db.prepare(`INSERT INTO cash_ledger (ref_type, party_id, debit_paise, credit_paise, note) VALUES ('payment', ?, 0, ?, 'payment')`)
        .run(input.partyId, input.cashPaise);
    }
    if (input.metal) {
      const { category, stamp, grossUg } = input.metal;
      ins.run(input.partyId, 'payment', 'metal', category, stamp, grossUg, 0, 'payment');
      db.prepare(`INSERT INTO metal_ledger (ref_type, party_id, category, stamp, debit_ug, credit_ug, note) VALUES ('payment', ?, ?, ?, 0, ?, 'payment')`)
        .run(input.partyId, category, stamp, grossUg);
    }
    db.prepare(AUDIT_INSERT).run(actor, input.partyId, 'payment', JSON.stringify(input));
  })();
}
