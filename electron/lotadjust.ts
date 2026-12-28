import type Database from 'better-sqlite3';
import type { LotAdjustment } from '../shared/lotadjust';

// Untagged lots change weight in two more ways than selling and tagging: a count finds a difference
// that is accepted, or part of the lot is written off as damaged. Each is one transaction: the lot,
// an append-only stock_ledger row, a lot_adjustments row and an audit_log row.

type Lot = { id: number; item_id: number; remaining_wt_ug: number };
type Kind = 'count_diff' | 'damage';
// stock_ledger already has ref types for both: 'adjust' and 'damage'
const REF: Record<Kind, 'adjust' | 'damage'> = { count_diff: 'adjust', damage: 'damage' };

function getLot(db: Database.Database, lotId: number): Lot {
  const lot = db.prepare('SELECT id, item_id, remaining_wt_ug FROM stock_lots WHERE id = ?').get(lotId) as Lot | undefined;
  if (!lot) throw new Error(`lot ${lotId} not found`);
  return lot;
}

/** Move the lot by deltaUg and write the ledger row. Throws rather than let a lot go below zero. */
function moveLot(db: Database.Database, lot: Lot, deltaUg: number, ref: 'adjust' | 'damage', refId: number, note: string, actor: string): void {
  const left = lot.remaining_wt_ug + deltaUg;
  if (left < 0) throw new Error(`lot ${lot.id} holds only ${lot.remaining_wt_ug / 1_000_000} g`);
  db.prepare('UPDATE stock_lots SET remaining_wt_ug = ?, status = ? WHERE id = ?').run(left, left === 0 ? 'exhausted' : 'available', lot.id);
  db.prepare(
    `INSERT INTO stock_ledger (actor, item_id, lot_id, piece_id, ref_type, ref_id, delta_wt_ug, delta_qty, note) VALUES (?, ?, ?, NULL, ?, ?, ?, 0, ?)`)
    .run(actor, lot.item_id, lot.id, ref, refId, deltaUg, note);
}

function record(db: Database.Database, lot: Lot, kind: Kind, deltaUg: number, note: string, actor: string): number {
  const id = Number(db.prepare('INSERT INTO lot_adjustments (lot_id, item_id, kind, delta_ug, note, actor) VALUES (?, ?, ?, ?, ?, ?)')
    .run(lot.id, lot.item_id, kind, deltaUg, note, actor).lastInsertRowid);
  moveLot(db, lot, deltaUg, REF[kind], id, note, actor);
  db.prepare(`INSERT INTO audit_log (actor, entity, entity_id, action, before, after) VALUES (?, 'stock_lot', ?, ?, ?, ?)`)
    .run(actor, lot.id, kind, JSON.stringify({ remainingUg: lot.remaining_wt_ug }), JSON.stringify({ remainingUg: lot.remaining_wt_ug + deltaUg, deltaUg, note }));
  return id;
}

/** Count: the lot becomes what the scale says. A shortage is kept as missing weight that can be found later. */
export function acceptLotCount(db: Database.Database, input: { lotId: number; bookUg: number; weighedUg: number }, actor = 'system'): { id: number; deltaUg: number } {
  return db.transaction(() => {
    const lot = getLot(db, input.lotId);
    if (lot.remaining_wt_ug !== input.bookUg) throw new Error(`lot ${lot.id} changed while it was being counted — weigh it again`);
    const deltaUg = input.weighedUg - lot.remaining_wt_ug;
    if (deltaUg === 0) throw new Error('the lot already tallies');
    return { id: record(db, lot, 'count_diff', deltaUg, `count: weighed ${input.weighedUg / 1_000_000} g against book ${lot.remaining_wt_ug / 1_000_000} g`, actor), deltaUg };
  })();
}

/** Write part of an untagged lot off as damaged. */
export function damageLot(db: Database.Database, input: { lotId: number; damagedUg: number; note?: string }, actor = 'system'): { id: number } {
  return db.transaction(() => {
    const lot = getLot(db, input.lotId);
    return { id: record(db, lot, 'damage', -input.damagedUg, input.note?.trim() || 'damaged', actor) };
  })();
}

/** Missing weight found, or damage entered by mistake: the weight goes back into its lot. */
export function restoreLotAdjustment(db: Database.Database, id: number, actor = 'system'): { lotId: number; restoredUg: number } {
  return db.transaction(() => {
    const a = db.prepare('SELECT id, lot_id, kind, delta_ug, status FROM lot_adjustments WHERE id = ?').get(id) as
      | { id: number; lot_id: number; kind: Kind; delta_ug: number; status: string } | undefined;
    if (!a) throw new Error(`adjustment ${id} not found`);
    if (a.delta_ug > 0) throw new Error('only a shortage or damage can be put back');
    const r = db.prepare(`UPDATE lot_adjustments SET status = 'restored', restored_ts = unixepoch(), restored_by = ? WHERE id = ? AND status = 'open'`).run(actor, id);
    if (r.changes !== 1) throw new Error('this entry was already put back');
    const lot = getLot(db, a.lot_id);
    moveLot(db, lot, -a.delta_ug, REF[a.kind], a.id, a.kind === 'damage' ? 'damage put back' : 'missing weight found', actor);
    db.prepare(`INSERT INTO audit_log (actor, entity, entity_id, action, before, after) VALUES (?, 'stock_lot', ?, ?, ?, ?)`)
      .run(actor, lot.id, `${a.kind}_restored`, JSON.stringify({ remainingUg: lot.remaining_wt_ug }), JSON.stringify({ remainingUg: lot.remaining_wt_ug - a.delta_ug, adjustmentId: a.id }));
    return { lotId: lot.id, restoredUg: -a.delta_ug };
  })();
}

export function listLotAdjustments(db: Database.Database, kind: Kind, openOnly: boolean): LotAdjustment[] {
  return db.prepare(
    `SELECT a.id, a.ts, a.lot_id AS lotId, a.item_id AS itemId, i.name AS itemName, i.category, l.stamp, a.kind, a.delta_ug AS deltaUg,
            a.note, a.actor, a.status, a.restored_ts AS restoredTs
       FROM lot_adjustments a JOIN items i ON i.id = a.item_id JOIN stock_lots l ON l.id = a.lot_id
      WHERE a.kind = ? ${openOnly ? "AND a.status = 'open'" : ''} ORDER BY a.id DESC LIMIT 500`).all(kind) as LotAdjustment[];
}
