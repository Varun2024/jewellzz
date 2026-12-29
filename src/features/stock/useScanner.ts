import { useCallback, useRef } from 'react';
import type { KeyboardEvent } from 'react';

export type StockMode = 'register' | 'receive' | 'tag' | 'count' | 'old' | 'damaged' | 'guide';
/** sessionStorage key another screen sets to open Stock on a given mode once (e.g. Parties → New bill). */
export const STOCK_OPEN_KEY = 'jewelzz.stock.open';
/** Same idea for the Sale screen: a party id to start the bill with (Parties → New sale bill). */
export const SALE_OPEN_KEY = 'jewelzz.sale.open';

export type ScanState = { buf: string; lastTs: number };

const EMPTY: ScanState = { buf: '', lastTs: 0 };
export const DEFAULT_MAX_GAP_MS = 30;
export const MIN_SCAN_LEN = 3;

/**
 * Pure scanner reducer. Scanners emit keys in a rapid burst ending in Enter;
 * humans don't. A key arriving more than maxGapMs after the previous one
 * restarts the buffer at that key, so a stray keystroke never poisons a later
 * real scan. Enter fires only if the buffer holds at least MIN_SCAN_LEN chars
 * and the gap before Enter is also <= maxGapMs. Since any slow gap resets the
 * buffer, the buffer always holds one unbroken fast run.
 */
export function feedKey(
  state: ScanState, key: string, ts: number, maxGapMs: number,
): { state: ScanState; code: string | null } {
  if (key === 'Enter') {
    const fast = state.buf.length >= MIN_SCAN_LEN && ts - state.lastTs <= maxGapMs;
    return { state: EMPTY, code: fast ? state.buf : null };
  }
  if (key.length !== 1) return { state, code: null }; // Shift, Tab, arrows, etc.
  const continuing = state.buf.length > 0 && ts - state.lastTs <= maxGapMs;
  return { state: { buf: (continuing ? state.buf : '') + key, lastTs: ts }, code: null };
}

export function useScanner(
  onScan: (code: string) => void,
  opts?: { maxGapMs?: number },
): { onKeyDown: (e: KeyboardEvent) => void } {
  const stateRef = useRef<ScanState>(EMPTY);
  const maxGapMs = opts?.maxGapMs ?? DEFAULT_MAX_GAP_MS;
  const onKeyDown = useCallback((e: KeyboardEvent) => {
    const { state, code } = feedKey(stateRef.current, e.key, e.timeStamp, maxGapMs);
    stateRef.current = state;
    if (code !== null) {
      e.preventDefault();
      onScan(code);
    }
  }, [onScan, maxGapMs]);
  return { onKeyDown };
}
