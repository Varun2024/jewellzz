-- v0.1.1 feedback: stones and GST on a received bill.
-- A lot can carry stones bought with it: weight in µg (1 ct = 200,000 µg) and their value, owed as cash.
ALTER TABLE stock_lots ADD COLUMN stone_wt_ug INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stock_lots ADD COLUMN stone_paise INTEGER NOT NULL DEFAULT 0;
-- A GST bill records its taxable value and the tax charged on it (owed as cash); challans keep 0.
ALTER TABLE purchase_bills ADD COLUMN taxable_paise INTEGER NOT NULL DEFAULT 0;
ALTER TABLE purchase_bills ADD COLUMN gst_bp INTEGER NOT NULL DEFAULT 0;
ALTER TABLE purchase_bills ADD COLUMN gst_paise INTEGER NOT NULL DEFAULT 0;
