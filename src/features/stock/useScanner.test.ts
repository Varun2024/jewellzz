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

test('fast burst terminated by Enter fires the code once', () => {
  assert.deepEqual(run([['A', 1000], ['1', 1010], ['2', 1020], ['Enter', 1030]]), ['A12']);
});

test('slow typing (gap > maxGap mid-burst) does not fire on Enter', () => {
  assert.deepEqual(run([['A', 1000], ['1', 1010], ['2', 1100], ['Enter', 1110]]), []);
});

test('slow gap before Enter does not fire', () => {
  assert.deepEqual(run([['A', 1000], ['1', 1010], ['Enter', 1500]]), []);
});

test('Enter on empty buffer does nothing', () => {
  assert.deepEqual(run([['Enter', 1000]]), []);
});

test('non-printable keys are ignored and do not break a burst', () => {
  assert.deepEqual(run([['A', 1000], ['Shift', 1005], ['1', 1010], ['Enter', 1020]]), ['A1']);
});

test('buffer resets after a fire so the next scan is independent', () => {
  assert.deepEqual(
    run([['A', 0], ['Enter', 10], ['B', 500], ['C', 510], ['Enter', 520]]),
    ['A', 'BC'],
  );
});
