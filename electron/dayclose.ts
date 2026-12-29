import type Database from 'better-sqlite3';
import type { DayRange, DayCloseInput, DayClose, DaySummary } from '../shared/dayclose';

const CLOSE_COLS = `id, day, closed_at AS closedAt, closed_by AS closedBy,
  expected_cash_paise AS expectedCashPaise, counted_cash_paise AS countedCashPaise,
  diff_paise AS diffPaise, note`;

// Everything the owner checks before locking the shutter. The range is half-open: [fromTs, toTs).
export function daySummary(db: Database.Database, r: DayRange): DaySummary {
  const sales = db.prepare(
    `SELECT COUNT(*) AS count, COALESCE(SUM(total_paise), 0) AS totalPaise,
            COALESCE(SUM(paid_cash_paise), 0) AS cashPaise, COALESCE(SUM(paid_bank_paise), 0) AS bankPaise,
            COALESCE(SUM(old_gold_value_paise), 0) AS oldGoldPaise, COALESCE(SUM(balance_paise), 0) AS balancePaise
     FROM sales WHERE ts >= ? AND ts < ? AND cancelled_at IS NULL`).get(r.fromTs, r.toTs) as DaySummary['sales'];
  const purchases = db.prepare(
    `SELECT COUNT(*) AS count, COALESCE(SUM(total_paise), 0) AS totalPaise
     FROM purchases WHERE ts >= ? AND ts < ?`).get(r.fromTs, r.toTs) as DaySummary['purchases'];
  const opening = (db.prepare(
    `SELECT COALESCE(SUM(debit_paise - credit_paise), 0) AS v FROM cash_ledger WHERE ts < ?`,
  ).get(r.fromTs) as { v: number }).v;
  const moved = db.prepare(
    `SELECT COALESCE(SUM(debit_paise), 0) AS inPaise, COALESCE(SUM(credit_paise), 0) AS outPaise
     FROM cash_ledger WHERE ts >= ? AND ts < ?`).get(r.fromTs, r.toTs) as { inPaise: number; outPaise: number };
  const metal = db.prepare(
    `SELECT category, stamp, COALESCE(SUM(debit_ug), 0) AS inUg, COALESCE(SUM(credit_ug), 0) AS outUg
     FROM metal_ledger WHERE ts >= ? AND ts < ?
     GROUP BY category, stamp ORDER BY category, stamp`).all(r.fromTs, r.toTs) as DaySummary['metal'];
  const closed = (db.prepare(`SELECT ${CLOSE_COLS} FROM day_closes WHERE day = ?`).get(r.day) as DayClose | undefined) ?? null;
  return {
    day: r.day, sales, purchases, metal, closed,
    cash: { openingPaise: opening, inPaise: moved.inPaise, outPaise: moved.outPaise, expectedPaise: opening + moved.inPaise - moved.outPaise },
  };
}

// Seals the day. The expected figure is recomputed here, never taken from the screen.
export function closeDay(db: Database.Database, input: DayCloseInput, actor: string): DayClose {
  return db.transaction(() => {
    if (db.prepare('SELECT 1 FROM day_closes WHERE day = ?').get(input.day)) {
      throw new Error(`${input.day} is already closed`);
    }
    const expected = daySummary(db, input).cash.expectedPaise;
    const row = db.prepare(
      `INSERT INTO day_closes (day, closed_by, expected_cash_paise, counted_cash_paise, diff_paise, note)
       VALUES (?, ?, ?, ?, ?, ?) RETURNING ${CLOSE_COLS}`,
    ).get(input.day, actor, expected, input.countedCashPaise, input.countedCashPaise - expected, input.note.trim()) as DayClose;
    db.prepare(`INSERT INTO audit_log (actor, entity, entity_id, action, before, after) VALUES (?, 'day_close', ?, 'close', NULL, ?)`)
      .run(actor, row.id, JSON.stringify(row));
    return row;
  })();
}

export function listDayCloses(db: Database.Database): DayClose[] {
  return db.prepare(`SELECT ${CLOSE_COLS} FROM day_closes ORDER BY day DESC LIMIT 60`).all() as DayClose[];
}
