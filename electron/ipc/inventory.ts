import type { IpcMain } from 'electron';
import { z } from 'zod';
import { getDb } from '../db';
import { currentActor } from '../auth';
import { postPurchaseBill, convertLot, reverseConvert, pieceByTag, moveStatus, auditRun, auditReconcile, auditConfirmMissing, auditUndoMissing, stockBalance } from '../inventory';
import { CH } from '../../shared/ipc';
import { PurchaseBillInput, ConvertInput, type OpenLot, type Piece, MoveStatusInput, AuditInput, AuditReconcileInput, AuditConfirmInput } from '../../shared/inventory';
import { camelize } from '../mappers';
import { listOldMetal, takeOutOldMetal } from '../oldmetal';
import { OldMetalOutInput } from '../../shared/oldmetal';
import { createBunch, dissolveBunch, bunchByTag, listBunches, expandBunchTags } from '../bunch';
import { BunchCreateInput } from '../../shared/bunch';
import { acceptLotCount, damageLot, restoreLotAdjustment, listLotAdjustments } from '../lotadjust';
import { LotCountInput, LotDamageInput, LotRestoreInput, LotAdjustListInput } from '../../shared/lotadjust';
import { on } from './_shared';

export function register(ipc: IpcMain): void {
  on(ipc, CH.oldMetalList, z.object({ status: z.enum(['in_stock', 'out']) }), ({ status }) => listOldMetal(getDb(), status));
  on(ipc, CH.oldMetalOut, OldMetalOutInput, (p) => takeOutOldMetal(getDb(), p, currentActor()));
  on(ipc, CH.lotsList, null, () =>
    getDb().prepare(
      `SELECT l.id, l.item_id, l.stamp, l.remaining_wt_ug, l.received_wt_ug, l.purchase_date,
              i.name AS item_name, i.sku AS item_sku, i.category AS category,
              COALESCE(pa.name, k.name || ' (karigar)') AS supplier_name, COALESCE(b.bill_no, kr.slip_no) AS bill_no
       FROM stock_lots l JOIN items i ON i.id = l.item_id
       LEFT JOIN purchase_bills b ON b.id = l.purchase_bill_id
       LEFT JOIN parties pa ON pa.id = b.party_id
       LEFT JOIN karigar_receipts kr ON kr.id = l.karigar_receipt_id
       LEFT JOIN karigars k ON k.id = kr.karigar_id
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
  on(ipc, CH.piecesDamaged, null, () =>
    getDb().prepare(
      `SELECT p.*, i.name AS item_name, i.category AS category FROM pieces p JOIN items i ON i.id = p.item_id
        WHERE p.status = 'damaged' ORDER BY p.updated_at DESC, p.id DESC LIMIT 1000`,
    ).all().map((r) => camelize<Piece & { itemName: string; category: string }>(r)),
  );
  on(ipc, CH.bunchCreate, BunchCreateInput, (p) => createBunch(getDb(), p, currentActor()));
  on(ipc, CH.bunchOpen, z.object({ id: z.number().int().positive() }), (p) => dissolveBunch(getDb(), p.id, currentActor()));
  on(ipc, CH.bunchByTag, z.object({ tagCode: z.string().min(1).max(60) }), (p) => bunchByTag(getDb(), p.tagCode));
  on(ipc, CH.bunchList, null, () => listBunches(getDb()));
  on(ipc, CH.lotCountAccept, LotCountInput, (p) => acceptLotCount(getDb(), p, currentActor()));
  on(ipc, CH.lotDamage, LotDamageInput, (p) => damageLot(getDb(), p, currentActor()));
  on(ipc, CH.lotAdjustRestore, LotRestoreInput, (p) => restoreLotAdjustment(getDb(), p.id, currentActor()));
  on(ipc, CH.lotAdjustList, LotAdjustListInput, (p) => listLotAdjustments(getDb(), p.kind, p.openOnly));
  on(ipc, CH.billsCreate, PurchaseBillInput, (p) => postPurchaseBill(getDb(), p, currentActor()));
  on(ipc, CH.convertLot, ConvertInput, (p) => convertLot(getDb(), p, currentActor()));
  on(ipc, CH.reverseConvert, z.object({ pieceId: z.number().int().positive() }), (p) => reverseConvert(getDb(), p.pieceId, currentActor()));
  on(ipc, CH.pieceByTag, z.object({ tagCode: z.string().min(1).max(60) }), (p) => pieceByTag(getDb(), p.tagCode));
  on(ipc, CH.moveStatus, MoveStatusInput, (p) => moveStatus(getDb(), p, currentActor()));
  on(ipc, CH.auditRun, AuditInput, (p) => auditRun(getDb(), p));
  // a scanned bunch tag stands for every piece it holds
  on(ipc, CH.auditReconcile, AuditReconcileInput, (p) => auditReconcile(getDb(), { ...p, seenTagCodes: expandBunchTags(getDb(), p.seenTagCodes) }));
  on(ipc, CH.auditConfirm, AuditConfirmInput, (p) => auditConfirmMissing(getDb(), p.pieceIds, currentActor()));
  on(ipc, CH.auditUndo, AuditConfirmInput, (p) => auditUndoMissing(getDb(), p.pieceIds, currentActor()));
  on(ipc, CH.stockBalance, z.object({ itemId: z.number().int().positive() }), (p) => stockBalance(getDb(), p.itemId));
}
