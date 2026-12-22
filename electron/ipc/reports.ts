import type { IpcMain } from 'electron';
import { z } from 'zod';
import { getDb } from '../db';
import { CH, LedgerRange, DayRange, DayCloseInput } from '../../shared/ipc';
import { currentActor } from '../auth';
import { daySummary, closeDay, listDayCloses } from '../dayclose';
import { on } from './_shared';

// Dynamic imports keep startup light: CSV/GST modules only load when actually needed.
export function register(ipc: IpcMain): void {
  on(ipc, CH.daySummary, DayRange, (r) => daySummary(getDb(), r));
  on(ipc, CH.dayClose, DayCloseInput, (i) => closeDay(getDb(), i, currentActor()));
  on(ipc, CH.dayClosesList, null, () => listDayCloses(getDb()));

  on(ipc, CH.exportSalesCsv, LedgerRange, async (r) => {
    const { writeCsvSales } = await import('../export');
    return writeCsvSales(getDb(), r);
  });
  on(ipc, CH.exportPurchasesCsv, LedgerRange, async (r) => {
    const { writeCsvPurchases } = await import('../export');
    return writeCsvPurchases(getDb(), r);
  });

  on(ipc, CH.gstGstr1View, LedgerRange, async (r) => {
    const { computeGstr1 } = await import('../gst');
    return computeGstr1(getDb(), r);
  });
  on(ipc, CH.gstGstr1Csv, LedgerRange, async (r) => {
    const { writeGstr1Csv } = await import('../gst');
    return writeGstr1Csv(getDb(), r);
  });
  on(ipc, CH.gstGstr3bView, LedgerRange, async (r) => {
    const { computeGstr3b } = await import('../gst');
    return computeGstr3b(getDb(), r);
  });
  on(ipc, CH.gstGstr3bCsv, LedgerRange, async (r) => {
    const { writeGstr3bCsv } = await import('../gst');
    return writeGstr3bCsv(getDb(), r);
  });
  on(ipc, CH.gstHsnView, LedgerRange, async (r) => {
    const { computeHsnSummary } = await import('../gst');
    return computeHsnSummary(getDb(), r);
  });
  on(ipc, CH.gstHsnCsv, LedgerRange, async (r) => {
    const { writeHsnCsv } = await import('../gst');
    return writeHsnCsv(getDb(), r);
  });

  // read-only report: no audit_log
  on(ipc, CH.ageingReport, null, async () => {
    const { computeAgeing } = await import('../ageing');
    return computeAgeing(getDb());
  });
  on(ipc, CH.ageingCsv, null, async () => {
    const { writeCsvAgeing } = await import('../export');
    return writeCsvAgeing(getDb());
  });

  // Audit trail: read-only view of audit_log, newest first. Owner only (see OWNER_ONLY_CHANNELS).
  on(
    ipc, CH.auditList,
    z.object({ fromTs: z.number().int().optional(), toTs: z.number().int().optional(), q: z.string().max(80).optional() }),
    (p) => {
      const clauses: string[] = ['1=1']; const args: (number | string)[] = [];
      if (p.fromTs !== undefined) { clauses.push('ts >= ?'); args.push(p.fromTs); }
      if (p.toTs !== undefined) { clauses.push('ts <= ?'); args.push(p.toTs); }
      if (p.q) {
        // typed text is matched literally: LIKE wildcards in it are escaped
        const like = `%${p.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
        clauses.push(`(actor LIKE ? ESCAPE '\\' OR entity LIKE ? ESCAPE '\\' OR action LIKE ? ESCAPE '\\' OR REPLACE(entity, '_', ' ') LIKE ? ESCAPE '\\')`);
        args.push(like, like, like, like);
      }
      return getDb().prepare(
        `SELECT id, ts, actor, entity, entity_id AS entityId, action, before, after
           FROM audit_log WHERE ${clauses.join(' AND ')} ORDER BY id DESC LIMIT 500`,
      ).all(...args);
    },
  );
}
