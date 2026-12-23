import type Database from 'better-sqlite3';
import { getDb } from './db';
import { postSale, postPurchase, computeLine } from './txn';
import { postPurchaseBill, convertLot, reverseConvert, pieceByTag, moveStatus, auditRun, auditReconcile, auditConfirmMissing, auditUndoMissing, stockBalance, ON_HAND_SQL } from './inventory';
import { catalogGrid } from './photos';
import { tagCode } from './tagcode';
import { computeAgeing } from './ageing';
import { postKarigarIssue, postKarigarReceipt, payKarigar } from './karigar';
import { createApproval, resolveApproval, createRepair, updateRepairStatus, deliverRepair, createOrder, receiveOrderAdvance, updateOrderStatus } from './pipelines';
import { sendRefiningLot, receiveRefiningLot, cancelRefiningLot } from './refining';
import { runBackupNow } from './backup';
import { printSaleInvoice } from './print';
import { writeCsvSales, writeCsvPurchases } from './export';
import { partyPots, postConversion, recordPayment, postDeposit } from './party-ledger';
import { postReceive } from './receive';
import { fineWeightUg } from '../shared/purity';
import { computeGstr1, computeGstr3b, computeHsnSummary, writeGstr1Csv, writeGstr3bCsv, writeHsnCsv } from './gst';

// ponytail: one long script, each step wrapped in a step() helper.
// Idempotent-ish: uses unique names so re-runs don't collide.

export type SmokeStep = { name: string; ok: boolean; ms: number; detail?: string };

