// Unit tests for the tag-code generator. Pure functions, no SQLite.
// Run: `pnpm test`.
//
// Rule under test (see tagcode.ts): words = runs of A-Z letters in the name.
// Several words -> their initials (max 4). One word -> its first 4 letters.
// No letters at all -> 'ITEM'.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acronym, tagCode } from './tagcode';

test('acronym takes the initials of each word', () => {
  assert.equal(acronym('Gold Ring'), 'GR');
  assert.equal(acronym('Gold Ring Set Chain Pendant'), 'GRSC');
});

test('acronym splits on punctuation and ignores non-letters', () => {
  assert.equal(acronym('Ring-Set'), 'RS');
  assert.equal(acronym('Gold 22 Ring'), 'GR');
  assert.equal(acronym('  mangal  sutra  '), 'MS');
});

test('acronym uses the first 4 letters of a single word', () => {
  assert.equal(acronym('Ring'), 'RING');
  assert.equal(acronym('bangles'), 'BANG');
  assert.equal(acronym('ab'), 'AB');
});

test('acronym falls back to ITEM when there are no letters', () => {
  assert.equal(acronym(''), 'ITEM');
  assert.equal(acronym('   '), 'ITEM');
  assert.equal(acronym('!!! 123'), 'ITEM');
});

test('tagCode joins acronym, uppercased stamp, and 4-digit padded seq', () => {
  assert.equal(tagCode('Ring', '22k', 42), 'RING-22K-0042');
  assert.equal(tagCode('Gold Ring', '22K', 7), 'GR-22K-0007');
});

test('tagCode does not truncate seq beyond 4 digits', () => {
  assert.equal(tagCode('Ring', '22k', 12345), 'RING-22K-12345');
});

test('tagCode uppercases a lowercase stamp', () => {
  assert.equal(tagCode('Ring', '18k', 1), 'RING-18K-0001');
});
