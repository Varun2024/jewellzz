import type Database from 'better-sqlite3';
import { fineWeightUg } from '../shared/purity';
import type { PurchaseBillInput, ConvertInput, MoveStatusInput, AuditInput, AuditReconcileInput, AuditReconcileResult, Piece } from '../shared/inventory';
import { camelize } from './mappers';
import { tagCode } from './tagcode';

// Purchase inflow: one bill -> one untagged bulk lot per line. Single transaction, append-only ledger.
// Lot net (for fine metal) = received - panni (panni is packing/impurity weight, not metal).
export function postPurchaseBill(
  db: Database.Database,
  input: PurchaseBillInput,
  actor = 'system',
): { billId: number; lotIds: number[] } {
  return db.transaction(() => {
    const billId = Number(
      db
        .prepare('INSERT INTO purchase_bills (party_id, bill_no, doc_type, bill_date) VALUES (?, ?, ?, ?)')
        .run(input.partyId, input.billNo, input.docType, input.billDate).lastInsertRowid,
    );
    const getItem = db.prepare('SELECT category FROM items WHERE id = ?');
    const insLot = db.prepare(
      `INSERT INTO stock_lots (item_id, purchase_bill_id, stamp, received_wt_ug, remaining_wt_ug, panni_wt_ug,
                               fine_wt_ug, purchase_date, purchase_bhav_paise, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'available')`,
    );
    const insLedger = db.prepare(
      `INSERT INTO stock_ledger (actor, item_id, lot_id, ref_type, ref_id, delta_wt_ug, delta_qty, note)
       VALUES (?, ?, ?, 'purchase', ?, ?, 0, ?)`,
    );
    const lotIds: number[] = [];
    for (const l of input.lines) {
      const item = getItem.get(l.itemId) as { category: string } | undefined;
      if (!item) throw new Error(`item ${l.itemId} not found`);
      const isMetal = item.category === 'gold' || item.category === 'silver';
      const stamp = l.stamp?.trim() || null;
      if (isMetal && !stamp) throw new Error(`stamp required for ${item.category} lot (item ${l.itemId})`);
      if (!isMetal && stamp) throw new Error(`stamp not allowed for ${item.category} lot (item ${l.itemId})`);
      if (l.panniWtUg >= l.receivedWtUg) throw new Error('panni weight must be less than received weight');
      const fine = isMetal ? fineWeightUg(l.receivedWtUg - l.panniWtUg, item.category, stamp!) : 0;
      if (isMetal && fine === 0) throw new Error(`unknown stamp '${stamp}' for ${item.category}`);
      const lotId = Number(
        insLot.run(l.itemId, billId, stamp, l.receivedWtUg, l.receivedWtUg, l.panniWtUg, fine, l.purchaseDate, l.purchaseBhavPaise)
          .lastInsertRowid,
      );
      insLedger.run(actor, l.itemId, lotId, billId, l.receivedWtUg, `bill ${input.billNo}`);
      lotIds.push(lotId);
    }
    db.prepare(`INSERT INTO audit_log (actor, entity, entity_id, action, before, after) VALUES (?, 'purchase_bill', ?, 'post', NULL, ?)`)
      .run(actor, billId, JSON.stringify({ billNo: input.billNo, lotIds }));
    return { billId, lotIds };
  })();
}

