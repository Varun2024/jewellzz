import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PieceDraft, ConvertInput } from './inventory';

const base = {
  itemId: 1, kind: 'single', qty: 1, stamp: '22k',
  grossWtUg: 10_000_000, lessWtUg: 1_000_000, netWtUg: 9_000_000, panniWtUg: 0,
  labourMode: 'pct', labourPurchaseValue: 500, labourSaleValue: 800,
  wastageMode: 'pct', wastagePurchaseValue: 100, wastageSaleValue: 200,
} as const;

test('accepts a valid single and a valid pair', () => {
  assert.ok(PieceDraft.safeParse(base).success);
  assert.ok(PieceDraft.safeParse({ ...base, kind: 'pair', qty: 2 }).success);
});

test('rejects less > gross', () => {
  assert.ok(!PieceDraft.safeParse({ ...base, lessWtUg: 11_000_000, netWtUg: -1_000_000 }).success);
});

test('rejects net != gross - less', () => {
  assert.ok(!PieceDraft.safeParse({ ...base, netWtUg: 8_000_000 }).success);
});

test('rejects negative less', () => {
  assert.ok(!PieceDraft.safeParse({ ...base, lessWtUg: -1, netWtUg: 10_000_001 }).success);
});

test('rejects pair with qty 1 and single with qty 2', () => {
  assert.ok(!PieceDraft.safeParse({ ...base, kind: 'pair', qty: 1 }).success);
  assert.ok(!PieceDraft.safeParse({ ...base, qty: 2 }).success);
});

test('ConvertInput needs >=1 piece and validates each draft', () => {
  assert.ok(ConvertInput.safeParse({ lotId: 1, pieces: [base] }).success);
  assert.ok(!ConvertInput.safeParse({ lotId: 1, pieces: [] }).success);
  assert.ok(!ConvertInput.safeParse({ lotId: 1, pieces: [{ ...base, netWtUg: 1 }] }).success);
});
