-- A bunch: one tag that covers several tagged pieces of different designs (a chain with its locket).
-- Each piece keeps its own record, weight and tag; the bunch only groups them.
CREATE TABLE bunches (
  id           INTEGER PRIMARY KEY,
  tag_code     TEXT    NOT NULL UNIQUE,
  note         TEXT    NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  actor        TEXT,
  dissolved_at INTEGER
);
ALTER TABLE pieces ADD COLUMN bunch_id INTEGER REFERENCES bunches(id);
CREATE INDEX pieces_bunch_idx ON pieces(bunch_id);
