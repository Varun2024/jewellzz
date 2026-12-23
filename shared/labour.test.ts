// Run: `npx tsx --test shared/labour.test.ts`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { labourPaise } from './labour';
import { fineWithWastageUg, wastageGrossUg, fineWeightUg } from './purity';

const base = { netUg: 325_450_000, pcs: 0, fineUg: 0, bhavRupees: 0 };

test('per gram: rate × net grams', () => {
  // ₹12.50/g × 325.450 g = ₹4068.125 → 406813 paise (rounded)
  assert.equal(labourPaise({ ...base, mode: 'per_gram', rate: 12.5 }), 406_813);
});

test('per piece: rate × pieces, zero without a piece count', () => {
  assert.equal(labourPaise({ ...base, mode: 'per_pcs', rate: 150, pcs: 12 }), 180_000);
  assert.equal(labourPaise({ ...base, mode: 'per_pcs', rate: 150, pcs: 0 }), 0);
});

test('percent: of plain metal value, zero without a bhav', () => {
  // 10 g fine × ₹7000 = ₹70,000; 8% → ₹5,600
  assert.equal(labourPaise({ ...base, mode: 'pct', rate: 8, fineUg: 10_000_000, bhavRupees: 7000 }), 560_000);
  assert.equal(labourPaise({ ...base, mode: 'pct', rate: 8, fineUg: 10_000_000, bhavRupees: 0 }), 0);
});

test('no rate or no weight → no labour', () => {
  assert.equal(labourPaise({ ...base, mode: 'per_gram', rate: 0 }), 0);
  assert.equal(labourPaise({ ...base, mode: 'per_gram', rate: 10, netUg: 0 }), 0);
});

test('wastage folds into purity: silver 925, 325.450 g, 10% → 333.58625 g fine', () => {
  assert.equal(fineWithWastageUg(325_450_000, 'silver', '925', 1000), 333_586_250);
  assert.equal(fineWithWastageUg(325_450_000, 'silver', '925', 0), fineWeightUg(325_450_000, 'silver', '925'));
  assert.equal(fineWithWastageUg(325_450_000, 'silver', 'nope', 1000), 0);
});

test('wastage as gross-equivalent reproduces the same fine through the party ledger', () => {
  const extra = wastageGrossUg(325_450_000, 'silver', '925', 1000);
  assert.equal(fineWeightUg(325_450_000 + extra, 'silver', '925'), 333_586_250);
  assert.equal(wastageGrossUg(325_450_000, 'silver', '925', 0), 0);
});
