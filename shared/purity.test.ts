// Unit tests for fine-metal purity factors. Pure functions, runs under Node 24 / tsx.
// Run: `npx tsx --test shared/purity.test.ts`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { purityFactorBp, fineWeightUg } from './purity';

test('purityFactorBp maps gold karat stamps to basis points', () => {
  assert.equal(purityFactorBp('gold', '22k'), 9166);
  assert.equal(purityFactorBp('gold', '24k'), 9999);
  assert.equal(purityFactorBp('gold', '9k'), 3750);
  assert.equal(purityFactorBp('gold', '14k'), 5830);
  assert.equal(purityFactorBp('gold', '18k'), 7500);
  assert.equal(purityFactorBp('gold', '20k'), 8330);
});

test('purityFactorBp maps silver stamps to basis points', () => {
  assert.equal(purityFactorBp('silver', '50'), 5000);
  assert.equal(purityFactorBp('silver', '60'), 6000);
  assert.equal(purityFactorBp('silver', '70'), 7000);
  assert.equal(purityFactorBp('silver', '80'), 8000);
  assert.equal(purityFactorBp('silver', '92.5'), 9250);
  assert.equal(purityFactorBp('silver', '99.99'), 9999);
  assert.equal(purityFactorBp('silver', '925'), 9250);
  assert.equal(purityFactorBp('silver', '999'), 9990);
});

test('purityFactorBp returns 0 for unknown stamps and non-metal categories', () => {
  assert.equal(purityFactorBp('gold', 'custom'), 0);
  assert.equal(purityFactorBp('gold', '17k'), 0);
  assert.equal(purityFactorBp('stone', '22k'), 0);
});

test('fineWeightUg applies purity and rounds to the nearest microgram', () => {
  assert.equal(fineWeightUg(1_000_000, 'gold', '22k'), 916_600);
  assert.equal(fineWeightUg(1, 'gold', '22k'), 1); // 0.9166 rounds up
  assert.equal(fineWeightUg(3, 'gold', '22k'), 3);
});

// ── the shop's own stamp list (Settings → Stamps & purity) ──
import { setPurityTable, stampsFor, DEFAULT_PURITY } from './purity';

test('a custom purity table drives the factors and the stamp list; an empty side keeps its default', () => {
  try {
    setPurityTable({ gold: { '21k': 8750, '22k': 9200 }, silver: {} });
    assert.deepEqual(stampsFor('gold'), ['21k', '22k']);
    assert.equal(purityFactorBp('gold', '22k'), 9200);
    assert.equal(fineWeightUg(10_000_000, 'gold', '21k'), 8_750_000);
    assert.equal(purityFactorBp('gold', '24k'), 0); // removed from the list → unknown, never a guess
    assert.deepEqual(stampsFor('silver'), Object.keys(DEFAULT_PURITY.silver));
  } finally {
    setPurityTable(null);
  }
});

test('malformed purity entries are dropped, and nothing usable falls back to the defaults', () => {
  try {
    setPurityTable({ gold: { '22k': 0, '': 9000, '18k': 12000, '14k': 58.3, ok: 5000 }, silver: 'nope' });
    assert.deepEqual(stampsFor('gold'), ['ok']);
    setPurityTable('garbage');
    assert.equal(purityFactorBp('gold', '22k'), 9166);
  } finally {
    setPurityTable(null);
  }
});
