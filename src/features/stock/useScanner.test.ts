import { test } from 'node:test';
import assert from 'node:assert/strict';
import { feedKey, type ScanState } from './useScanner';

const EMPTY: ScanState = { buf: '', lastTs: 0 };

function run(events: Array<[string, number]>, maxGap = 30) {
  let state = EMPTY;
  const codes: string[] = [];
  for (const [key, ts] of events) {
    const r = feedKey(state, key, ts, maxGap);
    state = r.state;
    if (r.code !== null) codes.push(r.code);
  }
  return codes;
}

test('fast burst (>=3 chars) + Enter fires once with the full code', () => {
  assert.deepEqual(run([['A', 1000], ['1', 1010], ['2', 1020], ['Enter', 1030]]), ['A12']);
});

test('slow typing (gaps > maxGap) + Enter does not fire', () => {
  assert.deepEqual(run([['A', 1000], ['1', 1100], ['2', 1200], ['3', 1300], ['Enter', 1310]]), []);
});

test('slow gap before Enter does not fire', () => {
  assert.deepEqual(run([['A', 1000], ['1', 1010], ['2', 1020], ['Enter', 1500]]), []);
});

test('stray key, big gap, then fast scan fires only the real scan code', () => {
  assert.deepEqual(
    run([['x', 1000], ['A', 5000], ['1', 5010], ['2', 5020], ['Enter', 5030]]),
    ['A12'],
  );
});

test('fast 1-2 char burst + Enter does not fire (below MIN_SCAN_LEN)', () => {
  assert.deepEqual(run([['A', 1000], ['Enter', 1010]]), []);
  assert.deepEqual(run([['A', 1000], ['1', 1010], ['Enter', 1020]]), []);
});

test('non-printable keys are ignored and do not break a burst', () => {
  assert.deepEqual(run([['A', 1000], ['Shift', 1005], ['1', 1010], ['2', 1015], ['Enter', 1020]]), ['A12']);
});

test('buffer resets after a fire so the next scan is independent', () => {
  assert.deepEqual(
    run([['A', 0], ['1', 5], ['2', 10], ['Enter', 15], ['B', 500], ['C', 510], ['D', 520], ['Enter', 530]]),
    ['A12', 'BCD'],
  );
});
