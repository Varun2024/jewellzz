import type Database from 'better-sqlite3';
import { getDb } from './db';
import { postSale, postPurchase, computeLine, saleTotals } from './txn';
import { postPurchaseBill, convertLot, reverseConvert, pieceByTag, moveStatus, auditRun, auditReconcile, auditConfirmMissing, auditUndoMissing, stockBalance, ON_HAND_SQL } from './inventory';
import { catalogGrid } from './photos';
import { tagCode } from './tagcode';
import { computeAgeing } from './ageing';
import { postKarigarIssue, postKarigarReceipt, payKarigar, listKarigarBalances } from './karigar';
import { createApproval, returnApproval, listApprovals, createRepair, updateRepairStatus, deliverRepair, createOrder, updateOrder, listOrders, receiveOrderAdvance, updateOrderStatus } from './pipelines';
import { sendRefiningLot, receiveRefiningLot, cancelRefiningLot } from './refining';
import { runBackupNow } from './backup';
import { daySummary, closeDay } from './dayclose';
import fs from 'node:fs';
import { partyPots, postConversion, recordPayment, postDeposit } from './party-ledger';
import { cancelSale, returnSale, billDue } from './salefix';
import { listOldMetal, takeOutOldMetal } from './oldmetal';
import { createBunch, dissolveBunch, bunchByTag, expandBunchTags } from './bunch';
import { cancelReceive, returnReceive, addGstToReceive, listReceiveBills } from './receivefix';
import { acceptLotCount, damageLot, restoreLotAdjustment, listLotAdjustments } from './lotadjust';
import { postReceive } from './receive';
import { fineWeightUg } from '../shared/purity';
import { computeGstr1, computeGstr3b, computeHsnSummary } from './gst';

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

  let karigarLotId = 0;
  await step('karigar: issue 20g gold-22k out of an untagged lot', () => {
    karigarLotId = Number(db.prepare(
      `INSERT INTO stock_lots (item_id, stamp, received_wt_ug, remaining_wt_ug, purchase_date, purchase_bhav_paise) VALUES (?, '22k', 30000000, 30000000, unixepoch(), 0)`).run(items.gold).lastInsertRowid);
    let threw = false;
    try { postKarigarIssue(db, { karigarId, lines: [{ lotId: karigarLotId, weightUg: 31_000_000 }] }, 'smoke'); } catch { threw = true; }
    if (!threw) throw new Error('issuing more than the lot holds should be refused');
    const r = postKarigarIssue(db, { karigarId, purpose: 'smoke test', lines: [{ lotId: karigarLotId, weightUg: 20_000_000 }] }, 'smoke');
    issueId = r.id;
    const left = (db.prepare('SELECT remaining_wt_ug n FROM stock_lots WHERE id = ?').get(karigarLotId) as any).n;
    if (left !== 10_000_000) throw new Error(`lot left ${left}, expected 10_000_000`);
    return `${r.slipNo}, lot 30 g → 10 g`;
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
      lines: [{ itemId: items.gold, stamp: '22k', weightUg: 19_000_000, wastageUg: 1_000_000 }],
    }, 'smoke');
    receiptId = r.id;
    // the finished work is a new untagged lot of the design, sourced from this receipt
    const lot = db.prepare('SELECT remaining_wt_ug w, karigar_receipt_id k FROM stock_lots WHERE id = ?').get(r.lotIds[0]) as any;
    if (lot.w !== 19_000_000 || lot.k !== r.id) throw new Error(`finished lot ${JSON.stringify(lot)}`);
    const bal = listKarigarBalances(db).find((k) => k.id === karigarId)!;
    if (bal.goldFineUg !== 0) throw new Error(`karigar fine gold ${bal.goldFineUg}, expected 0`);
    return `${r.slipNo} → lot #${r.lotIds[0]}`;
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

  await step('karigar: pay labour ₹5000 (₹3,000 cash + ₹2,000 bank), cash balance zero', () => {
    payKarigar(db, { karigarId, cashPaise: 300000, bankPaise: 200000, note: 'smoke pay' }, 'smoke');
    const bank = (db.prepare(`SELECT COALESCE(SUM(credit_paise),0) n FROM bank_ledger WHERE ref_type = 'karigar_pay' AND ref_id = ?`).get(karigarId) as any).n;
    if (bank !== 200000) throw new Error(`bank out ${bank}, expected 200000`);
    const row = db.prepare(
      `SELECT SUM(debit)-SUM(credit) AS bal FROM karigar_ledger WHERE karigar_id=? AND kind='cash'`,
    ).get(karigarId) as any;
    if (row.bal !== 0) throw new Error(`bal=${row.bal} expected 0`);
    return 'settled';
  });

  await step('cash ledger: karigar_pay recorded ₹3000 out', () => {
    const row = db.prepare(
      `SELECT SUM(credit_paise) AS out FROM cash_ledger WHERE ref_type='karigar_pay'`,
    ).get() as any;
    if ((row.out ?? 0) < 300000) throw new Error(`out=${row.out} expected >=300000`);
    return `out=${row.out}`;
  });

  // ── approval / repair / order pipelines
  let approvalId = 0, repairId = 0, orderId = 0;

  await step('approval: tagged pieces go out, one comes back, one is billed; the slip closes as sold', () => {
    // two pieces carved from the lot the karigar issue left behind
    const d = { itemId: items.gold, kind: 'single' as const, qty: 1, stamp: '22k', grossWtUg: 2_000_000, lessWtUg: 0, netWtUg: 2_000_000, panniWtUg: 0,
      labourMode: 'pct' as const, labourPurchaseValue: 0, labourSaleValue: 0, wastageMode: 'pct' as const, wastagePurchaseValue: 0, wastageSaleValue: 0 };
    const [p1, p2] = convertLot(db, { lotId: karigarLotId, pieces: [d, d] }).pieceIds;
    const chk = (label: string, got: any, want: any) => { if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`); };
    const onHand = stockBalance(db, items.gold).pieceCount;
    const r = createApproval(db, { partyId: customerId, pieceIds: [p1, p2], promisedReturnDate: '2026-10-15', notes: 'smoke approval' }, 'smoke');
    approvalId = r.id;
    chk("still the shop's stock while out", stockBalance(db, items.gold).pieceCount, onHand);
    const tags = (db.prepare('SELECT tag_code t FROM pieces WHERE id IN (?, ?)').all(p1, p2) as any[]).map((x) => x.t);
    const rec = auditReconcile(db, { scope: { kind: 'item', itemId: items.gold }, seenTagCodes: [] });
    chk('a count does not expect pieces that are out', rec.missing.filter((m) => tags.includes(m.tagCode)).length, 0);
    let threw = false; try { createApproval(db, { partyId: customerId, pieceIds: [p1] }, 'smoke'); } catch { threw = true; }
    chk('a piece cannot be out twice', threw, true);
    chk('one back: slip stays open', returnApproval(db, { id: r.id, pieceIds: [p1] }, 'smoke').status, 'open');
    chk('returned piece is on the shelf again', (db.prepare('SELECT approval_id a FROM pieces WHERE id = ?').get(p1) as any).a, null);
    // the customer keeps the other one: billing it closes the slip
    const sale = postSale(db, { partyId: customerId, notes: 'smoke approval sale', discountPaise: 0, roundOffPaise: 0, payments: [],
      lines: [{ itemId: items.gold, description: 'approval ring', category: 'gold' as const, unit: 'gms' as const, stamp: '22k', hsn: '7113',
        qty: 1, weightUg: 2_000_000, ratePaise: 600_000, makingMode: 'pct' as const, makingValue: 0, wastageMode: 'pct' as const, wastageValue: 0, gstBp: 300, pieceId: p2 }] });
    const slip = listApprovals(db, false).find((x) => x.id === r.id)!;
    chk('slip closed as sold', slip.status, 'sold');
    chk('piece states', slip.pieces.map((x) => x.state).sort().join(','), 'returned,sold');
    chk('sale recorded on the slip', (db.prepare('SELECT resolved_sale_id s FROM approvals WHERE id = ?').get(r.id) as any).s, sale.id);
    return `${r.slipNo}: one returned, one billed on ${sale.billNo}`;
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
      title: 'Smoke ring', spec: 'smoke test 22k ring 8g',
      metalCategory: 'gold', metalStamp: '22k', targetWtUg: 8_000_000, stones: '0.25 ct diamond', stoneWtUg: 50_000, stoneSource: 'customer', size: '14',
      estimatedPaise: 5000000,   // ₹50,000
      promisedDate: '2026-10-20',
    }, 'smoke');
    updateOrder(db, r.id, { partyId: customerId, title: 'Smoke ring, wider band', metalCategory: 'gold', metalStamp: '22k', targetWtUg: 9_000_000, estimatedPaise: 5500000 }, 'smoke');
    const row = listOrders(db).find((o) => o.id === r.id)!;
    if (row.title !== 'Smoke ring, wider band' || row.targetWtUg !== 9_000_000 || row.estimatedPaise !== 5500000) throw new Error(`order edit not saved: ${JSON.stringify(row)}`);
    let swapped = false;
    try { updateOrder(db, r.id, { partyId: supplierId, title: 'x' }, 'smoke'); } catch { swapped = true; }
    if (!swapped) throw new Error('changing the customer of an order should be refused');
    orderId = r.id;
    const a = receiveOrderAdvance(db, { id: r.id, cashPaise: 300000, bankPaise: 200000 }, 'smoke');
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
    if (cash.inP !== 300000) throw new Error(`cash in ${cash.inP}, expected 300000`);
    const bank = db.prepare(`SELECT SUM(debit_paise) AS inP FROM bank_ledger WHERE ref_type='order_advance' AND ref_id=?`).get(orderId) as any;
    if (bank.inP !== 200000) throw new Error(`bank in ${bank.inP}, expected 200000`);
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
  // CSV exports are not run here: every run left five files in the exports folder.

  await step('backup: manual backup', async () => {
    const r = await runBackupNow();
    if (r.bytes < 1024) throw new Error(`suspiciously small: ${r.bytes}`);
    return `${(r.bytes / 1024).toFixed(1)}KiB`;
  });

  // ── final invariant: sum(subtotal+gst-discount+roundoff) equals sum(sales.total_paise)
  await step('invariant: sales totals reconcile', () => {
    const rows = db.prepare(
      `SELECT subtotal_paise+cgst_paise+sgst_paise+igst_paise
              - CASE WHEN discount_pre_tax = 1 THEN 0 ELSE discount_paise END + round_off_paise AS computed, total_paise FROM sales`,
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
      const acr = tagCode(`SM-CV-${run}`, '22k', 1).slice(0, -4);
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
      chk('bank: bank ledger shows the money out', (db.prepare(`SELECT COALESCE(SUM(credit_paise),0) n FROM bank_ledger WHERE ref_type='receive' AND ref_id = ?`).get(b.billId) as any).n, 30_000);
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
      db.prepare('DELETE FROM bank_ledger WHERE party_id = ?').run(pid);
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

  await step('receive: stones and GST are owed as cash; a blank bill number takes the next running number', () => {
    const gItem = mk(`SM-RG-${run}`, `Smoke RecvGst ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    const mkParty = (name: string, gstin: string | null) => Number((db.prepare(
      `INSERT INTO parties (name, role, gstin, state_code, opening_cash, opening_metal_ug) VALUES (?, 'supplier', ?, '27', 0, 0) RETURNING id`,
    ).get(name, gstin) as any).id);
    const pid = mkParty(`Smoke RecvGst ${run}`, '27ABCDE1234F1Z5');
    const noGst = mkParty(`Smoke RecvNoGstin ${run}`, null);
    const chk = (label: string, got: any, want: any) => { if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`); };
    const getNo = () => (db.prepare(`SELECT value FROM settings WHERE key = 'receive_next_no'`).get() as any)?.value as string | undefined;
    const noBefore = getNo();
    try {
      const now = Math.floor(Date.now() / 1000);
      const line = { itemId: gItem, stamp: '22k', receivedWtUg: 10_000_000, panniWtUg: 0, purchaseDate: now, purchaseBhavPaise: 0, makingPaise: 100_000, stoneWtUg: 400_000, stonePaise: 250_000 };
      const settlement = { metalGiven: [], cashPaidPaise: 0, method: 'owing' as const, includeMetal: true };
      const expectNo = `RCV-${String(Number(noBefore ?? 1)).padStart(4, '0')}`;
      // taxable ₹70,000 @ 3% = ₹2,100 tax
      const r = postReceive(db, { partyId: pid, billNo: '', docType: 'gst', billDate: now, gst: { taxablePaise: 7_000_000, gstBp: 300 }, lines: [line], settlement });
      chk('auto bill number', r.billNo, expectNo);
      chk('running number advanced', Number(getNo()), Number(noBefore ?? 1) + 1);
      chk('cash owed = labour + stones + GST', partyPots(db, pid).cashPaise, -(100_000 + 250_000 + 210_000));
      const bill = db.prepare('SELECT taxable_paise t, gst_bp b, gst_paise g FROM purchase_bills WHERE id = ?').get(r.billId) as any;
      chk('bill taxable', bill.t, 7_000_000); chk('bill gst rate', bill.b, 300); chk('bill gst', bill.g, 210_000);
      const lot = db.prepare('SELECT stone_wt_ug w, stone_paise p FROM stock_lots WHERE id = ?').get(r.lotIds[0]) as any;
      chk('lot stone weight', lot.w, 400_000); chk('lot stone value', lot.p, 250_000);
      chk('no drawer movement while owing', (db.prepare(`SELECT COUNT(*) c FROM cash_ledger WHERE party_id = ?`).get(pid) as any).c, 0);

      // a typed number is kept as typed and does not use up a running number
      const typed = postReceive(db, { partyId: pid, billNo: `RG-${run}`, docType: 'challan', billDate: now, lines: [line], settlement });
      chk('typed bill number kept', typed.billNo, `RG-${run}`);
      chk('typed number leaves the counter alone', Number(getNo()), Number(noBefore ?? 1) + 1);

      // a GST bill from a supplier with no GSTIN is refused, and nothing of it is left behind
      const bills = (db.prepare('SELECT COUNT(*) c FROM purchase_bills').get() as any).c;
      let threw = false;
      try { postReceive(db, { partyId: noGst, billNo: '', docType: 'gst', billDate: now, gst: { taxablePaise: 100, gstBp: 300 }, lines: [line], settlement }); }
      catch (e: any) { threw = /GSTIN/.test(e.message); }
      chk('GST bill without GSTIN refused', threw, true);
      chk('refused bill left no row', (db.prepare('SELECT COUNT(*) c FROM purchase_bills').get() as any).c, bills);
      chk('refused bill burned no number', Number(getNo()), Number(noBefore ?? 1) + 1);
      return `${r.billNo}: cash owed ₹5,600 (labour 1,000 + stones 2,500 + GST 2,100)`;
    } finally {
      for (const id of [pid, noGst]) {
        db.prepare(`DELETE FROM audit_log WHERE entity = 'receive_bill' AND entity_id IN (SELECT id FROM purchase_bills WHERE party_id = ?)`).run(id);
        db.prepare('DELETE FROM party_ledger WHERE party_id = ?').run(id);
        db.prepare('DELETE FROM metal_ledger WHERE party_id = ?').run(id);
        db.prepare('DELETE FROM cash_ledger WHERE party_id = ?').run(id);
      }
      db.prepare('DELETE FROM stock_ledger WHERE item_id = ?').run(gItem);
      db.prepare('DELETE FROM stock_lots WHERE item_id = ?').run(gItem);
      for (const id of [pid, noGst]) {
        db.prepare('DELETE FROM purchase_bills WHERE party_id = ?').run(id);
        db.prepare('DELETE FROM parties WHERE id = ?').run(id);
      }
      db.prepare('DELETE FROM items WHERE id = ?').run(gItem);
      // hand the running number back so a smoke run never uses up the shop's numbers
      if (noBefore === undefined) db.prepare(`DELETE FROM settings WHERE key = 'receive_next_no'`).run();
      else db.prepare(`UPDATE settings SET value = ? WHERE key = 'receive_next_no'`).run(noBefore);
    }
  });

  await step('party ledger: a party who owes the shop can convert and pay in; balances cross zero', () => {
    const pid = Number((db.prepare(
      `INSERT INTO parties (name, role, opening_cash, opening_metal_ug) VALUES (?, 'both', 0, 0) RETURNING id`,
    ).get(`Smoke Receivable ${run}`) as any).id);
    const chk = (label: string, got: any, want: any) => { if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`); };
    try {
      const RATE = 700_000;
      // the shop hands the party 10 g of 22k with nothing owed: the party now owes that metal
      recordPayment(db, { partyId: pid, cashPaise: 0, metal: { category: 'gold', stamp: '22k', grossUg: 10_000_000 } });
      let p = partyPots(db, pid);
      chk('party owes metal (positive pot)', p.goldFineUg, fineWeightUg(10_000_000, 'gold', '22k'));
      // convert that metal debt into a cash debt — the case that used to be blocked
      const amount = Math.round((fineWeightUg(10_000_000, 'gold', '22k') * RATE) / 1_000_000);
      postConversion(db, { partyId: pid, direction: 'metalToCash', category: 'gold', stamp: '22k', grossUg: 10_000_000, ratePaisePerG: RATE });
      p = partyPots(db, pid);
      chk('metal debt cleared', p.goldFineUg, 0);
      chk('party now owes cash', p.cashPaise, amount);
      // the party pays it in: pot back to zero, cash into the drawer
      recordPayment(db, { partyId: pid, direction: 'in', cashPaise: amount });
      chk('cash debt cleared', partyPots(db, pid).cashPaise, 0);
      const inRow = db.prepare(`SELECT COUNT(*) c FROM cash_ledger WHERE party_id = ? AND ref_type = 'payment' AND debit_paise = ? AND credit_paise = 0`).get(pid, amount) as any;
      chk('receipt is cash INTO the drawer', inRow.c, 1);
      // and one more rupee in pushes the balance past zero: the shop now owes the party
      recordPayment(db, { partyId: pid, direction: 'in', cashPaise: 100 });
      chk('balance crosses zero', partyPots(db, pid).cashPaise, -100);
      return `10 g 22k debt → ₹${amount / 100} cash debt → paid in → ₹1 advance`;
    } finally {
      db.prepare(`DELETE FROM audit_log WHERE entity = 'party' AND entity_id = ?`).run(pid);
      db.prepare('DELETE FROM party_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM metal_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM cash_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM parties WHERE id = ?').run(pid);
    }
  });

  await step('bill correction: cancel reverses stock and every ledger row; the re-issue takes the next number', () => {
    const itemId = mk(`SM-CX-${run}`, `Smoke Cancel ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    const pid = Number((db.prepare(`INSERT INTO parties (name, role, state_code, opening_cash, opening_metal_ug) VALUES (?, 'customer', '27', 0, 0) RETURNING id`)
      .get(`Smoke Cancel ${run}`) as any).id);
    const chk = (label: string, got: any, want: any) => { if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`); };
    const saleIds: number[] = [];
    try {
      const now = Math.floor(Date.now() / 1000);
      const lotId = Number(db.prepare(
        `INSERT INTO stock_lots (item_id, stamp, received_wt_ug, remaining_wt_ug, purchase_date, purchase_bhav_paise) VALUES (?, '22k', 5000000, 5000000, ?, 0)`).run(itemId, now).lastInsertRowid);
      const { pieceIds } = convertLot(db, { lotId, pieces: [{
        itemId, kind: 'single', qty: 1, stamp: '22k', grossWtUg: 2_000_000, lessWtUg: 0, netWtUg: 2_000_000, panniWtUg: 0,
        labourMode: 'pct', labourPurchaseValue: 0, labourSaleValue: 0, wastageMode: 'pct', wastagePurchaseValue: 0, wastageSaleValue: 0 }] });
      const line = { itemId, description: 'cancel ring', category: 'gold' as const, unit: 'gms' as const, stamp: '22k', hsn: '7113',
        qty: 1, weightUg: 2_000_000, ratePaise: 600_000, makingMode: 'pct' as const, makingValue: 0, wastageMode: 'pct' as const, wastageValue: 0, gstBp: 300, pieceId: pieceIds[0] };
      // ₹12,000 + 3% = ₹12,360; ₹5,000 cash paid, ₹7,360 left owing
      const sale = (replacesSaleId?: number) => postSale(db, { partyId: pid, notes: '', discountPaise: 0, roundOffPaise: 0, lines: [line],
        payments: [{ kind: 'cash', amountPaise: 500_000 }], ...(replacesSaleId ? { replacesSaleId } : {}) });
      const first = sale(); saleIds.push(first.id);
      chk('piece sold', (db.prepare('SELECT status s FROM pieces WHERE id = ?').get(pieceIds[0]) as any).s, 'sold');
      chk('line remembers its piece', (db.prepare('SELECT piece_id p FROM sale_items WHERE sale_id = ?').get(first.id) as any).p, pieceIds[0]);
      chk('balance owed before cancel', partyPots(db, pid).cashPaise, 736_000);

      // a live bill cannot be named as the one being replaced
      let threw = false;
      try { sale(first.id); } catch (e: any) { threw = /cancelled first/.test(e.message); }
      chk('re-issue of a live bill refused', threw, true);

      cancelSale(db, { id: first.id, reason: 'smoke wrong weight' }, 'smoke');
      chk('piece back in stock', (db.prepare('SELECT status s FROM pieces WHERE id = ?').get(pieceIds[0]) as any).s, 'in_stock');
      chk('party balance back to zero', partyPots(db, pid).cashPaise, 0);
      chk('drawer nets to zero', (db.prepare(`SELECT COALESCE(SUM(debit_paise - credit_paise),0) n FROM cash_ledger WHERE party_id = ?`).get(pid) as any).n, 0);
      chk('metal nets to zero', (db.prepare(`SELECT COALESCE(SUM(debit_ug - credit_ug),0) n FROM metal_ledger WHERE party_id = ?`).get(pid) as any).n, 0);
      chk('stock ledger nets to the piece', (db.prepare(`SELECT COALESCE(SUM(delta_wt_ug),0) n FROM stock_ledger WHERE piece_id = ?`).get(pieceIds[0]) as any).n, 2_000_000);
      chk('contra rows point at what they reverse', (db.prepare(`SELECT COUNT(*) c FROM cash_ledger WHERE party_id = ? AND ref_type = 'sale-cancel' AND reverses_id IS NOT NULL`).get(pid) as any).c, 1);
      chk('original rows untouched', (db.prepare(`SELECT COUNT(*) c FROM cash_ledger WHERE party_id = ? AND ref_type = 'sale'`).get(pid) as any).c, 1);
      const row = db.prepare('SELECT bill_no b, cancelled_at c, cancel_reason r FROM sales WHERE id = ?').get(first.id) as any;
      chk('bill keeps its number', row.b, first.billNo); chk('reason kept', row.r, 'smoke wrong weight');
      if (!row.c) throw new Error('cancelled_at not set');
      threw = false; try { cancelSale(db, { id: first.id, reason: 'again' }, 'smoke'); } catch { threw = true; }
      chk('second cancel refused', threw, true);
      chk('cancelled bill is out of GSTR-1', computeGstr1(db, {}).some((g: any) => g.billNo === first.billNo), false);

      const second = sale(first.id); saleIds.push(second.id);
      if (second.billNo === first.billNo) throw new Error('re-issue reused the cancelled number');
      chk('re-issue points at the bill it replaces', (db.prepare('SELECT replaces_sale_id r FROM sales WHERE id = ?').get(second.id) as any).r, first.id);
      chk('piece sold again on the new bill', (db.prepare('SELECT status_ref_id r FROM pieces WHERE id = ?').get(pieceIds[0]) as any).r, second.id);
      return `${first.billNo} cancelled → ${second.billNo}`;
    } finally {
      for (const id of saleIds) {
        db.prepare(`DELETE FROM audit_log WHERE entity = 'sale' AND entity_id = ?`).run(id);
        db.prepare('DELETE FROM sale_payments WHERE sale_id = ?').run(id);
        db.prepare('DELETE FROM sale_items WHERE sale_id = ?').run(id);
      }
      db.prepare('DELETE FROM party_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM metal_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM cash_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM sales WHERE party_id = ? AND replaces_sale_id IS NOT NULL').run(pid);
      db.prepare('DELETE FROM sales WHERE party_id = ?').run(pid);
      db.prepare(`DELETE FROM audit_log WHERE entity = 'piece' AND entity_id IN (SELECT id FROM pieces WHERE item_id = ?)`).run(itemId);
      db.prepare(`DELETE FROM audit_log WHERE entity = 'stock_lot' AND entity_id IN (SELECT id FROM stock_lots WHERE item_id = ?)`).run(itemId);
      db.prepare('DELETE FROM stock_ledger WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM pieces WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM stock_lots WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM parties WHERE id = ?').run(pid);
      db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
    }
  });

  await step('sale return on a part-paid bill: round-off comes back, the unpaid balance clears first, refund capped at what was paid', () => {
    const itemId = mk(`SM-RP-${run}`, `Smoke Part Paid ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    const pid = Number((db.prepare(`INSERT INTO parties (name, role, state_code, opening_cash, opening_metal_ug) VALUES (?, 'customer', '27', 0, 0) RETURNING id`)
      .get(`Smoke Part Paid ${run}`) as any).id);
    const chk = (label: string, got: any, want: any) => { if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`); };
    const noBefore = (db.prepare(`SELECT value FROM settings WHERE key = 'return_next_no'`).get() as any)?.value as string | undefined;
    let saleId = 0;
    try {
      // 2 g at ₹6,000.17 = ₹12,000.34, 3% = ₹360.01, lines ₹12,360.35, round-off −0.35 → bill ₹12,360; ₹7,000 cash, ₹5,360 owing
      const s = postSale(db, { partyId: pid, notes: '', discountPaise: 0, roundOffPaise: -35, payments: [{ kind: 'cash', amountPaise: 700_000 }],
        lines: [{ itemId, description: 'part paid ring', category: 'gold' as const, unit: 'gms' as const, stamp: '22k', hsn: '7113',
          qty: 1, weightUg: 2_000_000, ratePaise: 600_017, makingMode: 'pct' as const, makingValue: 0, wastageMode: 'pct' as const, wastageValue: 0, gstBp: 300 }] });
      saleId = s.id;
      chk('bill total', s.totalPaise, 1_236_000); chk('owing', partyPots(db, pid).cashPaise, 536_000);
      const lineIds = (db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').all(saleId) as any[]).map((r) => r.id);
      // an older ₹10,000 debt on the account must not eat into this bill's refund
      db.prepare('UPDATE parties SET opening_cash = 1000000 WHERE id = ?').run(pid);
      let threw = false; try { returnSale(db, { saleId, lineIds, deductionPaise: 0, refundPaise: 1_236_000, refundMethod: 'cash', note: '' }, 'smoke'); } catch { threw = true; }
      chk('refunding the unpaid part refused', threw, true);
      const r = returnSale(db, { saleId, lineIds, deductionPaise: 0, refundPaise: 700_000, refundMethod: 'cash', note: '' }, 'smoke');
      chk('full return equals the bill total, round-off included', r.totalPaise, 1_236_000);
      chk('only the older debt is left on the account', partyPots(db, pid).cashPaise, 1_000_000);
      chk('drawer net of bill and refund', (db.prepare(`SELECT COALESCE(SUM(debit_paise - credit_paise),0) n FROM cash_ledger WHERE party_id = ?`).get(pid) as any).n, 0);
      const trail = (db.prepare(`SELECT action FROM audit_log WHERE entity = 'sale_return' AND entity_id = ? ORDER BY id`).all(r.id) as any[]).map((a) => a.action).join(',');
      chk('audit steps', trail, 'post,cash_refund,credit');
      chk('cap is per bill: nothing left unpaid on it', billDue(db, saleId, 536_000), 0);
      return `${r.returnNo}: ₹12,360 back = ₹5,360 balance cleared + ₹7,000 cash`;
    } finally {
      db.prepare(`DELETE FROM audit_log WHERE entity = 'sale_return' AND entity_id IN (SELECT id FROM sale_returns WHERE party_id = ?)`).run(pid);
      db.prepare(`DELETE FROM audit_log WHERE entity = 'sale' AND entity_id = ?`).run(saleId);
      db.prepare('DELETE FROM party_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM metal_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM cash_ledger WHERE party_id = ?').run(pid);
      db.prepare('UPDATE sale_items SET return_id = NULL WHERE sale_id = ?').run(saleId);
      db.prepare('DELETE FROM sale_returns WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM sale_payments WHERE sale_id = ?').run(saleId);
      db.prepare('DELETE FROM sale_items WHERE sale_id = ?').run(saleId);
      db.prepare('DELETE FROM sales WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM parties WHERE id = ?').run(pid);
      db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
      if (noBefore === undefined) db.prepare(`DELETE FROM settings WHERE key = 'return_next_no'`).run();
      else db.prepare(`UPDATE settings SET value = ? WHERE key = 'return_next_no'`).run(noBefore);
    }
  });

  await step('sale return: one line back at bill price, less a deduction, part refunded and part credited', () => {
    const itemId = mk(`SM-RT-${run}`, `Smoke Return ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    const pid = Number((db.prepare(`INSERT INTO parties (name, role, state_code, opening_cash, opening_metal_ug) VALUES (?, 'customer', '27', 0, 0) RETURNING id`)
      .get(`Smoke Return ${run}`) as any).id);
    const chk = (label: string, got: any, want: any) => { if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`); };
    const noBefore = (db.prepare(`SELECT value FROM settings WHERE key = 'return_next_no'`).get() as any)?.value as string | undefined;
    let saleId = 0;
    try {
      const now = Math.floor(Date.now() / 1000);
      const lotId = Number(db.prepare(
        `INSERT INTO stock_lots (item_id, stamp, received_wt_ug, remaining_wt_ug, purchase_date, purchase_bhav_paise) VALUES (?, '22k', 5000000, 5000000, ?, 0)`).run(itemId, now).lastInsertRowid);
      const mkPiece = { itemId, kind: 'single' as const, qty: 1, stamp: '22k', grossWtUg: 2_000_000, lessWtUg: 0, netWtUg: 2_000_000, panniWtUg: 0,
        labourMode: 'pct' as const, labourPurchaseValue: 0, labourSaleValue: 0, wastageMode: 'pct' as const, wastagePurchaseValue: 0, wastageSaleValue: 0 };
      const { pieceIds } = convertLot(db, { lotId, pieces: [mkPiece, mkPiece] });
      const line = (pieceId: number) => ({ itemId, description: 'return ring', category: 'gold' as const, unit: 'gms' as const, stamp: '22k', hsn: '7113',
        qty: 1, weightUg: 2_000_000, ratePaise: 600_000, makingMode: 'pct' as const, makingValue: 0, wastageMode: 'pct' as const, wastageValue: 0, gstBp: 300, pieceId });
      // two lines worth ₹12,000 each; ₹720 discount comes off BEFORE tax → ₹11,640 taxable each,
      // 3% = ₹349.20, line total ₹11,989.20, bill ₹23,978.40, paid in full by cash
      const s = postSale(db, { partyId: pid, notes: '', discountPaise: 72_000, roundOffPaise: 0, lines: [line(pieceIds[0]), line(pieceIds[1])],
        payments: [{ kind: 'cash', amountPaise: 2_397_840 }] });
      saleId = s.id;
      chk('discount taken before tax: bill total', s.totalPaise, 2_397_840);
      const billRow = db.prepare('SELECT subtotal_paise t, cgst_paise c, sgst_paise g, discount_pre_tax f FROM sales WHERE id = ?').get(saleId) as any;
      chk('taxable is net of discount', billRow.t, 2_328_000); chk('tax on the discounted value', billRow.c + billRow.g, 69_840); chk('flagged pre-tax', billRow.f, 1);
      chk('paid in full', partyPots(db, pid).cashPaise, 0);
      const lineIds = (db.prepare('SELECT id FROM sale_items WHERE sale_id = ? ORDER BY id').all(saleId) as any[]).map((r) => r.id);

      // one line back: ₹11,989.20 (its discount share is already inside); ₹500 kept back; ₹4,000 refunded; ₹7,489.20 credit
      const r = returnSale(db, { saleId, lineIds: [lineIds[0]], deductionPaise: 50_000, refundPaise: 400_000, refundMethod: 'cash', note: '' }, 'smoke');
      chk('value given back', r.totalPaise, 1_148_920);
      chk('credit', r.creditPaise, 748_920);
      chk('shop owes the customer the credit', partyPots(db, pid).cashPaise, -748_920);
      chk('refund left the drawer', (db.prepare(`SELECT COALESCE(SUM(credit_paise),0) n FROM cash_ledger WHERE ref_type = 'sale-return' AND ref_id = ?`).get(r.id) as any).n, 400_000);
      chk('returned piece back in stock', (db.prepare('SELECT status s FROM pieces WHERE id = ?').get(pieceIds[0]) as any).s, 'in_stock');
      chk('other piece still sold', (db.prepare('SELECT status s FROM pieces WHERE id = ?').get(pieceIds[1]) as any).s, 'sold');
      chk('metal back in', (db.prepare(`SELECT COALESCE(SUM(debit_ug),0) n FROM metal_ledger WHERE ref_type = 'sale-return' AND ref_id = ?`).get(r.id) as any).n, 2_000_000);
      const row = db.prepare('SELECT taxable_paise t, cgst_paise c, sgst_paise g, deduction_paise d FROM sale_returns WHERE id = ?').get(r.id) as any;
      chk('credit note taxable', row.t, 1_164_000); chk('credit note tax', row.c + row.g, 34_920); chk('deduction stored', row.d, 50_000);

      let threw = false; try { returnSale(db, { saleId, lineIds: [lineIds[0]], deductionPaise: 0, refundPaise: 0, refundMethod: 'cash', note: '' }, 'smoke'); } catch { threw = true; }
      chk('same line cannot come back twice', threw, true);
      threw = false; try { returnSale(db, { saleId, lineIds: [lineIds[1]], deductionPaise: 0, refundPaise: 9_999_999, refundMethod: 'cash', note: '' }, 'smoke'); } catch { threw = true; }
      chk('refund above the value refused', threw, true);
      chk('refused return left the piece sold', (db.prepare('SELECT status s FROM pieces WHERE id = ?').get(pieceIds[1]) as any).s, 'sold');
      threw = false; try { cancelSale(db, { id: saleId, reason: 'after a return' }, 'smoke'); } catch { threw = true; }
      chk('a bill with a return cannot be cancelled', threw, true);
      return `${r.returnNo}: ₹11,489.20 back = ₹4,000 cash + ₹7,489.20 credit`;
    } finally {
      db.prepare(`DELETE FROM audit_log WHERE entity = 'sale_return' AND entity_id IN (SELECT id FROM sale_returns WHERE party_id = ?)`).run(pid);
      db.prepare(`DELETE FROM audit_log WHERE entity = 'sale' AND entity_id = ?`).run(saleId);
      db.prepare('DELETE FROM party_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM metal_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM cash_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM sale_returns WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM sale_payments WHERE sale_id = ?').run(saleId);
      db.prepare('DELETE FROM sale_items WHERE sale_id = ?').run(saleId);
      db.prepare('DELETE FROM sales WHERE party_id = ?').run(pid);
      db.prepare(`DELETE FROM audit_log WHERE entity = 'piece' AND entity_id IN (SELECT id FROM pieces WHERE item_id = ?)`).run(itemId);
      db.prepare(`DELETE FROM audit_log WHERE entity = 'stock_lot' AND entity_id IN (SELECT id FROM stock_lots WHERE item_id = ?)`).run(itemId);
      db.prepare('DELETE FROM stock_ledger WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM pieces WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM stock_lots WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM parties WHERE id = ?').run(pid);
      db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
      if (noBefore === undefined) db.prepare(`DELETE FROM settings WHERE key = 'return_next_no'`).run();
      else db.prepare(`UPDATE settings SET value = ? WHERE key = 'return_next_no'`).run(noBefore);
    }
  });

  await step('party payment: cash and metal in one entry, each going its own way', () => {
    const pid = Number((db.prepare(`INSERT INTO parties (name, role, opening_cash, opening_metal_ug) VALUES (?, 'both', 0, 0) RETURNING id`)
      .get(`Smoke TwoWay ${run}`) as any).id);
    const chk = (label: string, got: any, want: any) => { if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`); };
    try {
      // they pay ₹1,000 cash while the shop hands them 5 g of 22k, in a single payment
      recordPayment(db, { partyId: pid, direction: 'in', cashPaise: 100_000, metalDirection: 'out', metal: { category: 'gold', stamp: '22k', grossUg: 5_000_000 } });
      const p = partyPots(db, pid);
      chk('cash received → shop owes cash', p.cashPaise, -100_000);
      chk('metal given → party owes metal', p.goldFineUg, fineWeightUg(5_000_000, 'gold', '22k'));
      chk('cash into the drawer', (db.prepare(`SELECT COALESCE(SUM(debit_paise - credit_paise),0) n FROM cash_ledger WHERE party_id = ?`).get(pid) as any).n, 100_000);
      chk('metal out of the shop', (db.prepare(`SELECT COALESCE(SUM(debit_ug - credit_ug),0) n FROM metal_ledger WHERE party_id = ?`).get(pid) as any).n, -5_000_000);
      chk('one audit entry for the pair', (db.prepare(`SELECT COUNT(*) c FROM audit_log WHERE entity = 'party' AND entity_id = ? AND action = 'payment'`).get(pid) as any).c, 1);
      return 'cash in + metal out posted together';
    } finally {
      db.prepare(`DELETE FROM audit_log WHERE entity = 'party' AND entity_id = ?`).run(pid);
      db.prepare('DELETE FROM party_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM metal_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM cash_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM parties WHERE id = ?').run(pid);
    }
  });

  await step('estimate slip: priced like a bill, but posts nothing and uses no bill number', () => {
    const itemId = mk(`SM-EST-${run}`, `Smoke Estimate ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    const chk = (label: string, got: any, want: any) => { if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`); };
    const count = (t: string) => (db.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as any).n;
    const getSettingRaw = (k: string) => (db.prepare('SELECT value FROM settings WHERE key = ?').get(k) as any)?.value;
    try {
      const before = { no: getSettingRaw('bill_next_no'), sales: count('sales'), cash: count('cash_ledger'), metal: count('metal_ledger'), stock: count('stock_ledger') };
      // 2 g @ ₹6000 = ₹12,000, making 10% = ₹1,200 → taxable ₹13,200, GST 3% = ₹396 → ₹13,596
      const t = saleTotals(db, {
        partyId: customerId, notes: '', discountPaise: 0, roundOffPaise: 0,
        lines: [{ itemId, description: 'estimate ring', category: 'gold', unit: 'gms', stamp: '22k', hsn: '7113',
          qty: 1, weightUg: 2_000_000, ratePaise: 600_000, makingMode: 'pct', makingValue: 1000, wastageMode: 'pct', wastageValue: 0, gstBp: 300 }],
        payments: [],
      });
      chk('estimate total', t.total, 1_359_600);
      chk('bill number not consumed', getSettingRaw('bill_next_no'), before.no);
      chk('no sale row', count('sales'), before.sales);
      chk('no cash row', count('cash_ledger'), before.cash);
      chk('no metal row', count('metal_ledger'), before.metal);
      chk('no stock row', count('stock_ledger'), before.stock);
      return 'estimate priced at ₹13,596; bill counter, sales and all ledgers untouched';
    } finally {
      db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
    }
  });

  await step('day close: expected drawer = opening + in − out; counted difference recorded; one close per day', () => {
    const chk = (label: string, got: any, want: any) => { if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`); };
    // a day far in the future, so real entries never land inside the window
    const day = '2099-01-01';
    const fromTs = 4070908800; const toTs = fromTs + 86400;
    const note = `smoke dayclose ${run}`;
    try {
      const opening = (db.prepare('SELECT COALESCE(SUM(debit_paise - credit_paise),0) v FROM cash_ledger WHERE ts < ?').get(fromTs) as any).v;
      const ins = db.prepare(`INSERT INTO cash_ledger (ts, ref_type, debit_paise, credit_paise, note) VALUES (?, 'adjustment', ?, ?, ?)`);
      ins.run(fromTs + 60, 50_000, 0, note);
      ins.run(fromTs + 120, 0, 20_000, note);
      ins.run(toTs, 99_999, 0, note); // first second of the next day: must not count
      const s = daySummary(db, { day, fromTs, toTs });
      chk('opening', s.cash.openingPaise, opening);
      chk('cash in', s.cash.inPaise, 50_000);
      chk('cash out', s.cash.outPaise, 20_000);
      chk('expected', s.cash.expectedPaise, opening + 30_000);
      chk('not closed yet', s.closed, null);
      const c = closeDay(db, { day, fromTs, toTs, countedCashPaise: Math.max(0, opening + 29_500), note }, 'smoke');
      chk('expected stored', c.expectedCashPaise, opening + 30_000);
      chk('difference = counted − expected', c.diffPaise, c.countedCashPaise - (opening + 30_000));
      chk('summary now shows the close', daySummary(db, { day, fromTs, toTs }).closed?.id, c.id);
      let threw = false;
      try { closeDay(db, { day, fromTs, toTs, countedCashPaise: 0, note }, 'smoke'); } catch { threw = true; }
      chk('second close refused', threw, true);
      return `expected ₹${(opening + 30_000) / 100}, counted ₹${c.countedCashPaise / 100}, diff ₹${c.diffPaise / 100}`;
    } finally {
      db.prepare(`DELETE FROM audit_log WHERE entity = 'day_close' AND entity_id IN (SELECT id FROM day_closes WHERE day = ?)`).run(day);
      db.prepare('DELETE FROM day_closes WHERE day = ?').run(day);
      db.prepare('DELETE FROM cash_ledger WHERE note = ?').run(note);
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
  await step('bank ledger: sale by bank in, cancel reverses it, party payment by bank and cash in one entry', () => {
    const itemId = mk(`SM-BK-${run}`, `Smoke Bank ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    const pid = Number((db.prepare(`INSERT INTO parties (name, role, state_code, opening_cash, opening_metal_ug) VALUES (?, 'customer', '27', 0, 0) RETURNING id`)
      .get(`Smoke Bank ${run}`) as any).id);
    const chk = (label: string, got: any, want: any) => { if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`); };
    const bankNet = () => (db.prepare('SELECT COALESCE(SUM(debit_paise - credit_paise),0) n FROM bank_ledger WHERE party_id = ?').get(pid) as any).n;
    const cashNet = () => (db.prepare('SELECT COALESCE(SUM(debit_paise - credit_paise),0) n FROM cash_ledger WHERE party_id = ?').get(pid) as any).n;
    let saleId = 0;
    try {
      // 1 g at ₹6,000 + 3% = ₹6,180: ₹2,000 cash, ₹3,000 bank, ₹1,180 owing
      const s = postSale(db, { partyId: pid, notes: '', discountPaise: 0, roundOffPaise: 0,
        payments: [{ kind: 'cash', amountPaise: 200_000 }, { kind: 'bank', amountPaise: 300_000, note: 'UPI' }],
        lines: [{ itemId, description: 'bank ring', category: 'gold' as const, unit: 'gms' as const, stamp: '22k', hsn: '7113',
          qty: 1, weightUg: 1_000_000, ratePaise: 600_000, makingMode: 'pct' as const, makingValue: 0, wastageMode: 'pct' as const, wastageValue: 0, gstBp: 300 }] });
      saleId = s.id;
      chk('bank in on the sale', bankNet(), 300_000); chk('cash in on the sale', cashNet(), 200_000);
      // customer settles the ₹1,180: ₹180 cash + ₹1,000 bank in one payment
      recordPayment(db, { partyId: pid, direction: 'in', cashPaise: 18_000, bankPaise: 100_000 });
      chk('nothing owed after the mixed payment', partyPots(db, pid).cashPaise, 0);
      chk('bank after payment', bankNet(), 400_000); chk('cash after payment', cashNet(), 218_000);
      cancelSale(db, { id: saleId, reason: 'smoke bank cancel' }, 'smoke');
      chk('cancel took the sale money back out of the bank', bankNet(), 100_000);
      chk('cancel took the sale cash back out of the drawer', cashNet(), 18_000);
      chk('contra row points at the row it reverses', (db.prepare(`SELECT COUNT(*) n FROM bank_ledger WHERE ref_type = 'sale-cancel' AND ref_id = ? AND reverses_id IS NOT NULL`).get(saleId) as any).n, 1);
      return 'bank ₹3,000 in → +₹1,000 payment → cancel leaves ₹1,000; cash mirrors it';
    } finally {
      db.prepare(`DELETE FROM audit_log WHERE entity = 'sale' AND entity_id = ?`).run(saleId);
      db.prepare(`DELETE FROM audit_log WHERE entity = 'party' AND entity_id = ?`).run(pid);
      for (const t of ['party_ledger', 'metal_ledger', 'cash_ledger']) db.prepare(`DELETE FROM ${t} WHERE party_id = ?`).run(pid);
      db.prepare('UPDATE bank_ledger SET reverses_id = NULL WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM bank_ledger WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM sale_payments WHERE sale_id = ?').run(saleId);
      db.prepare('DELETE FROM sale_items WHERE sale_id = ?').run(saleId);
      db.prepare('DELETE FROM sales WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM parties WHERE id = ?').run(pid);
      db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
    }
  });

  await step('old gold: several pieces on a bill, each at its own purity, each its own stock entry; take-out and cancel rules', () => {
    const itemId = mk(`SM-OG-${run}`, `Smoke Old Gold ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    const pid = Number((db.prepare(`INSERT INTO parties (name, role, state_code, opening_cash, opening_metal_ug) VALUES (?, 'customer', '27', 0, 0) RETURNING id`)
      .get(`Smoke Old Gold ${run}`) as any).id);
    const chk = (label: string, got: any, want: any) => { if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`); };
    const saleIds: number[] = [];
    const sell = () => {
      // 10 g at ₹6,000 + 3% = ₹61,800. Old gold: 5 g at 87.5% + 2 g 22k (91.67%), both at ₹6,600/g fine
      const s = postSale(db, { partyId: pid, notes: '', discountPaise: 0, roundOffPaise: 0,
        payments: [
          { kind: 'old_gold', metalCategory: 'gold', metalStamp: '87.5%', metalWeightUg: 5_000_000, metalRatePaise: 660_000, metalPurityBp: 8750 },
          { kind: 'old_gold', metalCategory: 'gold', metalStamp: '22k', metalWeightUg: 2_000_000, metalRatePaise: 660_000, metalPurityBp: 9167 },
        ],
        lines: [{ itemId, description: 'old gold ring', category: 'gold' as const, unit: 'gms' as const, stamp: '22k', hsn: '7113',
          qty: 1, weightUg: 10_000_000, ratePaise: 600_000, makingMode: 'pct' as const, makingValue: 0, wastageMode: 'pct' as const, wastageValue: 0, gstBp: 300 }] });
      saleIds.push(s.id); return s;
    };
    try {
      const s = sell();
      // 4.375 g fine = ₹28,875 ; 1.8334 g fine = ₹12,100.44 → ₹40,975.44 off a ₹61,800 bill
      chk('old gold value', s.oldGoldPaise, 2_887_500 + 1_210_044);
      chk('balance', s.balancePaise, 6_180_000 - 4_097_544);
      const mine = () => listOldMetal(db, 'in_stock').filter((r) => r.saleId === s.id);
      chk('one stock entry per piece', mine().length, 2);
      chk('fine weight from the tested purity', mine().find((r) => r.stamp === '87.5%')!.fineUg, 4_375_000);
      const one = mine().find((r) => r.stamp === '87.5%')!.id;
      const out = takeOutOldMetal(db, { ids: [one], note: 'smoke refinery' }, 'smoke');
      chk('taken out', out.grossUg, 5_000_000); chk('one left in stock', mine().length, 1);
      chk('metal ledger shows it leaving', (db.prepare(`SELECT COALESCE(SUM(credit_ug),0) n FROM metal_ledger WHERE ref_type = 'old-metal-out' AND ref_id = ?`).get(one) as any).n, 5_000_000);
      let threw = false; try { takeOutOldMetal(db, { ids: [one], note: 'smoke again' }, 'smoke'); } catch { threw = true; }
      chk('cannot leave twice', threw, true);
      threw = false; try { cancelSale(db, { id: s.id, reason: 'smoke og cancel' }, 'smoke'); } catch { threw = true; }
      chk('bill cannot be cancelled once its old gold has left', threw, true);
      const s2 = sell();
      cancelSale(db, { id: s2.id, reason: 'smoke og cancel' }, 'smoke');
      chk('cancelled bill drops its old gold from stock', listOldMetal(db, 'in_stock').filter((r) => r.saleId === s2.id).length, 0);
      return '2 pieces in, ₹40,975.44 credited; one taken out; cancel refused then allowed on a fresh bill';
    } finally {
      for (const id of saleIds) {
        db.prepare(`DELETE FROM audit_log WHERE entity = 'sale' AND entity_id = ?`).run(id);
        db.prepare(`DELETE FROM metal_ledger WHERE ref_type = 'old-metal-out' AND ref_id IN (SELECT id FROM old_metal WHERE sale_id = ?)`).run(id);
        db.prepare('DELETE FROM old_metal WHERE sale_id = ?').run(id);
        db.prepare('DELETE FROM sale_payments WHERE sale_id = ?').run(id);
        db.prepare('DELETE FROM sale_items WHERE sale_id = ?').run(id);
      }
      db.prepare(`DELETE FROM audit_log WHERE entity = 'old_metal' AND actor = 'smoke'`).run();
      for (const t of ['party_ledger', 'metal_ledger', 'cash_ledger']) db.prepare(`DELETE FROM ${t} WHERE party_id = ?`).run(pid);
      db.prepare('DELETE FROM sales WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM parties WHERE id = ?').run(pid);
      db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
    }
  });

  await step('untagged lot: accepted count difference goes to missing and can be found; damage leaves the lot and can be put back', () => {
    const itemId = mk(`SM-LA-${run}`, `Smoke Lot Adjust ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    const chk = (label: string, got: any, want: any) => { if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`); };
    const now = Math.floor(Date.now() / 1000);
    const lotId = Number(db.prepare(
      `INSERT INTO stock_lots (item_id, stamp, received_wt_ug, remaining_wt_ug, purchase_date, purchase_bhav_paise) VALUES (?, '22k', 50000000, 50000000, ?, 0)`).run(itemId, now).lastInsertRowid);
    const left = () => (db.prepare('SELECT remaining_wt_ug n FROM stock_lots WHERE id = ?').get(lotId) as any).n;
    const ledger = () => (db.prepare('SELECT COALESCE(SUM(delta_wt_ug),0) n FROM stock_ledger WHERE lot_id = ?').get(lotId) as any).n;
    try {
      // 50 g on the book, 49.88 g on the scale
      const c = acceptLotCount(db, { lotId, bookUg: 50_000_000, weighedUg: 49_880_000 }, 'smoke');
      chk('shortage', c.deltaUg, -120_000); chk('lot set to the weighed figure', left(), 49_880_000);
      chk('shows as missing weight', listLotAdjustments(db, 'count_diff', true).filter((a) => a.lotId === lotId).length, 1);
      let threw = false; try { acceptLotCount(db, { lotId, bookUg: 50_000_000, weighedUg: 49_000_000 }, 'smoke'); } catch { threw = true; }
      chk('stale book figure refused', threw, true);
      const d = damageLot(db, { lotId, damagedUg: 2_000_000, note: 'smoke bent' }, 'smoke');
      chk('damage left the lot', left(), 47_880_000);
      chk('stock on hand follows the lot', stockBalance(db, itemId).bulkUg, 47_880_000);
      threw = false; try { damageLot(db, { lotId, damagedUg: 99_000_000 }, 'smoke'); } catch { threw = true; }
      chk('cannot damage more than the lot holds', threw, true);
      chk('missing weight found', restoreLotAdjustment(db, c.id, 'smoke').restoredUg, 120_000);
      threw = false; try { restoreLotAdjustment(db, c.id, 'smoke'); } catch { threw = true; }
      chk('cannot be found twice', threw, true);
      restoreLotAdjustment(db, d.id, 'smoke');
      chk('lot whole again', left(), 50_000_000);
      chk('ledger rows net to zero', ledger(), 0);
      const extra = acceptLotCount(db, { lotId, bookUg: 50_000_000, weighedUg: 50_030_000 }, 'smoke');
      chk('a surplus is added to the lot', left(), 50_030_000);
      threw = false; try { restoreLotAdjustment(db, extra.id, 'smoke'); } catch { threw = true; }
      chk('a surplus is not something to find', threw, true);
      return '−0.12 g accepted then found; 2 g damaged then put back; +0.03 g surplus kept';
    } finally {
      db.prepare(`DELETE FROM audit_log WHERE entity = 'stock_lot' AND entity_id = ?`).run(lotId);
      db.prepare('DELETE FROM stock_ledger WHERE lot_id = ?').run(lotId);
      db.prepare('DELETE FROM lot_adjustments WHERE lot_id = ?').run(lotId);
      db.prepare('DELETE FROM stock_lots WHERE id = ?').run(lotId);
      db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
    }
  });

  await step('received bill: add GST later, return part to the supplier, cancel reverses everything, cancel refused once stock is used', () => {
    const itemId = mk(`SM-RF-${run}`, `Smoke Receive Fix ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    const pid = Number((db.prepare(`INSERT INTO parties (name, role, gstin, state_code, opening_cash, opening_metal_ug) VALUES (?, 'supplier', '27ABCDE1234F1Z5', '27', 0, 0) RETURNING id`)
      .get(`Smoke Receive Fix ${run}`) as any).id);
    const chk = (label: string, got: any, want: any) => { if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`); };
    const keys = ['receive_next_no', 'purchase_return_next_no'];
    const before = keys.map((k) => (db.prepare('SELECT value FROM settings WHERE key = ?').get(k) as any)?.value as string | undefined);
    const now = Math.floor(Date.now() / 1000);
    const billIds: number[] = [];
    const receive = () => {
      // 20 g of 22k with 2% wastage and ₹1,000 labour; ₹400 paid by bank, ₹100 by cash
      const r = postReceive(db, { partyId: pid, billNo: '', docType: 'challan', billDate: now,
        lines: [{ itemId, stamp: '22k', receivedWtUg: 20_000_000, panniWtUg: 0, purchaseDate: now, purchaseBhavPaise: 0, makingPaise: 100_000, wastageBp: 200 }],
        settlement: { metalGiven: [], cashPaidPaise: 10_000, bankPaidPaise: 40_000, method: 'cash', includeMetal: true } });
      billIds.push(r.billId); return r;
    };
    const net = (t: string) => (db.prepare(`SELECT COALESCE(SUM(debit_paise - credit_paise),0) n FROM ${t} WHERE party_id = ?`).get(pid) as any).n;
    try {
      const a = receive();
      const owedGold = partyPots(db, pid).goldFineUg;
      chk('cash owed after part payment', partyPots(db, pid).cashPaise, -50_000);
      // challan → GST bill: ₹1,20,000 taxable at 3% adds ₹3,600 to what is owed
      chk('gst added', addGstToReceive(db, { billId: a.billId, taxablePaise: 12_000_000, gstBp: 300 }, 'smoke').gstPaise, 360_000);
      chk('cash owed with GST', partyPots(db, pid).cashPaise, -410_000);
      let threw = false; try { addGstToReceive(db, { billId: a.billId, taxablePaise: 100, gstBp: 300 }, 'smoke'); } catch { threw = true; }
      chk('GST cannot be added twice', threw, true);

      // 5 g goes back, with ₹250 of labour no longer owed
      const ret = returnReceive(db, { billId: a.billId, lines: [{ lotId: a.lotIds[0], returnUg: 5_000_000 }], cashPaise: 25_000, note: 'smoke' }, 'smoke');
      chk('lot after return', (db.prepare('SELECT remaining_wt_ug n FROM stock_lots WHERE id = ?').get(a.lotIds[0]) as any).n, 15_000_000);
      chk('a quarter of the gold is no longer owed', partyPots(db, pid).goldFineUg, Math.round(owedGold * 0.75));
      chk('cash owed after return', partyPots(db, pid).cashPaise, -385_000);
      chk('metal left the shop', (db.prepare(`SELECT COALESCE(SUM(credit_ug),0) n FROM metal_ledger WHERE ref_type = 'receive-return' AND ref_id = ?`).get(ret.id) as any).n, 5_000_000);
      threw = false; try { returnReceive(db, { billId: a.billId, lines: [{ lotId: a.lotIds[0], returnUg: 16_000_000 }], cashPaise: 0, note: '' }, 'smoke'); } catch { threw = true; }
      chk('cannot return more than the lot holds', threw, true);
      threw = false; try { cancelReceive(db, { id: a.billId, reason: 'smoke after return' }, 'smoke'); } catch { threw = true; }
      chk('a bill with a return cannot be cancelled', threw, true);

      // a fresh bill, untouched, cancels cleanly: stock out, every ledger back to where it was
      const pots0 = partyPots(db, pid); const cash0 = net('cash_ledger'); const bank0 = net('bank_ledger');
      const b = receive();
      chk('bank out on the bill', net('bank_ledger') - bank0, -40_000);
      cancelReceive(db, { id: b.billId, reason: 'smoke wrong weight' }, 'smoke');
      chk('cancelled lot is empty', (db.prepare('SELECT remaining_wt_ug n FROM stock_lots WHERE id = ?').get(b.lotIds[0]) as any).n, 0);
      chk('gold owed back to before', partyPots(db, pid).goldFineUg, pots0.goldFineUg);
      chk('cash owed back to before', partyPots(db, pid).cashPaise, pots0.cashPaise);
      chk('drawer back to before', net('cash_ledger'), cash0); chk('bank back to before', net('bank_ledger'), bank0);
      chk('lot ledger nets to zero', (db.prepare('SELECT COALESCE(SUM(delta_wt_ug),0) n FROM stock_ledger WHERE lot_id = ?').get(b.lotIds[0]) as any).n, 0);
      // the correction links back to the cancelled bill
      const fix = postReceive(db, { partyId: pid, billNo: '', docType: 'challan', billDate: now, replacesBillId: b.billId,
        lines: [{ itemId, stamp: '22k', receivedWtUg: 19_000_000, panniWtUg: 0, purchaseDate: now, purchaseBhavPaise: 0, makingPaise: 0 }],
        settlement: { metalGiven: [], cashPaidPaise: 0, method: 'owing', includeMetal: true } });
      billIds.push(fix.billId);
      chk('correction linked', listReceiveBills(db, {}).find((x) => x.id === fix.billId)!.replacesBillNo, b.billNo);
      // once part of a lot is used, the bill can no longer be cancelled
      damageLot(db, { lotId: fix.lotIds[0], damagedUg: 1_000_000 }, 'smoke');
      threw = false; try { cancelReceive(db, { id: fix.billId, reason: 'smoke used' }, 'smoke'); } catch { threw = true; }
      chk('cancel refused once stock is used', threw, true);
      return `${a.billNo}: GST added, ${ret.returnNo} sent 5 g back; ${b.billNo} cancelled and re-entered as ${fix.billNo}`;
    } finally {
      for (const id of billIds) {
        db.prepare(`DELETE FROM audit_log WHERE entity = 'receive_bill' AND entity_id = ?`).run(id);
        db.prepare(`DELETE FROM audit_log WHERE entity = 'stock_lot' AND entity_id IN (SELECT id FROM stock_lots WHERE purchase_bill_id = ?)`).run(id);
        db.prepare('DELETE FROM purchase_return_lines WHERE return_id IN (SELECT id FROM purchase_returns WHERE bill_id = ?)').run(id);
        db.prepare('DELETE FROM purchase_returns WHERE bill_id = ?').run(id);
      }
      for (const t of ['party_ledger', 'metal_ledger', 'cash_ledger', 'bank_ledger']) {
        db.prepare(`UPDATE ${t} SET reverses_id = NULL WHERE party_id = ?`).run(pid);
        db.prepare(`DELETE FROM ${t} WHERE party_id = ?`).run(pid);
      }
      db.prepare('DELETE FROM stock_ledger WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM lot_adjustments WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM stock_lots WHERE item_id = ?').run(itemId);
      db.prepare('UPDATE purchase_bills SET replaces_bill_id = NULL WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM purchase_bills WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM parties WHERE id = ?').run(pid);
      db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
      keys.forEach((k, i) => {
        if (before[i] === undefined) db.prepare('DELETE FROM settings WHERE key = ?').run(k);
        else db.prepare('UPDATE settings SET value = ? WHERE key = ?').run(before[i], k);
      });
    }
  });

  await step('bunch: one tag over pieces of two designs; a count scan of the bunch counts them all; open and re-bunch rules', () => {
    const chain = mk(`SM-BC-${run}`, `Smoke Bunch Chain ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    const locket = mk(`SM-BL-${run}`, `Smoke Bunch Locket ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    const chk = (label: string, got: any, want: any) => { if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`); };
    const noBefore = (db.prepare(`SELECT value FROM settings WHERE key = 'bunch_next_no'`).get() as any)?.value as string | undefined;
    const now = Math.floor(Date.now() / 1000);
    const bunchIds: number[] = [];
    try {
      const piece = (itemId: number, ug: number) => {
        const lotId = Number(db.prepare(
          `INSERT INTO stock_lots (item_id, stamp, received_wt_ug, remaining_wt_ug, purchase_date, purchase_bhav_paise) VALUES (?, '22k', ?, ?, ?, 0)`).run(itemId, ug, ug, now).lastInsertRowid);
        return convertLot(db, { lotId, pieces: [{ itemId, kind: 'single' as const, qty: 1, stamp: '22k', grossWtUg: ug, lessWtUg: 0, netWtUg: ug, panniWtUg: 0,
          labourMode: 'pct' as const, labourPurchaseValue: 0, labourSaleValue: 0, wastageMode: 'pct' as const, wastagePurchaseValue: 0, wastageSaleValue: 0 }] }).pieceIds[0];
      };
      const c = piece(chain, 8_000_000); const l = piece(locket, 2_000_000);
      let threw = false; try { createBunch(db, { pieceIds: [c] }, 'smoke'); } catch { threw = true; }
      chk('a bunch of one is refused', threw, true);
      const b = createBunch(db, { pieceIds: [c, l], note: 'smoke set' }, 'smoke'); bunchIds.push(b.id);
      chk('two designs under one tag', new Set(b.pieces.map((p) => p.itemId)).size, 2);
      chk('found by its tag', bunchByTag(db, b.tagCode)!.pieces.length, 2);
      threw = false; try { createBunch(db, { pieceIds: [c, l] }, 'smoke'); } catch { threw = true; }
      chk('a piece cannot be in two bunches', threw, true);
      // scanning only the bunch tag in a count finds both pieces
      const seen = expandBunchTags(db, [b.tagCode]);
      chk('chain counted', auditReconcile(db, { scope: { kind: 'item', itemId: chain }, seenTagCodes: seen }).missing.length, 0);
      chk('locket counted', auditReconcile(db, { scope: { kind: 'item', itemId: locket }, seenTagCodes: seen }).missing.length, 0);
      // a member that leaves stock drops out of the bunch's live pieces
      moveStatus(db, { pieceId: l, toStatus: 'damaged' }, 'smoke');
      chk('damaged piece no longer in the bunch', bunchByTag(db, b.tagCode)!.pieces.length, 1);
      dissolveBunch(db, b.id, 'smoke');
      chk('opened bunch is gone', bunchByTag(db, b.tagCode), null);
      chk('piece is free again', (db.prepare('SELECT bunch_id b FROM pieces WHERE id = ?').get(c) as any).b, null);
      return `${b.tagCode}: chain + locket under one tag, counted together, then opened`;
    } finally {
      for (const itemId of [chain, locket]) {
        db.prepare(`DELETE FROM audit_log WHERE entity = 'piece' AND entity_id IN (SELECT id FROM pieces WHERE item_id = ?)`).run(itemId);
        db.prepare(`DELETE FROM audit_log WHERE entity = 'stock_lot' AND entity_id IN (SELECT id FROM stock_lots WHERE item_id = ?)`).run(itemId);
        db.prepare('DELETE FROM stock_ledger WHERE item_id = ?').run(itemId);
        db.prepare('DELETE FROM pieces WHERE item_id = ?').run(itemId);
        db.prepare('DELETE FROM stock_lots WHERE item_id = ?').run(itemId);
        db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
      }
      for (const id of bunchIds) {
        db.prepare(`DELETE FROM audit_log WHERE entity = 'bunch' AND entity_id = ?`).run(id);
        db.prepare('DELETE FROM bunches WHERE id = ?').run(id);
      }
      if (noBefore === undefined) db.prepare(`DELETE FROM settings WHERE key = 'bunch_next_no'`).run();
      else db.prepare(`UPDATE settings SET value = ? WHERE key = 'bunch_next_no'`).run(noBefore);
    }
  });

  await step('sale of loose weight: the line draws from a lot, cannot exceed it, and a cancel puts it back', () => {
    const itemId = mk(`SM-LS-${run}`, `Smoke Loose Sale ${run}`, 'gold', 'gms', '22k', 'pct', 0, 'pct', 0);
    const pid = Number((db.prepare(`INSERT INTO parties (name, role, state_code, opening_cash, opening_metal_ug) VALUES (?, 'customer', '27', 0, 0) RETURNING id`)
      .get(`Smoke Loose Sale ${run}`) as any).id);
    const chk = (label: string, got: any, want: any) => { if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`); };
    const lotId = Number(db.prepare(
      `INSERT INTO stock_lots (item_id, stamp, received_wt_ug, remaining_wt_ug, purchase_date, purchase_bhav_paise) VALUES (?, '22k', 10000000, 10000000, unixepoch(), 0)`).run(itemId).lastInsertRowid);
    const left = () => (db.prepare('SELECT remaining_wt_ug n FROM stock_lots WHERE id = ?').get(lotId) as any).n;
    const sell = (ug: number) => postSale(db, { partyId: pid, notes: '', discountPaise: 0, roundOffPaise: 0, payments: [],
      lines: [{ itemId, description: 'loose chain', category: 'gold' as const, unit: 'gms' as const, stamp: '22k', hsn: '7113',
        qty: 0, weightUg: ug, ratePaise: 600_000, makingMode: 'pct' as const, makingValue: 0, wastageMode: 'pct' as const, wastageValue: 0, gstBp: 300, lotId }] });
    const saleIds: number[] = [];
    try {
      let threw = false; try { sell(11_000_000); } catch { threw = true; }
      chk('selling more than the lot holds refused', threw, true); chk('refused sale left the lot alone', left(), 10_000_000);
      const s = sell(4_000_000); saleIds.push(s.id);
      chk('lot down by the weight sold', left(), 6_000_000);
      chk('stock on hand follows', stockBalance(db, itemId).bulkUg, 6_000_000);
      cancelSale(db, { id: s.id, reason: 'smoke loose cancel' }, 'smoke');
      chk('cancel puts the weight back', left(), 10_000_000);
      return '4 g sold loose from a 10 g lot, then cancelled back';
    } finally {
      for (const id of saleIds) {
        db.prepare(`DELETE FROM audit_log WHERE entity = 'sale' AND entity_id = ?`).run(id);
        db.prepare('DELETE FROM sale_items WHERE sale_id = ?').run(id);
      }
      for (const t of ['party_ledger', 'metal_ledger', 'cash_ledger']) {
        db.prepare(`UPDATE ${t} SET reverses_id = NULL WHERE party_id = ?`).run(pid);
        db.prepare(`DELETE FROM ${t} WHERE party_id = ?`).run(pid);
      }
      db.prepare('DELETE FROM sales WHERE party_id = ?').run(pid);
      db.prepare('DELETE FROM stock_ledger WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM stock_lots WHERE item_id = ?').run(itemId);
      db.prepare('DELETE FROM parties WHERE id = ?').run(pid);
      db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
    }
  });

  await step('cleanup: remove smoke test rows', () => {
    const parties = [customerId, interCustomerId, supplierId].filter(Boolean);
    const itemIds = Object.values(items).filter(Boolean);
    const karigars = [karigarId].filter(Boolean);
    db.transaction(() => {
      // approvals point at pieces and sales, so they are cleared first
      db.prepare(`UPDATE pieces SET approval_id = NULL WHERE approval_id IN (SELECT id FROM approvals WHERE party_id IN (${parties.join(',')}))`).run();
      db.prepare(`DELETE FROM approval_items WHERE approval_id IN (SELECT id FROM approvals WHERE party_id IN (${parties.join(',')}))`).run();
      db.prepare(`DELETE FROM approvals WHERE party_id IN (${parties.join(',')})`).run();
      db.prepare(`DELETE FROM sale_payments WHERE sale_id IN (SELECT id FROM sales WHERE party_id IN (${parties.join(',')}))`).run();
      db.prepare(`DELETE FROM sale_items WHERE sale_id IN (SELECT id FROM sales WHERE party_id IN (${parties.join(',')}))`).run();
      db.prepare(`DELETE FROM sales WHERE party_id IN (${parties.join(',')})`).run();
      db.prepare(`DELETE FROM purchase_items WHERE purchase_id IN (SELECT id FROM purchases WHERE party_id IN (${parties.join(',')}))`).run();
      db.prepare(`DELETE FROM purchases WHERE party_id IN (${parties.join(',')})`).run();
      // workshop rows are removed for the smoke karigar only — a real shop's karigar entries stay
      const kIds = karigars.length ? karigars.join(',') : '0';
      for (const t of ['cash_ledger', 'bank_ledger']) {
        db.prepare(`DELETE FROM ${t} WHERE party_id IN (${parties.join(',')}) OR (ref_type = 'karigar_pay' AND ref_id IN (${kIds}))${t === 'cash_ledger' ? " OR ref_type = 'refining_charges'" : ''}`).run();
      }
      db.prepare(
        `DELETE FROM metal_ledger WHERE party_id IN (${parties.join(',')}) OR ref_type IN ('refining_send','refining_receive','refining_cancel')
            OR (ref_type = 'karigar_issue' AND ref_id IN (SELECT id FROM karigar_issues WHERE karigar_id IN (${kIds})))
            OR (ref_type = 'karigar_receipt' AND ref_id IN (SELECT id FROM karigar_receipts WHERE karigar_id IN (${kIds})))`).run();
      db.prepare(`DELETE FROM party_ledger WHERE party_id IN (${parties.join(',')})`).run();
      db.prepare(`DELETE FROM repairs WHERE party_id IN (${parties.join(',')})`).run();
      db.prepare(`DELETE FROM orders WHERE party_id IN (${parties.join(',')})`).run();
      db.prepare(`DELETE FROM refining_lots WHERE refiner_party_id IN (${parties.join(',')})`).run();
      db.prepare(`DELETE FROM stock_adjustments WHERE item_id IN (${itemIds.join(',')})`).run();
      // stock the workshop and approval steps created for the smoke designs (lots point at karigar receipts, so they go first)
      db.prepare(`DELETE FROM approval_items WHERE item_id IN (${itemIds.join(',')})`).run();
      db.prepare(`DELETE FROM stock_ledger WHERE item_id IN (${itemIds.join(',')})`).run();
      db.prepare(`DELETE FROM pieces WHERE item_id IN (${itemIds.join(',')})`).run();
      db.prepare(`DELETE FROM karigar_receipt_items WHERE item_id IN (${itemIds.join(',')})`).run();
      db.prepare(`DELETE FROM karigar_issue_items WHERE lot_id IN (SELECT id FROM stock_lots WHERE item_id IN (${itemIds.join(',')}))`).run();
      db.prepare(`DELETE FROM stock_lots WHERE item_id IN (${itemIds.join(',')})`).run();
      db.prepare(`DELETE FROM audit_log WHERE actor = 'smoke' AND entity IN ('karigar', 'karigar_issue', 'karigar_receipt', 'approval', 'repair', 'order')`).run();
      if (karigars.length) {
        db.prepare(`DELETE FROM karigar_ledger WHERE karigar_id IN (${karigars.join(',')})`).run();
        db.prepare(`DELETE FROM karigar_receipt_items WHERE receipt_id IN (SELECT id FROM karigar_receipts WHERE karigar_id IN (${karigars.join(',')}))`).run();
        db.prepare(`DELETE FROM karigar_receipts WHERE karigar_id IN (${karigars.join(',')})`).run();
        db.prepare(`DELETE FROM karigar_issue_items WHERE issue_id IN (SELECT id FROM karigar_issues WHERE karigar_id IN (${karigars.join(',')}))`).run();
        db.prepare(`DELETE FROM karigar_issues WHERE karigar_id IN (${karigars.join(',')})`).run();
        db.prepare(`DELETE FROM karigars WHERE id IN (${karigars.join(',')})`).run();
      }
      db.prepare(`DELETE FROM parties WHERE id IN (${parties.join(',')})`).run();
      // bank rows written by any step above, whose smoke party is gone by now
      db.prepare('UPDATE bank_ledger SET reverses_id = NULL WHERE party_id IS NOT NULL AND party_id NOT IN (SELECT id FROM parties)').run();
      db.prepare('DELETE FROM bank_ledger WHERE party_id IS NOT NULL AND party_id NOT IN (SELECT id FROM parties)').run();
      db.prepare('DELETE FROM old_metal WHERE sale_id IS NOT NULL AND sale_id NOT IN (SELECT id FROM sales)').run();
      db.prepare(`DELETE FROM items WHERE id IN (${itemIds.join(',')})`).run();
    })();
    return `${parties.length} parties + ${itemIds.length} items + ${karigars.length} karigars removed`;
  });

  const passed = steps.filter((s) => s.ok).length;
  const failed = steps.length - passed;
  return { steps, passed, failed };
}
