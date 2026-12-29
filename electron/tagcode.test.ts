// Unit tests for the tag-code generator. Pure functions, no SQLite. Run: `pnpm test`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { skuPrefix, tagCode } from './tagcode';

test('skuPrefix keeps letters and digits of the SKU, uppercased', () => {
  assert.equal(skuPrefix('rg-22'), 'RG22');
  assert.equal(skuPrefix(' Chain 01 '), 'CHAIN01');
});

test('skuPrefix falls back to ITEM when the SKU has nothing usable', () => {
  assert.equal(skuPrefix(''), 'ITEM');
  assert.equal(skuPrefix('--- !!'), 'ITEM');
});

test('tagCode joins SKU, uppercased stamp, and 4-digit padded seq', () => {
  assert.equal(tagCode('RG01', '22k', 42), 'RG01-22K-0042');
  assert.equal(tagCode('rg-01', '22K', 7), 'RG01-22K-0007');
});

test('tagCode does not truncate seq beyond 4 digits', () => {
  assert.equal(tagCode('RG01', '22k', 12345), 'RG01-22K-12345');
});
