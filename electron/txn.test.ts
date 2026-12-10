// Unit tests for the sale/purchase money math — the highest-risk logic in the app.
// Pure functions only (no SQLite), so these run under Node 24 / tsx despite the
// better-sqlite3 native-build constraint. Run: `pnpm test`.
//
// Invariants under test: integer-paise throughout, correct per-unit weight math,
// GST half-split that never loses a paisa, intra- vs inter-state routing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeLine, applyCharge, mgPerUnit } from './txn';
import type { SaleLineInput } from '../shared/sale';

function line(over: Partial<SaleLineInput>): SaleLineInput {
  return {
    itemId: 1, description: 'x', category: 'gold', unit: 'gms', stamp: '22k', hsn: '7113',
    qty: 0, weightMg: 0, ratePaise: 0,
    makingMode: 'pct', makingValue: 0, wastageMode: 'pct', wastageValue: 0, gstBp: 300,
    ...over,
  } as SaleLineInput;
}

test('mgPerUnit maps each unit', () => {
  assert.equal(mgPerUnit('gms'), 1000);
  assert.equal(mgPerUnit('carat'), 200);
  assert.equal(mgPerUnit('pcs'), 0);
});

test('applyCharge: pct is basis-points of metal value', () => {
  // 10% of ₹60,000 = ₹6,000
  assert.equal(applyCharge('pct', 1000, 6_000_000, 10_000, 1), 600_000);
});

test('applyCharge: per_gram scales by weight in mg', () => {
  // ₹500/g over 10g = ₹5,000
  assert.equal(applyCharge('per_gram', 50_000, 0, 10_000, 1), 500_000);
});

test('applyCharge: per_pcs scales by qty', () => {
  // ₹250/pc × 3 = ₹750
  assert.equal(applyCharge('per_pcs', 25_000, 0, 0, 3), 75_000);
});

test('applyCharge: unknown mode is zero (no silent NaN)', () => {
  assert.equal(applyCharge('bogus', 100, 100, 100, 100), 0);
});

test('computeLine: gold by gram, intra-state, pct making + wastage', () => {
  // 10g @ ₹6,000/g = ₹60,000 metal; 10% making = ₹6,000; 2% wastage = ₹1,200
  // taxable ₹67,200; GST 3% = ₹2,016 → CGST ₹1,008 + SGST ₹1,008
  const c = computeLine(
    line({ weightMg: 10_000, ratePaise: 600_000, makingValue: 1000, wastageValue: 200, gstBp: 300 }),
    false,
  );
  assert.equal(c.metalPaise, 6_000_000);
  assert.equal(c.makingPaise, 600_000);
  assert.equal(c.wastagePaise, 120_000);
  assert.equal(c.taxablePaise, 6_720_000);
  assert.equal(c.cgstPaise, 100_800);
  assert.equal(c.sgstPaise, 100_800);
  assert.equal(c.igstPaise, 0);
  assert.equal(c.totalPaise, 6_921_600);
});

test('computeLine: same line inter-state routes to IGST only', () => {
  const c = computeLine(
    line({ weightMg: 10_000, ratePaise: 600_000, makingValue: 1000, wastageValue: 200, gstBp: 300 }),
    true,
  );
  assert.equal(c.cgstPaise, 0);
  assert.equal(c.sgstPaise, 0);
  assert.equal(c.igstPaise, 201_600);
  assert.equal(c.totalPaise, 6_921_600); // total identical regardless of split
});

test('computeLine: carat uses 200 mg/unit divisor', () => {
  // 10 carat = 2000 mg @ ₹500/carat = ₹5,000
  const c = computeLine(line({ unit: 'carat', weightMg: 2_000, ratePaise: 50_000, gstBp: 0 }), false);
  assert.equal(c.metalPaise, 500_000);
  assert.equal(c.taxablePaise, 500_000);
  assert.equal(c.totalPaise, 500_000);
});

test('computeLine: pcs uses qty×rate, no weight math', () => {
  const c = computeLine(line({ unit: 'pcs', qty: 2, ratePaise: 1000, makingMode: 'per_pcs', makingValue: 5000, gstBp: 0 }), false);
  assert.equal(c.metalPaise, 2_000);   // 2 × ₹10
  assert.equal(c.makingPaise, 10_000); // ₹50 × 2
  assert.equal(c.taxablePaise, 12_000);
  assert.equal(c.totalPaise, 12_000);
});

test('computeLine: odd GST splits without losing a paisa', () => {
  // taxable ₹1.00, GST 3% = 3 paise → CGST 2 + SGST 1, never 1.5/1.5
  const c = computeLine(line({ unit: 'pcs', qty: 1, ratePaise: 100, gstBp: 300 }), false);
  assert.equal(c.taxablePaise, 100);
  assert.equal(c.cgstPaise, 2);
  assert.equal(c.sgstPaise, 1);
  assert.equal(c.cgstPaise + c.sgstPaise, 3); // == full GST, nothing dropped
  assert.equal(c.totalPaise, 103);
});

test('invariant: CGST+SGST == IGST == full GST, and total reconciles, across many weights', () => {
  for (let g = 1; g <= 500; g++) {
    const l = line({ weightMg: g * 1000, ratePaise: 587_333, makingValue: 1234, wastageValue: 311, gstBp: 300 });
    const intra = computeLine(l, false);
    const inter = computeLine(l, true);
    const fullGst = intra.cgstPaise + intra.sgstPaise;
    assert.equal(fullGst, inter.igstPaise, `gst split must equal igst at ${g}g`);
    assert.equal(intra.cgstPaise, Math.round(fullGst / 2), `cgst is half (rounded) at ${g}g`);
    assert.equal(intra.totalPaise, intra.taxablePaise + fullGst, `intra total reconciles at ${g}g`);
    assert.equal(inter.totalPaise, inter.taxablePaise + inter.igstPaise, `inter total reconciles at ${g}g`);
    assert.ok(Number.isInteger(intra.totalPaise), `total stays integer paise at ${g}g`);
  }
});
