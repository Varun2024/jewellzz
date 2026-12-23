-- A tagged piece can carry a stone with its own value. Stone weight is in µg
-- (1 carat = 200,000 µg); rates are paise per carat. Shape / colour / clarity
-- are for diamonds and other precious stones. sale_items records the stone
-- amount that was added to the line's taxable value.
ALTER TABLE pieces ADD COLUMN stone_wt_ug           INTEGER NOT NULL DEFAULT 0;
ALTER TABLE pieces ADD COLUMN stone_rate_paise      INTEGER NOT NULL DEFAULT 0;
ALTER TABLE pieces ADD COLUMN stone_sale_rate_paise INTEGER NOT NULL DEFAULT 0;
ALTER TABLE pieces ADD COLUMN stone_shape           TEXT;
ALTER TABLE pieces ADD COLUMN stone_colour          TEXT;
ALTER TABLE pieces ADD COLUMN stone_clarity         TEXT;
ALTER TABLE sale_items ADD COLUMN stone_paise       INTEGER NOT NULL DEFAULT 0;