export async function runSmokeTest(): Promise<{ steps: SmokeStep[]; passed: number; failed: number }> {
  const db = getDb();
  const steps: SmokeStep[] = [];
  const run = 'S' + Math.floor(Date.now() / 1000).toString(36).toUpperCase();

  async function step(name: string, fn: () => any | Promise<any>) {
    const t0 = Date.now();
    try {
      const detail = await fn();
      steps.push({ name, ok: true, ms: Date.now() - t0, detail: detail ? String(detail) : undefined });
    } catch (e: any) {
      steps.push({ name, ok: false, ms: Date.now() - t0, detail: e?.message ?? String(e) });
    }
  }

  // ── company baseline
  await step('company: ensure state code set', () => {
    let c = db.prepare('SELECT id, state_code FROM companies ORDER BY id LIMIT 1').get() as any;
    if (!c) {
      db.prepare(`INSERT INTO companies (name, gstin, state_code) VALUES ('Jewelzz Demo Jewellers', '00AAAAA0000A1Z0', '27')`).run();
      c = db.prepare('SELECT id, state_code FROM companies ORDER BY id LIMIT 1').get();
      return `created company id=${c.id} state=${c.state_code}`;
    }
    if (!c.state_code || c.state_code === '00') {
      db.prepare('UPDATE companies SET state_code = ? WHERE id = ?').run('27', c.id);
      return 'set state=27';
    }
    return `state=${c.state_code}`;
  });

  // ── party creation (customer intra-state, customer inter-state, supplier)
  let customerId = 0, interCustomerId = 0, supplierId = 0;
  await step('party: create intrastate customer', () => {
    const co = db.prepare('SELECT state_code FROM companies LIMIT 1').get() as any;
    const r = db.prepare(
      `INSERT INTO parties (name, role, state_code, phone, address) VALUES (?, 'customer', ?, ?, ?) RETURNING id`,
    ).get(`Smoke Intra ${run}`, co.state_code, '9999900001', 'Test addr') as any;
    customerId = r.id;
    return `id=${customerId}`;
  });
  await step('party: create interstate customer', () => {
    const r = db.prepare(
      `INSERT INTO parties (name, role, state_code, phone) VALUES (?, 'customer', '29', ?) RETURNING id`,
    ).get(`Smoke Inter ${run}`, '9999900002') as any;
    interCustomerId = r.id;
    return `id=${interCustomerId}`;
  });
  await step('party: create supplier', () => {
    const co = db.prepare('SELECT state_code FROM companies LIMIT 1').get() as any;
    const r = db.prepare(
      `INSERT INTO parties (name, role, state_code) VALUES (?, 'supplier', ?) RETURNING id`,
    ).get(`Smoke Supplier ${run}`, co.state_code) as any;
    supplierId = r.id;
    return `id=${supplierId}`;
  });

  // ── item creation across all 4 categories
  const items: Record<string, number> = {};
  const mk = (sku: string, name: string, category: string, unit: string, stamp: string | null,
              labourMode: string, labourValue: number, wastageMode: string, wastageValue: number) => {
    const r = db.prepare(
      `INSERT INTO items (sku, name, category, unit, stamp, hsn, gst_bp,
                          labour_mode, labour_value, wastage_mode, wastage_value)
       VALUES (?, ?, ?, ?, ?, ?, 300, ?, ?, ?, ?) RETURNING id`,
    ).get(sku, name, category, unit, stamp, category === 'stone' ? '7102' : '7113',
          labourMode, labourValue, wastageMode, wastageValue) as any;
    return r.id;
  };
  await step('item: gold 22k', () => { items.gold = mk(`SM-G-${run}`, `Smoke Gold ${run}`, 'gold', 'gms', '22k', 'pct', 1200, 'pct', 200); return items.gold; });
  await step('item: silver 925', () => { items.silver = mk(`SM-S-${run}`, `Smoke Silver ${run}`, 'silver', 'gms', '925', 'per_gram', 5000, 'per_gram', 500); return items.silver; });
  await step('item: stone carat', () => { items.stone = mk(`SM-D-${run}`, `Smoke Stone ${run}`, 'stone', 'carat', null, 'per_pcs', 500000, 'per_pcs', 0); return items.stone; });
  await step('item: artificial pcs', () => { items.art = mk(`SM-A-${run}`, `Smoke Art ${run}`, 'artificial', 'pcs', null, 'per_pcs', 20000, 'per_pcs', 0); return items.art; });

  await step('item constraint: reject stamp on stone', () => {
    try {
      db.prepare(`INSERT INTO items (sku, name, category, unit, stamp, labour_mode, wastage_mode) VALUES ('BAD','x','stone','carat','22k','per_pcs','per_pcs')`).run();
      throw new Error('constraint should have blocked stamp on stone');
    } catch (e: any) {
      if (!/CHECK/.test(e.message)) throw e;
      return 'CHECK triggered';
    }
  });
  await step('item constraint: reject missing stamp on gold', () => {
    try {
      db.prepare(`INSERT INTO items (sku, name, category, unit, labour_mode, wastage_mode) VALUES ('BAD2','x','gold','gms','pct','pct')`).run();
      throw new Error('should have blocked missing stamp on gold');
    } catch (e: any) {
      if (!/CHECK/.test(e.message)) throw e;
      return 'CHECK triggered';
    }
  });

  // ── FTS5 search
  await step('search: FTS5 finds item by prefix', () => {
    const rows = db.prepare(
      `SELECT i.id FROM items_fts f JOIN items i ON i.id = f.rowid WHERE items_fts MATCH ? LIMIT 5`,
    ).all(`"Smoke"* "Gold"*`) as any[];
    if (rows.length === 0) throw new Error('no hits');
    return `${rows.length} hit(s)`;
  });
  await step('search: FTS5 finds party by prefix', () => {
    const rows = db.prepare(
      `SELECT p.id FROM parties_fts f JOIN parties p ON p.id = f.rowid WHERE parties_fts MATCH ? LIMIT 5`,
    ).all(`"Smoke"* "Intra"*`) as any[];
    if (rows.length === 0) throw new Error('no hits');
    return `${rows.length} hit(s)`;
  });

  // ── stock adjustment (populate opening stock for gold + silver)
  await step('migration 0010: weight columns are *_ug and hold micrograms', () => {
    const cols = (db.prepare(`PRAGMA table_info(items)`).all() as any[]).map((c) => c.name);
    if (!cols.includes('stock_wt_ug') || cols.includes('stock_wt_mg')) throw new Error(`items cols: ${cols.join(',')}`);
    const id = (db.prepare(
      `INSERT INTO items (sku, name, category, unit, stamp, hsn, gst_bp, labour_mode, labour_value, wastage_mode, wastage_value, stock_wt_ug)
       VALUES (?, 'mig probe', 'gold', 'gms', '22k', '7113', 300, 'pct', 0, 'pct', 0, 2500000) RETURNING id`,
    ).get(`SM-MIG-${run}`) as any).id;
    try {
      const got = (db.prepare('SELECT stock_wt_ug w FROM items WHERE id = ?').get(id) as any).w;
      if (got !== 2_500_000) throw new Error(`got ${got}`);
      return '2.5g = 2500000 ug';
    } finally {
      db.prepare('DELETE FROM items WHERE id = ?').run(id);
    }
  });

  await step('stock: adjust gold +25g / +5 pcs', () => {
    db.transaction(() => {
      db.prepare(`INSERT INTO stock_adjustments (item_id, delta_qty, delta_wt_ug, reason, actor) VALUES (?, 5, 25000000, 'smoke opening', 'smoke')`).run(items.gold);
      db.prepare(`UPDATE items SET stock_qty = stock_qty + 5, stock_wt_ug = stock_wt_ug + 25000000 WHERE id = ?`).run(items.gold);
    })();
    const it = db.prepare('SELECT stock_qty, stock_wt_ug FROM items WHERE id = ?').get(items.gold) as any;
    if (it.stock_qty < 5 || it.stock_wt_ug < 25_000_000) throw new Error(`unexpected stock ${JSON.stringify(it)}`);
    return `qty=${it.stock_qty} wt_ug=${it.stock_wt_ug}`;
  });
  await step('stock: adjust silver +100g / +10 pcs', () => {
    db.transaction(() => {
      db.prepare(`INSERT INTO stock_adjustments (item_id, delta_qty, delta_wt_ug, reason, actor) VALUES (?, 10, 100000000, 'smoke opening', 'smoke')`).run(items.silver);
      db.prepare(`UPDATE items SET stock_qty = stock_qty + 10, stock_wt_ug = stock_wt_ug + 100000000 WHERE id = ?`).run(items.silver);
    })();
    return 'ok';
  });

  // ── purchase (metal-in) + verify metal ledger + party balance
  let purchaseId = 0;
  await step('purchase: post gold purchase 50g @ 5500', async () => {
    const res = postPurchase(db, {
      partyId: supplierId,
      refNo: `PO-${run}`,
      notes: 'smoke purchase',
      paidCashPaise: 10000000,   // ₹1,00,000
      paidBankPaise: 0,
      lines: [{
        itemId: items.gold,
        description: 'Gold bar 22k',
        category: 'gold', unit: 'gms', stamp: '22k', hsn: '7113',
        qty: 1, weightUg: 50_000_000, ratePaise: 550000, gstBp: 300,
      }],
    });
    purchaseId = res.id;
    // total = 50 * 5500 = 275000. +3% GST = 275000 * 0.03 = 8250. total = 283250. balance = 283250 - 100000 = 183250
    if (res.totalPaise !== 27500000 + 825000) throw new Error(`total mismatch: ${res.totalPaise}`);
    if (res.balancePaise !== res.totalPaise - 10000000) throw new Error(`balance mismatch: ${res.balancePaise}`);
    return `total=${res.totalPaise} bal=${res.balancePaise}`;
  });

  await step('metal ledger: gold-22k has +50_000_000µg from purchase', () => {
    const row = db.prepare(
      `SELECT SUM(debit_ug) as inUg, SUM(credit_ug) as outUg FROM metal_ledger WHERE category='gold' AND stamp='22k'`,
    ).get() as any;
    const bal = (row.inUg ?? 0) - (row.outUg ?? 0);
    if (bal < 50_000_000) throw new Error(`bal=${bal}µg (expected >=50_000_000)`);
    return `net=${bal}µg`;
  });

  await step('items table: gold stock reflects purchase', () => {
    const it = db.prepare('SELECT stock_qty, stock_wt_ug FROM items WHERE id = ?').get(items.gold) as any;
    // opening 5/25g + purchase 1/50g = 6 qty / 75g
    if (it.stock_qty !== 6 || it.stock_wt_ug !== 75_000_000) throw new Error(`stock ${JSON.stringify(it)}`);
    return `qty=${it.stock_qty} wt=${it.stock_wt_ug}µg`;
  });

  // ── sale (intra-state, multi-line, cash + bank + old-gold)
  let saleId = 0, billNo = '';
  await step('sale: post intra-state sale (gold + silver + stone) with cash+bank+old-gold', async () => {
    const res = postSale(db, {
      partyId: customerId,
      notes: 'smoke sale',
      discountPaise: 0,
      roundOffPaise: 0,
      lines: [
        {
          itemId: items.gold,
          description: 'Gold chain 22k',
          category: 'gold', unit: 'gms', stamp: '22k', hsn: '7113',
          qty: 1, weightUg: 10_000_000, ratePaise: 600000,   // 10g @ ₹6000 = 60,000
          makingMode: 'pct', makingValue: 1200,          // 12% = 7200
          wastageMode: 'pct', wastageValue: 200,         // 2% = 1200
          gstBp: 300,
        },
        {
          itemId: items.silver,
          description: 'Silver ring 925',
          category: 'silver', unit: 'gms', stamp: '925', hsn: '7113',
          qty: 1, weightUg: 20_000_000, ratePaise: 8000,      // 20g @ ₹80 = 1600
          makingMode: 'per_gram', makingValue: 5000,     // ₹50/g * 20g = 1000
          wastageMode: 'per_gram', wastageValue: 500,    // ₹5/g * 20g = 100
          gstBp: 300,
        },
        {
          itemId: items.stone,
          description: 'Solitaire 0.5ct',
          category: 'stone', unit: 'carat', stamp: null, hsn: '7102',
          qty: 1, weightUg: 100_000, ratePaise: 500000,      // 0.5ct * ₹5000/ct = 2500
          makingMode: 'per_pcs', makingValue: 50000,     // ₹500 * 1 = 500
          wastageMode: 'per_pcs', wastageValue: 0,
          gstBp: 300,
        },
      ],
      payments: [
        { kind: 'cash', amountPaise: 3000000 },
        { kind: 'bank', amountPaise: 3000000, note: 'UPI' },
        { kind: 'old_gold', metalCategory: 'gold', metalStamp: '22k', metalWeightUg: 2_000_000, metalRatePaise: 550000 }, // 2g @ ₹5500 = 11000
      ],
    });
    saleId = res.id;
    billNo = res.billNo;
    // gold line: metal 60000 + making 7200 + wastage 1200 = 68400. gst = round(68400*0.03) = 2052
    // silver: 1600+1000+100=2700. gst=81.
    // stone: 2500+500+0=3000. gst=90.
    // subtotal = 68400+2700+3000 = 74100. gst_sum = 2223. total = 76323
    // paid = 30000 (cash) + 30000 (bank) + 11000 (old-gold) = 71000. balance = 5323
    if (res.totalPaise !== 7632300) throw new Error(`total=${res.totalPaise} expected 7632300`);
    if (res.balancePaise !== 532300) throw new Error(`balance=${res.balancePaise} expected 532300`);
    return `${res.billNo} total=${res.totalPaise} bal=${res.balancePaise}`;
  });

  await step('sale: cgst+sgst split (no igst) intra-state', () => {
    const s = db.prepare('SELECT cgst_paise, sgst_paise, igst_paise FROM sales WHERE id = ?').get(saleId) as any;
    if (s.igst_paise !== 0) throw new Error(`igst=${s.igst_paise}, expected 0`);
    if (s.cgst_paise + s.sgst_paise === 0) throw new Error('cgst+sgst is zero');
    return `cgst=${s.cgst_paise} sgst=${s.sgst_paise}`;
  });

  await step('cash ledger: sale added ₹30000 cash-in', () => {
    const row = db.prepare(
      `SELECT SUM(debit_paise) - SUM(credit_paise) as bal FROM cash_ledger WHERE ref_type='sale' AND ref_id=?`,
    ).get(saleId) as any;
    if (row.bal !== 3000000) throw new Error(`cash net=${row.bal} expected 3000000`);
    return `net=${row.bal}`;
  });

  await step('metal ledger: gold-22k credited 10g, debited 2g old-gold, silver-925 credited 20g, stone credited 0.5ct(=100000µg)', () => {
    // ref_id in metal_ledger is scoped by ref_type (sale.id and purchase.id can
    // coincidentally share a value — both tables autoincrement independently).
    // Filter by ref_type IN (sale rows) so we only see the current sale's movements.
    const g = db.prepare(
      `SELECT SUM(credit_ug) c, SUM(debit_ug) d FROM metal_ledger
       WHERE category='gold' AND stamp='22k'
         AND ref_id=? AND ref_type IN ('sale','sale-old-gold')`,
    ).get(saleId) as any;
    if (g.c !== 10_000_000) throw new Error(`gold out ${g.c}, expected 10_000_000`);
    if (g.d !== 2_000_000) throw new Error(`gold in ${g.d}, expected 2_000_000`);
    const s = db.prepare(
      `SELECT SUM(credit_ug) c FROM metal_ledger
       WHERE category='silver' AND stamp='925'
         AND ref_id=? AND ref_type IN ('sale','sale-old-gold')`,
    ).get(saleId) as any;
    if (s.c !== 20_000_000) throw new Error(`silver out ${s.c}, expected 20_000_000`);
    const st = db.prepare(
      `SELECT SUM(credit_ug) c FROM metal_ledger
       WHERE category='stone'
         AND ref_id=? AND ref_type IN ('sale','sale-old-gold')`,
    ).get(saleId) as any;
    if (st.c !== 100_000) throw new Error(`stone out ${st.c}, expected 100_000`);
    return 'all buckets correct';
  });

  await step('party ledger: customer owes balance', () => {
    const row = db.prepare(
      `SELECT SUM(debit) - SUM(credit) as bal FROM party_ledger WHERE party_id=? AND kind='cash'`,
    ).get(customerId) as any;
    if (row.bal !== 532300) throw new Error(`party cash bal=${row.bal} expected 532300`);
    return `bal=${row.bal}`;
  });

  await step('items table: sale decremented gold stock', () => {
    const it = db.prepare('SELECT stock_qty, stock_wt_ug FROM items WHERE id = ?').get(items.gold) as any;
    // before sale: 6/75g, sold 1/10g → 5/65g
    if (it.stock_qty !== 5 || it.stock_wt_ug !== 65_000_000) throw new Error(`stock ${JSON.stringify(it)}`);
    return `qty=${it.stock_qty} wt=${it.stock_wt_ug}µg`;
  });

  // ── interstate sale → IGST path
  await step('sale: post interstate sale (silver only)', async () => {
    const res = postSale(db, {
      partyId: interCustomerId,
      notes: 'smoke inter',
      discountPaise: 0,
      roundOffPaise: 0,
      lines: [{
        itemId: items.silver,
        description: 'Silver bracelet',
        category: 'silver', unit: 'gms', stamp: '925', hsn: '7113',
        qty: 1, weightUg: 10_000_000, ratePaise: 8000,
        makingMode: 'per_gram', makingValue: 5000,
        wastageMode: 'per_gram', wastageValue: 500,
        gstBp: 300,
      }],
      payments: [],
    });
    const s = db.prepare('SELECT interstate, cgst_paise, sgst_paise, igst_paise FROM sales WHERE id = ?').get(res.id) as any;
    if (!s.interstate) throw new Error('interstate flag not set');
    if (s.igst_paise === 0) throw new Error('igst is zero');
    if (s.cgst_paise !== 0 || s.sgst_paise !== 0) throw new Error('cgst/sgst should be zero');
    return `igst=${s.igst_paise}`;
  });

  // ── karigar cycle: create, issue, receipt (settles + wastage + labour), pay
  let karigarId = 0, issueId = 0, receiptId = 0;
  await step('karigar: create', () => {
    const r = db.prepare(
      `INSERT INTO karigars (name, phone, default_labour_mode, default_labour_value)
       VALUES (?, ?, 'per_gram', 5000) RETURNING id`,
    ).get(`Smoke Karigar ${run}`, '9999900003') as any;
    karigarId = r.id;
    return `id=${karigarId}`;
  });

  await step('karigar: issue 20g gold-22k', () => {
    const r = postKarigarIssue(db, {
      karigarId,
      purpose: 'smoke test',
      notes: '',
      lines: [{ category: 'gold', stamp: '22k', weightUg: 20_000_000, note: '' }],
    });
    issueId = r.id;
    return `${r.slipNo}`;
  });

  await step('karigar ledger: karigar owes 20g gold-22k', () => {
    const row = db.prepare(
      `SELECT SUM(debit)-SUM(credit) AS bal FROM karigar_ledger WHERE karigar_id=? AND kind='metal' AND category='gold' AND stamp='22k'`,
    ).get(karigarId) as any;
    if (row.bal !== 20_000_000) throw new Error(`bal=${row.bal} expected 20_000_000`);
    return `bal=${row.bal}µg`;
  });

  await step('metal ledger: shop metal -20g gold-22k from issue', () => {
    const row = db.prepare(
      `SELECT SUM(credit_ug) AS out FROM metal_ledger WHERE ref_type='karigar_issue' AND ref_id=? AND category='gold' AND stamp='22k'`,
    ).get(issueId) as any;
    if (row.out !== 20_000_000) throw new Error(`out=${row.out} expected 20_000_000`);
    return `out=${row.out}µg`;
  });

  await step('karigar: receive 19g finished + 1g wastage + ₹5000 labour', () => {
    const r = postKarigarReceipt(db, {
      karigarId,
      relatedIssueId: issueId,
      labourPaise: 500000,
      notes: '',
      lines: [{
        itemId: null,
        category: 'gold', stamp: '22k',
        qty: 0, weightUg: 19_000_000, wastageUg: 1_000_000, note: '',
      }],
    });
    receiptId = r.id;
    return `${r.slipNo}`;
  });

  await step('karigar ledger: metal debt now zero (received+wastage=issued)', () => {
    const row = db.prepare(
      `SELECT SUM(debit)-SUM(credit) AS bal FROM karigar_ledger WHERE karigar_id=? AND kind='metal' AND category='gold' AND stamp='22k'`,
    ).get(karigarId) as any;
    if (row.bal !== 0) throw new Error(`bal=${row.bal} expected 0`);
    return `bal=0`;
  });

  await step('karigar ledger: cash credit ₹5000 (shop owes labour)', () => {
    const row = db.prepare(
      `SELECT SUM(debit)-SUM(credit) AS bal FROM karigar_ledger WHERE karigar_id=? AND kind='cash'`,
    ).get(karigarId) as any;
    if (row.bal !== -500000) throw new Error(`bal=${row.bal} expected -500000`);
    return `bal=${row.bal}`;
  });

  await step('metal ledger: shop metal +19g gold-22k from receipt (wastage NOT re-credited)', () => {
    const row = db.prepare(
      `SELECT SUM(debit_ug) AS inUg FROM metal_ledger WHERE ref_type='karigar_receipt' AND ref_id=? AND category='gold' AND stamp='22k'`,
    ).get(receiptId) as any;
    if (row.inUg !== 19_000_000) throw new Error(`in=${row.inUg} expected 19_000_000`);
    return `in=${row.inUg}µg`;
  });

  await step('karigar: pay labour ₹5000, cash balance zero', () => {
    payKarigar(db, { karigarId, amountPaise: 500000, note: 'smoke pay' });
    const row = db.prepare(
      `SELECT SUM(debit)-SUM(credit) AS bal FROM karigar_ledger WHERE karigar_id=? AND kind='cash'`,
    ).get(karigarId) as any;
    if (row.bal !== 0) throw new Error(`bal=${row.bal} expected 0`);
    return 'settled';
  });

  await step('cash ledger: karigar_pay recorded ₹5000 out', () => {
    const row = db.prepare(
      `SELECT SUM(credit_paise) AS out FROM cash_ledger WHERE ref_type='karigar_pay'`,
    ).get() as any;
    if ((row.out ?? 0) < 500000) throw new Error(`out=${row.out} expected >=500000`);
    return `out=${row.out}`;
  });

  // ── approval / repair / order pipelines
  let approvalId = 0, repairId = 0, orderId = 0;

  await step('approval: create with 1 gold item then return (stock restored)', () => {
    // baseline stock
    const before = db.prepare('SELECT stock_qty, stock_wt_ug FROM items WHERE id = ?').get(items.gold) as any;
    const r = createApproval(db, {
      partyId: customerId,
      promisedReturnDate: '2026-10-15',
      notes: 'smoke approval',
      lines: [{ itemId: items.gold, category: 'gold', stamp: '22k', qty: 1, weightUg: 5_000_000, note: '' }],
    });
    approvalId = r.id;
    const mid = db.prepare('SELECT stock_qty, stock_wt_ug FROM items WHERE id = ?').get(items.gold) as any;
    if (mid.stock_qty !== before.stock_qty - 1 || mid.stock_wt_ug !== before.stock_wt_ug - 5_000_000) {
      throw new Error(`stock not decremented: before ${JSON.stringify(before)} mid ${JSON.stringify(mid)}`);
    }
    resolveApproval(db, { id: r.id, status: 'returned' });
    const after = db.prepare('SELECT stock_qty, stock_wt_ug FROM items WHERE id = ?').get(items.gold) as any;
    if (after.stock_qty !== before.stock_qty || after.stock_wt_ug !== before.stock_wt_ug) {
      throw new Error(`stock not restored: before ${JSON.stringify(before)} after ${JSON.stringify(after)}`);
    }
    return `${r.slipNo} returned, stock restored`;
  });

  await step('approval: create + resolve as sold (stock stays out)', () => {
    const before = db.prepare('SELECT stock_qty FROM items WHERE id = ?').get(items.gold) as any;
    const r = createApproval(db, {
      partyId: customerId,
      promisedReturnDate: '',
      notes: '',
      lines: [{ itemId: items.gold, category: 'gold', stamp: '22k', qty: 1, weightUg: 5_000_000, note: '' }],
    });
    resolveApproval(db, { id: r.id, status: 'sold' });
    const after = db.prepare('SELECT stock_qty FROM items WHERE id = ?').get(items.gold) as any;
    if (after.stock_qty !== before.stock_qty - 1) throw new Error('sold approval should leave stock decremented');
    return `${r.slipNo} sold`;
  });

  await step('repair: create → in_progress → ready → deliver with cash', () => {
    const r = createRepair(db, {
      partyId: customerId,
      description: 'smoke repair — clasp fix',
      customerMaterialCategory: 'gold',
      customerMaterialStamp: '22k',
      customerMaterialWeightUg: 3_000_000,
      karigarId: null,
      additionPaise: 0,
      labourPaise: 100000,   // ₹1,000
      promisedDate: '2026-10-10',
      notes: '',
    });
    repairId = r.id;
    updateRepairStatus(db, { id: r.id, status: 'in_progress' });
    updateRepairStatus(db, { id: r.id, status: 'ready' });
    const res = deliverRepair(db, { id: r.id, paidCashPaise: 100000, paidBankPaise: 0 });
    if (res.balancePaise !== 0) throw new Error(`balance ${res.balancePaise} expected 0`);
    return `${r.slipNo} delivered, balance 0`;
  });

  await step('repair: cash ledger got ₹1000 debit for repair', () => {
    const row = db.prepare(
      `SELECT SUM(debit_paise) AS inP FROM cash_ledger WHERE ref_type='repair' AND ref_id=?`,
    ).get(repairId) as any;
    if (row.inP !== 100000) throw new Error(`cash in ${row.inP}, expected 100000`);
    return `+${row.inP} paise`;
  });

  await step('order: create → advance ₹5000 → start → ready → delivered', () => {
    const r = createOrder(db, {
      partyId: customerId,
      spec: 'smoke test 22k ring 8g',
      estimatedPaise: 5000000,   // ₹50,000
      karigarId: null,
      promisedDate: '2026-10-20',
      notes: '',
    });
    orderId = r.id;
    const a = receiveOrderAdvance(db, { id: r.id, amountPaise: 500000 });
    if (a.advanceTotalPaise !== 500000) throw new Error(`advance ${a.advanceTotalPaise} expected 500000`);
    updateOrderStatus(db, { id: r.id, status: 'in_progress' });
    updateOrderStatus(db, { id: r.id, status: 'ready' });
    updateOrderStatus(db, { id: r.id, status: 'delivered' });
    return `${r.slipNo} delivered with ₹5000 advance`;
  });

  await step('order: advance wrote cash + party ledger rows', () => {
    const cash = db.prepare(
      `SELECT SUM(debit_paise) AS inP FROM cash_ledger WHERE ref_type='order_advance' AND ref_id=?`,
    ).get(orderId) as any;
    if (cash.inP !== 500000) throw new Error(`cash in ${cash.inP}, expected 500000`);
    const pl = db.prepare(
      `SELECT SUM(credit) AS c FROM party_ledger WHERE ref_type='order_advance' AND ref_id=?`,
    ).get(orderId) as any;
    if (pl.c !== 500000) throw new Error(`party credit ${pl.c}, expected 500000`);
    return `cash +${cash.inP} party credit +${pl.c}`;
  });

  // ── refining: send 50g gold-22k scrap, receive 48g pure 24k (2g loss = 4%)
  let refiningId = 0;
  await step('refining: send 50g gold-22k to refiner', () => {
    const r = sendRefiningLot(db, {
      refinerPartyId: supplierId,
      sentCategory: 'gold',
      sentStamp: '22k',
      sentWeightUg: 50_000_000,
      notes: 'smoke refining',
    });
    refiningId = r.id;
    return `${r.slipNo}`;
  });

  await step('refining: metal ledger shows -50g gold-22k on send', () => {
    const row = db.prepare(
      `SELECT SUM(credit_ug) AS out FROM metal_ledger WHERE ref_type='refining_send' AND ref_id=?`,
    ).get(refiningId) as any;
    if (row.out !== 50_000_000) throw new Error(`expected -50_000_000µg, got ${row.out}`);
    return `-${row.out}µg`;
  });

  await step('refining: party ledger shows refiner owes 50g metal on send', () => {
    const row = db.prepare(
      `SELECT SUM(debit) AS d FROM party_ledger WHERE ref_type='refining_send' AND ref_id=? AND kind='metal'`,
    ).get(refiningId) as any;
    if (row.d !== 50_000_000) throw new Error(`expected debit 50_000_000, got ${row.d}`);
    return `debit ${row.d}µg`;
  });

  await step('refining: receive 48g pure 24k + ₹1000 charges, ₹500 paid', () => {
    const r = receiveRefiningLot(db, {
      id: refiningId,
      receivedCategory: 'gold',
      receivedStamp: '24k',
      receivedWeightUg: 48_000_000,
      chargesPaise: 100000,
      paidCashPaise: 50000,
    });
    if (r.lossUg !== 2_000_000) throw new Error(`loss ${r.lossUg}µg expected 2_000_000`);
    if (r.chargesBalancePaise !== 50000) throw new Error(`charges balance ${r.chargesBalancePaise} expected 50000`);
    return `loss=${r.lossUg}µg, charges balance=${r.chargesBalancePaise}`;
  });

  await step('refining: metal ledger got +48g gold-24k on receive', () => {
    const row = db.prepare(
      `SELECT SUM(debit_ug) AS inUg FROM metal_ledger WHERE ref_type='refining_receive' AND ref_id=? AND category='gold' AND stamp='24k'`,
    ).get(refiningId) as any;
    if (row.inUg !== 48_000_000) throw new Error(`expected +48_000_000µg, got ${row.inUg}`);
    return `+${row.inUg}µg`;
  });

  await step('refining: refiner metal debt settled to zero (party_ledger)', () => {
    const row = db.prepare(
      `SELECT SUM(debit)-SUM(credit) AS bal FROM party_ledger WHERE party_id=? AND kind='metal' AND category='gold' AND stamp='22k'`,
    ).get(supplierId) as any;
    if ((row.bal ?? 0) !== 0) throw new Error(`bal=${row.bal} expected 0`);
    return 'settled';
  });

  await step('refining: cash ledger has ₹500 charges out + party owes ₹500', () => {
    const cash = db.prepare(
      `SELECT SUM(credit_paise) AS out FROM cash_ledger WHERE ref_type='refining_charges' AND ref_id=?`,
    ).get(refiningId) as any;
    if (cash.out !== 50000) throw new Error(`cash out ${cash.out} expected 50000`);
    const pl = db.prepare(
      `SELECT SUM(credit) AS c FROM party_ledger WHERE ref_type='refining_charges' AND ref_id=? AND kind='cash'`,
    ).get(refiningId) as any;
    if (pl.c !== 50000) throw new Error(`party credit ${pl.c} expected 50000`);
    return `cash -${cash.out}, party owes ${pl.c}`;
  });

  await step('refining: guard rejects double-receipt', () => {
    try {
      receiveRefiningLot(db, {
        id: refiningId, receivedCategory: 'gold', receivedStamp: '24k',
        receivedWeightUg: 1_000_000, chargesPaise: 0, paidCashPaise: 0,
      });
      throw new Error('should have rejected already-received lot');
    } catch (e: any) {
      if (!/already/i.test(e.message)) throw e;
      return 'rejected';
    }
  });

  await step('refining: cancel of another lot restores metal', () => {
    const cancelLot = sendRefiningLot(db, {
      refinerPartyId: supplierId,
      sentCategory: 'silver',
      sentStamp: '925',
      sentWeightUg: 20_000_000,
      notes: 'to cancel',
    });
    const before = db.prepare(
      `SELECT SUM(debit_ug)-SUM(credit_ug) AS bal FROM metal_ledger WHERE category='silver' AND stamp='925'`,
    ).get() as any;
    cancelRefiningLot(db, cancelLot.id);
    const after = db.prepare(
      `SELECT SUM(debit_ug)-SUM(credit_ug) AS bal FROM metal_ledger WHERE category='silver' AND stamp='925'`,
    ).get() as any;
    if ((after.bal ?? 0) - (before.bal ?? 0) !== 20_000_000) {
      throw new Error(`silver not restored: before=${before.bal} after=${after.bal}`);
    }
    return `restored 20000000µg`;
  });

  await step('pipeline guard: repair cannot be delivered twice', () => {
    try {
      deliverRepair(db, { id: repairId, paidCashPaise: 100, paidBankPaise: 0 });
      throw new Error('should have rejected double-delivery');
    } catch (e: any) {
      if (!/already delivered/i.test(e.message)) throw e;
      return 'rejected as expected';
    }
  });

  // ── print + exports + backup
  await step('print: A5 invoice PDF written', async () => {
    const r = await printSaleInvoice(db, saleId);
    if (!r.path.endsWith('.pdf')) throw new Error(`bad path ${r.path}`);
    return r.path;
  });

  await step('export: sales CSV', () => {
    const r = writeCsvSales(db, {});
    return r.path;
  });
  await step('export: purchases CSV', () => {
    const r = writeCsvPurchases(db, {});
    return r.path;
  });

  // ── GST reports across the smoke's own sales window
  await step('gst: GSTR-1 view returns rows including smoke sale', () => {
    const rows = computeGstr1(db, {});
    const hit = rows.find((r) => r.billNo === billNo);
    if (!hit) throw new Error('smoke sale missing from GSTR-1');
    // intrastate: cgst+sgst != 0, igst == 0
    if (hit.igstPaise !== 0) throw new Error(`igst=${hit.igstPaise}, expected 0`);
    if (hit.cgstPaise + hit.sgstPaise === 0) throw new Error('cgst+sgst is zero');
    return `${rows.length} rows total`;
  });
  await step('gst: GSTR-3B outward totals reconcile', () => {
    const s = computeGstr3b(db, {});
    // sum of taxable = subtotal_paise of all sales; sum of cgst+sgst+igst matches sales header sums
    const row = db.prepare(
      `SELECT COALESCE(SUM(subtotal_paise),0) as t, COALESCE(SUM(cgst_paise),0) as c,
              COALESCE(SUM(sgst_paise),0) as s, COALESCE(SUM(igst_paise),0) as i
       FROM sales`,
    ).get() as any;
    if (s.outward.taxablePaise !== row.t) throw new Error(`taxable mismatch: ${s.outward.taxablePaise} vs ${row.t}`);
    if (s.outward.cgstPaise !== row.c || s.outward.sgstPaise !== row.s || s.outward.igstPaise !== row.i) {
      throw new Error('gst breakdown mismatch');
    }
    return `taxable=${s.outward.taxablePaise} cgst=${s.outward.cgstPaise} sgst=${s.outward.sgstPaise} igst=${s.outward.igstPaise}`;
  });
  await step('gst: HSN summary rows exist for smoke sale lines', () => {
    const rows = computeHsnSummary(db, {});
    if (rows.length === 0) throw new Error('empty hsn summary');
    return `${rows.length} hsn rows`;
  });
  await step('gst: CSV exports write files', () => {
    const base = (p: string) => p.split(/[\\/]/).pop() ?? p;
    const a = writeGstr1Csv(db, {});
    const b = writeGstr3bCsv(db, {});
    const c = writeHsnCsv(db, {});
    return `${base(a.path)} · ${base(b.path)} · ${base(c.path)}`;
  });

  await step('backup: manual backup', async () => {
    const r = await runBackupNow();
    if (r.bytes < 1024) throw new Error(`suspiciously small: ${r.bytes}`);
    return `${(r.bytes / 1024).toFixed(1)}KiB`;
  });

  // ── final invariant: sum(subtotal+gst-discount+roundoff) equals sum(sales.total_paise)
  await step('invariant: sales totals reconcile', () => {
    const rows = db.prepare(
      `SELECT subtotal_paise+cgst_paise+sgst_paise+igst_paise-discount_paise+round_off_paise AS computed, total_paise FROM sales`,
    ).all() as any[];
    const mismatches = rows.filter((r) => r.computed !== r.total_paise);
    if (mismatches.length) throw new Error(`${mismatches.length} sales rows fail reconciliation`);
    return `${rows.length} sales ok`;
  });

  // ── inventory schema (migration 0011)
  await step('inventory schema: bill -> lot -> piece persist; CHECKs reject bad rows', () => {
    const bad = (label: string, sql: string, args: any[]) => {
      try { db.prepare(sql).run(...args); } catch (e: any) { if (/CHECK/.test(e.message)) return; throw e; }
      throw new Error(`${label} should have been rejected`);
    };
    const now = Math.floor(Date.now() / 1000);
    const itemId = (db.prepare(
      `INSERT INTO items (sku, name, category, unit, stamp, labour_mode, wastage_mode,
                          labour_purchase_value, labour_sale_value, wastage_purchase_value, wastage_sale_value)
       VALUES (?, ?, 'gold', 'gms', '22k', 'pct', 'pct', 100, 200, 10, 20) RETURNING id`,
    ).get(`SM-INV-${run}`, `Smoke Inv ${run}`) as any).id;
    const insLot = `INSERT INTO stock_lots (item_id, purchase_bill_id, stamp, received_wt_ug, remaining_wt_ug, purchase_date) VALUES (?, ?, '22k', ?, ?, ?)`;
    const insPiece = `INSERT INTO pieces (item_id, tag_code, kind, qty, stamp, gross_wt_ug, less_wt_ug, net_wt_ug,
                        labour_mode, wastage_mode, purchase_date) VALUES (?, ?, ?, ?, '22k', ?, ?, ?, 'pct', 'pct', ?)`;
    try {
      const billId = (db.prepare(
        `INSERT INTO purchase_bills (party_id, bill_no, doc_type, bill_date) VALUES (?, ?, 'gst', ?) RETURNING id`,
      ).get(supplierId, `B-${run}`, now) as any).id;
      const lotId = (db.prepare(insLot + ' RETURNING id').get(itemId, billId, 10_000_000, 10_000_000, now) as any).id;
      db.prepare(insPiece).run(itemId, `T1-${run}`, 'single', 1, 5_000_000, 100_000, 4_900_000, now);
      const n = (db.prepare('SELECT COUNT(*) c FROM pieces WHERE item_id = ? AND active = 1 AND status = ?').get(itemId, 'in_stock') as any).c;
      if (n !== 1) throw new Error(`expected 1 active in_stock piece, got ${n}`);
      if (!lotId) throw new Error('lot not persisted');
      bad('negative remaining', insLot, [itemId, billId, 1000, -1, now]);
      bad('net != gross-less', insPiece, [itemId, `T2-${run}`, 'single', 1, 5_000_000, 100_000, 4_000_000, now]);
      bad('pair with qty 1', insPiece, [itemId, `T3-${run}`, 'pair', 1, 5_000_000, 100_000, 4_900_000, now]);
      return 'persist ok, 3 CHECKs reject';
    } finally {
      db.prepare('DELETE FROM pieces WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM stock_lots WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM purchase_bills WHERE bill_no = ?').run(`B-${run}`);
      db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
    }
  });

  // ── opening-stock backfill (migration 0012 SQL, scoped to one synthetic item)
  await step('migration 0012: opening lot + ledger row mirror item stock', () => {
    const itemId = (db.prepare(
      `INSERT INTO items (sku, name, category, unit, stamp, hsn, gst_bp, labour_mode, wastage_mode, stock_qty, stock_wt_ug)
       VALUES (?, ?, 'gold', 'gms', '22k', '7113', 300, 'pct', 'pct', 3, 7500000) RETURNING id`,
    ).get(`SM-OPEN-${run}`, `Smoke Open ${run}`) as any).id;
    try {
      // same statements as db/migrations/0012_opening_stock.sql, filtered to this item
      db.prepare(
        `INSERT INTO stock_lots (item_id, purchase_bill_id, stamp, received_wt_ug, remaining_wt_ug,
                                 panni_wt_ug, fine_wt_ug, purchase_date, purchase_bhav_paise, status)
         SELECT id, NULL, COALESCE(stamp, ''), MAX(stock_wt_ug, 0), MAX(stock_wt_ug, 0), 0, 0, created_at, 0, 'available'
         FROM items WHERE id = ? AND (stock_wt_ug > 0 OR stock_qty > 0)`,
      ).run(itemId);
      db.prepare(
        `INSERT INTO stock_ledger (ts, actor, item_id, lot_id, piece_id, ref_type, ref_id, delta_wt_ug, delta_qty, note)
         SELECT unixepoch(), 'system', l.item_id, l.id, NULL, 'adjust', NULL, MAX(i.stock_wt_ug, 0), i.stock_qty, 'opening stock'
         FROM stock_lots l JOIN items i ON i.id = l.item_id
         WHERE l.item_id = ? AND l.purchase_bill_id IS NULL
           AND NOT EXISTS (SELECT 1 FROM stock_ledger s WHERE s.lot_id = l.id)`,
      ).run(itemId);
      const lot = db.prepare('SELECT * FROM stock_lots WHERE item_id = ?').get(itemId) as any;
      if (!lot || lot.remaining_wt_ug !== 7_500_000 || lot.status !== 'available' || lot.stamp !== '22k') throw new Error(`bad lot ${JSON.stringify(lot)}`);
      const led = db.prepare('SELECT * FROM stock_ledger WHERE item_id = ?').all(itemId) as any[];
      if (led.length !== 1) throw new Error(`expected 1 ledger row, got ${led.length}`);
      const l = led[0];
      if (l.ref_type !== 'adjust' || l.note !== 'opening stock' || l.delta_wt_ug !== 7_500_000 || l.delta_qty !== 3 || l.lot_id !== lot.id) {
        throw new Error(`bad ledger ${JSON.stringify(l)}`);
      }
      return 'opening lot + ledger ok';
    } finally {
      db.prepare('DELETE FROM stock_ledger WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM stock_lots WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
    }
  });

  await step('inventory: purchase bill -> lots + fine weight', () => {
    const itemId = mk(`SM-IB-${run}`, `Smoke Bill Gold ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    const silverId = mk(`SM-IS-${run}`, `Smoke Bill Silver ${run}`, 'silver', 'gms', '925', 'per_gram', 0, 'per_gram', 0);
    let billId = 0;
    try {
      const now = Math.floor(Date.now() / 1000);
      const lines = [
        { itemId, stamp: '22k', receivedWtUg: 10_000_001, panniWtUg: 100_001, purchaseDate: now, purchaseBhavPaise: 700_000 },
        { itemId, stamp: '22k', receivedWtUg: 5_000_003, panniWtUg: 0, purchaseDate: now, purchaseBhavPaise: 700_000 },
        { itemId: silverId, stamp: '925', receivedWtUg: 20_000_007, panniWtUg: 0, purchaseDate: now, purchaseBhavPaise: 7_800 },
      ];
      const r = postPurchaseBill(db, { partyId: supplierId, billNo: `SB-${run}`, docType: 'gst', billDate: now, lines });
      billId = r.billId;
      if (r.lotIds.length !== 3) throw new Error(`expected 3 lots, got ${r.lotIds.length}`);
      const lots = db.prepare(`SELECT * FROM stock_lots WHERE purchase_bill_id = ? ORDER BY id`).all(billId) as any[];
      lines.forEach((l, i) => {
        const want = Math.round(((l.receivedWtUg - l.panniWtUg) * (l.stamp === '925' ? 9250 : 9166)) / 10000);
        if (lots[i].fine_wt_ug !== want) throw new Error(`lot ${i} fine ${lots[i].fine_wt_ug} != ${want}`);
        if (lots[i].remaining_wt_ug !== l.receivedWtUg || lots[i].status !== 'available') throw new Error(`lot ${i} bad remaining/status`);
      });
      const led = db.prepare(`SELECT * FROM stock_ledger WHERE ref_type = 'purchase' AND ref_id = ?`).all(billId) as any[];
      const sum = led.reduce((a, x) => a + x.delta_wt_ug, 0);
      if (led.length !== 3 || sum !== 35_000_011) throw new Error(`ledger rows=${led.length} sum=${sum}`);
      let rolled = false;
      try { postPurchaseBill(db, { partyId: supplierId, billNo: `SB2-${run}`, docType: 'gst', billDate: now, lines: [{ ...lines[0], stamp: null }] }); }
      catch { rolled = true; }
      const leaked = db.prepare(`SELECT COUNT(*) c FROM purchase_bills WHERE bill_no = ?`).get(`SB2-${run}`) as any;
      if (!rolled || leaked.c !== 0) throw new Error('empty-stamp gold line was not rejected/rolled back');
      return `3 lots (2 gold, 1 silver 925), fine ok, ledger sum ${sum}`;
    } finally {
      db.prepare('DELETE FROM audit_log WHERE entity = ? AND entity_id = ?').run('purchase_bill', billId);
      db.prepare('DELETE FROM stock_ledger WHERE item_id IN (?, ?)').run(itemId, silverId);
      db.prepare('DELETE FROM stock_lots WHERE item_id IN (?, ?)').run(itemId, silverId);
      db.prepare('DELETE FROM purchase_bills WHERE party_id = ? AND bill_no LIKE ?').run(supplierId, `%${run}`);
      db.prepare('DELETE FROM items WHERE id IN (?, ?)').run(itemId, silverId);
    }
  });

  await step('inventory: convert lot -> tagged pieces (conserves weight)', () => {
    const itemId = mk(`SM-CV-${run}`, `Smoke Ring ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    try {
      const now = Math.floor(Date.now() / 1000);
      const lotId = Number(db.prepare(
        `INSERT INTO stock_lots (item_id, stamp, received_wt_ug, remaining_wt_ug, purchase_date, purchase_bhav_paise)
         VALUES (?, '22k', 10000000, 10000000, ?, 650000)`).run(itemId, now).lastInsertRowid);
      const d = (kind: 'single' | 'pair', gross: number, less: number) => ({
        itemId, kind, qty: kind === 'pair' ? 2 : 1, stamp: '22k', grossWtUg: gross, lessWtUg: less, netWtUg: gross - less,
        panniWtUg: 5000, labourMode: 'per_gram' as const, labourPurchaseValue: 100, labourSaleValue: 150,
        wastageMode: 'pct' as const, wastagePurchaseValue: 200, wastageSaleValue: 300,
      });
      const r = convertLot(db, { lotId, pieces: [d('single', 3_000_000, 100_000), d('pair', 4_000_000, 0)] });
      const ps = db.prepare('SELECT * FROM pieces WHERE source_lot_id = ? ORDER BY id').all(lotId) as any[];
      const acr = tagCode(`Smoke Ring ${run}`, '22k', 1).slice(0, -4);
      if (r.pieceIds.length !== 2 || ps.length !== 2) throw new Error('expected 2 pieces');
      if (ps[0].tag_code !== `${acr}0001` || ps[1].tag_code !== `${acr}0002`) throw new Error(`tags ${ps.map((p) => p.tag_code)}`);
      if (ps[0].net_wt_ug !== 2_900_000 || ps[0].fine_wt_ug !== Math.round((2_900_000 * 9166) / 10000)) throw new Error('bad net/fine');
      if (ps[1].kind !== 'pair' || ps[1].qty !== 2 || ps[1].gross_wt_ug !== 4_000_000) throw new Error('bad pair');
      if (ps[0].labour_mode !== 'per_gram' || ps[0].labour_sale_value !== 150 || ps[0].wastage_purchase_value !== 200
        || ps[0].status !== 'in_stock' || ps[0].purchase_bhav_paise !== 650000) throw new Error('bad labour/wastage/inherit');
      const lot = db.prepare('SELECT * FROM stock_lots WHERE id = ?').get(lotId) as any;
      if (lot.remaining_wt_ug !== 3_000_000 || lot.status !== 'available') throw new Error(`remaining ${lot.remaining_wt_ug}`);
      const led = db.prepare(`SELECT * FROM stock_ledger WHERE ref_type = 'convert' AND ref_id = ?`).all(lotId) as any[];
      const sum = led.reduce((a, x) => a + x.delta_wt_ug, 0);
      if (led.length !== 3 || sum !== 0) throw new Error(`convert ledger rows=${led.length} sum=${sum}`);
      return `2 pieces, remaining 3g, ledger net ${sum}`;
    } finally {
      db.prepare('DELETE FROM audit_log WHERE entity = ? AND entity_id IN (SELECT id FROM stock_lots WHERE item_id = ?)').run('stock_lot', itemId);
      db.prepare('DELETE FROM stock_ledger WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM pieces WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM stock_lots WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
    }
  });

  await step('inventory: over-carve throws and leaves lot untouched', () => {
    const itemId = mk(`SM-OC-${run}`, `Smoke Over ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    try {
      const now = Math.floor(Date.now() / 1000);
      const lotId = Number(db.prepare(
        `INSERT INTO stock_lots (item_id, stamp, received_wt_ug, remaining_wt_ug, purchase_date) VALUES (?, '22k', 5000000, 5000000, ?)`,
      ).run(itemId, now).lastInsertRowid);
      const d = (gross: number) => ({
        itemId, kind: 'single' as const, qty: 1, stamp: '22k', grossWtUg: gross, lessWtUg: 0, netWtUg: gross, panniWtUg: 0,
        labourMode: 'pct' as const, labourPurchaseValue: 0, labourSaleValue: 0,
        wastageMode: 'pct' as const, wastagePurchaseValue: 0, wastageSaleValue: 0,
      });
      let threw = false;
      try { convertLot(db, { lotId, pieces: [d(3_000_000), d(2_000_001)] }); } catch { threw = true; }
      const lot = db.prepare('SELECT remaining_wt_ug, status FROM stock_lots WHERE id = ?').get(lotId) as any;
      const n = (db.prepare('SELECT COUNT(*) c FROM pieces WHERE item_id = ?').get(itemId) as any).c;
      const l = (db.prepare('SELECT COUNT(*) c FROM stock_ledger WHERE item_id = ?').get(itemId) as any).c;
      if (!threw) throw new Error('over-carve did not throw');
      if (lot.remaining_wt_ug !== 5_000_000 || lot.status !== 'available' || n !== 0 || l !== 0) throw new Error('partial write leaked');
      // exact fit is allowed and exhausts the lot
      convertLot(db, { lotId, pieces: [d(3_000_000), d(2_000_000)] });
      const after = db.prepare('SELECT remaining_wt_ug, status FROM stock_lots WHERE id = ?').get(lotId) as any;
      if (after.remaining_wt_ug !== 0 || after.status !== 'exhausted') throw new Error('exact carve should exhaust lot');
      return 'over-carve rejected, no partial write; exact carve exhausts lot';
    } finally {
      db.prepare('DELETE FROM audit_log WHERE entity = ? AND entity_id IN (SELECT id FROM stock_lots WHERE item_id = ?)').run('stock_lot', itemId);
      db.prepare('DELETE FROM stock_ledger WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM pieces WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM stock_lots WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
    }
  });

  await step('inventory: reverse convert restores lot; rejects sold + double reverse', () => {
    const itemId = mk(`SM-RV-${run}`, `Smoke Rev ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    try {
      const now = Math.floor(Date.now() / 1000);
      const lotId = Number(db.prepare(
        `INSERT INTO stock_lots (item_id, stamp, received_wt_ug, remaining_wt_ug, purchase_date) VALUES (?, '22k', 5000000, 5000000, ?)`,
      ).run(itemId, now).lastInsertRowid);
      const d = (gross: number) => ({
        itemId, kind: 'single' as const, qty: 1, stamp: '22k', grossWtUg: gross, lessWtUg: 0, netWtUg: gross, panniWtUg: 0,
        labourMode: 'pct' as const, labourPurchaseValue: 0, labourSaleValue: 0,
        wastageMode: 'pct' as const, wastagePurchaseValue: 0, wastageSaleValue: 0,
      });
      const lotOf = () => db.prepare('SELECT remaining_wt_ug, status FROM stock_lots WHERE id = ?').get(lotId) as any;
      const ledCount = () => (db.prepare('SELECT COUNT(*) c FROM stock_ledger WHERE item_id = ?').get(itemId) as any).c;
      const { pieceIds } = convertLot(db, { lotId, pieces: [d(3_000_000), d(2_000_000)] });
      if (lotOf().status !== 'exhausted') throw new Error('lot should be exhausted');
      const [a, b] = pieceIds;
      const r = reverseConvert(db, a);
      const lot = lotOf();
      if (r.lotId !== lotId || lot.remaining_wt_ug !== 3_000_000 || lot.status !== 'available') throw new Error(`restore ${JSON.stringify(lot)}`);
      const pa = db.prepare('SELECT active FROM pieces WHERE id = ?').get(a) as any;
      if (pa.active !== 0) throw new Error('piece not deactivated');
      const led = db.prepare(`SELECT delta_wt_ug FROM stock_ledger WHERE ref_type = 'convert_reverse' AND ref_id = ?`).all(a) as any[];
      if (led.length !== 2 || led.reduce((s, x) => s + x.delta_wt_ug, 0) !== 0) throw new Error('reverse ledger not netting to 0');
      const n0 = ledCount();
      let t1 = false;
      try { reverseConvert(db, a); } catch { t1 = true; }
      if (!t1 || lotOf().remaining_wt_ug !== 3_000_000 || ledCount() !== n0) throw new Error('double reverse not rejected cleanly');
      db.prepare(`UPDATE pieces SET status = 'sold' WHERE id = ?`).run(b);
      let t2 = false;
      try { reverseConvert(db, b); } catch { t2 = true; }
      if (!t2 || lotOf().remaining_wt_ug !== 3_000_000 || ledCount() !== n0) throw new Error('sold reverse not rejected cleanly');
      const orphan = Number(db.prepare(
        `INSERT INTO pieces (item_id, source_lot_id, tag_code, kind, qty, stamp, gross_wt_ug, less_wt_ug, net_wt_ug, panni_wt_ug, fine_wt_ug,
           labour_mode, wastage_mode, purchase_date, status, active)
         VALUES (?, NULL, ?, 'single', 1, '22k', 1000000, 0, 1000000, 0, 0, 'pct', 'pct', ?, 'in_stock', 1)`,
      ).run(itemId, `SM-RV-ORPH-${run}`, now).lastInsertRowid);
      const o = reverseConvert(db, orphan);
      const nl = db.prepare('SELECT * FROM stock_lots WHERE id = ?').get(o.lotId) as any;
      if (o.lotId === lotId || nl.remaining_wt_ug !== 1_000_000 || nl.fine_wt_ug !== Math.round((1_000_000 * 9166) / 10000)) throw new Error('orphan new lot wrong');
      return 'restored lot, piece inactive, ledger nets 0, double-reverse + sold rejected, orphan -> new lot';
    } finally {
      db.prepare(`DELETE FROM audit_log WHERE entity = 'piece' AND entity_id IN (SELECT id FROM pieces WHERE item_id = ?)`).run(itemId);
      db.prepare('DELETE FROM audit_log WHERE entity = ? AND entity_id IN (SELECT id FROM stock_lots WHERE item_id = ?)').run('stock_lot', itemId);
      db.prepare('DELETE FROM stock_ledger WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM pieces WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM stock_lots WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
    }
  });

  await step('inventory: scan -> sell tagged piece; money unchanged; double-sell rejected', () => {
    const itemId = mk(`SM-SL-${run}`, `Smoke Sell ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    const saleIds: number[] = [];
    try {
      const now = Math.floor(Date.now() / 1000);
      db.prepare('UPDATE items SET stock_qty = 5, stock_wt_ug = 50000000 WHERE id = ?').run(itemId);
      const lotId = Number(db.prepare(
        `INSERT INTO stock_lots (item_id, stamp, received_wt_ug, remaining_wt_ug, purchase_date) VALUES (?, '22k', 10000000, 10000000, ?)`,
      ).run(itemId, now).lastInsertRowid);
      const d = (gross: number) => ({
        itemId, kind: 'single' as const, qty: 1, stamp: '22k', grossWtUg: gross, lessWtUg: 0, netWtUg: gross, panniWtUg: 0,
        labourMode: 'pct' as const, labourPurchaseValue: 0, labourSaleValue: 0,
        wastageMode: 'pct' as const, wastagePurchaseValue: 0, wastageSaleValue: 0,
      });
      const { pieceIds } = convertLot(db, { lotId, pieces: [d(3_000_000)] });
      const pieceId = pieceIds[0];
      const scanned = pieceByTag(db, (db.prepare('SELECT tag_code FROM pieces WHERE id = ?').get(pieceId) as any).tag_code);
      if (!scanned || scanned.id !== pieceId || scanned.status !== 'in_stock') throw new Error('pieceByTag failed');
      if (pieceByTag(db, `NOPE-${run}`) !== null) throw new Error('pieceByTag should return null for unknown tag');
      const line = {
        itemId, description: 'Smoke tagged ring', category: 'gold' as const, unit: 'gms' as const, stamp: '22k', hsn: '7113',
        qty: 1, weightUg: 3_000_000, ratePaise: 600000,
        makingMode: 'pct' as const, makingValue: 1000, wastageMode: 'pct' as const, wastageValue: 0, gstBp: 300,
      };
      const sale = (extra: object) => postSale(db, {
        partyId: customerId, notes: 'smoke piece sale', discountPaise: 0, roundOffPaise: 0, lines: [{ ...line, ...extra }], payments: [],
      });
      // metal 3g@6000=18000.00 + making 10% 1800.00 = 19800.00; gst 3% 594.00; total 20394.00
      const expected = computeLine(line, false).totalPaise;
      if (expected !== 2_039_400) throw new Error(`computeLine expected 2039400 got ${expected}`);
      const res = sale({ pieceId });
      saleIds.push(res.id);
      if (res.totalPaise !== expected) throw new Error(`sale total ${res.totalPaise} != ${expected}`);
      const p = db.prepare('SELECT status, status_ref_type, status_ref_id, active FROM pieces WHERE id = ?').get(pieceId) as any;
      if (p.status !== 'sold' || p.status_ref_type !== 'sale' || p.status_ref_id !== res.id || p.active !== 1) throw new Error(`piece ${JSON.stringify(p)}`);
      const led = db.prepare(`SELECT delta_wt_ug, delta_qty FROM stock_ledger WHERE ref_type = 'sale' AND ref_id = ? AND piece_id = ?`).all(res.id, pieceId) as any[];
      if (led.length !== 1 || led[0].delta_wt_ug !== -3_000_000 || led[0].delta_qty !== -1) throw new Error(`sale ledger ${JSON.stringify(led)}`);
      const lot = db.prepare('SELECT remaining_wt_ug FROM stock_lots WHERE id = ?').get(lotId) as any;
      if (lot.remaining_wt_ug !== 7_000_000) throw new Error('piece sale must not touch lot');

      // double-sell: must throw, sale rolled back, nothing changed
      const salesBefore = (db.prepare('SELECT COUNT(*) c FROM sales WHERE party_id = ?').get(customerId) as any).c;
      const ledBefore = (db.prepare('SELECT COUNT(*) c FROM stock_ledger WHERE item_id = ?').get(itemId) as any).c;
      const nextNo = (db.prepare(`SELECT value FROM settings WHERE key = 'bill_next_no'`).get() as any).value;
      let threw = false;
      try { sale({ pieceId }); } catch { threw = true; }
      const after = db.prepare('SELECT status, status_ref_id FROM pieces WHERE id = ?').get(pieceId) as any;
      const salesAfter = (db.prepare('SELECT COUNT(*) c FROM sales WHERE party_id = ?').get(customerId) as any).c;
      const ledAfter = (db.prepare('SELECT COUNT(*) c FROM stock_ledger WHERE item_id = ?').get(itemId) as any).c;
      const nextNoAfter = (db.prepare(`SELECT value FROM settings WHERE key = 'bill_next_no'`).get() as any).value;
      if (!threw) throw new Error('double-sell did not throw');
      if (after.status !== 'sold' || after.status_ref_id !== res.id || salesAfter !== salesBefore || ledAfter !== ledBefore || nextNoAfter !== nextNo) {
        throw new Error('double-sell leaked a write');
      }

      // bulk line: sell 2g off the lot; over-sell throws
      const bulk = sale({ lotId, weightUg: 2_000_000 });
      saleIds.push(bulk.id);
      const lot2 = db.prepare('SELECT remaining_wt_ug, status FROM stock_lots WHERE id = ?').get(lotId) as any;
      const bl = db.prepare(`SELECT delta_wt_ug FROM stock_ledger WHERE ref_type = 'sale' AND ref_id = ? AND lot_id = ?`).all(bulk.id, lotId) as any[];
      if (lot2.remaining_wt_ug !== 5_000_000 || bl.length !== 1 || bl[0].delta_wt_ug !== -2_000_000) throw new Error('bulk sale bookkeeping wrong');
      let over = false;
      try { sale({ lotId, weightUg: 5_000_001 }); } catch { over = true; }
      const lot3 = db.prepare('SELECT remaining_wt_ug FROM stock_lots WHERE id = ?').get(lotId) as any;
      if (!over || lot3.remaining_wt_ug !== 5_000_000) throw new Error('bulk over-sell not rejected cleanly');
      let both = false;
      try { sale({ lotId, pieceId }); } catch { both = true; }
      if (!both) throw new Error('pieceId+lotId line not rejected');
      return `piece sold, total ${res.totalPaise} == computeLine, ledger -3g/-1, double-sell + over-sell + both-ids rejected`;
    } finally {
      for (const id of saleIds) {
        db.prepare(`DELETE FROM party_ledger WHERE ref_type = 'sale' AND ref_id = ?`).run(id);
        db.prepare(`DELETE FROM metal_ledger WHERE ref_type = 'sale' AND ref_id = ?`).run(id);
        db.prepare('DELETE FROM sale_payments WHERE sale_id = ?').run(id);
        db.prepare('DELETE FROM sale_items WHERE sale_id = ?').run(id);
        db.prepare('DELETE FROM sales WHERE id = ?').run(id);
      }
      db.prepare(`DELETE FROM audit_log WHERE entity = 'stock_lot' AND entity_id IN (SELECT id FROM stock_lots WHERE item_id = ?)`).run(itemId);
      db.prepare('DELETE FROM stock_ledger WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM pieces WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM stock_lots WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
    }
  });

  await step('inventory: status moves repair round-trip nets 0; sold/direct-sold/inactive rejected', () => {
    const itemId = mk(`SM-MV-${run}`, `Smoke Move ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    try {
      const now = Math.floor(Date.now() / 1000);
      const lotId = Number(db.prepare(
        `INSERT INTO stock_lots (item_id, stamp, received_wt_ug, remaining_wt_ug, purchase_date) VALUES (?, '22k', 9000000, 9000000, ?)`,
      ).run(itemId, now).lastInsertRowid);
      const d = (gross: number) => ({
        itemId, kind: 'single' as const, qty: 1, stamp: '22k', grossWtUg: gross, lessWtUg: 0, netWtUg: gross, panniWtUg: 0,
        labourMode: 'pct' as const, labourPurchaseValue: 0, labourSaleValue: 0,
        wastageMode: 'pct' as const, wastagePurchaseValue: 0, wastageSaleValue: 0,
      });
      const { pieceIds } = convertLot(db, { lotId, pieces: [d(3_000_000), d(2_000_000), d(1_000_000), d(500_000)] });
      const [a, b, c, e] = pieceIds;
      const st = (id: number) => (db.prepare('SELECT status FROM pieces WHERE id = ?').get(id) as any).status;
      const ledN = () => (db.prepare('SELECT COUNT(*) c FROM stock_ledger WHERE item_id = ?').get(itemId) as any).c;
      const rejects = (id: number, to: any) => {
        const n = ledN();
        let t = false;
        try { moveStatus(db, { pieceId: id, toStatus: to }); } catch { t = true; }
        return t && ledN() === n;
      };

      const r1 = moveStatus(db, { pieceId: a, toStatus: 'repair' });
      if (r1.status !== 'repair' || st(a) !== 'repair') throw new Error('in_stock -> repair failed');
      const r2 = moveStatus(db, { pieceId: a, toStatus: 'in_stock' });
      if (r2.status !== 'in_stock' || st(a) !== 'in_stock') throw new Error('repair -> in_stock failed');
      const led = db.prepare(`SELECT delta_wt_ug, delta_qty FROM stock_ledger WHERE ref_type = 'repair' AND piece_id = ? ORDER BY id`).all(a) as any[];
      if (led.length !== 2 || led[0].delta_wt_ug !== -3_000_000 || led[1].delta_wt_ug !== 3_000_000 || led[0].delta_qty + led[1].delta_qty !== 0) {
        throw new Error(`repair ledger ${JSON.stringify(led)}`);
      }

      moveStatus(db, { pieceId: b, toStatus: 'damaged' });
      const dl = db.prepare(`SELECT delta_wt_ug, delta_qty FROM stock_ledger WHERE ref_type = 'damage' AND piece_id = ?`).all(b) as any[];
      if (st(b) !== 'damaged' || dl.length !== 1 || dl[0].delta_wt_ug !== -2_000_000 || dl[0].delta_qty !== -1) throw new Error('damage move wrong');
      if (!rejects(b, 'in_stock')) throw new Error('damaged -> in_stock not rejected');

      if (!rejects(c, 'sold')) throw new Error('direct in_stock -> sold not rejected');
      if (!rejects(c, 'missing')) throw new Error('direct in_stock -> missing not rejected (audit owns it)');
      db.prepare(`UPDATE pieces SET status = 'sold' WHERE id = ?`).run(c);
      if (!rejects(c, 'in_stock')) throw new Error('sold -> in_stock not rejected');

      reverseConvert(db, e);
      if (!rejects(e, 'repair')) throw new Error('move on active=0 piece not rejected');
      return 'repair round-trip nets 0, damage -gross, sold/missing/damaged-back/inactive rejected';
    } finally {
      db.prepare(`DELETE FROM audit_log WHERE entity = 'piece' AND entity_id IN (SELECT id FROM pieces WHERE item_id = ?)`).run(itemId);
      db.prepare(`DELETE FROM audit_log WHERE entity = 'stock_lot' AND entity_id IN (SELECT id FROM stock_lots WHERE item_id = ?)`).run(itemId);
      db.prepare('DELETE FROM stock_ledger WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM pieces WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM stock_lots WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
    }
  });

  await step('inventory: scoped audit reconcile separates missing from unexpected (sold scan never missing)', () => {
    const itemId = mk(`SM-AR-${run}`, `Smoke Reconcile ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    try {
      const now = Math.floor(Date.now() / 1000);
      const lotId = Number(db.prepare(
        `INSERT INTO stock_lots (item_id, stamp, received_wt_ug, remaining_wt_ug, purchase_date) VALUES (?, '22k', 9000000, 9000000, ?)`,
      ).run(itemId, now).lastInsertRowid);
      const d = (gross: number) => ({
        itemId, kind: 'single' as const, qty: 1, stamp: '22k', grossWtUg: gross, lessWtUg: 0, netWtUg: gross, panniWtUg: 0,
        labourMode: 'pct' as const, labourPurchaseValue: 0, labourSaleValue: 0,
        wastageMode: 'pct' as const, wastagePurchaseValue: 0, wastageSaleValue: 0,
      });
      const { pieceIds } = convertLot(db, { lotId, pieces: [d(1_000_000), d(1_000_000), d(1_000_000), d(1_000_000), d(500_000)] });
      const [a, b, c, e, sold] = pieceIds;
      db.prepare(`UPDATE pieces SET status = 'sold' WHERE id = ?`).run(sold);
      const tag = (id: number) => (db.prepare('SELECT tag_code FROM pieces WHERE id = ?').get(id) as any).tag_code as string;
      const ledN = () => (db.prepare('SELECT COUNT(*) n FROM stock_ledger WHERE item_id = ?').get(itemId) as any).n as number;
      const n0 = ledN();

      const r = auditReconcile(db, { seenTagCodes: [tag(a), tag(b), tag(c), tag(c), tag(sold)], scope: { kind: 'item', itemId } });
      if (r.expectedCount !== 4) throw new Error(`expectedCount ${r.expectedCount}, expected 4`);
      if (r.scannedCount !== 4) throw new Error(`scannedCount ${r.scannedCount}, expected 4 (dupe scan counted once)`);
      if (r.missing.length !== 1 || r.missing[0].id !== e || r.missing[0].tagCode !== tag(e)) throw new Error(`missing ${JSON.stringify(r.missing)}, expected only piece ${e}`);
      if (r.unexpected.length !== 1 || r.unexpected[0].tagCode !== tag(sold) || r.unexpected[0].status !== 'sold') throw new Error(`unexpected ${JSON.stringify(r.unexpected)}`);

      // unknown tag + category scope (other gold items in the real DB may add to counts, so assert only on this run's data)
      const r2 = auditReconcile(db, { seenTagCodes: [`NOPE-${run}`], scope: { kind: 'item', itemId } });
      if (r2.expectedCount !== 4 || r2.missing.length !== 4 || r2.unexpected.length !== 1 || r2.unexpected[0].status !== 'unknown') throw new Error(`unknown-tag reconcile ${JSON.stringify(r2)}`);
      const rc = auditReconcile(db, { seenTagCodes: [tag(a)], scope: { kind: 'category', category: 'gold' } });
      if (!rc.missing.some((p) => p.id === b) || rc.missing.some((p) => p.id === a || p.id === sold)) throw new Error('category scope missing wrong');
      const rs = auditReconcile(db, { seenTagCodes: [tag(a)], scope: { kind: 'category', category: 'silver' } });
      if (rs.missing.some((p) => p.itemId === itemId) || rs.unexpected.length !== 1) throw new Error('silver scope should treat gold piece as unexpected');

      let badSold = false;
      try { auditConfirmMissing(db, [sold]); } catch { badSold = true; }
      if (!badSold) throw new Error('auditConfirmMissing accepted a sold piece');
      const statuses = db.prepare('SELECT status FROM pieces WHERE item_id = ? ORDER BY id').all(itemId).map((x: any) => x.status).join(',');
      if (statuses !== 'in_stock,in_stock,in_stock,in_stock,sold' || ledN() !== n0) throw new Error('reconcile was not read-only');
      return 'expected 4, scanned 4 distinct, missing = 1 unscanned in_stock, sold scan -> unexpected (never missing), unknown tag, category scopes, read-only';
    } finally {
      db.prepare(`DELETE FROM audit_log WHERE entity = 'piece' AND entity_id IN (SELECT id FROM pieces WHERE item_id = ?)`).run(itemId);
      db.prepare(`DELETE FROM audit_log WHERE entity = 'stock_lot' AND entity_id IN (SELECT id FROM stock_lots WHERE item_id = ?)`).run(itemId);
      db.prepare('DELETE FROM stock_ledger WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM pieces WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM stock_lots WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
    }
  });

  await step('inventory: audit returns only unscanned in_stock pieces; confirm-missing guarded + ledgered', () => {
    const itemId = mk(`SM-AU-${run}`, `Smoke Audit ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    try {
      const now = Math.floor(Date.now() / 1000);
      const lotId = Number(db.prepare(
        `INSERT INTO stock_lots (item_id, stamp, received_wt_ug, remaining_wt_ug, purchase_date) VALUES (?, '22k', 9000000, 9000000, ?)`,
      ).run(itemId, now).lastInsertRowid);
      const d = (gross: number) => ({
        itemId, kind: 'single' as const, qty: 1, stamp: '22k', grossWtUg: gross, lessWtUg: 0, netWtUg: gross, panniWtUg: 0,
        labourMode: 'pct' as const, labourPurchaseValue: 0, labourSaleValue: 0,
        wastageMode: 'pct' as const, wastagePurchaseValue: 0, wastageSaleValue: 0,
      });
      const { pieceIds } = convertLot(db, { lotId, pieces: [d(3_000_000), d(2_000_000), d(1_000_000), d(500_000)] });
      const [a, b, c, dd] = pieceIds;
      db.prepare(`UPDATE pieces SET status = 'sold' WHERE id = ?`).run(dd);
      const tag = (id: number) => (db.prepare('SELECT tag_code FROM pieces WHERE id = ?').get(id) as any).tag_code as string;
      // the real DB may hold other pieces: scope the assertion to this run's item
      const mine = (r: { missing: { itemId: number; id: number }[] }) => r.missing.filter((p) => p.itemId === itemId).map((p) => p.id);

      const r = mine(auditRun(db, { seenTagCodes: [tag(a), tag(b)] }));
      if (r.length !== 1 || r[0] !== c) throw new Error(`audit returned ${JSON.stringify(r)}, expected only [${c}]`);
      if (r.includes(dd)) throw new Error('audit returned the sold piece');

      const ledN = () => (db.prepare('SELECT COUNT(*) n FROM stock_ledger WHERE item_id = ?').get(itemId) as any).n as number;
      const n0 = ledN();
      let badSold = false;
      try { auditConfirmMissing(db, [dd]); } catch { badSold = true; }
      let mixed = false;
      try { auditConfirmMissing(db, [c, dd]); } catch { mixed = true; }
      const cStatus = () => (db.prepare('SELECT status FROM pieces WHERE id = ?').get(c) as any).status;
      if (!badSold || !mixed || cStatus() !== 'in_stock' || ledN() !== n0) throw new Error('ineligible confirm not rejected atomically');

      const res = auditConfirmMissing(db, [c]);
      const row = db.prepare(`SELECT status, status_ref_type FROM pieces WHERE id = ?`).get(c) as any;
      const led = db.prepare(`SELECT delta_wt_ug, delta_qty FROM stock_ledger WHERE ref_type = 'audit_missing' AND piece_id = ?`).all(c) as any[];
      if (res.movedIds[0] !== c || row.status !== 'missing' || row.status_ref_type !== 'audit') throw new Error('confirm did not mark missing');
      if (led.length !== 1 || led[0].delta_wt_ug !== -1_000_000 || led[0].delta_qty !== -1) throw new Error(`audit ledger ${JSON.stringify(led)}`);
      if (mine(auditRun(db, { seenTagCodes: [tag(a), tag(b)] })).length !== 0) throw new Error('audit still returns missing piece');
      let again = false;
      try { auditConfirmMissing(db, [c]); } catch { again = true; }
      if (!again) throw new Error('re-confirm of missing piece not rejected');

      // Undo the missing mark: piece back in_stock, contra +1g/+1 ledger row, re-undo rejected.
      const uRes = auditUndoMissing(db, [c]);
      const uRow = db.prepare(`SELECT status, status_ref_type FROM pieces WHERE id = ?`).get(c) as any;
      const uLed = db.prepare(`SELECT delta_wt_ug, delta_qty FROM stock_ledger WHERE ref_type = 'audit_found' AND piece_id = ?`).all(c) as any[];
      if (uRes.movedIds[0] !== c || uRow.status !== 'in_stock' || uRow.status_ref_type !== null) throw new Error('undo did not restore in_stock');
      if (uLed.length !== 1 || uLed[0].delta_wt_ug !== 1_000_000 || uLed[0].delta_qty !== 1) throw new Error(`undo ledger ${JSON.stringify(uLed)}`);
      if (mine(auditRun(db, { seenTagCodes: [tag(a), tag(b)] })).length !== 1) throw new Error('undo did not return piece to audit set');
      let undoAgain = false;
      try { auditUndoMissing(db, [c]); } catch { undoAgain = true; }
      if (!undoAgain) throw new Error('undo of an in_stock piece not rejected');

      return 'audit returned only unscanned in_stock piece (sold never), confirm -> missing + ledger -1g/-1, undo -> in_stock + contra +1g/+1, sold/missing/mixed/re-undo rejected';
    } finally {
      db.prepare(`DELETE FROM audit_log WHERE entity = 'piece' AND entity_id IN (SELECT id FROM pieces WHERE item_id = ?)`).run(itemId);
      db.prepare(`DELETE FROM audit_log WHERE entity = 'stock_lot' AND entity_id IN (SELECT id FROM stock_lots WHERE item_id = ?)`).run(itemId);
      db.prepare('DELETE FROM stock_ledger WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM pieces WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM stock_lots WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
    }
  });

  await step('inventory: derived stockBalance reconciles after inflow + convert + real piece sale', () => {
    const itemId = mk(`SM-SB-${run}`, `Smoke Balance ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    const saleIds: number[] = [];
    try {
      const now = Math.floor(Date.now() / 1000);
      const z = stockBalance(db, itemId);
      if (z.bulkUg !== 0 || z.pieceCount !== 0 || z.pieceUg !== 0) throw new Error(`empty item balance ${JSON.stringify(z)}`);
      const lotId = Number(db.prepare(
        `INSERT INTO stock_lots (item_id, stamp, received_wt_ug, remaining_wt_ug, purchase_date) VALUES (?, '22k', 10000000, 10000000, ?)`,
      ).run(itemId, now).lastInsertRowid);
      const d = (gross: number, kind: 'single' | 'pair', qty: number) => ({
        itemId, kind, qty, stamp: '22k', grossWtUg: gross, lessWtUg: 0, netWtUg: gross, panniWtUg: 0,
        labourMode: 'pct' as const, labourPurchaseValue: 0, labourSaleValue: 0,
        wastageMode: 'pct' as const, wastagePurchaseValue: 0, wastageSaleValue: 0,
      });
      // carve 3g single + 2g single + 1.5g pair (qty 2) = 6.5g, then sell the 3g single via postSale
      const { pieceIds } = convertLot(db, { lotId, pieces: [d(3_000_000, 'single', 1), d(2_000_000, 'single', 1), d(1_500_000, 'pair', 2)] });
      const res = postSale(db, {
        partyId: customerId, notes: 'smoke balance sale', discountPaise: 0, roundOffPaise: 0, payments: [],
        lines: [{
          itemId, description: 'Smoke balance ring', category: 'gold' as const, unit: 'gms' as const, stamp: '22k', hsn: '7113',
          qty: 1, weightUg: 3_000_000, ratePaise: 600000,
          makingMode: 'pct' as const, makingValue: 1000, wastageMode: 'pct' as const, wastageValue: 0, gstBp: 300,
          pieceId: pieceIds[0],
        }],
      });
      saleIds.push(res.id);
      const soldStatus = (db.prepare('SELECT status FROM pieces WHERE id = ?').get(pieceIds[0]) as any).status;
      if (soldStatus !== 'sold') throw new Error(`piece status ${soldStatus}`);
      const b = stockBalance(db, itemId);
      // expected: bulk 10g-6.5g = 3.5g; in-stock = 2g single + 1.5g pair => count 1+2 = 3, weight 3.5g
      if (b.bulkUg !== 3_500_000 || b.pieceCount !== 3 || b.pieceUg !== 3_500_000) throw new Error(`balance ${JSON.stringify(b)}`);
      return 'empty 0/0/0; after carve 6.5g + postSale of 3g piece: bulk 3_500_000, pieces 3 (pair=2), 3_500_000';
    } finally {
      for (const id of saleIds) {
        db.prepare(`DELETE FROM party_ledger WHERE ref_type = 'sale' AND ref_id = ?`).run(id);
        db.prepare(`DELETE FROM metal_ledger WHERE ref_type = 'sale' AND ref_id = ?`).run(id);
        db.prepare('DELETE FROM sale_payments WHERE sale_id = ?').run(id);
        db.prepare('DELETE FROM sale_items WHERE sale_id = ?').run(id);
        db.prepare('DELETE FROM sales WHERE id = ?').run(id);
      }
      db.prepare(`DELETE FROM audit_log WHERE entity = 'piece' AND entity_id IN (SELECT id FROM pieces WHERE item_id = ?)`).run(itemId);
      db.prepare(`DELETE FROM audit_log WHERE entity = 'stock_lot' AND entity_id IN (SELECT id FROM stock_lots WHERE item_id = ?)`).run(itemId);
      db.prepare('DELETE FROM stock_ledger WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM pieces WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM stock_lots WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
    }
  });

  await step('inventory: read-side on-hand (catalogGrid + itemsList) == stockBalance across inflow -> convert -> sale', () => {
    const itemId = mk(`SM-OH-${run}`, `Smoke OnHand ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    const saleIds: number[] = [];
    try {
      const now = Math.floor(Date.now() / 1000);
      const lotId = Number(db.prepare(
        `INSERT INTO stock_lots (item_id, stamp, received_wt_ug, remaining_wt_ug, purchase_date) VALUES (?, '22k', 10000000, 10000000, ?)`,
      ).run(itemId, now).lastInsertRowid);
      const d = (gross: number) => ({
        itemId, kind: 'single' as const, qty: 1, stamp: '22k', grossWtUg: gross, lessWtUg: 0, netWtUg: gross, panniWtUg: 0,
        labourMode: 'pct' as const, labourPurchaseValue: 0, labourSaleValue: 0,
        wastageMode: 'pct' as const, wastagePurchaseValue: 0, wastageSaleValue: 0,
      });
      const shown = () => {
        const g = catalogGrid(db).find((r: any) => r.id === itemId);
        const l = (db.prepare(`SELECT i.id, ${ON_HAND_SQL} FROM items i WHERE i.id = ?`).get(itemId)) as any;
        if (!g || g.onHandWtUg !== l.onHandWtUg || g.onHandQty !== l.onHandQty) throw new Error(`grid/list disagree ${JSON.stringify([g, l])}`);
        return { wt: g.onHandWtUg as number, qty: g.onHandQty as number };
      };
      const expectEq = (label: string, wantWt: number, wantQty: number) => {
        const s = shown(); const b = stockBalance(db, itemId);
        if (s.wt !== b.bulkUg + b.pieceUg || s.qty !== b.pieceCount) throw new Error(`${label}: shown ${JSON.stringify(s)} != balance ${JSON.stringify(b)}`);
        if (s.wt !== wantWt || s.qty !== wantQty) throw new Error(`${label}: shown ${JSON.stringify(s)} want ${wantWt}/${wantQty}`);
      };
      expectEq('after inflow', 10_000_000, 0);
      const { pieceIds } = convertLot(db, { lotId, pieces: [d(3_000_000), d(2_000_000)] });
      expectEq('after convert', 10_000_000, 2);
      const res = postSale(db, {
        partyId: customerId, notes: 'smoke onhand sale', discountPaise: 0, roundOffPaise: 0, payments: [],
        lines: [{
          itemId, description: 'Smoke onhand ring', category: 'gold' as const, unit: 'gms' as const, stamp: '22k', hsn: '7113',
          qty: 1, weightUg: 3_000_000, ratePaise: 600000,
          makingMode: 'pct' as const, makingValue: 1000, wastageMode: 'pct' as const, wastageValue: 0, gstBp: 300,
          pieceId: pieceIds[0],
        }],
      });
      saleIds.push(res.id);
      expectEq('after sale', 7_000_000, 1);
      return 'catalogGrid == itemsList == stockBalance: inflow 10g/0, convert 10g/2, sell 3g piece 7g/1';
    } finally {
      for (const id of saleIds) {
        db.prepare(`DELETE FROM party_ledger WHERE ref_type = 'sale' AND ref_id = ?`).run(id);
        db.prepare(`DELETE FROM metal_ledger WHERE ref_type = 'sale' AND ref_id = ?`).run(id);
        db.prepare('DELETE FROM sale_payments WHERE sale_id = ?').run(id);
        db.prepare('DELETE FROM sale_items WHERE sale_id = ?').run(id);
        db.prepare('DELETE FROM sales WHERE id = ?').run(id);
      }
      db.prepare(`DELETE FROM audit_log WHERE entity = 'piece' AND entity_id IN (SELECT id FROM pieces WHERE item_id = ?)`).run(itemId);
      db.prepare(`DELETE FROM audit_log WHERE entity = 'stock_lot' AND entity_id IN (SELECT id FROM stock_lots WHERE item_id = ?)`).run(itemId);
      db.prepare('DELETE FROM stock_ledger WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM pieces WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM stock_lots WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
    }
  });

  await step('ageing: backdated lot + carved piece report correct bucket, age from inflow, recorded bhav', () => {
    const itemId = mk(`SM-AG-${run}`, `Smoke Ageing ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    try {
      const now = Math.floor(Date.now() / 1000);
      const DAY = 86_400;
      const lot = (daysAgo: number, bhav: number) => Number(db.prepare(
        `INSERT INTO stock_lots (item_id, stamp, received_wt_ug, remaining_wt_ug, purchase_date, purchase_bhav_paise)
         VALUES (?, '22k', 10000000, 10000000, ?, ?)`,
      ).run(itemId, now - daysAgo * DAY, bhav).lastInsertRowid);
      const old = lot(100, 612345);   // 91-180
      const fresh = lot(5, 650000);   // 0-30
      const edge = lot(30, 600000);   // boundary: still 0-30
      const { pieceIds } = convertLot(db, { lotId: old, pieces: [{
        itemId, kind: 'single', qty: 1, stamp: '22k', grossWtUg: 2_000_000, lessWtUg: 0, netWtUg: 2_000_000, panniWtUg: 0,
        labourMode: 'pct', labourPurchaseValue: 0, labourSaleValue: 0, wastageMode: 'pct', wastagePurchaseValue: 0, wastageSaleValue: 0,
      }] });
      const rows = computeAgeing(db, now).filter((r) => r.itemId === itemId);
      const lotRow = (id: number) => rows.find((r) => r.kind === 'lot' && r.refId === id)!;
      const pcs = rows.find((r) => r.kind === 'piece' && r.refId === pieceIds[0])!;
      const chk = (label: string, got: any, want: any) => { if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`); };
      chk('old bucket', lotRow(old).bucket, '91-180'); chk('old age', lotRow(old).ageDays, 100); chk('old bhav', lotRow(old).bhavPaise, 612345);
      chk('fresh bucket', lotRow(fresh).bucket, '0-30'); chk('fresh bhav', lotRow(fresh).bhavPaise, 650000);
      chk('edge bucket', lotRow(edge).bucket, '0-30');
      chk('piece age traces to lot inflow', pcs.ageDays, 100); chk('piece bucket', pcs.bucket, '91-180'); chk('piece bhav', pcs.bhavPaise, 612345);
      chk('old lot remaining reported', lotRow(old).wtUg, 8_000_000);
      return 'lot 100d->91-180 bhav 612345; 5d & 30d->0-30; carved piece inherits 100d/bhav';
    } finally {
      db.prepare('DELETE FROM stock_ledger WHERE item_id = ?').run(itemId);
      db.prepare(`DELETE FROM audit_log WHERE entity = 'piece' AND entity_id IN (SELECT id FROM pieces WHERE item_id = ?)`).run(itemId);
      db.prepare(`DELETE FROM audit_log WHERE entity = 'stock_lot' AND entity_id IN (SELECT id FROM stock_lots WHERE item_id = ?)`).run(itemId);
      db.prepare('DELETE FROM pieces WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM stock_lots WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
    }
  });

  await step('party pots: per-metal fine derived from gross, cash incl. opening', () => {
    const pid = Number((db.prepare(
      `INSERT INTO parties (name, role, opening_cash, opening_metal_ug) VALUES (?, 'customer', 300000, 5000000) RETURNING id`,
    ).get(`Smoke Pots ${run}`) as any).id);
    try {
      const ins = db.prepare(
        `INSERT INTO party_ledger (party_id, ref_type, kind, category, stamp, debit, credit) VALUES (?, 'smoke', ?, ?, ?, ?, ?)`,
      );
      ins.run(pid, 'metal', 'gold', '22k', 10_000_000, 0);
      ins.run(pid, 'metal', 'gold', '22k', 0, 4_000_000);
      ins.run(pid, 'metal', 'silver', '999', 100_000_000, 0);
      ins.run(pid, 'cash', null, null, 500000, 0);
      const p = partyPots(db, pid);
      const chk = (label: string, got: any, want: any) => { if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`); };
      chk('goldFineUg', p.goldFineUg, fineWeightUg(6_000_000, 'gold', '22k'));
      chk('silverFineUg', p.silverFineUg, fineWeightUg(100_000_000, 'silver', '999'));
      chk('goldFineUg literal (22k = 9166bp)', p.goldFineUg, 5_499_600);
      // opening_metal_ug = 5_000_000 on the party must not leak into any metal pot
      chk('cashPaise', p.cashPaise, 800000);
      if (p.goldFineUg === p.silverFineUg) throw new Error('gold and silver pots were summed');
      const g = p.byStamp.find((b) => b.category === 'gold' && b.stamp === '22k');
      chk('22k grossUg', g?.grossUg, 6_000_000);
      return `gold ${p.goldFineUg} silver ${p.silverFineUg} cash ${p.cashPaise}`;
    } finally {
      db.prepare('DELETE FROM party_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM parties WHERE id = ?').run(pid);
    }
  });

  await step('receive: unified non-GST post -> lots + per-metal party pots + conserved convert/reverse', () => {
    const gItem = mk(`SM-RC-G-${run}`, `Smoke Receive Gold ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    const sItem = mk(`SM-RC-S-${run}`, `Smoke Receive Silver ${run}`, 'silver', 'gms', '999', 'pct', 0, 'pct', 0);
    const pid = Number((db.prepare(
      `INSERT INTO parties (name, role) VALUES (?, 'supplier') RETURNING id`,
    ).get(`Smoke Receive ${run}`) as any).id);
    const chk = (label: string, got: any, want: any) => { if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`); };
    try {
      const now = Math.floor(Date.now() / 1000);
      const r = postReceive(db, {
        partyId: pid, billNo: `RC-${run}`, docType: 'challan', billDate: now,
        lines: [
          { itemId: gItem, stamp: '22k', receivedWtUg: 84_600_000, panniWtUg: 2_200_000, purchaseDate: now, purchaseBhavPaise: 0, makingPaise: 4_378_800 },
          { itemId: sItem, stamp: '999', receivedWtUg: 120_000_000, panniWtUg: 0, purchaseDate: now, purchaseBhavPaise: 0, makingPaise: 0 },
        ],
        settlement: { metalGiven: [{ category: 'gold', stamp: '22k', grossUg: 50_000_000 }], cashPaidPaise: 0, method: 'metal', includeMetal: true },
      });
      chk('lotIds', r.lotIds.length, 2);
      const dt = db.prepare('SELECT doc_type FROM purchase_bills WHERE id = ?').get(r.billId) as any;
      chk('doc_type', dt.doc_type, 'challan');
      const p = partyPots(db, pid);
      chk('goldFineUg', p.goldFineUg, fineWeightUg(-(82_400_000 - 50_000_000), 'gold', '22k'));
      chk('silverFineUg', p.silverFineUg, fineWeightUg(-120_000_000, 'silver', '999'));
      chk('cashPaise', p.cashPaise, -4_378_800);
      if (p.goldFineUg === p.silverFineUg) throw new Error('gold and silver pots were summed');
      // shop ledgers = physical movement: received metal is debit, metalGiven credit; unpaid making writes NO cash row
      const mm = db.prepare(`SELECT category, COALESCE(SUM(debit_ug - credit_ug),0) n FROM metal_ledger WHERE ref_type='receive' AND ref_id = ? GROUP BY category`).all(r.billId) as any[];
      chk('metal_ledger gold net', mm.find((x) => x.category === 'gold')?.n, 32_400_000);
      chk('metal_ledger silver net', mm.find((x) => x.category === 'silver')?.n, 120_000_000);
      const cm = db.prepare(`SELECT COALESCE(SUM(debit_paise - credit_paise),0) n FROM cash_ledger WHERE ref_type='receive' AND ref_id = ?`).get(r.billId) as any;
      chk('cash_ledger net (no cash moved)', cm.n, 0);
      chk('cash_ledger rows', (db.prepare(`SELECT COUNT(*) c FROM cash_ledger WHERE ref_type='receive' AND ref_id = ?`).get(r.billId) as any).c, 0);

      // µg conservation: convert 3 pieces from the gold lot, reverse one
      const goldLot = r.lotIds[0];
      const d = (gross: number) => ({
        itemId: gItem, kind: 'single' as const, qty: 1, stamp: '22k', grossWtUg: gross, lessWtUg: 0, netWtUg: gross, panniWtUg: 0,
        labourMode: 'pct' as const, labourPurchaseValue: 0, labourSaleValue: 0,
        wastageMode: 'pct' as const, wastagePurchaseValue: 0, wastageSaleValue: 0,
      });
      const { pieceIds } = convertLot(db, { lotId: goldLot, pieces: [d(3_000_000), d(2_000_000), d(1_000_000)] });
      reverseConvert(db, pieceIds[0]);
      const ph = pieceIds.join(',');
      const net = db.prepare(`SELECT COALESCE(SUM(delta_wt_ug),0) n FROM stock_ledger WHERE lot_id = ? OR piece_id IN (${ph})`).get(goldLot) as any;
      chk('stock_ledger net == received', net.n, 84_600_000);
      const lot = db.prepare('SELECT remaining_wt_ug FROM stock_lots WHERE id = ?').get(goldLot) as any;
      const act = db.prepare(`SELECT COALESCE(SUM(gross_wt_ug),0) n FROM pieces WHERE id IN (${ph}) AND status='in_stock' AND active=1`).get() as any;
      chk('remaining + active pieces == received', lot.remaining_wt_ug + act.n, 84_600_000);
      return `lots ${r.lotIds.length}, gold fine ${p.goldFineUg}, silver fine ${p.silverFineUg}, cash ${p.cashPaise}`;
    } finally {
      db.prepare(`DELETE FROM audit_log WHERE entity = 'receive_bill' AND entity_id IN (SELECT id FROM purchase_bills WHERE party_id = ?)`).run(pid);
      db.prepare(`DELETE FROM audit_log WHERE entity = 'piece' AND entity_id IN (SELECT id FROM pieces WHERE item_id IN (?, ?))`).run(gItem, sItem);
      db.prepare(`DELETE FROM audit_log WHERE entity = 'stock_lot' AND entity_id IN (SELECT id FROM stock_lots WHERE item_id IN (?, ?))`).run(gItem, sItem);
      db.prepare('DELETE FROM party_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM metal_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM cash_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM stock_ledger WHERE item_id IN (?, ?)').run(gItem, sItem);
      db.prepare('DELETE FROM pieces WHERE item_id IN (?, ?)').run(gItem, sItem);
      db.prepare('DELETE FROM stock_lots WHERE item_id IN (?, ?)').run(gItem, sItem);
      db.prepare('DELETE FROM purchase_bills WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM parties WHERE id = ?').run(pid);
      db.prepare('DELETE FROM items WHERE id IN (?, ?)').run(gItem, sItem);
    }
  });

  await step('receive: bank payment reduces party cash pot but writes NO cash_ledger row; cash does', () => {
    const gItem = mk(`SM-RB-G-${run}`, `Smoke RecvBank Gold ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    const pid = Number((db.prepare(
      `INSERT INTO parties (name, role) VALUES (?, 'supplier') RETURNING id`,
    ).get(`Smoke RecvBank ${run}`) as any).id);
    const chk = (label: string, got: any, want: any) => { if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`); };
    const drawer = (billId: number) => (db.prepare(`SELECT COUNT(*) c, COALESCE(SUM(debit_paise - credit_paise),0) n FROM cash_ledger WHERE ref_type='receive' AND ref_id = ?`).get(billId) as any);
    try {
      const now = Math.floor(Date.now() / 1000);
      const post = (method: 'bank' | 'cash', billNo: string) => postReceive(db, {
        partyId: pid, billNo, docType: 'challan', billDate: now,
        lines: [{ itemId: gItem, stamp: '22k', receivedWtUg: 10_000_000, panniWtUg: 0, purchaseDate: now, purchaseBhavPaise: 0, makingPaise: 100_000 }],
        settlement: { metalGiven: [], cashPaidPaise: 30_000, method, includeMetal: true },
      });
      const before = partyPots(db, pid).cashPaise;
      const b = post('bank', `RB-${run}`);
      chk('bank: party cash pot moved by -making+paid', partyPots(db, pid).cashPaise - before, -100_000 + 30_000);
      chk('bank: cash_ledger rows', drawer(b.billId).c, 0);
      const mid = partyPots(db, pid).cashPaise;
      const c = post('cash', `RC2-${run}`);
      chk('cash: party cash pot moved by -making+paid', partyPots(db, pid).cashPaise - mid, -100_000 + 30_000);
      chk('cash: cash_ledger rows', drawer(c.billId).c, 1);
      chk('cash: drawer credit (cash out)', drawer(c.billId).n, -30_000);
      // P1-7: paying cash never settles the metal — the gold stays fully owed
      // (two 10g 22k bills received, no metal given back).
      chk('metal still owed after cash settle (P1-7)', partyPots(db, pid).goldFineUg, fineWeightUg(-20_000_000, 'gold', '22k'));
      return 'bank: 0 drawer rows, cash: 1 drawer row, party pot moves for both, metal stays owed after cash settle';
    } finally {
      db.prepare(`DELETE FROM audit_log WHERE entity = 'receive_bill' AND entity_id IN (SELECT id FROM purchase_bills WHERE party_id = ?)`).run(pid);
      db.prepare(`DELETE FROM audit_log WHERE entity = 'stock_lot' AND entity_id IN (SELECT id FROM stock_lots WHERE item_id = ?)`).run(gItem);
      db.prepare('DELETE FROM party_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM metal_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM cash_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM stock_ledger WHERE item_id = ?').run(gItem);
      db.prepare('DELETE FROM stock_lots WHERE item_id = ?').run(gItem);
      db.prepare('DELETE FROM purchase_bills WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM parties WHERE id = ?').run(pid);
      db.prepare('DELETE FROM items WHERE id = ?').run(gItem);
    }
  });

  await step('receive: failure mid-bill rolls back everything', () => {
    const gItem = mk(`SM-RF-G-${run}`, `Smoke RecvFail Gold ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    const pid = Number((db.prepare(
      `INSERT INTO parties (name, role) VALUES (?, 'supplier') RETURNING id`,
    ).get(`Smoke RecvFail ${run}`) as any).id);
    const cnt = (sql: string, ...a: any[]) => (db.prepare(sql).get(...a) as any).c as number;
    try {
      const now = Math.floor(Date.now() / 1000);
      let threw = false;
      try {
        postReceive(db, {
          partyId: pid, billNo: `RF-${run}`, docType: 'challan', billDate: now,
          lines: [
            { itemId: gItem, stamp: '22k', receivedWtUg: 10_000_000, panniWtUg: 0, purchaseDate: now, purchaseBhavPaise: 0, makingPaise: 100_000 },
            { itemId: gItem, stamp: 'bogus', receivedWtUg: 5_000_000, panniWtUg: 0, purchaseDate: now, purchaseBhavPaise: 0, makingPaise: 0 },
          ],
          settlement: { metalGiven: [{ category: 'gold', stamp: '22k', grossUg: 1_000_000 }], cashPaidPaise: 5_000, method: 'cash', includeMetal: true },
        });
      } catch { threw = true; }
      if (!threw) throw new Error('invalid stamp did not throw');
      const left = [
        cnt('SELECT COUNT(*) c FROM purchase_bills WHERE party_id = ?', pid),
        cnt('SELECT COUNT(*) c FROM stock_lots WHERE item_id = ?', gItem),
        cnt('SELECT COUNT(*) c FROM stock_ledger WHERE item_id = ?', gItem),
        cnt('SELECT COUNT(*) c FROM party_ledger WHERE party_id = ?', pid),
        cnt('SELECT COUNT(*) c FROM metal_ledger WHERE party_id = ?', pid),
        cnt('SELECT COUNT(*) c FROM cash_ledger WHERE party_id = ?', pid),
        cnt(`SELECT COUNT(*) c FROM audit_log WHERE entity = 'receive_bill' AND after LIKE ?`, `%RF-${run}%`),
      ];
      if (left.some((n) => n !== 0)) throw new Error(`rows leaked after rollback: ${left.join(',')}`);
      return 'all 7 tables empty after failed bill';
    } finally {
      db.prepare('DELETE FROM parties WHERE id = ?').run(pid);
      db.prepare('DELETE FROM items WHERE id = ?').run(gItem);
    }
  });

  await step('party conversion + payment: party_ledger-only convert; payment debits obligation and moves real cash', () => {
    const pid = Number((db.prepare(
      `INSERT INTO parties (name, role) VALUES (?, 'supplier') RETURNING id`,
    ).get(`Smoke Convert ${run}`) as any).id);
    const chk = (label: string, got: any, want: any) => { if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`); };
    const cnt = (t: string) => (db.prepare(`SELECT COUNT(*) c FROM ${t} WHERE party_id = ?`).get(pid) as any).c as number;
    try {
      const ins = db.prepare(
        `INSERT INTO party_ledger (party_id, ref_type, kind, category, stamp, debit, credit) VALUES (?, 'smoke', ?, ?, ?, ?, ?)`,
      );
      ins.run(pid, 'metal', 'gold', '22k', 0, 50_000_000);
      ins.run(pid, 'cash', null, null, 0, 1_000_000);
      let p = partyPots(db, pid);
      chk('start goldFineUg', p.goldFineUg, fineWeightUg(-50_000_000, 'gold', '22k'));
      chk('start cashPaise', p.cashPaise, -1_000_000);

      const RATE = 700000;
      const seededRow = db.prepare(`SELECT rate_paise_per_g r FROM metal_rates WHERE category='gold' AND stamp='22k' ORDER BY id DESC LIMIT 1`).get() as any;
      if (!seededRow) throw new Error('expected seeded gold 22k rate in metal_rates');
      const seeded = seededRow.r as number;
      if (seeded === RATE) throw new Error('seeded rate equals test rate; pick another literal');
      const amount = Math.round(fineWeightUg(30_000_000, 'gold', '22k') * RATE / 1_000_000);
      const mBefore = cnt('metal_ledger'), cBefore = cnt('cash_ledger');
      postConversion(db, { partyId: pid, direction: 'metalToCash', category: 'gold', stamp: '22k', grossUg: 30_000_000, ratePaisePerG: RATE });
      p = partyPots(db, pid);
      chk('after convert goldFineUg', p.goldFineUg, fineWeightUg(-20_000_000, 'gold', '22k'));
      chk('after convert cashPaise', p.cashPaise, -1_000_000 - amount);
      chk('convert added no metal_ledger', cnt('metal_ledger'), mBefore);
      chk('convert added no cash_ledger', cnt('cash_ledger'), cBefore);
      const seededAmt = Math.round(fineWeightUg(30_000_000, 'gold', '22k') * seeded / 1_000_000);
      if (p.cashPaise === -1_000_000 - seededAmt) throw new Error('conversion used the seeded rate, not the passed rate');

      recordPayment(db, { partyId: pid, cashPaise: 1_000_000 });
      p = partyPots(db, pid);
      chk('after pay cashPaise', p.cashPaise, -amount);
      const cr = db.prepare(`SELECT COUNT(*) c FROM cash_ledger WHERE party_id = ? AND ref_type = 'payment' AND credit_paise = 1000000 AND debit_paise = 0`).get(pid) as any;
      chk('payment cash_ledger credit row', cr.c, 1);

      recordPayment(db, { partyId: pid, cashPaise: 0, metal: { category: 'gold', stamp: '22k', grossUg: 20_000_000 } });
      p = partyPots(db, pid);
      chk('after metal pay goldFineUg', p.goldFineUg, 0);
      const ml = db.prepare(`SELECT COUNT(*) c FROM metal_ledger WHERE party_id = ? AND ref_type = 'payment' AND credit_ug = 20000000 AND debit_ug = 0`).get(pid) as any;
      chk('payment metal_ledger credit row', ml.c, 1);
      // inverse direction: cashToMetal credits the metal pot, debits the cash pot, party_ledger only
      const amount2 = Math.round(fineWeightUg(10_000_000, 'gold', '22k') * RATE / 1_000_000);
      const m2 = cnt('metal_ledger'), c2 = cnt('cash_ledger');
      postConversion(db, { partyId: pid, direction: 'cashToMetal', category: 'gold', stamp: '22k', grossUg: 10_000_000, ratePaisePerG: RATE });
      p = partyPots(db, pid);
      chk('cashToMetal goldFineUg', p.goldFineUg, fineWeightUg(-10_000_000, 'gold', '22k'));
      chk('cashToMetal cashPaise', p.cashPaise, -amount + amount2);
      chk('cashToMetal added no metal_ledger', cnt('metal_ledger'), m2);
      chk('cashToMetal added no cash_ledger', cnt('cash_ledger'), c2);
      return `amount ${amount}, cash ${p.cashPaise}, gold ${p.goldFineUg}`;
    } finally {
      db.prepare(`DELETE FROM audit_log WHERE entity = 'party' AND entity_id = ? AND action IN ('convert','payment')`).run(pid);
      db.prepare('DELETE FROM party_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM metal_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM cash_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM parties WHERE id = ?').run(pid);
    }
  });

  await step('stone on a piece: saved at tagging, its value is added to the sale line', () => {
    const itemId = mk(`SM-ST-${run}`, `Smoke Stone ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    const saleIds: number[] = [];
    const chk = (label: string, got: any, want: any) => { if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`); };
    try {
      const now = Math.floor(Date.now() / 1000);
      const lotId = Number(db.prepare(
        `INSERT INTO stock_lots (item_id, stamp, received_wt_ug, remaining_wt_ug, purchase_date) VALUES (?, '22k', 5000000, 5000000, ?)`,
      ).run(itemId, now).lastInsertRowid);
      // 3 g ring carrying a 0.5 ct diamond: bought ₹30,000/ct, sells ₹40,000/ct
      const { pieceIds } = convertLot(db, { lotId, pieces: [{
        itemId, kind: 'single', qty: 1, stamp: '22k', grossWtUg: 3_000_000, lessWtUg: 0, netWtUg: 3_000_000, panniWtUg: 0,
        labourMode: 'pct', labourPurchaseValue: 0, labourSaleValue: 0, wastageMode: 'pct', wastagePurchaseValue: 0, wastageSaleValue: 0,
        stoneWtUg: 100_000, stoneRatePaise: 3_000_000, stoneSaleRatePaise: 4_000_000,
        stoneShape: 'round', stoneColour: 'F', stoneClarity: 'VS1',
      }] });
      const pc = db.prepare('SELECT * FROM pieces WHERE id = ?').get(pieceIds[0]) as any;
      chk('stone weight saved', pc.stone_wt_ug, 100_000);
      chk('stone sale rate saved', pc.stone_sale_rate_paise, 4_000_000);
      chk('stone grading saved', `${pc.stone_shape}/${pc.stone_colour}/${pc.stone_clarity}`, 'round/F/VS1');
      // a piece without a stone stays clean
      const plain = convertLot(db, { lotId, pieces: [{
        itemId, kind: 'single', qty: 1, stamp: '22k', grossWtUg: 1_000_000, lessWtUg: 0, netWtUg: 1_000_000, panniWtUg: 0,
        labourMode: 'pct', labourPurchaseValue: 0, labourSaleValue: 0, wastageMode: 'pct', wastagePurchaseValue: 0, wastageSaleValue: 0,
      }] });
      const pl = db.prepare('SELECT stone_wt_ug, stone_shape FROM pieces WHERE id = ?').get(plain.pieceIds[0]) as any;
      chk('no-stone piece weight', pl.stone_wt_ug, 0);
      chk('no-stone piece shape', pl.stone_shape, null);

      // sell: 3 g @ ₹6000 = ₹18,000 metal + 0.5 ct @ ₹40,000 = ₹20,000 stone → taxable ₹38,000, GST 3% ₹1,140
      const stonePaise = Math.round((pc.stone_wt_ug * pc.stone_sale_rate_paise) / 200_000);
      chk('stone value', stonePaise, 2_000_000);
      const res = postSale(db, {
        partyId: customerId, notes: 'smoke stone', discountPaise: 0, roundOffPaise: 0,
        lines: [{
          itemId, description: 'stone ring', category: 'gold', unit: 'gms', stamp: '22k', hsn: '7113',
          qty: 1, weightUg: 3_000_000, ratePaise: 600_000,
          makingMode: 'pct', makingValue: 0, wastageMode: 'pct', wastageValue: 0, gstBp: 300,
          stonePaise, pieceId: pieceIds[0],
        }],
        payments: [],
      });
      saleIds.push(res.id);
      const li = db.prepare('SELECT stone_paise, taxable_paise, total_paise FROM sale_items WHERE sale_id = ?').get(res.id) as any;
      chk('line stone amount', li.stone_paise, 2_000_000);
      chk('line taxable = metal + stone', li.taxable_paise, 3_800_000);
      chk('line total incl. GST', li.total_paise, 3_914_000);
      chk('bill total', res.totalPaise, 3_914_000);
      return 'stone saved on the piece; sale line taxable = metal ₹18,000 + stone ₹20,000, GST on both';
    } finally {
      for (const id of saleIds) {
        db.prepare(`DELETE FROM party_ledger WHERE ref_type = 'sale' AND ref_id = ?`).run(id);
        db.prepare(`DELETE FROM metal_ledger WHERE ref_type = 'sale' AND ref_id = ?`).run(id);
        db.prepare(`DELETE FROM cash_ledger WHERE ref_type = 'sale' AND ref_id = ?`).run(id);
        db.prepare(`DELETE FROM audit_log WHERE entity = 'sale' AND entity_id = ?`).run(id);
        db.prepare('DELETE FROM sale_payments WHERE sale_id = ?').run(id);
        db.prepare('DELETE FROM sale_items WHERE sale_id = ?').run(id);
        db.prepare('DELETE FROM sales WHERE id = ?').run(id);
      }
      db.prepare(`DELETE FROM audit_log WHERE entity = 'piece' AND entity_id IN (SELECT id FROM pieces WHERE item_id = ?)`).run(itemId);
      db.prepare(`DELETE FROM audit_log WHERE entity = 'stock_lot' AND entity_id IN (SELECT id FROM stock_lots WHERE item_id = ?)`).run(itemId);
      db.prepare('DELETE FROM stock_ledger WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM pieces WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM stock_lots WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
    }
  });

  await step('receive: wastage is owed as metal (fine = net × (purity + wastage)); labour stays cash', () => {
    const sItem = mk(`SM-RW-S-${run}`, `Smoke RecvWastage Silver ${run}`, 'silver', 'gms', '925', 'pct', 0, 'pct', 0);
    const pid = Number((db.prepare(`INSERT INTO parties (name, role) VALUES (?, 'supplier') RETURNING id`).get(`Smoke RecvWastage ${run}`) as any).id);
    const chk = (label: string, got: any, want: any) => { if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`); };
    try {
      const now = Math.floor(Date.now() / 1000);
      // 325.450 g of 925 silver, 10% wastage, ₹500 labour → fine owed = 325.450 × (92.5% + 10%) = 333.58625 g
      const r = postReceive(db, {
        partyId: pid, billNo: `RW-${run}`, docType: 'challan', billDate: now,
        lines: [{ itemId: sItem, stamp: '925', receivedWtUg: 325_450_000, panniWtUg: 0, purchaseDate: now, purchaseBhavPaise: 0, makingPaise: 50_000, wastageBp: 1000 }],
        settlement: { metalGiven: [], cashPaidPaise: 0, method: 'owing', includeMetal: true },
      });
      const p = partyPots(db, pid);
      chk('fine owed incl. wastage', p.silverFineUg, -333_586_250);
      chk('labour stays cash, untouched by wastage', p.cashPaise, -50_000);
      const lot = db.prepare('SELECT fine_wt_ug FROM stock_lots WHERE id = ?').get(r.lotIds[0]) as any;
      chk('lot fine is real metal content (no wastage)', lot.fine_wt_ug, fineWeightUg(325_450_000, 'silver', '925'));
      const phys = (db.prepare(`SELECT COALESCE(SUM(debit_ug - credit_ug),0) n FROM metal_ledger WHERE party_id = ?`).get(pid) as any).n;
      chk('physical metal in is the received weight only', phys, 325_450_000);
      return 'silver 925 325.450g + 10% → 333.58625g fine owed; lot fine + physical metal unchanged; labour cash separate';
    } finally {
      db.prepare(`DELETE FROM audit_log WHERE entity = 'receive_bill' AND entity_id IN (SELECT id FROM purchase_bills WHERE party_id = ?)`).run(pid);
      db.prepare(`DELETE FROM audit_log WHERE entity = 'stock_lot' AND entity_id IN (SELECT id FROM stock_lots WHERE item_id = ?)`).run(sItem);
      db.prepare('DELETE FROM party_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM metal_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM cash_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM stock_ledger WHERE item_id = ?').run(sItem);
      db.prepare('DELETE FROM stock_lots WHERE item_id = ?').run(sItem);
      db.prepare('DELETE FROM purchase_bills WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM parties WHERE id = ?').run(pid);
      db.prepare('DELETE FROM items WHERE id = ?').run(sItem);
    }
  });

  await step('party deposit: metal deposit credits cash, cash deposit credits metal (auto-convert, physical + balance)', () => {
    const pid = Number((db.prepare(`INSERT INTO parties (name, role) VALUES (?, 'supplier') RETURNING id`).get(`Smoke Deposit ${run}`) as any).id);
    const chk = (label: string, got: any, want: any) => { if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`); };
    const RATE = 1_000_000; // ₹10,000 per gram of fine metal → exact reverse for 22k (10g gross = 9.166g fine)
    const physMetal = () => (db.prepare(`SELECT COALESCE(SUM(debit_ug - credit_ug),0) n FROM metal_ledger WHERE party_id=? AND ref_type='deposit'`).get(pid) as any).n;
    const physCash = () => (db.prepare(`SELECT COALESCE(SUM(debit_paise - credit_paise),0) n FROM cash_ledger WHERE party_id=? AND ref_type='deposit'`).get(pid) as any).n;
    try {
      // metal deposit → credits cash with the fine value; gold pot untouched; physical metal in
      postDeposit(db, { partyId: pid, category: 'gold', stamp: '22k', ratePaisePerG: RATE, metalGrossUg: 10_000_000 });
      let p = partyPots(db, pid);
      chk('metal deposit → cash pot credited', p.cashPaise, -9_166_000);
      chk('metal deposit → gold pot unchanged', p.goldFineUg, 0);
      chk('metal deposit → physical metal in', physMetal(), 10_000_000);
      // cash deposit → credits metal; cash pot untouched by the balance leg; physical cash in
      postDeposit(db, { partyId: pid, category: 'gold', stamp: '22k', ratePaisePerG: RATE, cashPaise: 9_166_000 });
      p = partyPots(db, pid);
      chk('cash deposit → gold pot credited', p.goldFineUg, fineWeightUg(-10_000_000, 'gold', '22k'));
      chk('cash deposit → cash pot unchanged by balance leg', p.cashPaise, -9_166_000);
      chk('cash deposit → physical cash in', physCash(), 9_166_000);
      return 'metal deposit → cash credit + physical metal in; cash deposit → metal credit + physical cash in';
    } finally {
      db.prepare(`DELETE FROM audit_log WHERE entity = 'party' AND entity_id = ?`).run(pid);
      db.prepare('DELETE FROM party_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM metal_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM cash_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM parties WHERE id = ?').run(pid);
    }
  });

  // ── cleanup smoke rows so re-runs stay clean
  await step('cleanup: remove smoke test rows', () => {
    const parties = [customerId, interCustomerId, supplierId].filter(Boolean);
    const itemIds = Object.values(items).filter(Boolean);
    const karigars = [karigarId].filter(Boolean);
    db.transaction(() => {
      db.prepare(`DELETE FROM sale_payments WHERE sale_id IN (SELECT id FROM sales WHERE party_id IN (${parties.join(',')}))`).run();
      db.prepare(`DELETE FROM sale_items WHERE sale_id IN (SELECT id FROM sales WHERE party_id IN (${parties.join(',')}))`).run();
      db.prepare(`DELETE FROM sales WHERE party_id IN (${parties.join(',')})`).run();
      db.prepare(`DELETE FROM purchase_items WHERE purchase_id IN (SELECT id FROM purchases WHERE party_id IN (${parties.join(',')}))`).run();
      db.prepare(`DELETE FROM purchases WHERE party_id IN (${parties.join(',')})`).run();
      db.prepare(`DELETE FROM cash_ledger WHERE party_id IN (${parties.join(',')}) OR ref_type IN ('karigar_pay','repair','order_advance','refining_charges')`).run();
      db.prepare(`DELETE FROM metal_ledger WHERE party_id IN (${parties.join(',')}) OR ref_type IN ('karigar_issue','karigar_receipt','refining_send','refining_receive','refining_cancel')`).run();
      db.prepare(`DELETE FROM party_ledger WHERE party_id IN (${parties.join(',')})`).run();
      db.prepare(`DELETE FROM approval_items WHERE approval_id IN (SELECT id FROM approvals WHERE party_id IN (${parties.join(',')}))`).run();
      db.prepare(`DELETE FROM approvals WHERE party_id IN (${parties.join(',')})`).run();
      db.prepare(`DELETE FROM repairs WHERE party_id IN (${parties.join(',')})`).run();
      db.prepare(`DELETE FROM orders WHERE party_id IN (${parties.join(',')})`).run();
      db.prepare(`DELETE FROM refining_lots WHERE refiner_party_id IN (${parties.join(',')})`).run();
      db.prepare(`DELETE FROM stock_adjustments WHERE item_id IN (${itemIds.join(',')})`).run();
      if (karigars.length) {
        db.prepare(`DELETE FROM karigar_ledger WHERE karigar_id IN (${karigars.join(',')})`).run();
        db.prepare(`DELETE FROM karigar_receipt_items WHERE receipt_id IN (SELECT id FROM karigar_receipts WHERE karigar_id IN (${karigars.join(',')}))`).run();
        db.prepare(`DELETE FROM karigar_receipts WHERE karigar_id IN (${karigars.join(',')})`).run();
        db.prepare(`DELETE FROM karigar_issue_items WHERE issue_id IN (SELECT id FROM karigar_issues WHERE karigar_id IN (${karigars.join(',')}))`).run();
        db.prepare(`DELETE FROM karigar_issues WHERE karigar_id IN (${karigars.join(',')})`).run();
        db.prepare(`DELETE FROM karigars WHERE id IN (${karigars.join(',')})`).run();
      }
      db.prepare(`DELETE FROM parties WHERE id IN (${parties.join(',')})`).run();
      db.prepare(`DELETE FROM items WHERE id IN (${itemIds.join(',')})`).run();
    })();
    return `${parties.length} parties + ${itemIds.length} items + ${karigars.length} karigars removed`;
  });

  const passed = steps.filter((s) => s.ok).length;
  const failed = steps.length - passed;
  return { steps, passed, failed };
}
