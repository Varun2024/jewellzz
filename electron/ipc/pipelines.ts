import type { IpcMain } from 'electron';
import { z } from 'zod';
import { getDb } from '../db';
import {
  createApproval, returnApproval, listApprovals,
  createRepair, updateRepairStatus, deliverRepair,
  createOrder, updateOrder, listOrders, addOrderPhoto, removeOrderPhoto, receiveOrderAdvance, updateOrderStatus,
} from '../pipelines';
import {
  CH,
  ApprovalInput, ApprovalReturn,
  RepairInput, RepairDeliver, RepairStatusUpdate,
  OrderInput, OrderAdvance, OrderStatusUpdate,
} from '../../shared/ipc';
import { on } from './_shared';
import { currentActor } from '../auth';
import { dialog } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { photosDir } from '../photos';
import { MAX_ORDER_PHOTOS } from '../../shared/pipelines';

const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

export function register(ipc: IpcMain): void {
  // every mutation below writes its own audit_log row inside its transaction
  // ── approval
  on(ipc, CH.approvalCreate, ApprovalInput, (p) => createApproval(getDb(), p, currentActor()));
  on(ipc, CH.approvalReturn, ApprovalReturn, (p) => returnApproval(getDb(), p, currentActor()));
  on(ipc, CH.approvalsList, z.object({ openOnly: z.boolean().default(true) }).default({}), ({ openOnly }) => listApprovals(getDb(), openOnly));

  // ── repair
  on(ipc, CH.repairCreate, RepairInput, (p) => {
    return createRepair(getDb(), p, currentActor());
  });
  on(ipc, CH.repairStatus, RepairStatusUpdate, (p) => {
    return updateRepairStatus(getDb(), p, currentActor());
  });
  on(ipc, CH.repairDeliver, RepairDeliver, (p) => {
    return deliverRepair(getDb(), p, currentActor());
  });
  on(ipc, CH.repairsList, z.object({ status: z.string().optional() }).default({}), ({ status }) => {
    const db = getDb();
    const where = status ? 'WHERE r.status = ?' : '';
    const args = status ? [status] : [];
    return db.prepare(
      `SELECT r.id, r.slip_no as slipNo, r.ts, r.party_id as partyId, p.name as partyName,
              r.description, r.customer_material_category as customerMaterialCategory,
              r.customer_material_stamp as customerMaterialStamp,
              r.customer_material_weight_ug as customerMaterialWeightUg,
              r.karigar_id as karigarId, k.name as karigarName,
              r.addition_paise as additionPaise, r.labour_paise as labourPaise,
              r.total_paise as totalPaise, r.balance_paise as balancePaise,
              r.paid_cash_paise as paidCashPaise, r.paid_bank_paise as paidBankPaise,
              r.promised_date as promisedDate, r.status, r.delivered_at as deliveredAt, r.notes
       FROM repairs r
       JOIN parties p ON p.id = r.party_id
       LEFT JOIN karigars k ON k.id = r.karigar_id
       ${where}
       ORDER BY r.ts DESC LIMIT 200`,
    ).all(...args);
  });

  // ── order
  on(ipc, CH.orderCreate, OrderInput, (p) => {
    return createOrder(getDb(), p, currentActor());
  });
  on(ipc, CH.orderAdvance, OrderAdvance, (p) => {
    return receiveOrderAdvance(getDb(), p, currentActor());
  });
  on(ipc, CH.orderStatus, OrderStatusUpdate, (p) => {
    return updateOrderStatus(getDb(), p, currentActor());
  });
  on(ipc, CH.ordersList, null, () => listOrders(getDb()));
  on(ipc, CH.orderUpdate, OrderInput.extend({ id: z.number().int().positive() }), ({ id, ...rest }) => updateOrder(getDb(), id, rest, currentActor()));

  // Reference pictures. The file picker copies each chosen image into the photos folder under a
  // new name and returns those names; they are linked to an order when it is saved (or straight
  // away with orderId). ponytail: a picture picked for an order that is then never saved stays in
  // the folder unlinked — sweep them if the folder ever grows.
  on(ipc, CH.orderPhotosPick, z.object({ orderId: z.number().int().positive().optional() }).default({}), async ({ orderId }) => {
    const res = await dialog.showOpenDialog({
      title: 'Choose reference pictures', properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
    });
    if (res.canceled) return { files: [] as string[] };
    const files: string[] = [];
    for (const src of res.filePaths.slice(0, MAX_ORDER_PHOTOS)) {
      if (fs.statSync(src).size > MAX_PHOTO_BYTES) throw new Error(`${path.basename(src)} is larger than 8 MB`);
      const name = `order-${randomUUID()}${path.extname(src).toLowerCase() || '.jpg'}`;
      fs.copyFileSync(src, path.join(photosDir(), name));
      files.push(name);
    }
    if (orderId !== undefined) {
      const db = getDb();
      db.transaction(() => { for (const f of files) addOrderPhoto(db, orderId, f); })();
    }
    return { files };
  });
  on(ipc, CH.orderPhotoDelete, z.object({ id: z.number().int().positive() }), ({ id }) => {
    const file = removeOrderPhoto(getDb(), id);
    if (file) { try { fs.unlinkSync(path.join(photosDir(), path.basename(file))); } catch { /* already gone */ } }
    return { ok: file !== null };
  });

}
