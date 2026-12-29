import type { IpcMain } from 'electron';
import { z } from 'zod';
import { getDb, resetDb, loadPurity, PURITY_KEY } from '../db';
import { getPurityTable } from '../../shared/purity';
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

  // Stamps and their purity (basis points). Drives every stamp dropdown and every fine-weight sum.
  const PuritySide = z.record(z.string().min(1).max(20), z.number().int().min(1).max(10000));
  on(ipc, CH.purityGet, null, () => getPurityTable());
  on(ipc, CH.puritySet, z.object({ gold: PuritySide, silver: PuritySide }), (p) => {
    if (Object.keys(p.gold).length === 0 || Object.keys(p.silver).length === 0) throw new Error('keep at least one stamp for each metal');
    const db = getDb();
    const before = getPurityTable();
    // a stamp already used on stock or in a party ledger cannot be removed: its fine weight would read as zero
    const used = db.prepare(
      `SELECT DISTINCT i.category AS category, x.stamp AS stamp FROM (
         SELECT item_id, stamp FROM stock_lots WHERE stamp IS NOT NULL
         UNION SELECT item_id, stamp FROM pieces WHERE stamp IS NOT NULL) x JOIN items i ON i.id = x.item_id
       UNION SELECT category, stamp FROM party_ledger WHERE kind = 'metal' AND stamp IS NOT NULL
       UNION SELECT category, stamp FROM items WHERE stamp IS NOT NULL
       UNION SELECT category, stamp FROM metal_ledger WHERE stamp IS NOT NULL`,
    ).all() as { category: string; stamp: string }[];
    for (const u of used) {
      if ((u.category === 'gold' || u.category === 'silver') && before[u.category][u.stamp] && !p[u.category][u.stamp]) {
        throw new Error(`${u.category} ${u.stamp} is in use on a design, stock or a ledger and cannot be removed`);
      }
    }
    db.transaction(() => {
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .run(PURITY_KEY, JSON.stringify(p));
      audit('settings', null, 'purity_table', before, p);
    })();
    loadPurity(db);
    return getPurityTable();
  });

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
