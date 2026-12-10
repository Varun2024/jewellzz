// Unit tests for microgram weight helpers. Pure functions, runs under Node 24 / tsx.
// Run: `npx tsx --test shared/weight.test.ts`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UG_PER_GRAM, UG_PER_CARAT, ugPerUnit, gramsToUg, caratToUg, ugToGrams } from './weight';

test('UG_PER_GRAM and UG_PER_CARAT are the microgram constants', () => {
  assert.equal(UG_PER_GRAM, 1_000_000);
  assert.equal(UG_PER_CARAT, 200_000);
});

test('ugPerUnit returns 1e6 for gms, 2e5 for carat, 0 for pcs', () => {
  assert.equal(ugPerUnit('gms'), 1_000_000);
  assert.equal(ugPerUnit('carat'), 200_000);
  assert.equal(ugPerUnit('pcs'), 0);
});

test('gramsToUg converts exact 5 dp grams to integer micrograms', () => {
  assert.equal(gramsToUg(1.23456), 1_234_560);
});

test('caratToUg converts one carat to 200000 micrograms', () => {
  assert.equal(caratToUg(1), 200_000);
});

test('ugToGrams renders micrograms as a 5 dp string', () => {
  assert.equal(ugToGrams(1_234_560), '1.23456');
  assert.equal(ugToGrams(0), '0.00000');
});
