import type Database from 'better-sqlite3';
import { fineWeightUg } from '../shared/purity';
import type { PartyPots } from '../shared/party-ledger';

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
