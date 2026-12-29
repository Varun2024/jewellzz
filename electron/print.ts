import type Database from 'better-sqlite3';
import { UG_PER_GRAM, UG_PER_CARAT } from '../shared/weight';
import { app, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import type { SaleInput } from '../shared/ipc';
import { saleTotals } from './txn';
import { InvoiceDesign, DEFAULT_INVOICE_DESIGN } from '../shared/invoice-design';
import { photosDir } from './photos';
import { loadPrintPrefs, sendToPrinter, type PrintPrefs } from './printer';

// A5 portrait PDF, ledger-modern typography (Fraunces / General Sans / JetBrains Mono).
// pdfkit ships Times / Helvetica / Courier by default; we approximate the design with those
// and the palette from the app so the printed bill feels part of the system.

const inr = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const p = (paise: number) => `${inr.format(paise / 100)}`;
const g = (ug: number) => (ug / UG_PER_GRAM).toFixed(3);

const INK    = '#14100E';
const MUTED  = '#7A6E64';
const RULE   = '#B2A69B';
const GOLD   = '#B8892E';
const FOREST = '#0F2A26'; // night ink — the leather-ledger deep green
const PAPER  = '#F6F2EA';

type Row = Record<string, any>;

// Small J-scale mark drawn with pdfkit primitives (same shape as the app SVG).
function drawLogoStamp(
  doc: PDFKit.PDFDocument,
  x: number, y: number, size: number,
  opts: { onDark?: boolean } = {},
) {
  const s = size / 32;
  const stroke = opts.onDark ? PAPER : INK;
  doc.save();
  doc.strokeColor(stroke).lineWidth(1.2 * s).lineCap('round');
  // J-hook top
  const hookY = y + 5 * s;
  const cx = x + 16 * s;
  doc.path(`M ${x + 10 * s} ${hookY} Q ${x + 10 * s} ${y + 10 * s}, ${cx} ${y + 10 * s} Q ${x + 22 * s} ${y + 10 * s}, ${x + 22 * s} ${hookY}`).stroke();
  // suspension
  doc.moveTo(cx, y + 10 * s).lineTo(cx, y + 17.5 * s).stroke();
  // beam
  doc.moveTo(x + 7 * s, y + 18.5 * s).lineTo(x + 25 * s, y + 18.5 * s).stroke();
  // pan
  doc.path(`M ${x + 7 * s} ${y + 18.5 * s} Q ${cx} ${y + 26.5 * s}, ${x + 25 * s} ${y + 18.5 * s}`).stroke();
  // gem
  doc.fillColor(GOLD).circle(cx, y + 20.5 * s, 1.6 * s).fill();
  doc.restore();
}

function outDir(name: 'invoices' | 'estimates'): string {
  const dir = path.join(app.getPath('userData'), name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

type InvoiceData = { sale: Row; lines: Row[]; pays: Row[]; party: Row; company: Row };
type RenderOpts = { file: string; title: string; footer?: string; reveal?: boolean; open?: boolean; print?: PrintPrefs };
/** Where the bill went: printed = sent straight to a printer; printError = that failed and the PDF was opened instead. */
export type Printed = { path: string; printed?: string; printError?: string };

const DESIGN_KEY = 'invoice_design';
/** The saved bill design; anything missing or malformed falls back to the defaults. */
export function loadInvoiceDesign(db: Database.Database): InvoiceDesign {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(DESIGN_KEY) as { value: string } | undefined;
  if (!row) return DEFAULT_INVOICE_DESIGN;
  try { return InvoiceDesign.parse(JSON.parse(row.value)); } catch { return DEFAULT_INVOICE_DESIGN; }
}
export function saveInvoiceDesign(db: Database.Database, design: InvoiceDesign): void {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(DESIGN_KEY, JSON.stringify(design));
}

export async function printSaleInvoice(
  db: Database.Database, saleId: number, opts: { reveal?: boolean } = {},
): Promise<Printed> {
  const sale = db.prepare('SELECT * FROM sales WHERE id = ?').get(saleId) as Row | undefined;
  if (!sale) throw new Error(`sale ${saleId} not found`);
  const lines = db.prepare('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id').all(saleId) as Row[];
  const pays = db.prepare('SELECT * FROM sale_payments WHERE sale_id = ? ORDER BY id').all(saleId) as Row[];
  const party = db.prepare('SELECT * FROM parties WHERE id = ?').get(sale.party_id) as Row;
  const company = db.prepare('SELECT * FROM companies ORDER BY id LIMIT 1').get() as Row;
  return renderInvoice({ sale, lines, pays, party, company }, {
    file: path.join(outDir('invoices'), `${sale.bill_no.replace(/[^\w-]/g, '_')}.pdf`),
    title: sale.cancelled_at ? 'TAX INVOICE — CANCELLED' : 'TAX INVOICE',
    reveal: opts.reveal, print: loadPrintPrefs(db),
  }, loadInvoiceDesign(db));
}

// A quote for the counter: same maths and layout as a bill, but nothing is posted — no bill
// number is used, no stock moves, no ledger row is written.
export async function printEstimate(db: Database.Database, input: SaleInput): Promise<Printed> {
  const t = saleTotals(db, input);
  const party = db.prepare('SELECT * FROM parties WHERE id = ?').get(input.partyId) as Row;
  const company = db.prepare('SELECT * FROM companies ORDER BY id LIMIT 1').get() as Row;
  const ts = Math.floor(Date.now() / 1000);
  const stamp = new Date(ts * 1000).toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const sale: Row = {
    bill_no: `EST-${stamp.slice(2, 8)}-${stamp.slice(8)}`, ts,
    party_state: t.party.state_code, interstate: t.interstate,
    subtotal_paise: t.subtotal, cgst_paise: t.cgst, sgst_paise: t.sgst, igst_paise: t.igst,
    discount_paise: input.discountPaise, discount_pre_tax: 1, round_off_paise: input.roundOffPaise, total_paise: t.total,
    paid_cash_paise: 0, paid_bank_paise: 0, old_gold_value_paise: 0, balance_paise: 0,
  };
  const lines: Row[] = input.lines.map((l, i) => ({
    description: l.description, stamp: l.stamp, hsn: l.hsn, qty: l.qty, unit: l.unit,
    weight_ug: l.weightUg, rate_paise: l.ratePaise,
    making_paise: t.comps[i].makingPaise, wastage_paise: t.comps[i].wastagePaise,
    taxable_paise: t.comps[i].taxablePaise, cgst_paise: t.comps[i].cgstPaise,
    sgst_paise: t.comps[i].sgstPaise, igst_paise: t.comps[i].igstPaise, total_paise: t.comps[i].totalPaise,
  }));
  return renderInvoice({ sale, lines, pays: [], party, company }, {
    file: path.join(outDir('estimates'), `${sale.bill_no}.pdf`),
    title: 'ESTIMATE',
    footer: 'Estimate only  ·  Not a tax invoice  ·  Rates change with the day\'s bhav',
    print: loadPrintPrefs(db),
  }, loadInvoiceDesign(db));
}

/** A made-up bill drawn with the given (unsaved) design, for the designer's preview. Never posted. */
export async function previewInvoice(
  db: Database.Database, design: InvoiceDesign, file: string, open = false, print?: PrintPrefs,
): Promise<Printed> {
  const company = (db.prepare('SELECT * FROM companies ORDER BY id LIMIT 1').get() as Row | undefined) ?? { name: 'Your shop' };
  const ts = Math.floor(Date.now() / 1000);
  const line = (description: string, stamp: string, ug: number, rate: number, making: number): Row => {
    const metal = Math.round((ug * rate) / UG_PER_GRAM); const taxable = metal + making; const tax = Math.round(taxable * 0.03);
    return { description, stamp, hsn: '7113', qty: 1, unit: 'gms', weight_ug: ug, rate_paise: rate, making_paise: making, wastage_paise: 0,
      taxable_paise: taxable, cgst_paise: Math.round(tax / 2), sgst_paise: tax - Math.round(tax / 2), igst_paise: 0, total_paise: taxable + tax };
  };
  const lines = [line('Sample gold chain', '22k', 12_450_000, 605_000, 620_000), line('Sample silver anklet', '925', 48_200_000, 7_800, 150_000)];
  const sum = (key: string) => lines.reduce((s, l) => s + (l[key] as number), 0);
  const total = sum('total_paise');
  const sale: Row = {
    bill_no: 'INV-0000', ts, party_state: company.state_code ?? '', interstate: 0,
    subtotal_paise: sum('taxable_paise'), cgst_paise: sum('cgst_paise'), sgst_paise: sum('sgst_paise'), igst_paise: 0,
    discount_paise: 0, discount_pre_tax: 1, round_off_paise: 0, total_paise: total,
    paid_cash_paise: total - 2_000_000 - 500_000, paid_bank_paise: 0, old_gold_value_paise: 2_000_000, balance_paise: 500_000,
  };
  const pays: Row[] = [{ kind: 'old_gold', metal_category: 'gold', metal_stamp: '22k', metal_weight_ug: 3_500_000, metal_rate_paise: 571_429, amount_paise: 2_000_000 }];
  const party: Row = { name: 'Sample Customer', gstin: '27ABCDE1234F1Z5', address: '12 Sample Road, Sample Nagar', state_code: company.state_code ?? '27' };
  return renderInvoice({ sale, lines, pays, party, company }, { file, title: 'TAX INVOICE', open: open || !!print, ...(print ? { print } : {}) }, design);
}

// ─── renderer ───────────────────────────────────────────────────────────
const FONTS = {
  sans:  { r: 'Helvetica',   b: 'Helvetica-Bold', i: 'Helvetica-Oblique' },
  serif: { r: 'Times-Roman', b: 'Times-Bold',     i: 'Times-Italic' },
  mono:  { r: 'Courier',     b: 'Courier-Bold',   i: 'Courier-Oblique' },
} as const;
const MM = 72 / 25.4;
const THERMAL_W = 80 * MM;

const wtText = (l: Row): string =>
  l.weight_ug ? (l.unit === 'carat' ? `${(l.weight_ug / UG_PER_CARAT).toFixed(3)} ct` : `${g(l.weight_ug)} g`) : '';
const dateText = (ts: number): string =>
  new Date(ts * 1000).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** The shop's own logo file if one is set and still on disk, else null. */
function logoPath(design: InvoiceDesign): string | null {
  if (!design.showLogo || !design.logoFile) return null;
  const file = path.join(photosDir(), path.basename(design.logoFile));
  return fs.existsSync(file) ? file : null;
}

/** One old-gold line. A piece with a tested purity is priced on its fine weight. */
function ogText(o: Row): string {
  const pure = o.metal_purity_bp ? ` × ${(o.metal_purity_bp / 100).toFixed(2)}%` : '';
  return `${o.metal_category} ${o.metal_stamp}  ·  ${g(o.metal_weight_ug)} g${pure}  @  ${p(o.metal_rate_paise)}/g${pure ? ' fine' : ''}  =  ${p(o.amount_paise)}`;
}

type TotalRow = { label: string; val: string; kind?: 'grand' | 'strong' };
/** Totals as label/value rows, in print order. A discount taken before tax shows above the tax lines. */
function totalRows(sale: Row): TotalRow[] {
  const rows: TotalRow[] = [];
  const preTax = !!sale.discount_pre_tax && sale.discount_paise > 0;
  const incl = !!sale.gst_inclusive;
  // inclusive rates: the bill value is what was charged, tax and all
  if (incl) rows.push({ label: 'Bill value (incl. GST)', val: p(sale.total_paise - sale.round_off_paise + sale.discount_paise) });
  if (preTax) {
    if (!incl) rows.push({ label: 'Bill value', val: p(sale.subtotal_paise + sale.discount_paise) });
    rows.push({ label: 'Discount', val: `- ${p(sale.discount_paise)}` });
  }
  rows.push({ label: 'Subtotal (taxable)', val: p(sale.subtotal_paise) });
  if (sale.cgst_paise) rows.push({ label: 'CGST', val: p(sale.cgst_paise) });
  if (sale.sgst_paise) rows.push({ label: 'SGST', val: p(sale.sgst_paise) });
  if (sale.igst_paise) rows.push({ label: 'IGST', val: p(sale.igst_paise) });
  if (!preTax && sale.discount_paise) rows.push({ label: 'Discount', val: `- ${p(sale.discount_paise)}` });
  if (sale.round_off_paise) rows.push({ label: 'Round-off', val: p(sale.round_off_paise) });
  rows.push({ label: 'GRAND TOTAL', val: p(sale.total_paise), kind: 'grand' });
  if (sale.paid_cash_paise) rows.push({ label: 'Paid (cash)', val: p(sale.paid_cash_paise) });
  if (sale.paid_bank_paise) rows.push({ label: 'Paid (bank / UPI)', val: p(sale.paid_bank_paise) });
  if (sale.old_gold_value_paise) rows.push({ label: 'Old gold / silver', val: p(sale.old_gold_value_paise) });
  if (sale.balance_paise) rows.push({ label: 'BALANCE', val: p(sale.balance_paise), kind: 'strong' });
  return rows;
}

async function renderInvoice(d: InvoiceData, opts: RenderOpts, design: InvoiceDesign): Promise<Printed> {
  const file = opts.file;
  let doc: PDFKit.PDFDocument;
  if (design.paper === 'thermal80') {
    // a roll has no page height: measure the bill on a throwaway document, then cut the page to fit
    const probe = new PDFDocument({ size: [THERMAL_W, 6000], margin: 0 });
    const height = drawThermal(probe, d, opts, design) + 14;
    probe.end();
    doc = new PDFDocument({ size: [THERMAL_W, height], margin: 0 });
  } else {
    doc = new PDFDocument({ size: design.paper, margin: 0 });
  }
  const stream = fs.createWriteStream(file);
  doc.pipe(stream);
  if (design.paper === 'thermal80') drawThermal(doc, d, opts, design); else drawPage(doc, d, opts, design);
  doc.end();
  await new Promise<void>((resolve, reject) => {
    stream.on('finish', () => resolve());
    stream.on('error', reject);
  });
  if (opts.reveal) { shell.showItemInFolder(file); return { path: file }; }
  if (opts.open === false) return { path: file };
  if (opts.print?.direct) {
    try { return { path: file, printed: await sendToPrinter(file, opts.print) }; }
    catch (e) {
      // the bill is already posted: show the PDF so it can still be printed by hand
      shell.openPath(file).catch(() => {});
      return { path: file, printError: e instanceof Error ? e.message : String(e) };
    }
  }
  shell.openPath(file).catch(() => {});
  return { path: file };
}

// A5 / A4 sheet. `k` scales every size, so an A4 bill is the A5 bill drawn larger.
function drawPage(doc: PDFKit.PDFDocument, d: InvoiceData, opts: RenderOpts, design: InvoiceDesign): void {
  const { sale, lines, pays, party, company } = d;
  const F = FONTS[design.font];
  const accent = design.accent;
  const k = design.paper === 'A4' ? 1.3 : 1;
  const compact = design.template === 'compact';
  const W = doc.page.width; const H = doc.page.height;
  const M = 28 * k; const CW = W - 2 * M; const rightX = W - M;
  const fz = (n: number) => n * k * (compact ? 0.94 : 1);
  const logo = logoPath(design);
  const footer = opts.footer ?? design.footer;
  const bottom = H - 46 * k; // nothing but the footer goes below this line

  const section = (label: string, y: number): number => {
    if (design.template === 'ledger') {
      doc.font('Times-Italic').fontSize(fz(8)).fillColor(MUTED).text(`— ${label} ${'—'.repeat(24)}`, M, y, { lineBreak: false });
    } else {
      doc.font(F.b).fontSize(fz(7)).fillColor(MUTED).text(label.toUpperCase(), M, y, { characterSpacing: 1, lineBreak: false });
    }
    return y + 12 * k;
  };
  const drawMark = (x: number, y: number, size: number, onDark = false): void => {
    if (!design.showLogo) return;
    if (logo) {
      try { doc.image(logo, x, y, { fit: [size * 2.4, size] }); return; } catch { /* unreadable image: use the built-in mark */ }
    }
    drawLogoStamp(doc, x, y, size, { onDark });
  };

  if (design.show.watermark && !compact) {
    doc.save(); doc.opacity(0.05); drawLogoStamp(doc, W / 2 - 60 * k, H / 2 - 60 * k, 120 * k); doc.restore();
  }

  // ─── header, per template ────────────────────────────────────────────
  const companyLine = `GSTIN ${company.gstin || '—'}   ·   ${company.address || ''}   ·   Ph ${company.phone || '—'}`;
  let y: number;
  if (design.template === 'ledger') {
    const stripeH = 46 * k;
    doc.rect(0, 0, W, stripeH).fill(FOREST);
    doc.strokeColor(accent).lineWidth(0.6);
    doc.moveTo(0, stripeH).lineTo(W, stripeH).stroke();
    doc.moveTo(0, stripeH + 2.5).lineTo(W, stripeH + 2.5).stroke();
    drawMark(M, 12 * k, 22 * k, true);
    const brandX = design.showLogo ? M + (logo ? 58 : 30) * k : M;
    doc.font('Times-Italic').fontSize(fz(18)).fillColor(PAPER).text(company.name || 'Jewelzz', brandX, 12 * k, { width: CW * 0.6, ellipsis: true, lineBreak: false });
    doc.font(F.r).fontSize(fz(7)).fillColor('#D8CFBE').text(companyLine, brandX, 31 * k, { width: CW * 0.62, ellipsis: true, lineBreak: false });
    doc.font('Times-Italic').fontSize(fz(9)).fillColor('#EED9A6').text(opts.title, M, 10 * k, { width: CW, align: 'right' });
    doc.font('Courier-Bold').fontSize(fz(13)).fillColor(PAPER).text(sale.bill_no, M, 22 * k, { width: CW, align: 'right' });
    doc.font('Courier').fontSize(fz(7)).fillColor('#D8CFBE').text(dateText(sale.ts), M, 36 * k, { width: CW, align: 'right' });
    y = stripeH + 22 * k;
  } else if (design.template === 'classic') {
    y = M;
    if (design.showLogo) { drawMark(W / 2 - 13 * k, y, 26 * k); y += 30 * k; }
    doc.font(F.b).fontSize(fz(17)).fillColor(INK).text(company.name || 'Jewelzz', M, y, { width: CW, align: 'center', lineBreak: false, ellipsis: true });
    y += 21 * k;
    doc.font(F.r).fontSize(fz(7.5)).fillColor(MUTED).text(companyLine, M, y, { width: CW, align: 'center', lineBreak: false, ellipsis: true });
    y += 14 * k;
    doc.strokeColor(accent).lineWidth(1).moveTo(M, y).lineTo(rightX, y).stroke();
    y += 7 * k;
    doc.font(F.b).fontSize(fz(10)).fillColor(INK).text(opts.title, M, y, { width: CW, align: 'center', characterSpacing: 1.5 });
    y += 15 * k;
    doc.font('Courier-Bold').fontSize(fz(10)).fillColor(INK).text(sale.bill_no, M, y, { lineBreak: false });
    doc.font('Courier').fontSize(fz(8)).fillColor(MUTED).text(dateText(sale.ts), M, y + 1, { width: CW, align: 'right' });
    y += 18 * k;
  } else if (compact) {
    y = M * 0.8;
    drawMark(M, y - 2, 16 * k);
    const nameX = design.showLogo ? M + (logo ? 44 : 22) * k : M;
    doc.font(F.b).fontSize(fz(12)).fillColor(INK).text(company.name || 'Jewelzz', nameX, y, { width: CW * 0.5, ellipsis: true, lineBreak: false });
    doc.font('Courier-Bold').fontSize(fz(10)).fillColor(INK).text(`${opts.title}  ${sale.bill_no}`, M, y, { width: CW, align: 'right' });
    y += 15 * k;
    doc.font(F.r).fontSize(fz(7)).fillColor(MUTED).text(companyLine, M, y, { width: CW * 0.66, ellipsis: true, lineBreak: false });
    doc.font('Courier').fontSize(fz(7)).fillColor(MUTED).text(dateText(sale.ts), M, y, { width: CW, align: 'right' });
    y += 11 * k;
    doc.strokeColor(accent).lineWidth(0.8).moveTo(M, y).lineTo(rightX, y).stroke();
    y += 9 * k;
  } else {
    // letterhead: the paper already carries the shop's name; leave its space untouched
    y = Math.max(M, design.letterheadGapMm * MM);
    doc.font(F.b).fontSize(fz(11)).fillColor(INK).text(opts.title, M, y, { characterSpacing: 1, lineBreak: false });
    doc.font('Courier-Bold').fontSize(fz(11)).fillColor(INK).text(sale.bill_no, M, y, { width: CW, align: 'right' });
    y += 14 * k;
    doc.font('Courier').fontSize(fz(8)).fillColor(MUTED).text(dateText(sale.ts), M, y, { width: CW, align: 'right' });
    doc.strokeColor(accent).lineWidth(0.8).moveTo(M, y + 12 * k).lineTo(rightX, y + 12 * k).stroke();
    y += 20 * k;
  }

  // ─── buyer ───────────────────────────────────────────────────────────
  y = section('buyer', y);
  doc.font(F.b).fontSize(fz(11)).fillColor(INK).text(party.name, M, y, { width: CW, ellipsis: true, lineBreak: false });
  y += 14 * k;
  doc.font(F.r).fontSize(fz(8)).fillColor(MUTED);
  if (design.show.buyerGstin && party.gstin) { doc.text(`GSTIN ${party.gstin}`, M, y, { lineBreak: false }); y += 10 * k; }
  if (design.show.buyerAddress && party.address) { doc.text(party.address, M, y, { width: CW, ellipsis: true, lineBreak: false }); y += 11 * k; }
  doc.text(`State ${party.state_code || '—'}    ·    Place of supply ${sale.party_state || '—'}    ·    ${sale.interstate ? 'IGST · interstate' : 'CGST + SGST'}`, M, y, { lineBreak: false });
  y += 16 * k;

  // ─── items ───────────────────────────────────────────────────────────
  y = section('items', y);
  type Col = { h: string; w: number; align: 'left' | 'right'; cell: (l: Row, i: number) => string };
  const right = (h: string, w: number, cell: (l: Row) => string): Col => ({ h, w: w * k, align: 'right', cell });
  const fixed: Col[] = [
    right('Qty', 18, (l) => String(l.qty || '')),
    right('Weight', 42, wtText),
    right('Rate', 42, (l) => p(l.rate_paise)),
    ...(design.show.making ? [right('Making', 40, (l) => p(l.making_paise + l.wastage_paise))] : []),
    ...(design.show.taxColumns ? [
      right('Taxable', 46, (l) => p(l.taxable_paise)),
      right('Tax', 38, (l) => p(l.cgst_paise + l.sgst_paise + l.igst_paise)),
    ] : []),
    right('Total', 48, (l) => p(l.total_paise)),
  ];
  const numW = 12 * k;
  const itemW = CW - numW - fixed.reduce((s, c) => s + c.w, 0);
  const hsnBelow = design.show.hsn && !compact;
  const hsnText = (l: Row): string => (!design.show.hsn ? '' : hsnBelow ? `\nHSN ${l.hsn}` : `  ·  HSN ${l.hsn}`);
  const cols: Col[] = [
    { h: '#', w: numW, align: 'left', cell: (_l, i) => String(i + 1) },
    { h: 'Item', w: itemW, align: 'left', cell: (l) => `${l.description}${l.stamp ? ` (${l.stamp})` : ''}${hsnText(l)}` },
    ...fixed,
  ];
  // figures are set a size smaller than the item text so nine-digit amounts fit their columns
  const cellFont = (ci: number): void => { doc.font(ci <= 1 ? F.r : 'Courier').fontSize(fz(ci === 1 ? 8 : 7)); };
  const minRowH = 13 * k;
  // a row is as tall as its item text needs (a long name wraps), capped at four lines
  const rowHeight = (l: Row, i: number): number => {
    cellFont(1);
    const h = doc.heightOfString(cols[1].cell(l, i), { width: itemW - 4 });
    return Math.max(minRowH, Math.min(h, fz(8) * 1.2 * 4) + 4 * k);
  };
  const tableHead = (): void => {
    doc.strokeColor(RULE).lineWidth(0.5).moveTo(M, y).lineTo(rightX, y).stroke();
    let x = M;
    doc.font(design.template === 'ledger' ? 'Times-Italic' : F.b).fontSize(fz(7)).fillColor(MUTED);
    for (const c of cols) { doc.text(c.h.toUpperCase(), x, y + 4 * k, { width: c.w, align: c.align, characterSpacing: 0.8, lineBreak: false }); x += c.w; }
    y += 16 * k;
    doc.moveTo(M, y).lineTo(rightX, y).stroke();
    y += 4 * k;
  };
  tableHead();
  lines.forEach((l, i) => {
    const rowH = rowHeight(l, i);
    if (y + rowH > bottom) { doc.addPage(); y = M; tableHead(); }
    let x = M;
    cols.forEach((c, ci) => {
      cellFont(ci);
      doc.fillColor(ci === 0 ? MUTED : INK);
      if (ci === 1) doc.text(c.cell(l, i), x, y, { width: c.w - 4, height: rowH, ellipsis: true });
      else doc.text(c.cell(l, i), x, y + (ci > 1 ? 0.8 * k : 0), { width: c.w, align: c.align, lineBreak: false });
      x += c.w;
    });
    y += rowH;
  });

  // ─── totals ──────────────────────────────────────────────────────────
  const rows = totalRows(sale);
  const og = design.show.oldGold ? pays.filter((x) => x.kind === 'old_gold') : [];
  const needed = (rows.length * 12 + 40 + og.length * 10 + (og.length ? 22 : 0)) * k;
  if (y + needed > bottom) { doc.addPage(); y = M; }
  doc.strokeColor(RULE).lineWidth(0.5).moveTo(M, y).lineTo(rightX, y).stroke();
  y += 8 * k;
  const labelX = rightX - 200 * k; const valueX = rightX - 72 * k;
  for (const r of rows) {
    if (r.kind === 'grand') {
      y += 2 * k;
      doc.strokeColor(accent).lineWidth(0.5);
      doc.moveTo(labelX, y).lineTo(rightX, y).stroke();
      if (design.template === 'ledger') doc.moveTo(labelX, y + 2).lineTo(rightX, y + 2).stroke();
      y += 8 * k;
    }
    if (r.kind === 'strong') { doc.strokeColor(RULE).lineWidth(0.3).moveTo(labelX, y).lineTo(rightX, y).stroke(); y += 4 * k; }
    const bold = !!r.kind; const big = r.kind === 'grand';
    doc.font(bold ? F.b : F.r).fontSize(fz(big ? 10 : 8)).fillColor(bold ? INK : MUTED).text(r.label, labelX, y, { width: 124 * k, align: 'right', lineBreak: false });
    doc.font(bold ? 'Courier-Bold' : 'Courier').fontSize(fz(big ? 12 : 8)).fillColor(bold ? INK : MUTED).text(r.val, valueX, y, { width: 72 * k, align: 'right', lineBreak: false });
    y += (big ? 20 : 11) * k;
  }

  if (og.length) {
    y += 6 * k;
    y = section('old gold / silver received', y);
    doc.font(F.r).fontSize(fz(7)).fillColor(INK);
    for (const o of og) {
      doc.text(ogText(o), M, y, { lineBreak: false });
      y += 10 * k;
    }
  }

  // ─── terms, signature, footer (pinned to the foot of the last page) ───
  const footY = H - 32 * k;
  if (design.show.signature) {
    const sy = footY - 36 * k;
    doc.strokeColor(RULE).lineWidth(0.5).moveTo(rightX - 130 * k, sy + 16 * k).lineTo(rightX, sy + 16 * k).stroke();
    doc.font(F.r).fontSize(fz(7)).fillColor(MUTED);
    doc.text(`For ${company.name || ''}`, rightX - 130 * k, sy - 4 * k, { width: 130 * k, align: 'right', ellipsis: true, lineBreak: false });
    doc.text('Authorised signatory', rightX - 130 * k, sy + 19 * k, { width: 130 * k, align: 'right', lineBreak: false });
  }
  if (design.terms.trim()) {
    const tw = design.show.signature ? CW - 150 * k : CW;
    doc.font(F.r).fontSize(fz(6.5));
    const th = Math.min(doc.heightOfString(design.terms, { width: tw }), 44 * k);
    // terms are dropped rather than printed over the totals when the page is full
    if (footY - 16 * k - th > y) doc.fillColor(MUTED).text(design.terms, M, footY - 16 * k - th, { width: tw, height: th, ellipsis: true });
  }
  doc.strokeColor(accent).lineWidth(0.4).moveTo(M, footY - 12 * k).lineTo(rightX, footY - 12 * k).stroke();
  doc.font(design.template === 'ledger' ? 'Times-Italic' : F.i).fontSize(fz(7)).fillColor(MUTED)
    .text(footer, M, footY - 4 * k, { width: CW, align: 'center', height: 9 * k, ellipsis: true });
  doc.font(F.i).fontSize(fz(7)).fillColor(RULE).text(`p. ${sale.bill_no}`, M, H - 16 * k, { width: CW, align: 'right', lineBreak: false });
}

// 80 mm roll: one column, black only (a thermal head prints no colour). Returns the y where the bill ends.
function drawThermal(doc: PDFKit.PDFDocument, d: InvoiceData, opts: RenderOpts, design: InvoiceDesign): number {
  const { sale, lines, pays, party, company } = d;
  const F = FONTS[design.font];
  const M = 10; const CW = THERMAL_W - 2 * M; const rightX = THERMAL_W - M;
  const BLACK = '#000000';
  let y = 10;
  const center = (text: string, font: string, size: number): void => {
    doc.font(font).fontSize(size).fillColor(BLACK).text(text, M, y, { width: CW, align: 'center' });
    y = doc.y + 2;
  };
  const rule = (): void => {
    doc.strokeColor(BLACK).lineWidth(0.5).dash(2, { space: 2 }).moveTo(M, y).lineTo(rightX, y).stroke().undash();
    y += 5;
  };
  const pair = (label: string, val: string, bold = false, size = 8): void => {
    doc.font(bold ? F.b : F.r).fontSize(size).fillColor(BLACK).text(label, M, y, { width: CW * 0.62, lineBreak: false, ellipsis: true });
    doc.font(bold ? 'Courier-Bold' : 'Courier').fontSize(size).text(val, M, y, { width: CW, align: 'right', lineBreak: false });
    y += size + 3;
  };

  const logo = logoPath(design);
  const header = design.template !== 'letterhead';
  if (header && design.showLogo) {
    let drawn = false;
    if (logo) { try { doc.image(logo, THERMAL_W / 2 - 30, y, { fit: [60, 26], align: 'center' }); drawn = true; } catch { /* unreadable: built-in mark */ } }
    if (!drawn) drawLogoStamp(doc, THERMAL_W / 2 - 11, y, 22);
    y += 30;
  }
  if (header) {
    center(company.name || 'Jewelzz', F.b, 12);
    if (company.address) center(company.address, F.r, 7);
    center(`GSTIN ${company.gstin || '—'}${company.phone ? `  ·  Ph ${company.phone}` : ''}`, F.r, 7);
  }
  y += 2; rule();
  center(opts.title, F.b, 9);
  pair(sale.bill_no, dateText(sale.ts), true, 7.5);
  rule();
  doc.font(F.b).fontSize(8.5).fillColor(BLACK).text(party.name, M, y, { width: CW }); y = doc.y + 1;
  if (design.show.buyerGstin && party.gstin) { doc.font(F.r).fontSize(7).text(`GSTIN ${party.gstin}`, M, y, { width: CW }); y = doc.y + 1; }
  if (design.show.buyerAddress && party.address) { doc.font(F.r).fontSize(7).text(party.address, M, y, { width: CW }); y = doc.y + 1; }
  y += 2; rule();

  lines.forEach((l, i) => {
    doc.font(F.b).fontSize(8).fillColor(BLACK).text(`${i + 1}. ${l.description}${l.stamp ? ` (${l.stamp})` : ''}`, M, y, { width: CW });
    y = doc.y + 1;
    const charges = l.making_paise + l.wastage_paise;
    const bits = [wtText(l) || (l.qty ? `${l.qty} pc` : ''), `@ ${p(l.rate_paise)}`,
      design.show.making && charges ? `making ${p(charges)}` : '', design.show.hsn ? `HSN ${l.hsn}` : ''].filter(Boolean).join('  ');
    doc.font(F.r).fontSize(7).text(bits, M, y, { width: CW }); y = doc.y + 1;
    if (design.show.taxColumns) pair(`taxable ${p(l.taxable_paise)} + tax ${p(l.cgst_paise + l.sgst_paise + l.igst_paise)}`, p(l.total_paise), false, 7);
    else pair('', p(l.total_paise), false, 8);
    y += 2;
  });
  rule();
  for (const r of totalRows(sale)) {
    if (r.kind === 'grand') { y += 1; pair(r.label, r.val, true, 11); y += 2; } else pair(r.label, r.val, r.kind === 'strong');
  }
  const og = design.show.oldGold ? pays.filter((x) => x.kind === 'old_gold') : [];
  if (og.length) {
    y += 2; rule();
    for (const o of og) {
      doc.font(F.r).fontSize(7).fillColor(BLACK)
        .text(`Old ${ogText(o)}`, M, y, { width: CW });
      y = doc.y + 1;
    }
  }
  y += 2; rule();
  if (design.terms.trim()) { doc.font(F.r).fontSize(6.5).fillColor(BLACK).text(design.terms, M, y, { width: CW }); y = doc.y + 4; }
  if (design.show.signature) { y += 18; doc.font(F.r).fontSize(7).fillColor(BLACK).text('Authorised signatory', M, y, { width: CW, align: 'right' }); y = doc.y + 4; }
  doc.font(F.i).fontSize(7).fillColor(BLACK).text(opts.footer ?? design.footer, M, y, { width: CW, align: 'center' });
  return doc.y;
}
