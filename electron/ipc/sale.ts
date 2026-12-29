import type { IpcMain } from 'electron';
import { z } from 'zod';
import { getDb } from '../db';
import { postSale } from '../txn';
import { printSaleInvoice, printEstimate, loadInvoiceDesign, saveInvoiceDesign, previewInvoice } from '../print';
import { InvoiceDesign, OwnTemplates } from '../../shared/invoice-design';
import { photosDir } from '../photos';
import { loadPrintPrefs, savePrintPrefs, listPrinters } from '../printer';
import { dialog } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { CH, SaleInput, LedgerRange } from '../../shared/ipc';
import { on, audit } from './_shared';
import { currentActor } from '../auth';
import { cancelSale, returnSale, billDue } from '../salefix';
import { SaleCancelInput, SaleReturnInput } from '../../shared/salefix';

export function register(ipc: IpcMain): void {
  on(ipc, CH.salePost, SaleInput, (s) => {
    const posted = postSale(getDb(), s);
    // one row per step — the bill, then each kind of payment taken on it
    const { id, billNo } = posted;
    audit('sale', id, 'post', null, { billNo, totalPaise: posted.totalPaise, balancePaise: posted.balancePaise });
    if (posted.paidCashPaise > 0) audit('sale', id, 'cash_in', null, { billNo, cashPaise: posted.paidCashPaise });
    if (posted.paidBankPaise > 0) audit('sale', id, 'bank_in', null, { billNo, bankPaise: posted.paidBankPaise });
    if (posted.oldGoldPaise > 0) audit('sale', id, 'old_gold_in', null, { billNo, valuePaise: posted.oldGoldPaise });
    return posted;
  });

  on(ipc, CH.saleGet, z.object({ id: z.number().int() }), ({ id }) => {
    const db = getDb();
    const sale = db.prepare('SELECT * FROM sales WHERE id = ?').get(id);
    if (!sale) return null;
    const lines = db.prepare('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id').all(id);
    const payments = db.prepare('SELECT * FROM sale_payments WHERE sale_id = ? ORDER BY id').all(id);
    // what is still unpaid on this bill: caps a return's refund
    const billDuePaise = billDue(db, id, (sale as { balance_paise: number }).balance_paise);
    return { sale, lines, payments, billDuePaise };
  });

  on(ipc, CH.salesList, LedgerRange, (r) => {
    const db = getDb();
    const clauses: string[] = [];
    const args: any[] = [];
    if (r.fromTs) { clauses.push('s.ts >= ?'); args.push(r.fromTs); }
    if (r.toTs)   { clauses.push('s.ts <= ?'); args.push(r.toTs); }
    if (r.partyId) { clauses.push('s.party_id = ?'); args.push(r.partyId); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    return db
      .prepare(
        `SELECT s.id, s.bill_no as billNo, s.ts, s.party_id as partyId, p.name as partyName,
                s.subtotal_paise as subtotalPaise, s.cgst_paise as cgstPaise, s.sgst_paise as sgstPaise,
                s.igst_paise as igstPaise, s.total_paise as totalPaise, s.balance_paise as balancePaise,
                s.cancelled_at as cancelledAt, s.cancel_reason as cancelReason,
                (SELECT o.bill_no FROM sales o WHERE o.id = s.replaces_sale_id) as replacesBillNo,
                (SELECT n.bill_no FROM sales n WHERE n.replaces_sale_id = s.id ORDER BY n.id DESC LIMIT 1) as replacedByBillNo,
                (SELECT COALESCE(SUM(r.total_paise), 0) FROM sale_returns r WHERE r.sale_id = s.id) as returnedPaise
         FROM sales s JOIN parties p ON p.id = s.party_id
         ${where}
         ORDER BY s.ts DESC LIMIT 500`,
      )
      .all(...args);
  });

  // Fixing a posted bill — both write their own audit_log row inside the transaction.
  on(ipc, CH.saleCancel, SaleCancelInput, (p) => cancelSale(getDb(), p, currentActor()));
  on(ipc, CH.saleReturn, SaleReturnInput, (p) => returnSale(getDb(), p, currentActor()));

  on(ipc, CH.salePrint, z.object({ id: z.number().int() }), async ({ id }) => printSaleInvoice(getDb(), id));
  // Writes the bill PDF and shows it in its folder, ready to attach or drag into a chat.
  on(ipc, CH.saleShare, z.object({ id: z.number().int() }), async ({ id }) => printSaleInvoice(getDb(), id, { reveal: true }));
  // A quote only: nothing is posted, so there is nothing to audit.
  on(ipc, CH.saleEstimate, SaleInput, async (s) => printEstimate(getDb(), s));

  // ─── invoice designer ────────────────────────────────────────────────
  on(ipc, CH.invoiceDesignGet, null, () => loadInvoiceDesign(getDb()));
  on(ipc, CH.invoiceDesignSet, InvoiceDesign, (design) => {
    const db = getDb();
    const before = loadInvoiceDesign(db);
    db.transaction(() => { saveInvoiceDesign(db, design); audit('settings', null, 'invoice_design', before, design); })();
    return design;
  });
  // The shop's own named templates (whole designs). Saving one does not change what bills print with.
  const TEMPLATES_KEY = 'invoice_templates';
  const loadTemplates = () => {
    const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(TEMPLATES_KEY) as { value: string } | undefined;
    try { return OwnTemplates.parse(JSON.parse(row?.value ?? '[]')); } catch { return []; }
  };
  on(ipc, CH.invoiceTemplatesGet, null, () => loadTemplates());
  on(ipc, CH.invoiceTemplatesSet, OwnTemplates, (list) => {
    const db = getDb();
    const before = loadTemplates().map((t) => t.name);
    db.transaction(() => {
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(TEMPLATES_KEY, JSON.stringify(list));
      audit('settings', null, 'invoice_templates', { names: before }, { names: list.map((t) => t.name) });
    })();
    return list;
  });
  // Draws a made-up bill with the design being edited (saved or not). The file sits beside the design
  // photos so the screen can show it through the photo:// protocol; `open` hands it to the PDF viewer instead.
  on(ipc, CH.invoicePreview, z.object({ design: InvoiceDesign, open: z.boolean().default(false) }), async (p) => {
    const file = path.join(photosDir(), '_invoice-preview.pdf');
    await previewInvoice(getDb(), p.design, file, p.open);
    return { file: path.basename(file) };
  });
  // ─── direct printing ─────────────────────────────────────────────────
  const PrintPrefsInput = z.object({ direct: z.boolean(), printer: z.string().max(200) });
  on(ipc, CH.printPrefsGet, null, () => loadPrintPrefs(getDb()));
  on(ipc, CH.printPrefsSet, PrintPrefsInput, (p) => {
    const db = getDb();
    const before = loadPrintPrefs(db);
    db.transaction(() => { savePrintPrefs(db, p); audit('settings', null, 'print_prefs', before, p); })();
    return p;
  });
  on(ipc, CH.printersList, null, async () => listPrinters());
  // A sample bill in the saved design, sent to the given printer — nothing is posted.
  on(ipc, CH.printTest, PrintPrefsInput, async (p) =>
    previewInvoice(getDb(), loadInvoiceDesign(getDb()), path.join(photosDir(), '_print-test.pdf'), false, { ...p, direct: true }));
  // Pick the shop's own logo image; it is copied in, never referenced where it was.
  on(ipc, CH.invoiceLogoPick, null, async () => {
    const res = await dialog.showOpenDialog({
      title: 'Choose the shop logo', properties: ['openFile'],
      filters: [{ name: 'Images (PNG or JPG)', extensions: ['png', 'jpg', 'jpeg'] }],
    });
    if (res.canceled || res.filePaths.length === 0) return { file: null };
    const src = res.filePaths[0];
    const ext = path.extname(src).toLowerCase();
    if (!['.png', '.jpg', '.jpeg'].includes(ext)) throw new Error('the logo must be a PNG or JPG image');
    if (fs.statSync(src).size > 2 * 1024 * 1024) throw new Error('the logo image is larger than 2 MB — use a smaller file');
    // a new name each time, so a bill never shows a stale cached copy
    const name = `_invoice-logo-${Date.now()}${ext}`;
    fs.copyFileSync(src, path.join(photosDir(), name));
    return { file: name };
  });
}
