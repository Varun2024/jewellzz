-- Add 'audit_found' to stock_ledger.ref_type — the contra row written when an
-- audit "missing" mark is undone (piece recovered to in_stock). SQLite cannot
-- ALTER a CHECK constraint, so rebuild the table. stock_ledger is append-only
-- and has no dependents (nothing FKs to it), so a copy + swap is safe. Runs
-- inside the migrator's transaction; no PRAGMA needed.

CREATE TABLE stock_ledger_new (
  id            INTEGER PRIMARY KEY,
  ts            INTEGER NOT NULL DEFAULT (unixepoch()),
  actor         TEXT,
  item_id       INTEGER NOT NULL REFERENCES items(id),
  lot_id        INTEGER REFERENCES stock_lots(id),
  piece_id      INTEGER REFERENCES pieces(id),
  ref_type      TEXT    NOT NULL CHECK (ref_type IN
                ('purchase','convert','convert_reverse','sale','adjust','audit_missing','audit_found','repair','damage')),
  ref_id        INTEGER,
  delta_wt_ug   INTEGER NOT NULL DEFAULT 0,
  delta_qty     INTEGER NOT NULL DEFAULT 0,
  note          TEXT
);

INSERT INTO stock_ledger_new (id, ts, actor, item_id, lot_id, piece_id, ref_type, ref_id, delta_wt_ug, delta_qty, note)
  SELECT id, ts, actor, item_id, lot_id, piece_id, ref_type, ref_id, delta_wt_ug, delta_qty, note FROM stock_ledger;

DROP TABLE stock_ledger;
ALTER TABLE stock_ledger_new RENAME TO stock_ledger;
CREATE INDEX stock_ledger_item_idx ON stock_ledger(item_id);
