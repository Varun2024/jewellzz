-- Weights move from milligrams to micrograms (x1000) and *_mg columns become *_ug.
-- Applied exactly once by the migrator (_migrations table), so the x1000 cannot double-convert.
-- On a fresh DB every table is empty here and the seed writes no weights, so this is a no-op plus renames.

UPDATE parties              SET opening_metal_mg = opening_metal_mg * 1000;
UPDATE items                SET stock_wt_mg = stock_wt_mg * 1000;
UPDATE stock_adjustments    SET delta_wt_mg = delta_wt_mg * 1000;
UPDATE sale_items           SET weight_mg = weight_mg * 1000;
UPDATE sale_payments        SET metal_weight_mg = metal_weight_mg * 1000 WHERE metal_weight_mg IS NOT NULL;
UPDATE purchase_items       SET weight_mg = weight_mg * 1000;
UPDATE metal_ledger         SET debit_mg = debit_mg * 1000, credit_mg = credit_mg * 1000;
-- party_ledger / karigar_ledger share debit/credit between cash (paise) and metal rows: convert metal only.
UPDATE party_ledger         SET debit = debit * 1000, credit = credit * 1000 WHERE kind = 'metal';
UPDATE karigar_ledger       SET debit = debit * 1000, credit = credit * 1000 WHERE kind = 'metal';
UPDATE karigar_issue_items  SET weight_mg = weight_mg * 1000;
UPDATE karigar_receipt_items SET weight_mg = weight_mg * 1000, wastage_mg = wastage_mg * 1000;
UPDATE approval_items       SET weight_mg = weight_mg * 1000;
UPDATE repairs              SET customer_material_weight_mg = customer_material_weight_mg * 1000;
UPDATE refining_lots        SET sent_weight_mg = sent_weight_mg * 1000,
                                received_weight_mg = received_weight_mg * 1000,
                                loss_mg = loss_mg * 1000;

ALTER TABLE parties               RENAME COLUMN opening_metal_mg TO opening_metal_ug;
ALTER TABLE items                 RENAME COLUMN stock_wt_mg TO stock_wt_ug;
ALTER TABLE stock_adjustments     RENAME COLUMN delta_wt_mg TO delta_wt_ug;
ALTER TABLE sale_items            RENAME COLUMN weight_mg TO weight_ug;
ALTER TABLE sale_payments         RENAME COLUMN metal_weight_mg TO metal_weight_ug;
ALTER TABLE purchase_items        RENAME COLUMN weight_mg TO weight_ug;
ALTER TABLE metal_ledger          RENAME COLUMN debit_mg TO debit_ug;
ALTER TABLE metal_ledger          RENAME COLUMN credit_mg TO credit_ug;
ALTER TABLE karigar_issue_items   RENAME COLUMN weight_mg TO weight_ug;
ALTER TABLE karigar_receipt_items RENAME COLUMN weight_mg TO weight_ug;
ALTER TABLE karigar_receipt_items RENAME COLUMN wastage_mg TO wastage_ug;
ALTER TABLE approval_items        RENAME COLUMN weight_mg TO weight_ug;
ALTER TABLE repairs               RENAME COLUMN customer_material_weight_mg TO customer_material_weight_ug;
ALTER TABLE refining_lots         RENAME COLUMN sent_weight_mg TO sent_weight_ug;
ALTER TABLE refining_lots         RENAME COLUMN received_weight_mg TO received_weight_ug;
ALTER TABLE refining_lots         RENAME COLUMN loss_mg TO loss_ug;
