import { useCallback, useRef } from 'react';
import type { KeyboardEvent } from 'react';

export type StockMode = 'register' | 'receive' | 'tag' | 'count' | 'parties';

/** `slow` = a gap > maxGapMs was seen; the rest of the burst is discarded until Enter. */
export type ScanState = { buf: string; lastTs: number; slow?: boolean };

const EMPTY: ScanState = { buf: '', lastTs: 0 };
export const DEFAULT_MAX_GAP_MS = 30;

/**
 * Pure scanner reducer. Scanners emit keys in a rapid burst ending in Enter;
 * humans don't. Any inter-key gap > maxGapMs restarts the buffer, so slow typing
 * can never complete as a scan.
 */
export function feedKey(
  state: ScanState, key: string, ts: number, maxGapMs: number,
): { state: ScanState; code: string | null } {
  if (key === 'Enter') {
    const fast = !state.slow && state.buf.length > 0 && ts - state.lastTs <= maxGapMs;
    return { state: EMPTY, code: fast ? state.buf : null };
  }
  if (key.length !== 1) return { state, code: null }; // Shift, Tab, arrows…
  if (state.slow) return { state: { ...state, lastTs: ts }, code: null };
  if (state.buf.length > 0 && ts - state.lastTs > maxGapMs) {
    return { state: { buf: '', lastTs: ts, slow: true }, code: null };
  }
  return { state: { buf: state.buf + key, lastTs: ts }, code: null };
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