// Convert: carve tagged pieces out of an untagged lot. One txn; append-only ledger.
// Weight conservation: ONE -Σgross row on the lot + a +gross row per piece => Σ delta_wt_ug = 0.
// A pair is one row whose gross is the combined weight of both physical pieces.
// tag seq: per tag-prefix (sku-stamp), MAX existing suffix + 1 (computed in-txn, so
// designs whose SKUs clean to the same prefix never collide); pieces.tag_code UNIQUE is the backstop (collision => rollback).
export function convertLot(db: Database.Database, input: ConvertInput, actor = 'system'): { pieceIds: number[] } {
  return db.transaction(() => {
    const lot = db.prepare('SELECT * FROM stock_lots WHERE id = ?').get(input.lotId) as
      | { id: number; item_id: number; remaining_wt_ug: number; purchase_date: number; purchase_bhav_paise: number }
      | undefined;
    if (!lot) throw new Error(`lot ${input.lotId} not found`);
    const item = db.prepare('SELECT sku, category FROM items WHERE id = ?').get(lot.item_id) as
      | { sku: string; category: string }
      | undefined;
    if (!item) throw new Error(`item ${lot.item_id} not found`);
    const isMetal = item.category === 'gold' || item.category === 'silver';

    // double-spend guard: Σ gross of all drafts must fit in what the lot still holds
    const totalGross = input.pieces.reduce((a, p) => a + p.grossWtUg, 0);
    if (totalGross > lot.remaining_wt_ug) {
      throw new Error(`cannot carve ${totalGross}µg from lot ${lot.id}: only ${lot.remaining_wt_ug}µg remaining`);
    }

    const insPiece = db.prepare(
      `INSERT INTO pieces (item_id, source_lot_id, tag_code, kind, qty, stamp, gross_wt_ug, less_wt_ug, net_wt_ug,
                           panni_wt_ug, fine_wt_ug, labour_mode, labour_purchase_value, labour_sale_value,
                           wastage_mode, wastage_purchase_value, wastage_sale_value, purchase_date, purchase_bhav_paise,
                           stone_wt_ug, stone_rate_paise, stone_sale_rate_paise, stone_shape, stone_colour, stone_clarity,
                           status, active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'in_stock', 1)`,
    );
    const insLedger = db.prepare(
      `INSERT INTO stock_ledger (actor, item_id, lot_id, piece_id, ref_type, ref_id, delta_wt_ug, delta_qty, note)
       VALUES (?, ?, ?, ?, 'convert', ?, ?, ?, ?)`,
    );
    const likePrefix = db.prepare('SELECT tag_code FROM pieces WHERE tag_code LIKE ?');
    const nextSeq = new Map<string, number>();
    const pieceIds: number[] = [];

    for (const p of input.pieces) {
      if (p.itemId !== lot.item_id) throw new Error(`piece item ${p.itemId} does not match lot item ${lot.item_id}`);
      const stamp = p.stamp?.trim() || null;
      if (isMetal && !stamp) throw new Error(`stamp required for ${item.category} piece`);
      if (!isMetal && stamp) throw new Error(`stamp not allowed for ${item.category} piece`);
      const fine = isMetal ? fineWeightUg(p.netWtUg, item.category, stamp!) : 0;
      if (isMetal && fine === 0) throw new Error(`unknown stamp '${stamp}' for ${item.category}`);

      const prefix = tagCode(item.sku, stamp ?? 'NA', 0).slice(0, -4); // 'RG01-22K-'
      let seq = nextSeq.get(prefix);
      if (seq === undefined) {
        const rows = likePrefix.all(`${prefix}%`) as { tag_code: string }[];
        seq = rows.reduce((m, r) => Math.max(m, parseInt(r.tag_code.slice(prefix.length), 10) || 0), 0) + 1;
      }
      nextSeq.set(prefix, seq + 1);
      const code = tagCode(item.sku, stamp ?? 'NA', seq);

      const pieceId = Number(
        insPiece.run(
          lot.item_id, lot.id, code, p.kind, p.qty, stamp, p.grossWtUg, p.lessWtUg, p.netWtUg, p.panniWtUg, fine,
          p.labourMode, p.labourPurchaseValue, p.labourSaleValue, p.wastageMode, p.wastagePurchaseValue,
          p.wastageSaleValue, lot.purchase_date, lot.purchase_bhav_paise,
          p.stoneWtUg ?? 0, p.stoneRatePaise ?? 0, p.stoneSaleRatePaise ?? 0,
          p.stoneShape?.trim() || null, p.stoneColour?.trim() || null, p.stoneClarity?.trim() || null,
        ).lastInsertRowid,
      );
      insLedger.run(actor, lot.item_id, null, pieceId, lot.id, p.grossWtUg, p.qty, `tag ${code}`);
      pieceIds.push(pieceId);
    }

    insLedger.run(actor, lot.item_id, lot.id, null, lot.id, -totalGross, 0, `carved ${pieceIds.length} piece(s)`);
    const left = lot.remaining_wt_ug - totalGross;
    db.prepare(`UPDATE stock_lots SET remaining_wt_ug = ?, status = ? WHERE id = ?`)
      .run(left, left === 0 ? 'exhausted' : 'available', lot.id);
    db.prepare(`INSERT INTO audit_log (actor, entity, entity_id, action, before, after) VALUES (?, 'stock_lot', ?, 'convert', ?, ?)`)
      .run(actor, lot.id, JSON.stringify({ remaining: lot.remaining_wt_ug }), JSON.stringify({ remaining: left, pieceIds }));
    return { pieceIds };
  })();
}

