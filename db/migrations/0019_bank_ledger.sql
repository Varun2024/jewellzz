-- Bank / UPI money gets its own append-only ledger, the twin of cash_ledger.
-- debit_paise = money into the shop's bank, credit_paise = money out. Reversal = contra row.
CREATE TABLE bank_ledger (
  id            INTEGER PRIMARY KEY,
  ts            INTEGER NOT NULL DEFAULT (unixepoch()),
  ref_type      TEXT    NOT NULL,
  ref_id        INTEGER,
  party_id      INTEGER,
  debit_paise   INTEGER NOT NULL DEFAULT 0,
  credit_paise  INTEGER NOT NULL DEFAULT 0,
  note          TEXT    NOT NULL DEFAULT '',
  reverses_id   INTEGER REFERENCES bank_ledger(id)
);
CREATE INDEX bank_ts_idx ON bank_ledger(ts);
CREATE INDEX bank_party_idx ON bank_ledger(party_id);

-- Backfill what the books already know went through the bank.
INSERT INTO bank_ledger (ts, ref_type, ref_id, party_id, debit_paise, note)
  SELECT ts, 'sale', id, party_id, paid_bank_paise, 'bank for ' || bill_no FROM sales WHERE paid_bank_paise > 0;
INSERT INTO bank_ledger (ts, ref_type, ref_id, party_id, credit_paise, note, reverses_id)
  SELECT s.cancelled_at, 'sale-cancel', s.id, s.party_id, s.paid_bank_paise, 'cancel ' || s.bill_no, b.id
    FROM sales s JOIN bank_ledger b ON b.ref_type = 'sale' AND b.ref_id = s.id
   WHERE s.cancelled_at IS NOT NULL;
INSERT INTO bank_ledger (ts, ref_type, ref_id, party_id, credit_paise, note)
  SELECT ts, 'sale-return', id, party_id, refund_paise, 'return ' || return_no FROM sale_returns
   WHERE refund_method = 'bank' AND refund_paise > 0;
INSERT INTO bank_ledger (ts, ref_type, ref_id, party_id, credit_paise, note)
  SELECT ts, 'purchase', id, party_id, paid_bank_paise, 'bank to supplier' FROM purchases WHERE paid_bank_paise > 0;
