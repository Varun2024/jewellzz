-- Weight that leaves (or joins) an untagged lot outside a sale or tagging:
--   count_diff : the difference accepted when a lot is weighed in a count (delta either way)
--   damage     : weight written off the lot as damaged (delta always negative)
-- A shortage or damage row stays 'open' until it is found / put back, which restores the lot.
CREATE TABLE lot_adjustments (
  id          INTEGER PRIMARY KEY,
  ts          INTEGER NOT NULL DEFAULT (unixepoch()),
  lot_id      INTEGER NOT NULL REFERENCES stock_lots(id),
  item_id     INTEGER NOT NULL REFERENCES items(id),
  kind        TEXT    NOT NULL CHECK (kind IN ('count_diff', 'damage')),
  delta_ug    INTEGER NOT NULL CHECK (delta_ug <> 0),
  note        TEXT    NOT NULL DEFAULT '',
  actor       TEXT,
  status      TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'restored')),
  restored_ts INTEGER,
  restored_by TEXT
);
CREATE INDEX lot_adjustments_lot_idx ON lot_adjustments(lot_id);
CREATE INDEX lot_adjustments_open_idx ON lot_adjustments(kind, status);