// Reverse conversion: melt a tagged piece back into bulk. One txn; append-only ledger.
// Double-spend guard: only a piece that is status='in_stock' AND active=1 can be reversed. A reversed piece
// keeps status 'in_stock' but is active=0, so the active check is what blocks a second reversal.
// Weight conservation: +gross on the lot row, -gross on the piece row => Σ delta_wt_ug = 0 for the reversal.
// Orphan piece (source_lot_id NULL): a new lot is created holding gross; fine is computed from the piece's
// net_wt_ug (metal content, gross minus stones/less), the same net convertLot fed to fineWeightUg.
export function reverseConvert(db: Database.Database, pieceId: number, actor = 'system'): { lotId: number } {
  return db.transaction(() => {
    const p = db.prepare('SELECT * FROM pieces WHERE id = ?').get(pieceId) as
      | {
          id: number; item_id: number; source_lot_id: number | null; stamp: string | null; gross_wt_ug: number;
          net_wt_ug: number; qty: number; status: string; active: number; tag_code: string;
          purchase_date: number; purchase_bhav_paise: number;
        }
      | undefined;
    if (!p) throw new Error(`piece ${pieceId} not found`);
    if (p.status !== 'in_stock' || p.active !== 1) {
      throw new Error(`piece ${p.tag_code} cannot be reversed (status ${p.status}, active ${p.active})`);
    }

    let lotId: number;
    let before: number | null = null;
    if (p.source_lot_id !== null) {
      const lot = db.prepare('SELECT id, remaining_wt_ug FROM stock_lots WHERE id = ?').get(p.source_lot_id) as
        | { id: number; remaining_wt_ug: number }
        | undefined;
      if (!lot) throw new Error(`source lot ${p.source_lot_id} not found`);
      lotId = lot.id;
      before = lot.remaining_wt_ug;
      db.prepare(`UPDATE stock_lots SET remaining_wt_ug = remaining_wt_ug + ?, status = 'available' WHERE id = ?`)
        .run(p.gross_wt_ug, lotId);
    } else {
      const item = db.prepare('SELECT category FROM items WHERE id = ?').get(p.item_id) as { category: string } | undefined;
      if (!item) throw new Error(`item ${p.item_id} not found`);
      const isMetal = item.category === 'gold' || item.category === 'silver';
      const fine = isMetal ? fineWeightUg(p.net_wt_ug, item.category, p.stamp!) : 0;
      lotId = Number(
        db.prepare(
          `INSERT INTO stock_lots (item_id, stamp, received_wt_ug, remaining_wt_ug, panni_wt_ug, fine_wt_ug,
                                   purchase_date, purchase_bhav_paise, status)
           VALUES (?, ?, ?, ?, 0, ?, ?, ?, 'available')`,
        ).run(p.item_id, p.stamp, p.gross_wt_ug, p.gross_wt_ug, fine, p.purchase_date, p.purchase_bhav_paise).lastInsertRowid,
      );
    }

    db.prepare('UPDATE pieces SET active = 0, updated_at = unixepoch() WHERE id = ?').run(pieceId);

    const insLedger = db.prepare(
      `INSERT INTO stock_ledger (actor, item_id, lot_id, piece_id, ref_type, ref_id, delta_wt_ug, delta_qty, note)
       VALUES (?, ?, ?, ?, 'convert_reverse', ?, ?, ?, ?)`,
    );
    insLedger.run(actor, p.item_id, lotId, null, pieceId, p.gross_wt_ug, 0, `melted ${p.tag_code}`);
    insLedger.run(actor, p.item_id, null, pieceId, pieceId, -p.gross_wt_ug, -p.qty, `melted ${p.tag_code}`);
    db.prepare(`INSERT INTO audit_log (actor, entity, entity_id, action, before, after) VALUES (?, 'piece', ?, 'convert_reverse', ?, ?)`)
      .run(actor, pieceId, JSON.stringify({ active: 1, lotRemaining: before }), JSON.stringify({ active: 0, lotId }));
    return { lotId };
  })();
}

