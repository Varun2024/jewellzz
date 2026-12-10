-- 0012: seed the lot/ledger model from legacy item counters (opening stock as untagged bulk).
-- items.stock_qty / stock_wt_ug are NOT dropped here: postSale/postPurchase still write them. A later task drops them.
-- Negative legacy weights are clamped to 0 (stock_lots CHECK remaining_wt_ug >= 0).
-- Legacy opening lots carry no fineness (panni/fine = 0, bhav = 0): purity is not recomputed for pre-redesign stock.

INSERT INTO stock_lots (item_id, purchase_bill_id, stamp, received_wt_ug, remaining_wt_ug,
                        panni_wt_ug, fine_wt_ug, purchase_date, purchase_bhav_paise, status)
SELECT id, NULL, COALESCE(stamp, ''), MAX(stock_wt_ug, 0), MAX(stock_wt_ug, 0), 0, 0, created_at, 0, 'available'
FROM items
WHERE stock_wt_ug > 0 OR stock_qty > 0;

-- one opening ledger row per opening lot ('adjust' is the opening-balance kind)
INSERT INTO stock_ledger (ts, actor, item_id, lot_id, piece_id, ref_type, ref_id, delta_wt_ug, delta_qty, note)
SELECT unixepoch(), 'system', l.item_id, l.id, NULL, 'adjust', NULL, MAX(i.stock_wt_ug, 0), i.stock_qty, 'opening stock'
FROM stock_lots l
JOIN items i ON i.id = l.item_id
WHERE l.purchase_bill_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM stock_ledger s WHERE s.lot_id = l.id);
