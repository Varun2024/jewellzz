import type Database from 'better-sqlite3';
import { print, getPrinters } from 'pdf-to-printer';

// Direct printing: a finished bill PDF goes straight to a Windows printer, no preview window.
// pdf-to-printer drives the SumatraPDF binary it ships with (unpacked from the asar in a packaged build).

export type PrintPrefs = { direct: boolean; printer: string }; // printer '' = the Windows default printer
const KEY = 'print_prefs';

export function loadPrintPrefs(db: Database.Database): PrintPrefs {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY) as { value: string } | undefined;
  try {
    const v = JSON.parse(row?.value ?? '{}') as Partial<PrintPrefs>;
    return { direct: v.direct === true, printer: typeof v.printer === 'string' ? v.printer : '' };
  } catch { return { direct: false, printer: '' }; }
}

export function savePrintPrefs(db: Database.Database, p: PrintPrefs): void {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(KEY, JSON.stringify(p));
}

export async function listPrinters(): Promise<string[]> {
  return (await getPrinters()).map((p) => p.name).sort((a, b) => a.localeCompare(b));
}

/** Send a PDF to the chosen printer. Throws with the printer's own message when it cannot print. */
export async function sendToPrinter(file: string, prefs: PrintPrefs): Promise<string> {
  // shrink: never enlarge a small bill onto bigger paper, only fit one that is too large
  const name = prefs.printer || 'the default printer';
  try {
    await print(file, { ...(prefs.printer ? { printer: prefs.printer } : {}), silent: true, scale: 'shrink' });
  } catch {
    // the library's own error is a raw command line; say what the shop can act on
    throw new Error(`${name} did not take the job — check it is switched on, connected and still installed`);
  }
  return name;
}
