-- v0.1.2 feedback: received bills can be cancelled, corrected and returned; GST can be priced in;
-- stones on a received line carry a unit and description.

ALTER TABLE sales ADD COLUMN gst_inclusive INTEGER NOT NULL DEFAULT 0;  -- 1 = the line rates included GST

-- stones bought with a lot: counted by carat, gram or piece
ALTER TABLE stock_lots ADD COLUMN stone_unit    TEXT    NOT NULL DEFAULT 'ct' CHECK (stone_unit IN ('ct', 'g', 'pcs'));
ALTER TABLE stock_lots ADD COLUMN stone_pcs     INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stock_lots ADD COLUMN stone_shape   TEXT;
ALTER TABLE stock_lots ADD COLUMN stone_colour  TEXT;
ALTER TABLE stock_lots ADD COLUMN stone_clarity TEXT;
-- labour and wastage as billed, so a bill can be reopened for correction and a return can be valued
ALTER TABLE stock_lots ADD COLUMN making_paise  INTEGER NOT NULL DEFAULT 0;
ALTER TABLE stock_lots ADD COLUMN wastage_bp    INTEGER NOT NULL DEFAULT 0;

ALTER TABLE purchase_bills ADD COLUMN cancelled_at     INTEGER;
ALTER TABLE purchase_bills ADD COLUMN cancelled_by     TEXT;
ALTER TABLE purchase_bills ADD COLUMN cancel_reason    TEXT;
ALTER TABLE purchase_bills ADD COLUMN replaces_bill_id INTEGER REFERENCES purchase_bills(id);
ALTER TABLE purchase_bills ADD COLUMN gst_added_at     INTEGER;  -- set when a challan was turned into a GST bill later

-- goods sent back to the supplier from a received bill
CREATE TABLE purchase_returns (
  id          INTEGER PRIMARY KEY,
  return_no   TEXT    NOT NULL UNIQUE,
  ts          INTEGER NOT NULL DEFAULT (unixepoch()),
  bill_id     INTEGER NOT NULL REFERENCES purchase_bills(id),
  party_id    INTEGER NOT NULL REFERENCES parties(id),
  cash_paise  INTEGER NOT NULL DEFAULT 0 CHECK (cash_paise >= 0),  -- labour / stones / GST no longer owed
  note        TEXT    NOT NULL DEFAULT '',
  actor       TEXT
);
CREATE TABLE purchase_return_lines (
  id         INTEGER PRIMARY KEY,
  return_id  INTEGER NOT NULL REFERENCES purchase_returns(id),
  lot_id     INTEGER NOT NULL REFERENCES stock_lots(id),
  return_ug  INTEGER NOT NULL CHECK (return_ug > 0),
  wastage_ug INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX purchase_returns_bill_idx ON purchase_returns(bill_id);

-- stock_ledger.ref_type gains 'purchase_cancel' and 'purchase_return' (SQLite cannot ALTER a CHECK:
-- the table is rebuilt, as in migrations 0013 and 0017).
CREATE TABLE stock_ledger_new (
  id            INTEGER PRIMARY KEY,
  ts            INTEGER NOT NULL DEFAULT (unixepoch()),
  actor         TEXT,
  item_id       INTEGER NOT NULL REFERENCES items(id),
  lot_id        INTEGER REFERENCES stock_lots(id),
  piece_id      INTEGER REFERENCES pieces(id),
  ref_type      TEXT    NOT NULL CHECK (ref_type IN
                ('purchase','purchase_cancel','purchase_return','convert','convert_reverse','sale','sale_cancel','sale_return',
                 'adjust','audit_missing','audit_found','repair','damage')),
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
