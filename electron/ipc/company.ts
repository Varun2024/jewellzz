import type { IpcMain } from 'electron';
import { z } from 'zod';
import { getDb, resetDb } from '../db';
import { CH } from '../../shared/ipc';
import { on, audit } from './_shared';
import { whoami, logout, verifyPin } from '../auth';

export function register(ipc: IpcMain): void {
  on(ipc, CH.companyGet, null, () =>
    getDb().prepare('SELECT * FROM companies ORDER BY id LIMIT 1').get(),
  );

  on(
    ipc,
    CH.companyUpdate,
    z.object({
      name: z.string().min(1),
      gstin: z.string().min(1),
      address: z.string().default(''),
      stateCode: z.string().default(''),
      phone: z.string().default(''),
    }),
    (c) => {
      const db = getDb();
      const existing = db.prepare('SELECT id FROM companies ORDER BY id LIMIT 1').get() as { id: number } | undefined;
      if (existing) {
        db.prepare(
          `UPDATE companies SET name=?, gstin=?, address=?, state_code=?, phone=?, updated_at=unixepoch() WHERE id=?`,
        ).run(c.name, c.gstin, c.address, c.stateCode, c.phone, existing.id);
        return { ok: true, id: existing.id };
      }
      const row = db.prepare(
        `INSERT INTO companies (name, gstin, address, state_code, phone) VALUES (?, ?, ?, ?, ?) RETURNING id`,
      ).get(c.name, c.gstin, c.address, c.stateCode, c.phone) as { id: number };
      return { ok: true, id: row.id };
    },
  );

  // Default panni (packet) weight per metal, in µg — prefilled on every tag, editable per piece.
  const PANNI_KEYS = { gold: 'panni_default_ug_gold', silver: 'panni_default_ug_silver' } as const;
  const readPanni = () => {
    const get = getDb().prepare('SELECT value FROM settings WHERE key = ?');
    const ug = (k: string) => Math.max(0, Math.trunc(Number((get.get(k) as { value: string } | undefined)?.value ?? 0)) || 0);
    return { goldUg: ug(PANNI_KEYS.gold), silverUg: ug(PANNI_KEYS.silver) };
  };
  on(ipc, CH.panniDefaultsGet, null, () => readPanni());
  on(
    ipc,
    CH.panniDefaultsSet,
    z.object({ goldUg: z.number().int().min(0), silverUg: z.number().int().min(0) }),
    (p) => {
      const before = readPanni();
      const set = getDb().prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
      getDb().transaction(() => {
        set.run(PANNI_KEYS.gold, String(p.goldUg));
        set.run(PANNI_KEYS.silver, String(p.silverUg));
        audit('settings', null, 'panni_defaults', before, p);
      })();
      return { ok: true };
    },
  );

  // Destructive factory reset. Triple-gated: owner role (OWNER_ONLY_CHANNELS),
  // PIN re-entry, and a typed confirm phrase that must equal the shop name.
  // Deletes the whole DB and re-seeds the demo default. Irreversible.
  on(
    ipc,
    CH.settingsWipeDb,
    z.object({ pin: z.string().regex(/^\d{4,8}$/), confirm: z.string().min(1) }),
    (p) => {
      const me = whoami();
      if (!me || me.role !== 'owner') throw new Error('owner only');
      if (!verifyPin(getDb(), me.id, p.pin)) throw new Error('wrong PIN');
      const co = getDb().prepare('SELECT name FROM companies ORDER BY id LIMIT 1').get() as { name: string } | undefined;
      const expected = (co?.name ?? '').trim().toLowerCase();
      if (!expected || p.confirm.trim().toLowerCase() !== expected) {
        throw new Error('confirmation text must match the shop name exactly');
      }
      resetDb();
      logout(); // the old session's user no longer exists — force re-login
      return { ok: true };
    },
  );
}
