import type Database from 'better-sqlite3';
import { AGEING_BUCKETS, type AgeingRow } from '../shared/inventory';

const SECONDS_PER_DAY = 86_400;

export function ageBucket(ageDays: number): string {
  return AGEING_BUCKETS.find((b) => ageDays <= b.maxDays)!.label;
}

// Age runs from the inflow date. Pieces copy the source lot's purchase_date at convert time,
// so a carved piece ages from when the metal entered stock, not from the convert date.
export function computeAgeing(db: Database.Database, asOf: number = Math.floor(Date.now() / 1000)): AgeingRow[] {
  const rows = db.prepare(
    `SELECT 'lot' AS kind, l.id AS ref_id, 'LOT-' || l.id AS ref, i.id AS item_id, i.name AS item_name,
            l.stamp, l.remaining_wt_ug AS wt_ug, l.fine_wt_ug, 1 AS qty, l.purchase_date, l.purchase_bhav_paise
       FROM stock_lots l JOIN items i ON i.id = l.item_id
      WHERE l.remaining_wt_ug > 0
     UNION ALL
     SELECT 'piece', p.id, p.tag_code, i.id, i.name,
            p.stamp, p.gross_wt_ug, p.fine_wt_ug, p.qty, p.purchase_date, p.purchase_bhav_paise
       FROM pieces p JOIN items i ON i.id = p.item_id
      WHERE p.status = 'in_stock' AND p.active = 1
      ORDER BY purchase_date, item_name, ref_id`,
  ).all() as any[];
  return rows.map((r) => {
    const ageDays = Math.max(0, Math.floor((asOf - r.purchase_date) / SECONDS_PER_DAY));
    return {
      kind: r.kind, refId: r.ref_id, ref: r.ref, itemId: r.item_id, itemName: r.item_name,
      stamp: r.stamp, wtUg: r.wt_ug, fineWtUg: r.fine_wt_ug, qty: r.qty,
      purchaseDate: r.purchase_date, bhavPaise: r.purchase_bhav_paise, ageDays, bucket: ageBucket(ageDays),
    };
  });
}
