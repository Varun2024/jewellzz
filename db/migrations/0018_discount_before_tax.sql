-- A bill discount now reduces the taxable value (GST is charged on the discounted amount).
-- Bills posted before this keep discount_pre_tax = 0: their discount came off after tax, and
-- they are read that way wherever a bill is re-printed or returned.
ALTER TABLE sales ADD COLUMN discount_pre_tax INTEGER NOT NULL DEFAULT 0;
-- each line's share of the bill discount, already taken out of its taxable_paise
ALTER TABLE sale_items ADD COLUMN discount_paise INTEGER NOT NULL DEFAULT 0;
