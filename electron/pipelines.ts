import type Database from 'better-sqlite3';
import {
  ApprovalInput as ApprovalInputSchema, RepairInput as RepairInputSchema, RepairDeliver as RepairDeliverSchema,
  OrderInput as OrderInputSchema, OrderAdvance as OrderAdvanceSchema,
  type ApprovalInput, type ApprovalReturn, type ApprovalRow, type ApprovalPiece,
  type RepairInput, type RepairDeliver, type RepairStatusUpdate,
  type OrderInput, type OrderAdvance, type OrderStatusUpdate, type OrderRow, MAX_ORDER_PHOTOS,
} from '../shared/pipelines';

const AUDIT = `INSERT INTO audit_log (actor, entity, entity_id, action, before, after) VALUES (?, ?, ?, ?, NULL, ?)`;

// Jobs: approvals, repairs and customer orders. Every state change is one transaction with an
// audit_log row. Money moves through the cash and bank ledgers; approvals move tagged pieces.

function nextSlipNo(db: Database.Database, prefix: string, key: string): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  const n = row ? parseInt(row.value, 10) : 1;
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(key, String(n + 1));
  return `${prefix}${String(n).padStart(4, '0')}`;
}

// ── APPROVAL ────────────────────────────────────────────────────────────
// Tagged pieces go out for a customer to see. A piece on approval is still the shop's stock, so no
// stock ledger row is written: pieces.approval_id marks it off the shelf. It comes back with
// returnApproval, or is billed on the Sale screen (closeApprovalOnSale, called from postSale).
export function createApproval(db: Database.Database, input: ApprovalInput, actor = 'system'): { id: number; slipNo: string } {
  const p = ApprovalInputSchema.parse(input);
  return db.transaction(() => {
    const party = db.prepare('SELECT name FROM parties WHERE id = ?').get(p.partyId) as { name: string } | undefined;
    if (!party) throw new Error(`party ${p.partyId} not found`);
    if (new Set(p.pieceIds).size !== p.pieceIds.length) throw new Error('a piece is listed twice');
    const slipNo = nextSlipNo(db, 'AP-', 'approval_next_no');
    const id = Number(db.prepare('INSERT INTO approvals (slip_no, party_id, promised_return_date, notes) VALUES (?, ?, ?, ?)')
      .run(slipNo, p.partyId, p.promisedReturnDate, p.notes).lastInsertRowid);
    const get = db.prepare(
      `SELECT pc.id, pc.item_id, pc.tag_code, pc.stamp, pc.qty, pc.gross_wt_ug, pc.status, pc.active, pc.approval_id, i.category
         FROM pieces pc JOIN items i ON i.id = pc.item_id WHERE pc.id = ?`);
    for (const pid of p.pieceIds) {
      const pc = get.get(pid) as { id: number; item_id: number; tag_code: string; stamp: string | null; qty: number; gross_wt_ug: number;
        status: string; active: number; approval_id: number | null; category: string } | undefined;
      if (!pc) throw new Error(`piece ${pid} not found`);
      if (pc.status !== 'in_stock' || pc.active !== 1) throw new Error(`piece ${pc.tag_code} is not in stock`);
      if (pc.approval_id !== null) throw new Error(`piece ${pc.tag_code} is already out on approval`);
      db.prepare('UPDATE pieces SET approval_id = ?, updated_at = unixepoch() WHERE id = ?').run(id, pc.id);
      db.prepare('INSERT INTO approval_items (approval_id, item_id, category, stamp, qty, weight_ug, note, piece_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, pc.item_id, pc.category, pc.stamp, pc.qty, pc.gross_wt_ug, pc.tag_code, pc.id);
    }
    db.prepare(AUDIT).run(actor, 'approval', id, 'out', JSON.stringify({ slipNo, customer: party.name, pieces: p.pieceIds.length }));
    return { id, slipNo };
  })();
}

/** Close the slip once nothing is out any more: 'sold' if any piece was billed, else 'returned'. */
function settleApproval(db: Database.Database, approvalId: number): string {
  const c = db.prepare(
    `SELECT SUM(returned_at IS NULL AND sold_sale_id IS NULL) AS out, SUM(sold_sale_id IS NOT NULL) AS sold
       FROM approval_items WHERE approval_id = ? AND piece_id IS NOT NULL`).get(approvalId) as { out: number | null; sold: number | null };
  if ((c.out ?? 0) > 0) return 'open';
  const status = (c.sold ?? 0) > 0 ? 'sold' : 'returned';
  db.prepare(`UPDATE approvals SET status = ?, resolved_at = unixepoch() WHERE id = ? AND status = 'open'`).run(status, approvalId);
  return status;
}

export function returnApproval(db: Database.Database, p: ApprovalReturn, actor = 'system'): { id: number; status: string } {
  return db.transaction(() => {
    const app = db.prepare('SELECT slip_no, status FROM approvals WHERE id = ?').get(p.id) as { slip_no: string; status: string } | undefined;
    if (!app) throw new Error(`approval ${p.id} not found`);
    for (const pid of p.pieceIds) {
      const r = db.prepare('UPDATE approval_items SET returned_at = unixepoch() WHERE approval_id = ? AND piece_id = ? AND returned_at IS NULL AND sold_sale_id IS NULL').run(p.id, pid);
      if (r.changes !== 1) throw new Error(`a piece is not out on approval ${app.slip_no}`);
      db.prepare('UPDATE pieces SET approval_id = NULL, updated_at = unixepoch() WHERE id = ? AND approval_id = ?').run(pid, p.id);
    }
    const status = settleApproval(db, p.id);
    db.prepare(AUDIT).run(actor, 'approval', p.id, 'returned', JSON.stringify({ slipNo: app.slip_no, pieces: p.pieceIds.length, status }));
    return { id: p.id, status };
  })();
}

/** Called inside postSale when a piece is billed: if it was out on approval, the slip records the sale. */
export function closeApprovalOnSale(db: Database.Database, pieceId: number, saleId: number): void {
  const pc = db.prepare('SELECT approval_id FROM pieces WHERE id = ?').get(pieceId) as { approval_id: number | null } | undefined;
  if (!pc || pc.approval_id === null) return;
  db.prepare('UPDATE approval_items SET sold_sale_id = ? WHERE approval_id = ? AND piece_id = ? AND returned_at IS NULL AND sold_sale_id IS NULL').run(saleId, pc.approval_id, pieceId);
  db.prepare('UPDATE pieces SET approval_id = NULL WHERE id = ?').run(pieceId);
  const status = settleApproval(db, pc.approval_id);
  if (status === 'sold') db.prepare('UPDATE approvals SET resolved_sale_id = ? WHERE id = ?').run(saleId, pc.approval_id);
}

export function listApprovals(db: Database.Database, openOnly: boolean): ApprovalRow[] {
  const rows = db.prepare(
    `SELECT a.id, a.slip_no AS slipNo, a.ts, a.party_id AS partyId, p.name AS partyName, a.promised_return_date AS promisedReturnDate, a.status, a.notes
       FROM approvals a JOIN parties p ON p.id = a.party_id ${openOnly ? "WHERE a.status = 'open'" : ''} ORDER BY a.id DESC LIMIT 200`).all() as Omit<ApprovalRow, 'pieces'>[];
  const pieces = db.prepare(
    `SELECT ai.piece_id AS pieceId, pc.tag_code AS tagCode, i.name AS itemName, pc.stamp, pc.gross_wt_ug AS grossWtUg,
            CASE WHEN ai.sold_sale_id IS NOT NULL THEN 'sold' WHEN ai.returned_at IS NOT NULL THEN 'returned' ELSE 'out' END AS state
       FROM approval_items ai JOIN pieces pc ON pc.id = ai.piece_id JOIN items i ON i.id = pc.item_id WHERE ai.approval_id = ? ORDER BY ai.id`);
  return rows.map((r) => ({ ...r, pieces: pieces.all(r.id) as ApprovalPiece[] }));
}

// ── REPAIR ──────────────────────────────────────────────────────────────
export function createRepair(db: Database.Database, input: RepairInput, actor = 'system'): { id: number; slipNo: string } {
  const p = RepairInputSchema.parse(input);
  return db.transaction(() => {
    const party = db.prepare('SELECT id FROM parties WHERE id = ?').get(p.partyId);
    if (!party) throw new Error(`party ${p.partyId} not found`);
    const slipNo = nextSlipNo(db, 'RP-', 'repair_next_no');
    const ts = Math.floor(Date.now() / 1000);
    const total = p.additionPaise + p.labourPaise;
    const row = db.prepare(
      `INSERT INTO repairs (slip_no, ts, party_id, description,
                            customer_material_category, customer_material_stamp, customer_material_weight_ug,
                            karigar_id, addition_paise, labour_paise, total_paise, balance_paise,
                            promised_date, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    ).get(
      slipNo, ts, p.partyId, p.description,
      p.customerMaterialCategory ?? null, p.customerMaterialStamp ?? null, p.customerMaterialWeightUg,
      p.karigarId ?? null, p.additionPaise, p.labourPaise, total, total,
      p.promisedDate, p.notes,
    ) as { id: number };
    db.prepare(AUDIT).run(actor, 'repair', row.id, 'received', JSON.stringify({ slipNo, description: p.description, totalPaise: total }));
    return { id: row.id, slipNo };
  })();
}

export function updateRepairStatus(db: Database.Database, p: RepairStatusUpdate, actor = 'system'): { id: number; status: string } {
  const cur = db.prepare('SELECT status, slip_no FROM repairs WHERE id = ?').get(p.id) as any;
  if (!cur) throw new Error(`repair ${p.id} not found`);
  if (cur.status === 'delivered' || cur.status === 'cancelled') {
    throw new Error(`repair ${cur.slip_no} is ${cur.status}, no further changes`);
  }
  db.transaction(() => {
    db.prepare('UPDATE repairs SET status = ? WHERE id = ?').run(p.status, p.id);
    db.prepare(AUDIT).run(actor, 'repair', p.id, 'status', JSON.stringify({ slipNo: cur.slip_no, from: cur.status, to: p.status }));
  })();
  return { id: p.id, status: p.status };
}

export function deliverRepair(db: Database.Database, input: RepairDeliver, actor = 'system'): { id: number; balancePaise: number } {
  const p = RepairDeliverSchema.parse(input);
  return db.transaction(() => {
    const r = db.prepare('SELECT * FROM repairs WHERE id = ?').get(p.id) as any;
    if (!r) throw new Error(`repair ${p.id} not found`);
    if (r.status === 'delivered') throw new Error(`repair ${r.slip_no} already delivered`);
    if (r.status === 'cancelled') throw new Error(`repair ${r.slip_no} cancelled`);

    const ts = Math.floor(Date.now() / 1000);
    const balance = r.total_paise - p.paidCashPaise - p.paidBankPaise;

    db.prepare(
      `UPDATE repairs SET status = 'delivered', delivered_at = ?,
                          paid_cash_paise = ?, paid_bank_paise = ?, balance_paise = ?
       WHERE id = ?`,
    ).run(ts, p.paidCashPaise, p.paidBankPaise, balance, p.id);

    if (p.paidCashPaise > 0) {
      db.prepare(
        `INSERT INTO cash_ledger (ts, ref_type, ref_id, party_id, debit_paise, credit_paise, note)
         VALUES (?, 'repair', ?, ?, ?, 0, ?)`,
      ).run(ts, r.id, r.party_id, p.paidCashPaise, `repair ${r.slip_no}`);
    }

    if (p.paidBankPaise > 0) {
      db.prepare(`INSERT INTO bank_ledger (ts, ref_type, ref_id, party_id, debit_paise, credit_paise, note) VALUES (?, 'repair', ?, ?, ?, 0, ?)`)
        .run(ts, r.id, r.party_id, p.paidBankPaise, `repair ${r.slip_no}`);
    }

    // party owes remaining balance
    if (balance !== 0) {
      db.prepare(
        `INSERT INTO party_ledger (ts, party_id, ref_type, ref_id, kind, debit, credit, note)
         VALUES (?, ?, 'repair', ?, 'cash', ?, ?, ?)`,
      ).run(
        ts, r.party_id, r.id,
        balance > 0 ? balance : 0,
        balance < 0 ? -balance : 0,
        `repair ${r.slip_no}`,
      );
    }

    db.prepare(AUDIT).run(actor, 'repair', p.id, 'delivered', JSON.stringify({ slipNo: r.slip_no, cashPaise: p.paidCashPaise, bankPaise: p.paidBankPaise, balancePaise: balance }));
    return { id: p.id, balancePaise: balance };
  })();
}

// ── ORDER ──────────────────────────────────────────────────────────────
const ORDER_COLS = ['party_id', 'title', 'spec', 'metal_category', 'metal_stamp', 'target_wt_ug', 'metal_source', 'stones', 'stone_wt_ug',
  'stone_source', 'size', 'estimated_paise', 'karigar_id', 'promised_date', 'notes'] as const;
type OrderParsed = ReturnType<typeof OrderInputSchema.parse>;
const orderValues = (p: OrderParsed): unknown[] => [p.partyId, p.title, p.spec, p.metalCategory, p.metalCategory ? p.metalStamp?.trim() || null : null,
  p.targetWtUg, p.metalSource, p.stones.trim(), p.stoneWtUg, p.stoneSource, p.size.trim(), p.estimatedPaise, p.karigarId ?? null, p.promisedDate, p.notes];

export function createOrder(db: Database.Database, input: OrderInput, actor = 'system'): { id: number; slipNo: string } {
  const p = OrderInputSchema.parse(input);
  return db.transaction(() => {
    const party = db.prepare('SELECT id FROM parties WHERE id = ?').get(p.partyId);
    if (!party) throw new Error(`party ${p.partyId} not found`);
    const slipNo = nextSlipNo(db, 'OR-', 'order_next_no');
    const id = Number(db.prepare(`INSERT INTO orders (slip_no, ${ORDER_COLS.join(', ')}) VALUES (?, ${ORDER_COLS.map(() => '?').join(', ')})`)
      .run(slipNo, ...orderValues(p)).lastInsertRowid);
    p.photos.forEach((f, i) => addOrderPhoto(db, id, f, i));
    db.prepare(AUDIT).run(actor, 'order', id, 'booked', JSON.stringify({ slipNo, title: p.title, estimatedPaise: p.estimatedPaise, photos: p.photos.length }));
    return { id, slipNo };
  })();
}

/** Change the details of an order that is still being made. Advances and status are not touched. */
export function updateOrder(db: Database.Database, id: number, input: OrderInput, actor = 'system'): { id: number } {
  const p = OrderInputSchema.parse(input);
  return db.transaction(() => {
    const o = db.prepare('SELECT slip_no, status, party_id FROM orders WHERE id = ?').get(id) as { slip_no: string; status: string; party_id: number } | undefined;
    if (!o) throw new Error(`order ${id} not found`);
    if (o.status === 'delivered' || o.status === 'cancelled') throw new Error(`order ${o.slip_no} is ${o.status}, no further changes`);
    // the customer cannot be swapped once money may have been taken against the order
    if (p.partyId !== o.party_id) throw new Error('the customer of an order cannot be changed');
    db.prepare(`UPDATE orders SET ${ORDER_COLS.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...orderValues(p), id);
    db.prepare(AUDIT).run(actor, 'order', id, 'edited', JSON.stringify({ slipNo: o.slip_no, title: p.title, estimatedPaise: p.estimatedPaise }));
    return { id };
  })();
}

export function addOrderPhoto(db: Database.Database, orderId: number, filename: string, position?: number): void {
  const n = (db.prepare('SELECT COUNT(*) AS n FROM order_photos WHERE order_id = ?').get(orderId) as { n: number }).n;
  if (n >= MAX_ORDER_PHOTOS) throw new Error(`an order keeps up to ${MAX_ORDER_PHOTOS} pictures`);
  db.prepare('INSERT INTO order_photos (order_id, filename, position) VALUES (?, ?, ?)').run(orderId, filename, position ?? n);
}

/** Removes the row and returns the file name, so the caller can delete the file itself. */
export function removeOrderPhoto(db: Database.Database, photoId: number): string | null {
  const row = db.prepare('SELECT filename FROM order_photos WHERE id = ?').get(photoId) as { filename: string } | undefined;
  if (!row) return null;
  db.prepare('DELETE FROM order_photos WHERE id = ?').run(photoId);
  return row.filename;
}

export function listOrders(db: Database.Database): OrderRow[] {
  const rows = db.prepare(
    `SELECT o.id, o.slip_no AS slipNo, o.ts, o.party_id AS partyId, p.name AS partyName, p.phone AS partyPhone,
            o.title, o.spec, o.metal_category AS metalCategory, o.metal_stamp AS metalStamp, o.target_wt_ug AS targetWtUg, o.metal_source AS metalSource,
            o.stones, o.stone_wt_ug AS stoneWtUg, o.stone_source AS stoneSource, o.size,
            o.estimated_paise AS estimatedPaise, o.advance_paise AS advancePaise, o.karigar_id AS karigarId, k.name AS karigarName,
            o.promised_date AS promisedDate, o.status, o.delivered_at AS deliveredAt, o.notes
       FROM orders o JOIN parties p ON p.id = o.party_id LEFT JOIN karigars k ON k.id = o.karigar_id
      ORDER BY o.id DESC LIMIT 300`).all() as Omit<OrderRow, 'photos'>[];
  const photos = db.prepare('SELECT id, filename FROM order_photos WHERE order_id = ? ORDER BY position, id');
  // orders booked before titles existed carry everything in the spec
  return rows.map((r) => ({ ...r, title: r.title || r.spec.split('\n')[0].slice(0, 80), photos: photos.all(r.id) as OrderRow['photos'] }));
}

export function receiveOrderAdvance(db: Database.Database, input: OrderAdvance, actor = 'system'): { id: number; advanceTotalPaise: number } {
  const p = OrderAdvanceSchema.parse(input);
  return db.transaction(() => {
    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(p.id) as any;
    if (!o) throw new Error(`order ${p.id} not found`);
    if (o.status === 'delivered' || o.status === 'cancelled') throw new Error(`order ${o.slip_no} is ${o.status}`);
    const ts = Math.floor(Date.now() / 1000);
    const amount = p.cashPaise + p.bankPaise;
    const newAdvance = o.advance_paise + amount;
    db.prepare('UPDATE orders SET advance_paise = ? WHERE id = ?').run(newAdvance, p.id);
    // the money comes in through the drawer and / or the bank
    for (const [table, paise] of [['cash_ledger', p.cashPaise], ['bank_ledger', p.bankPaise]] as const) {
      if (paise > 0) {
        db.prepare(`INSERT INTO ${table} (ts, ref_type, ref_id, party_id, debit_paise, credit_paise, note) VALUES (?, 'order_advance', ?, ?, ?, 0, ?)`)
          .run(ts, o.id, o.party_id, paise, `advance ${o.slip_no}`);
      }
    }
    // the customer has paid ahead: a credit on their account, set against the bill when the order is sold
    db.prepare(`INSERT INTO party_ledger (ts, party_id, ref_type, ref_id, kind, debit, credit, note) VALUES (?, ?, 'order_advance', ?, 'cash', 0, ?, ?)`)
      .run(ts, o.party_id, o.id, amount, `advance ${o.slip_no}`);
    db.prepare(AUDIT).run(actor, 'order', p.id, 'advance', JSON.stringify({ slipNo: o.slip_no, cashPaise: p.cashPaise, bankPaise: p.bankPaise, advanceTotalPaise: newAdvance }));
    return { id: p.id, advanceTotalPaise: newAdvance };
  })();
}

export function updateOrderStatus(db: Database.Database, p: OrderStatusUpdate, actor = 'system'): { id: number; status: string } {
  const cur = db.prepare('SELECT status, slip_no FROM orders WHERE id = ?').get(p.id) as any;
  if (!cur) throw new Error(`order ${p.id} not found`);
  if (cur.status === 'delivered' || cur.status === 'cancelled') {
    throw new Error(`order ${cur.slip_no} is ${cur.status}, no further changes`);
  }
  const ts = Math.floor(Date.now() / 1000);
  db.transaction(() => {
    if (p.status === 'delivered' || p.status === 'cancelled') {
      db.prepare('UPDATE orders SET status = ?, delivered_at = ? WHERE id = ?').run(p.status, ts, p.id);
    } else {
      db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(p.status, p.id);
    }
    db.prepare(AUDIT).run(actor, 'order', p.id, 'status', JSON.stringify({ slipNo: cur.slip_no, from: cur.status, to: p.status }));
  })();
  return { id: p.id, status: p.status };
}
