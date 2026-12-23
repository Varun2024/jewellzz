import type { IpcMain } from 'electron';
import { z } from 'zod';
import { getDb } from '../db';
import { currentActor } from '../auth';
import { CH, ItemInput, StockAdjustInput, type Item } from '../../shared/ipc';
import { camelize } from '../mappers';
import { ON_HAND_SQL } from '../inventory';
import { on, audit } from './_shared';
import fs from 'node:fs';
import path from 'node:path';
import { photosDir } from '../photos';

// Everything that records a design in the books. A design named in any of these is history and stays.
const ITEM_HISTORY: ReadonlyArray<[table: string, what: string]> = [
  ['stock_lots', 'received stock'], ['pieces', 'tagged pieces'], ['stock_ledger', 'stock movements'],
  ['sale_items', 'sale bills'], ['purchase_items', 'purchase bills'], ['stock_adjustments', 'stock adjustments'],
  ['approval_items', 'approval slips'], ['karigar_receipt_items', 'karigar receipts'],
];

export function register(ipc: IpcMain): void {
  on(ipc, CH.itemsList, null, () =>
    getDb().prepare(`SELECT i.*, ${ON_HAND_SQL},
         (SELECT filename FROM item_photos WHERE item_id = i.id ORDER BY position, id LIMIT 1) AS primaryPhoto
       FROM items i ORDER BY i.name`).all().map((r) => camelize<Item>(r)),
  );

  on(ipc, CH.itemsCreate, ItemInput, (p) => {
    const row = getDb()
      .prepare(
        `INSERT INTO items (sku, name, category, unit, stamp, hsn, gst_bp,
                            labour_mode, labour_value, wastage_mode, wastage_value,
                            labour_purchase_value, labour_sale_value,
                            wastage_purchase_value, wastage_sale_value,
                            stock_qty, stock_wt_ug)
         VALUES (@sku, @name, @category, @unit, @stamp, @hsn, @gstBp,
                 @labourMode, @labourValue, @wastageMode, @wastageValue,
                 @labourPurchaseValue, @labourSaleValue,
                 @wastagePurchaseValue, @wastageSaleValue,
                 @stockQty, @stockWtUg)
         RETURNING *`,
      )
      .get({ ...p, stamp: p.stamp ?? null });
    const out = camelize<Item>(row);
    audit('item', out.id, 'insert', null, out);
    return out;
  });

  on(
    ipc,
    CH.itemsUpdate,
    ItemInput.innerType().extend({ id: z.number().int() }),
    (p) => {
      const db = getDb();
      const before = db.prepare('SELECT * FROM items WHERE id = ?').get(p.id);
      if (!before) throw new Error(`item ${p.id} not found`);
      const row = db
        .prepare(
          `UPDATE items SET
             sku=@sku, name=@name, category=@category, unit=@unit, stamp=@stamp, hsn=@hsn,
             gst_bp=@gstBp,
             labour_mode=@labourMode, labour_value=@labourValue,
             wastage_mode=@wastageMode, wastage_value=@wastageValue,
             labour_purchase_value=@labourPurchaseValue, labour_sale_value=@labourSaleValue,
             wastage_purchase_value=@wastagePurchaseValue, wastage_sale_value=@wastageSaleValue,
             updated_at=unixepoch()
           WHERE id=@id RETURNING *`,
        )
        .get({ ...p, stamp: p.stamp ?? null });
      audit('item', p.id, 'update', before, row);
      return camelize<Item>(row);
    },
  );

  // Delete a design everywhere: its photos (rows and files), collection links and search entry go with it.
  // Refused when the design appears in stock or on any bill, since deleting it would break those records.
  on(ipc, CH.itemsDelete, z.object({ id: z.number().int() }), ({ id }) => {
    const db = getDb();
    const before = db.prepare('SELECT * FROM items WHERE id = ?').get(id) as { name: string } | undefined;
    if (!before) return { ok: false };
    const used = ITEM_HISTORY.filter(([table]) => db.prepare(`SELECT 1 FROM ${table} WHERE item_id = ? LIMIT 1`).get(id)).map(([, what]) => what);
    if (used.length > 0) {
      throw new Error(`"${before.name}" cannot be deleted: it is used in ${used.join(', ')}. Its history has to stay in the books.`);
    }
    const files = (db.prepare('SELECT filename FROM item_photos WHERE item_id = ?').all(id) as { filename: string }[]).map((r) => r.filename);
    db.transaction(() => {
      db.prepare('DELETE FROM items WHERE id = ?').run(id); // photos + collection links cascade
      audit('item', id, 'delete', before, null);
    })();
    // files only after the row is gone for good; a leftover file is harmless, a missing one is not
    for (const f of files) { try { fs.unlinkSync(path.join(photosDir(), path.basename(f))); } catch { /* already gone */ } }
    return { ok: true };
  });

  on(ipc, CH.stockAdjust, StockAdjustInput, (p) => {
    const db = getDb();
    return db.transaction(() => {
      const before = db.prepare('SELECT * FROM items WHERE id = ?').get(p.itemId);
      if (!before) throw new Error(`item ${p.itemId} not found`);
      db.prepare(
        `INSERT INTO stock_adjustments (item_id, delta_qty, delta_wt_ug, reason, actor)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(p.itemId, p.deltaQty, p.deltaWtUg, p.reason, currentActor());
      db.prepare(
        `UPDATE items SET stock_qty = stock_qty + ?, stock_wt_ug = stock_wt_ug + ?, updated_at = unixepoch()
         WHERE id = ?`,
      ).run(p.deltaQty, p.deltaWtUg, p.itemId);
      const after = db.prepare('SELECT * FROM items WHERE id = ?').get(p.itemId);
      audit('item', p.itemId, 'stock_adjust', before, after);
      return camelize<Item>(after);
    })();
  });

  on(ipc, CH.stockAdjustments, z.object({ itemId: z.number().int() }), ({ itemId }) => {
    return getDb()
      .prepare(
        `SELECT id, ts, delta_qty as deltaQty, delta_wt_ug as deltaWtUg, reason, actor
         FROM stock_adjustments WHERE item_id = ? ORDER BY ts DESC LIMIT 100`,
      )
      .all(itemId);
  });
}
