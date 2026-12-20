-- Bill correction and sale returns.
-- A posted bill is never edited: it is cancelled (every ledger row reversed by a contra row) and a
-- new bill with the next number is issued, pointing back at the one it replaces.
ALTER TABLE sales ADD COLUMN cancelled_at     INTEGER;
ALTER TABLE sales ADD COLUMN cancelled_by     TEXT;
ALTER TABLE sales ADD COLUMN cancel_reason    TEXT;
ALTER TABLE sales ADD COLUMN replaces_sale_id INTEGER REFERENCES sales(id);

-- Which stock a line took, so a single line can be returned later; return_id marks a returned line.
ALTER TABLE sale_items ADD COLUMN piece_id  INTEGER REFERENCES pieces(id);
ALTER TABLE sale_items ADD COLUMN lot_id    INTEGER REFERENCES stock_lots(id);
ALTER TABLE sale_items ADD COLUMN return_id INTEGER;

-- Bills posted before this migration: recover the tagged piece of a line from the piece's own
-- "sold on this bill" marker (same design, same weight).
UPDATE sale_items SET piece_id = (
  SELECT p.id FROM pieces p
   WHERE p.status = 'sold' AND p.status_ref_type = 'sale' AND p.status_ref_id = sale_items.sale_id
     AND p.item_id = sale_items.item_id AND p.gross_wt_ug = sale_items.weight_ug
   LIMIT 1);

-- One row per return (a credit note). total = value given back = bill value of the lines less any
-- deduction the shop keeps; refund + credit = total.
CREATE TABLE sale_returns (
  id            INTEGER PRIMARY KEY,
  return_no     TEXT    NOT NULL UNIQUE,
  ts            INTEGER NOT NULL DEFAULT (unixepoch()),
  sale_id       INTEGER NOT NULL REFERENCES sales(id),
  party_id      INTEGER NOT NULL REFERENCES parties(id),
  taxable_paise INTEGER NOT NULL DEFAULT 0,
  cgst_paise    INTEGER NOT NULL DEFAULT 0,
  sgst_paise    INTEGER NOT NULL DEFAULT 0,
  igst_paise    INTEGER NOT NULL DEFAULT 0,
  deduction_paise INTEGER NOT NULL DEFAULT 0 CHECK (deduction_paise >= 0),
  total_paise   INTEGER NOT NULL CHECK (total_paise >= 0),
  refund_paise  INTEGER NOT NULL DEFAULT 0 CHECK (refund_paise >= 0 AND refund_paise <= total_paise),
  refund_method TEXT    NOT NULL DEFAULT 'cash' CHECK (refund_method IN ('cash','bank')),
  credit_paise  INTEGER NOT NULL DEFAULT 0,
  note          TEXT    NOT NULL DEFAULT '',
  actor         TEXT
);
CREATE INDEX sale_returns_sale_idx ON sale_returns(sale_id);

-- stock_ledger.ref_type gains 'sale_cancel' and 'sale_return'. SQLite cannot ALTER a CHECK, so the
-- table is rebuilt (append-only, nothing references it) — same approach as migration 0013.
CREATE TABLE stock_ledger_new (
  id            INTEGER PRIMARY KEY,
  ts            INTEGER NOT NULL DEFAULT (unixepoch()),
  actor         TEXT,
  item_id       INTEGER NOT NULL REFERENCES items(id),
  lot_id        INTEGER REFERENCES stock_lots(id),
  piece_id      INTEGER REFERENCES pieces(id),
  ref_type      TEXT    NOT NULL CHECK (ref_type IN
                ('purchase','convert','convert_reverse','sale','sale_cancel','sale_return','adjust','audit_missing','audit_found','repair','damage')),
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
