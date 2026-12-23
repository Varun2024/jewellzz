import type { IpcMain } from 'electron';
import { z } from 'zod';
import { getDb } from '../db';
import { currentActor } from '../auth';
import { postPurchaseBill, convertLot, reverseConvert, pieceByTag, moveStatus, auditRun, auditReconcile, auditConfirmMissing, auditUndoMissing, stockBalance } from '../inventory';
import { CH } from '../../shared/ipc';
import { PurchaseBillInput, ConvertInput, type OpenLot, type Piece, MoveStatusInput, AuditInput, AuditReconcileInput, AuditConfirmInput } from '../../shared/inventory';
import { camelize } from '../mappers';
import { on } from './_shared';

export function register(ipc: IpcMain): void {
  on(ipc, CH.lotsList, null, () =>
    getDb().prepare(
      `SELECT l.id, l.item_id, l.stamp, l.remaining_wt_ug, l.received_wt_ug, l.purchase_date,
              i.name AS item_name, i.sku AS item_sku
       FROM stock_lots l JOIN items i ON i.id = l.item_id
       WHERE l.remaining_wt_ug > 0 ORDER BY l.id DESC`,
    ).all().map((r) => camelize<OpenLot>(r)),
  );
  // Read-only: all pieces of one design (any status), newest first.
  on(ipc, CH.piecesList, z.object({ itemId: z.number().int().positive() }), (p) =>
    getDb().prepare('SELECT * FROM pieces WHERE item_id = ? AND active = 1 ORDER BY id DESC LIMIT 1000')
      .all(p.itemId).map((r) => camelize<Piece>(r)),
  );
  // The "missing" bucket: every piece an audit marked missing, newest first, so one found later can be returned.
  on(ipc, CH.piecesMissing, null, () =>
    getDb().prepare(
      `SELECT p.*, i.name AS item_name FROM pieces p JOIN items i ON i.id = p.item_id
        WHERE p.status = 'missing' ORDER BY p.updated_at DESC, p.id DESC LIMIT 1000`,
    ).all().map((r) => camelize<Piece & { itemName: string }>(r)),
  );
  on(ipc, CH.billsCreate, PurchaseBillInput, (p) => postPurchaseBill(getDb(), p, currentActor()));
  on(ipc, CH.convertLot, ConvertInput, (p) => convertLot(getDb(), p, currentActor()));
  on(ipc, CH.reverseConvert, z.object({ pieceId: z.number().int().positive() }), (p) => reverseConvert(getDb(), p.pieceId, currentActor()));
  on(ipc, CH.pieceByTag, z.object({ tagCode: z.string().min(1).max(60) }), (p) => pieceByTag(getDb(), p.tagCode));
  on(ipc, CH.moveStatus, MoveStatusInput, (p) => moveStatus(getDb(), p, currentActor()));
  on(ipc, CH.auditRun, AuditInput, (p) => auditRun(getDb(), p));
  on(ipc, CH.auditReconcile, AuditReconcileInput, (p) => auditReconcile(getDb(), p));
  on(ipc, CH.auditConfirm, AuditConfirmInput, (p) => auditConfirmMissing(getDb(), p.pieceIds, currentActor()));
  on(ipc, CH.auditUndo, AuditConfirmInput, (p) => auditUndoMissing(getDb(), p.pieceIds, currentActor()));
  on(ipc, CH.stockBalance, z.object({ itemId: z.number().int().positive() }), (p) => stockBalance(getDb(), p.itemId));
}