// Scan lookup: piece by its unique tag code (any status/active — caller decides if it is sellable).
export function pieceByTag(db: Database.Database, tagCode: string): Piece | null {
  const row = db.prepare('SELECT * FROM pieces WHERE tag_code = ?').get(tagCode);
  return row ? camelize<Piece>(row) : null;
}

// Physical audit (read-only): in_stock AND active pieces whose tag was not scanned. Sold/repair/damaged/missing
// and inactive (melted) pieces are never expected on the shelf, so they are never reported.
export function auditRun(db: Database.Database, input: AuditInput): { missing: Piece[] } {
  const seen = new Set(input.seenTagCodes);
  const rows = db.prepare(`SELECT * FROM pieces WHERE status = 'in_stock' AND active = 1 ORDER BY id`).all();
  return { missing: rows.map((r) => camelize<Piece>(r)).filter((p) => !seen.has(p.tagCode)) };
}

// Scoped reconcile (read-only). Expected = in_stock AND active pieces in scope (same predicate as auditRun).
// missing = expected - scanned; unexpected = scanned - expected, tagged with the piece's status ('unknown' if no such tag).
// A sold/repair/damaged/inactive piece that gets scanned is therefore 'unexpected', never 'missing'.
export function auditReconcile(db: Database.Database, input: AuditReconcileInput): AuditReconcileResult {
  const { scope } = input;
  const where = scope.kind === 'item' ? 'AND p.item_id = ?' : scope.kind === 'category' ? 'AND i.category = ?' : '';
  const args = scope.kind === 'item' ? [scope.itemId] : scope.kind === 'category' ? [scope.category] : [];
  const expected = db.prepare(
    // a piece out on approval is still stock but is not on the shelf, so a count does not expect it
    `SELECT p.* FROM pieces p JOIN items i ON i.id = p.item_id WHERE p.status = 'in_stock' AND p.active = 1 AND p.approval_id IS NULL ${where} ORDER BY p.id`,
  ).all(...args).map((r) => camelize<Piece>(r));
  const seen = new Set(input.seenTagCodes);
  const expectedTags = new Set(expected.map((p) => p.tagCode));
  const unexpected = [...seen]
    .filter((t) => !expectedTags.has(t))
    .map((tagCode) => ({ tagCode, status: pieceByTag(db, tagCode)?.status ?? 'unknown' }));
  return {
    expectedCount: expected.length,
    scannedCount: seen.size,
    missing: expected.filter((p) => !seen.has(p.tagCode)),
    unexpected,
  };
}

