-- 0015: day close — one sealed record per shop day: the cash the ledger expected in the drawer
-- against the cash actually counted. A record, not a lock: later entries for that day still post.
CREATE TABLE day_closes (
  id                  INTEGER PRIMARY KEY,
  day                 TEXT    NOT NULL UNIQUE,            -- YYYY-MM-DD, shop-local
  closed_at           INTEGER NOT NULL DEFAULT (unixepoch()),
  closed_by           TEXT    NOT NULL,
  expected_cash_paise INTEGER NOT NULL,
  counted_cash_paise  INTEGER NOT NULL,
  diff_paise          INTEGER NOT NULL,                   -- counted − expected (negative = short)
  note                TEXT    NOT NULL DEFAULT ''
);
