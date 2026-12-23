import { useCallback, useEffect, useRef, useState } from 'react';
import { tick as playError } from '@/lib/sound';

// ponytail: minimal async state. Skipped SWR/react-query — MVP doesn't need cache invalidation policies.

export type AsyncState<T> = {
  data: T | null;
  loading: boolean;
  error: string | null;
};

export function errText(e: unknown): string {
  if (!e) return 'unknown error';
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  return JSON.stringify(e);
}

// Diagnostic: a load/mutation that never settles leaves `loading` stuck true,
// which disables the form it drives — the "fields disabled, fine after restart"
// report. This watchdog warns (with the call site) when loading hangs, so the
// next occurrence names the hung IPC call instead of vanishing on restart.
const STUCK_MS = 12_000;
function useStuckWatch(loading: boolean): void {
  const site = useRef<string>();
  if (site.current === undefined) {
    const lines = (new Error().stack ?? '').split('\n');
    site.current = lines.find((l, i) => i > 2 && !l.includes('useAsync'))?.trim() ?? 'unknown call site';
  }
  useEffect(() => {
    if (!loading) return;
    const t = setTimeout(() => {
      // eslint-disable-next-line no-console
      console.warn(
        `[jewelzz] a request has been loading > ${STUCK_MS / 1000}s and may be stuck — ` +
        `its form will show disabled fields until it settles (restart clears it).\n  at ${site.current}`,
      );
    }, STUCK_MS);
    return () => clearTimeout(t);
  }, [loading]);
}

// Auto-runs on mount and whenever `deps` change. Returns { data, loading, error, reload }.
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[] = []): AsyncState<T> & { reload: () => Promise<void> } {
  const [state, setState] = useState<AsyncState<T>>({ data: null, loading: true, error: null });
  const alive = useRef(true);

  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const data = await fn();
      if (alive.current) setState({ data, loading: false, error: null });
    } catch (e) {
      if (alive.current) setState({ data: null, loading: false, error: errText(e) });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    alive.current = true;
    load();
    return () => { alive.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useStuckWatch(state.loading);

  return { ...state, reload: load };
}

// One-shot mutation state (loading / error / success). Doesn't auto-run.
export function useMutation<A, T>(fn: (arg: A) => Promise<T>) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async (arg: A): Promise<T> => {
    setLoading(true); setError(null);
    try {
      const r = await fn(arg);
      setLoading(false);
      return r;
    } catch (e) {
      setLoading(false);
      const msg = errText(e);
      setError(msg);
      // Audible error notification for every failed action — covers inline
      // banners that never raise a toast. The 70ms guard in sound.ts dedupes
      // when the caller also toasts the same failure.
      playError();
      throw new Error(msg);
    }
  }, [fn]);

  useStuckWatch(loading);

  return { run, loading, error, clearError: () => setError(null) };
}