// Confirm missing: all-or-nothing. Any ineligible id (not in_stock+active, unknown, or duplicated) throws and
// rolls the whole txn back, so a stale confirm never half-applies. The only path to status 'missing'.
export function auditConfirmMissing(db: Database.Database, pieceIds: number[], actor = 'system'): { movedIds: number[] } {
  return db.transaction(() => {
    const get = db.prepare('SELECT * FROM pieces WHERE id = ?');
    const upd = db.prepare(
      `UPDATE pieces SET status = 'missing', status_ref_type = 'audit', status_ref_id = NULL, updated_at = unixepoch() WHERE id = ?`,
    );
    const led = db.prepare(
      `INSERT INTO stock_ledger (actor, item_id, lot_id, piece_id, ref_type, ref_id, delta_wt_ug, delta_qty, note)
       VALUES (?, ?, NULL, ?, 'audit_missing', ?, ?, ?, ?)`,
    );
    const log = db.prepare(`INSERT INTO audit_log (actor, entity, entity_id, action, before, after) VALUES (?, 'piece', ?, 'audit_missing', ?, ?)`);
    const movedIds: number[] = [];
    for (const id of pieceIds) {
      const p = get.get(id) as
        | { id: number; item_id: number; tag_code: string; status: string; active: number; gross_wt_ug: number; qty: number }
        | undefined;
      if (!p) throw new Error(`piece ${id} not found`);
      if (p.status !== 'in_stock' || p.active !== 1) {
        throw new Error(`piece ${p.tag_code} cannot be marked missing (status ${p.status}, active ${p.active})`);
      }
      upd.run(id);
      led.run(actor, p.item_id, id, id, -p.gross_wt_ug, -p.qty, `${p.tag_code} audit missing`);
      log.run(actor, id, JSON.stringify({ status: 'in_stock' }), JSON.stringify({ status: 'missing' }));
      movedIds.push(id);
    }
    return { movedIds };
  })();
}

// Undo an audit "missing" mark: move pieces back in_stock and append a contra
// stock_ledger row (never edit/delete the original). All-or-nothing: only a
// piece currently status='missing' can be recovered, else the whole txn rolls
// back. The symmetric inverse of auditConfirmMissing.
export function auditUndoMissing(db: Database.Database, pieceIds: number[], actor = 'system'): { movedIds: number[] } {
  return db.transaction(() => {
    const get = db.prepare('SELECT * FROM pieces WHERE id = ?');
    const upd = db.prepare(
      `UPDATE pieces SET status = 'in_stock', status_ref_type = NULL, status_ref_id = NULL, updated_at = unixepoch() WHERE id = ?`,
    );
    const led = db.prepare(
      `INSERT INTO stock_ledger (actor, item_id, lot_id, piece_id, ref_type, ref_id, delta_wt_ug, delta_qty, note)
       VALUES (?, ?, NULL, ?, 'audit_found', ?, ?, ?, ?)`,
    );
    const log = db.prepare(`INSERT INTO audit_log (actor, entity, entity_id, action, before, after) VALUES (?, 'piece', ?, 'audit_found', ?, ?)`);
    const movedIds: number[] = [];
    for (const id of pieceIds) {
      const p = get.get(id) as
        | { id: number; item_id: number; tag_code: string; status: string; active: number; gross_wt_ug: number; qty: number }
        | undefined;
      if (!p) throw new Error(`piece ${id} not found`);
      if (p.status !== 'missing') {
        throw new Error(`piece ${p.tag_code} is not missing (status ${p.status}) — cannot undo`);
      }
      upd.run(id);
      led.run(actor, p.item_id, id, id, p.gross_wt_ug, p.qty, `${p.tag_code} audit found`);
      log.run(actor, id, JSON.stringify({ status: 'missing' }), JSON.stringify({ status: 'in_stock' }));
      movedIds.push(id);
    }
    return { movedIds };
  })();
}

// Status move: allowed matrix is explicit; everything else throws.
//   in_stock -> repair   (ledger 'repair', -gross/-qty: leaves sellable stock)
//   repair   -> in_stock (ledger 'repair', +gross/+qty: returns; round-trip nets 0)
//   in_stock -> damaged  (ledger 'damage', -gross/-qty; terminal)
// Rejected: any move to/from 'sold' (sale flow owns it), any move to 'missing' (physical audit owns it,
// ref_type audit_missing), damaged/missing/sold -> anything, no-op moves, and any move on an inactive piece.
const ALLOWED_MOVES: Record<string, { ref: 'repair' | 'damage'; sign: 1 | -1 }> = {
  'in_stock>repair': { ref: 'repair', sign: -1 },
  'repair>in_stock': { ref: 'repair', sign: 1 },
  'in_stock>damaged': { ref: 'damage', sign: -1 },
};

