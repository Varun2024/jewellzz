-- Workshop (karigar) and Jobs move onto the current stock model: metal is issued out of an untagged
-- lot or old-metal stock, finished work comes back as a new untagged lot, and an approval sends out
-- tagged pieces. The legacy items.stock_qty counters are no longer touched by either.

ALTER TABLE karigar_issue_items   ADD COLUMN lot_id       INTEGER REFERENCES stock_lots(id);
ALTER TABLE karigar_issue_items   ADD COLUMN old_metal_id INTEGER REFERENCES old_metal(id);
ALTER TABLE karigar_receipt_items ADD COLUMN lot_id       INTEGER REFERENCES stock_lots(id);  -- the lot the work came back as
ALTER TABLE stock_lots            ADD COLUMN karigar_receipt_id INTEGER REFERENCES karigar_receipts(id);

-- a tagged piece out on approval stays in stock (it is still the shop's) but is off the shelf
ALTER TABLE pieces         ADD COLUMN approval_id  INTEGER REFERENCES approvals(id);
ALTER TABLE approval_items ADD COLUMN piece_id     INTEGER REFERENCES pieces(id);
ALTER TABLE approval_items ADD COLUMN returned_at  INTEGER;
ALTER TABLE approval_items ADD COLUMN sold_sale_id INTEGER REFERENCES sales(id);
CREATE INDEX pieces_approval_idx ON pieces(approval_id);

-- stock_ledger.ref_type gains 'karigar_issue' and 'karigar_receipt' (table rebuilt, as in 0013 / 0017 / 0022)
CREATE TABLE stock_ledger_new (
  id            INTEGER PRIMARY KEY,
  ts            INTEGER NOT NULL DEFAULT (unixepoch()),
  actor         TEXT,
  item_id       INTEGER NOT NULL REFERENCES items(id),
  lot_id        INTEGER REFERENCES stock_lots(id),
  piece_id      INTEGER REFERENCES pieces(id),
  ref_type      TEXT    NOT NULL CHECK (ref_type IN
                ('purchase','purchase_cancel','purchase_return','convert','convert_reverse','sale','sale_cancel','sale_return',
                 'adjust','audit_missing','audit_found','repair','damage','karigar_issue','karigar_receipt')),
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
