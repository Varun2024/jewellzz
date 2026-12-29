import type Database from 'better-sqlite3';
import { camelize } from './mappers';
import type { Bunch, BunchPiece } from '../shared/bunch';

// Bunch tags. A bunch never changes stock: it is a label over pieces that already exist, so making or
// opening one writes no ledger row — only the pieces' bunch_id and an audit_log entry.

const MEMBERS = `SELECT p.*, i.name AS item_name FROM pieces p JOIN items i ON i.id = p.item_id
                  WHERE p.bunch_id = ? AND p.status = 'in_stock' AND p.active = 1 ORDER BY p.id`;
type Row = { id: number; tag_code: string; note: string; created_at: number };

const toBunch = (db: Database.Database, r: Row): Bunch => ({
  id: r.id, tagCode: r.tag_code, note: r.note, createdAt: r.created_at,
  pieces: db.prepare(MEMBERS).all(r.id).map((p) => camelize<BunchPiece>(p)),
});

function nextBunchCode(db: Database.Database): string {
  const row = db.prepare(`SELECT value FROM settings WHERE key = 'bunch_next_no'`).get() as { value: string } | undefined;
  const n = Math.max(1, Math.trunc(Number(row?.value)) || 1);
  db.prepare(`INSERT INTO settings (key, value) VALUES ('bunch_next_no', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(String(n + 1));
  return `BN-${String(n).padStart(4, '0')}`;
}

export function createBunch(db: Database.Database, input: { pieceIds: number[]; note?: string }, actor = 'system'): Bunch {
  return db.transaction(() => {
    if (new Set(input.pieceIds).size !== input.pieceIds.length) throw new Error('a piece is listed twice');
    if (input.pieceIds.length < 2) throw new Error('a bunch needs at least two pieces');
    const get = db.prepare(
      `SELECT p.id, p.tag_code, p.status, p.active, b.tag_code AS bunch FROM pieces p
         LEFT JOIN bunches b ON b.id = p.bunch_id AND b.dissolved_at IS NULL WHERE p.id = ?`);
    for (const id of input.pieceIds) {
      const p = get.get(id) as { tag_code: string; status: string; active: number; bunch: string | null } | undefined;
      if (!p) throw new Error(`piece ${id} not found`);
      if (p.status !== 'in_stock' || p.active !== 1) throw new Error(`piece ${p.tag_code} is not in stock`);
      if (p.bunch) throw new Error(`piece ${p.tag_code} is already in bunch ${p.bunch}`);
    }
    const code = nextBunchCode(db);
    const id = Number(db.prepare('INSERT INTO bunches (tag_code, note, actor) VALUES (?, ?, ?)').run(code, input.note?.trim() ?? '', actor).lastInsertRowid);
    const set = db.prepare('UPDATE pieces SET bunch_id = ?, updated_at = unixepoch() WHERE id = ?');
    for (const pid of input.pieceIds) set.run(id, pid);
    db.prepare(`INSERT INTO audit_log (actor, entity, entity_id, action, before, after) VALUES (?, 'bunch', ?, 'create', NULL, ?)`)
      .run(actor, id, JSON.stringify({ tagCode: code, pieceIds: input.pieceIds, note: input.note ?? '' }));
    return toBunch(db, { id, tag_code: code, note: input.note?.trim() ?? '', created_at: Math.floor(Date.now() / 1000) });
  })();
}

/** Open a bunch: its pieces go back to being separate tags. */
export function dissolveBunch(db: Database.Database, id: number, actor = 'system'): { tagCode: string } {
  return db.transaction(() => {
    const b = db.prepare('SELECT tag_code FROM bunches WHERE id = ? AND dissolved_at IS NULL').get(id) as { tag_code: string } | undefined;
    if (!b) throw new Error('bunch not found, or already opened');
    db.prepare('UPDATE pieces SET bunch_id = NULL, updated_at = unixepoch() WHERE bunch_id = ?').run(id);
    db.prepare('UPDATE bunches SET dissolved_at = unixepoch() WHERE id = ?').run(id);
    db.prepare(`INSERT INTO audit_log (actor, entity, entity_id, action, before, after) VALUES (?, 'bunch', ?, 'open', ?, NULL)`)
      .run(actor, id, JSON.stringify({ tagCode: b.tag_code }));
    return { tagCode: b.tag_code };
  })();
}

export function bunchByTag(db: Database.Database, tagCode: string): Bunch | null {
  const r = db.prepare('SELECT id, tag_code, note, created_at FROM bunches WHERE tag_code = ? AND dissolved_at IS NULL').get(tagCode) as Row | undefined;
  return r ? toBunch(db, r) : null;
}

/** Live bunches that still hold at least one piece in stock, newest first. */
export function listBunches(db: Database.Database): Bunch[] {
  return (db.prepare('SELECT id, tag_code, note, created_at FROM bunches WHERE dissolved_at IS NULL ORDER BY id DESC LIMIT 500').all() as Row[])
    .map((r) => toBunch(db, r)).filter((b) => b.pieces.length > 0);
}

/** Tag codes a scan stands for: a bunch tag counts as every piece it still holds; any other code is itself. */
export function expandBunchTags(db: Database.Database, codes: string[]): string[] {
  const out: string[] = [];
  for (const c of codes) {
    const b = bunchByTag(db, c);
    if (b) out.push(...b.pieces.map((p) => p.tagCode)); else out.push(c);
  }
  return out;
}