export function moveStatus(db: Database.Database, input: MoveStatusInput, actor = 'system'): Piece {
  return db.transaction(() => {
    const p = db.prepare('SELECT * FROM pieces WHERE id = ?').get(input.pieceId) as
      | { id: number; item_id: number; tag_code: string; status: string; active: number; gross_wt_ug: number; qty: number }
      | undefined;
    if (!p) throw new Error(`piece ${input.pieceId} not found`);
    if (p.active !== 1) throw new Error(`piece ${p.tag_code} is inactive and cannot change status`);
    const rule = ALLOWED_MOVES[`${p.status}>${input.toStatus}`];
    if (!rule) throw new Error(`status move ${p.status} -> ${input.toStatus} not allowed for piece ${p.tag_code}`);

    db.prepare('UPDATE pieces SET status = ?, status_ref_type = ?, status_ref_id = ?, updated_at = unixepoch() WHERE id = ?')
      .run(input.toStatus, input.refType ?? null, input.refId ?? null, p.id);
    db.prepare(
      `INSERT INTO stock_ledger (actor, item_id, lot_id, piece_id, ref_type, ref_id, delta_wt_ug, delta_qty, note)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
    ).run(actor, p.item_id, p.id, rule.ref, p.id, rule.sign * p.gross_wt_ug, rule.sign * p.qty, `${p.tag_code} ${p.status} -> ${input.toStatus}`);
    db.prepare(`INSERT INTO audit_log (actor, entity, entity_id, action, before, after) VALUES (?, 'piece', ?, 'move_status', ?, ?)`)
      .run(actor, p.id, JSON.stringify({ status: p.status }), JSON.stringify({ status: input.toStatus, refType: input.refType ?? null, refId: input.refId ?? null }));
    return camelize<Piece>(db.prepare('SELECT * FROM pieces WHERE id = ?').get(p.id));
  })();
}

// SQL fragment for read handlers (camelCase aliases survive camelize): derived on-hand per item (alias `i`), same semantics as stockBalance.
// onHandWtUg = lot remaining + in-stock active pieces' gross; onHandQty = physical pieces (SUM(qty), pair = 2).
export const ON_HAND_SQL = `
  ((SELECT COALESCE(SUM(remaining_wt_ug), 0) FROM stock_lots WHERE item_id = i.id)
   + (SELECT COALESCE(SUM(gross_wt_ug), 0) FROM pieces WHERE item_id = i.id AND status = 'in_stock' AND active = 1)) AS onHandWtUg,
  (SELECT COALESCE(SUM(qty), 0) FROM pieces WHERE item_id = i.id AND status = 'in_stock' AND active = 1) AS onHandQty`;

// Derived balance (replaces dropped items.stock_qty / stock_wt_mg). Read-only.
// bulkUg: SUM(remaining_wt_ug) over ALL the item's lots (exhausted lots hold 0, so including them is harmless).
// pieceCount: physical pieces = SUM(qty), NOT COUNT(*): a pair row (qty 2) is two physical pieces, and
// stock_ledger.delta_qty uses p.qty the same way. pieceUg: SUM(gross_wt_ug) (a pair's gross is both pieces combined).
// Only status='in_stock' AND active=1 pieces count (reversed pieces are active=0, sold/repair/damaged/missing are out).
export function stockBalance(db: Database.Database, itemId: number): { bulkUg: number; pieceCount: number; pieceUg: number } {
  const bulk = db.prepare('SELECT COALESCE(SUM(remaining_wt_ug), 0) AS v FROM stock_lots WHERE item_id = ?').get(itemId) as { v: number };
  const pcs = db.prepare(
    `SELECT COALESCE(SUM(qty), 0) AS n, COALESCE(SUM(gross_wt_ug), 0) AS ug
       FROM pieces WHERE item_id = ? AND status = 'in_stock' AND active = 1`,
  ).get(itemId) as { n: number; ug: number };
  return { bulkUg: bulk.v, pieceCount: pcs.n, pieceUg: pcs.ug };
}
