-- 0011: inventory redesign — design-master dual rates + purchase bills, stock lots, tagged pieces, stock ledger.
-- items.stock_qty / stock_wt_ug and single labour_value / wastage_value stay for now (later tasks drop them).

ALTER TABLE items ADD COLUMN labour_purchase_value  INTEGER NOT NULL DEFAULT 0;
ALTER TABLE items ADD COLUMN labour_sale_value      INTEGER NOT NULL DEFAULT 0;
ALTER TABLE items ADD COLUMN wastage_purchase_value INTEGER NOT NULL DEFAULT 0;
ALTER TABLE items ADD COLUMN wastage_sale_value     INTEGER NOT NULL DEFAULT 0;
UPDATE items SET labour_purchase_value = labour_value,  labour_sale_value = labour_value,
                 wastage_purchase_value = wastage_value, wastage_sale_value = wastage_value;

CREATE TABLE purchase_bills (
  id          INTEGER PRIMARY KEY,
  party_id    INTEGER NOT NULL REFERENCES parties(id),  -- supplier
  bill_no     TEXT    NOT NULL,
  doc_type    TEXT    NOT NULL CHECK (doc_type IN ('gst','challan')),
  bill_date   INTEGER NOT NULL,                          -- epoch seconds
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE stock_lots (
  id                  INTEGER PRIMARY KEY,
  item_id             INTEGER NOT NULL REFERENCES items(id),
  purchase_bill_id    INTEGER REFERENCES purchase_bills(id),  -- NULL for opening lots
  stamp               TEXT,
  received_wt_ug      INTEGER NOT NULL,
  remaining_wt_ug     INTEGER NOT NULL CHECK (remaining_wt_ug >= 0),
  panni_wt_ug         INTEGER NOT NULL DEFAULT 0,
  fine_wt_ug          INTEGER NOT NULL DEFAULT 0,
  purchase_date       INTEGER NOT NULL,
  purchase_bhav_paise INTEGER NOT NULL DEFAULT 0,             -- per gram
  status              TEXT    NOT NULL DEFAULT 'available' CHECK (status IN ('available','exhausted')),
  created_at          INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX stock_lots_item_idx ON stock_lots(item_id);

CREATE TABLE pieces (
  id                     INTEGER PRIMARY KEY,
  item_id                INTEGER NOT NULL REFERENCES items(id),
  source_lot_id          INTEGER REFERENCES stock_lots(id),
  tag_code               TEXT    NOT NULL UNIQUE,
  kind                   TEXT    NOT NULL CHECK (kind IN ('single','pair')),
  qty                    INTEGER NOT NULL,
  stamp                  TEXT,
  gross_wt_ug            INTEGER NOT NULL,
  less_wt_ug             INTEGER NOT NULL DEFAULT 0,
  net_wt_ug              INTEGER NOT NULL,
  panni_wt_ug            INTEGER NOT NULL DEFAULT 0,
  fine_wt_ug             INTEGER NOT NULL DEFAULT 0,
  labour_mode            TEXT    NOT NULL CHECK (labour_mode IN ('pct','per_gram','per_pcs')),
  labour_purchase_value  INTEGER NOT NULL DEFAULT 0,
  labour_sale_value      INTEGER NOT NULL DEFAULT 0,
  wastage_mode           TEXT    NOT NULL CHECK (wastage_mode IN ('pct','per_gram','per_pcs')),
  wastage_purchase_value INTEGER NOT NULL DEFAULT 0,
  wastage_sale_value     INTEGER NOT NULL DEFAULT 0,
  purchase_date          INTEGER NOT NULL,
  purchase_bhav_paise    INTEGER NOT NULL DEFAULT 0,
  status                 TEXT    NOT NULL DEFAULT 'in_stock'
                         CHECK (status IN ('in_stock','sold','repair','damaged','missing')),
  status_ref_type        TEXT,
  status_ref_id          INTEGER,
  active                 INTEGER NOT NULL DEFAULT 1,           -- 0 after reverse-conversion
  created_at             INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at             INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK (net_wt_ug = gross_wt_ug - less_wt_ug),
  CHECK ((kind = 'single' AND qty = 1) OR (kind = 'pair' AND qty = 2))
);
CREATE INDEX pieces_item_idx   ON pieces(item_id);
CREATE INDEX pieces_status_idx ON pieces(status);
CREATE INDEX pieces_tag_idx    ON pieces(tag_code);

-- append-only: no UPDATE / DELETE; reversals are new rows
CREATE TABLE stock_ledger (
  id            INTEGER PRIMARY KEY,
  ts            INTEGER NOT NULL DEFAULT (unixepoch()),
  actor         TEXT,
  item_id       INTEGER NOT NULL REFERENCES items(id),
  lot_id        INTEGER REFERENCES stock_lots(id),
  piece_id      INTEGER REFERENCES pieces(id),
  ref_type      TEXT    NOT NULL CHECK (ref_type IN
                ('purchase','convert','convert_reverse','sale','adjust','audit_missing','repair','damage')),
  ref_id        INTEGER,
  delta_wt_ug   INTEGER NOT NULL DEFAULT 0,
  delta_qty     INTEGER NOT NULL DEFAULT 0,
  note          TEXT
);
CREATE INDEX stock_ledger_item_idx ON stock_ledger(item_id);
