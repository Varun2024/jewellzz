-- A custom order can be metal, stones, or both, in any combination — and usually comes with pictures
-- of what the customer wants. The free-text spec stays; these make the order readable at a glance.
ALTER TABLE orders ADD COLUMN title          TEXT    NOT NULL DEFAULT '';   -- what is being made, in a few words
ALTER TABLE orders ADD COLUMN metal_category TEXT    CHECK (metal_category IS NULL OR metal_category IN ('gold', 'silver'));
ALTER TABLE orders ADD COLUMN metal_stamp    TEXT;
ALTER TABLE orders ADD COLUMN target_wt_ug   INTEGER NOT NULL DEFAULT 0;    -- approximate finished weight
ALTER TABLE orders ADD COLUMN metal_source   TEXT    NOT NULL DEFAULT 'shop' CHECK (metal_source IN ('shop', 'customer', 'both'));
ALTER TABLE orders ADD COLUMN stones         TEXT    NOT NULL DEFAULT '';   -- which stones, how many, how set
ALTER TABLE orders ADD COLUMN stone_wt_ug    INTEGER NOT NULL DEFAULT 0;    -- total, 1 ct = 200,000 µg
ALTER TABLE orders ADD COLUMN stone_source   TEXT    NOT NULL DEFAULT 'shop' CHECK (stone_source IN ('shop', 'customer', 'both'));
ALTER TABLE orders ADD COLUMN size           TEXT    NOT NULL DEFAULT '';   -- ring size, bangle size, chain length…

CREATE TABLE order_photos (
  id         INTEGER PRIMARY KEY,
  order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  filename   TEXT    NOT NULL,            -- basename only, kept in the photos folder
  position   INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX order_photos_order_idx ON order_photos(order_id);
