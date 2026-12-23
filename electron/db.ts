import Database from 'better-sqlite3';
import { app } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { runMigrations, seedIfEmpty } from '../db/migrator';
import { ensureOwner } from './auth';
import { setPurityTable } from '../shared/purity';

export const PURITY_KEY = 'purity_table';
/** Load the shop's stamp/purity table from settings into the shared purity module. */
export function loadPurity(d: Database.Database): void {
  const row = d.prepare('SELECT value FROM settings WHERE key = ?').get(PURITY_KEY) as { value: string } | undefined;
  let parsed: unknown = null;
  try { parsed = row ? JSON.parse(row.value) : null; } catch { parsed = null; }
  setPurityTable(parsed);
}

let db: Database.Database | null = null;

export function dbPath(): string {
  const dir = app.getPath('userData');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, 'jewelzz.db');
}

export function openDb(): Database.Database {
  if (db) return db;
  db = new Database(dbPath());
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('synchronous = NORMAL');
  runMigrations(db);
  seedIfEmpty(db);
  ensureOwner(db);
  loadPurity(db);
  return db;
}

export function getDb(): Database.Database {
  if (!db) throw new Error('DB not open');
  return db;
}

export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
  }
}

// Factory reset: close the DB, delete the file (+ WAL/SHM sidecars) and reopen
// — which re-runs migrations + seed + ensureOwner, leaving a fresh DB with only
// the default demo seed (Owner PIN 1234). Gated hard by the caller (owner role +
// PIN re-entry + confirm phrase). Destructive and irreversible.
export function resetDb(): void {
  const p = dbPath();
  closeDb();
  for (const f of [p, `${p}-wal`, `${p}-shm`]) {
    try { fs.unlinkSync(f); } catch { /* sidecar may not exist */ }
  }
  openDb();
}
