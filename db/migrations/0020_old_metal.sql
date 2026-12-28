-- Old gold / silver taken in on a bill becomes its own stock entry, with the purity it was tested at.
ALTER TABLE sale_payments ADD COLUMN metal_purity_bp INTEGER;  -- NULL = the stamp's purity (older bills)

CREATE TABLE old_metal (
  id          INTEGER PRIMARY KEY,
  ts          INTEGER NOT NULL DEFAULT (unixepoch()),
  sale_id     INTEGER,                 -- the bill it came in on (no FK: ledger-style reference)
  party_id    INTEGER,
  category    TEXT    NOT NULL CHECK (category IN ('gold', 'silver')),
  stamp       TEXT    NOT NULL,        -- stamp, or e.g. '87.5%' for a tested purity
  purity_bp   INTEGER,                 -- NULL = look the stamp up in the purity table
  gross_ug    INTEGER NOT NULL,
  rate_paise  INTEGER NOT NULL DEFAULT 0,
  value_paise INTEGER NOT NULL DEFAULT 0,
  status      TEXT    NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_stock', 'out', 'cancelled')),
  out_ts      INTEGER,
  out_note    TEXT    NOT NULL DEFAULT '',
  out_actor   TEXT
);
CREATE INDEX old_metal_status_idx ON old_metal(status);
CREATE INDEX old_metal_sale_idx ON old_metal(sale_id);

INSERT INTO old_metal (ts, sale_id, party_id, category, stamp, gross_ug, rate_paise, value_paise, status)
  SELECT s.ts, s.id, s.party_id, p.metal_category, p.metal_stamp, p.metal_weight_ug, COALESCE(p.metal_rate_paise, 0), p.amount_paise,
         CASE WHEN s.cancelled_at IS NULL THEN 'in_stock' ELSE 'cancelled' END
    FROM sale_payments p JOIN sales s ON s.id = p.sale_id
   WHERE p.kind = 'old_gold' AND p.metal_weight_ug > 0 AND p.metal_category IN ('gold', 'silver');
