/* Count — physical audit. Scope → scan pieces → reconcile.
 * All diff math lives in auditReconcile (read-only, electron/inventory.ts). Marking missing goes through
 * auditConfirm and is only ever fed the pieces the latest reconcile returned in `missing`.
 * Unexpected tags (sold / repair / unknown) are flag-only: no status-change call is made on them. */

import { useCallback, useRef, useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation } from '@/lib/useAsync';
import { fmtGrams } from '@/lib/format';
import { Sheet, Row, Empty, Progress, InlineAlert, Pill } from '@/components/ui';
import type { Item } from '@shared/ipc';
import type { AuditReconcileInput, AuditReconcileResult } from '@shared/inventory';
import { useScanner } from './useScanner';

type Scope = AuditReconcileInput['scope'];
type Reconciled = { key: string; result: AuditReconcileResult };

const mono = { fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' } as const;
const mute = { color: 'var(--text-mute)', fontSize: 'var(--t-sm)' } as const;
const SHOW_MISSING = 12;

const scopeKey = (s: Scope | null) => (!s ? '' : s.kind === 'item' ? `item:${s.itemId}` : s.kind === 'category' ? `cat:${s.category}` : 'all');

export function CountFlow({ onDone }: { onDone: () => void }) {
  const [scope, setScope] = useState<Scope | null>(null);
  const [scanned, setScanned] = useState<string[]>([]);
  const [last, setLast] = useState<{ tag: string; dup: boolean } | null>(null);
  const [text, setText] = useState('');
  const [rev, setRev] = useState(0);
  const [done, setDone] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  // Synchronous mirror of `scanned`: two scans landing before a re-render must both count and dedupe correctly.
  const scannedRef = useRef<string[]>([]);
  // Last key-matched result, for DISPLAY only (count + bar) so it doesn't flicker to 0 while reconciling.
  const shownRef = useRef<{ scope: string; result: AuditReconcileResult } | null>(null);

  const items = useAsync<Item[]>(() => invoke(CH.itemsList), []);
  const designs = (items.data ?? []).filter((i) => i.category === 'gold' || i.category === 'silver');

  // key ties a result to the exact scope + scan set + revision it was computed for, so a slow earlier
  // response can never be mistaken for the current one (Mark missing only trusts a matching key).
  const key = `${scopeKey(scope)}|${scanned.length}|${rev}`;
  const rec = useAsync<Reconciled | null>(
    async () => (scope ? { key, result: await invoke<AuditReconcileResult>(CH.auditReconcile, { scope, seenTagCodes: scanned }) } : null),
    [key],
  );
  const fresh = rec.data && rec.data.key === key && !rec.loading ? rec.data.result : null;
  if (fresh) shownRef.current = { scope: scopeKey(scope), result: fresh };
  const shown = shownRef.current && shownRef.current.scope === scopeKey(scope) ? shownRef.current.result : null;

  const confirm = useMutation<{ pieceIds: number[] }, { movedIds: number[] }>((p) => invoke(CH.auditConfirm, p));

  const addTag = useCallback((raw: string) => {
    // tag codes are generated uppercase (electron/tagcode.ts); normalize so a typed lowercase code still matches
    const tag = raw.trim().toUpperCase();
    if (!tag || !scope) return;
    setDone(null);
    const dup = scannedRef.current.includes(tag);
    setLast({ tag, dup });
    if (!dup) {
      scannedRef.current = [...scannedRef.current, tag];
      setScanned(scannedRef.current);
    }
  }, [scope]);

  const { onKeyDown: scanKeyDown } = useScanner((code) => { setText(''); addTag(code); });
  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    scanKeyDown(e);
    if (e.key === 'Enter' && !e.defaultPrevented) { e.preventDefault(); addTag(text); setText(''); }
  }

  function pickScope(v: string) {
    scannedRef.current = []; shownRef.current = null;
    setScanned([]); setLast(null); setDone(null); setShowAll(false); setRev((n) => n + 1);
    if (!v) setScope(null);
    else if (v === 'gold' || v === 'silver') setScope({ kind: 'category', category: v });
    else setScope({ kind: 'item', itemId: Number(v.slice(5)) });
  }
  const scopeValue = !scope ? '' : scope.kind === 'category' ? scope.category : scope.kind === 'item' ? `item:${scope.itemId}` : '';

  async function markMissing() {
    // Zero scans would make the whole expected set 'missing' — never allow that.
    if (!fresh || scanned.length === 0 || fresh.missing.length === 0) return;
    const pieces = fresh.missing; // only reconcile-returned missing pieces, never anything else
    const preview = pieces.slice(0, 5).map((p) => p.tagCode).join(', ') + (pieces.length > 5 ? ` and ${pieces.length - 5} more` : '');
    if (!window.confirm(`Mark ${pieces.length} piece(s) as MISSING?\n\n${preview}\n\nThey leave stock and this is recorded in the audit log.`)) return;
    try {
      const r = await confirm.run({ pieceIds: pieces.map((p) => p.id) });
      setDone(`${r.movedIds.length} piece(s) marked missing.`);
      setRev((n) => n + 1);
    } catch { /* surfaced via confirm.error */ }
  }

  const missing = fresh?.missing ?? [];
  const unexpected = fresh?.unexpected ?? [];
  const expected = shown?.expectedCount ?? 0;
  const matched = shown ? expected - shown.missing.length : 0; // expected pieces found; unexpected scans are not counted
  const pct = expected > 0 ? Math.min(100, Math.round((matched / expected) * 100)) : 0;
  const allClear = !!fresh && scanned.length > 0 && missing.length === 0 && unexpected.length === 0;
  const lastUnexp = last && unexpected.find((u) => u.tagCode === last.tag);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)', padding: 'var(--container-pad)' }}>
      {items.error && <InlineAlert message={items.error} onDismiss={() => void items.reload()} />}
      {rec.error && <InlineAlert message={rec.error} onDismiss={() => void rec.reload()} />}
      {confirm.error && <InlineAlert message={confirm.error} onDismiss={confirm.clearError} />}

      <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'center' }}>
        <select className="input" aria-label="Count scope" value={scopeValue} style={{ minWidth: 260 }}
          onChange={(e) => pickScope(e.target.value)}>
          <option value="">Pick a scope…</option>
          <option value="gold">Full gold stock</option>
          <option value="silver">Full silver stock</option>
          <optgroup label="One design">
            {designs.map((i) => <option key={i.id} value={`item:${i.id}`}>{i.name} ({i.sku})</option>)}
          </optgroup>
        </select>
        {scope && <span style={mute}>{fresh ? `${expected} piece(s) expected` : 'counting…'}</span>}
        <span style={{ flex: 1 }} />
        <button className="btn" onClick={onDone}>Finish count</button>
      </div>

      {!scope ? (
        <Sheet title="Count">
          <Empty title="Pick what you are counting.">Full gold, full silver or one design. Then scan every piece on the shelf.</Empty>
        </Sheet>
      ) : (
        <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'flex-start' }}>
          <div style={{ flex: 1 }}>
            <Sheet title="Scan">
              <input className="input" autoFocus aria-label="Scan or type a tag" placeholder="Scan next piece… or type a tag, Enter"
                value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown}
                style={{ ...mono, width: '100%', fontSize: 'var(--t-lg)' }} />
              <div style={{ textAlign: 'center', margin: 'var(--s4) 0 var(--s2)' }}>
                <div style={{ ...mono, fontSize: 48, fontWeight: 800, lineHeight: 1 }}>
                  {matched}<span style={{ ...mute, fontSize: 24 }}> / {expected}</span>
                </div>
                <div style={mute}>
                  pieces found{scanned.length > matched ? ` · ${scanned.length} scanned` : ''}
                </div>
              </div>
              <div style={{ height: 8, background: 'var(--border)', overflow: 'hidden' }} role="progressbar"
                aria-valuemin={0} aria-valuemax={expected} aria-valuenow={matched}>
                <div style={{ height: '100%', width: `${pct}%`, background: 'var(--accent)' }} />
              </div>
              {last && (
                <div style={{ marginTop: 'var(--s4)', display: 'flex', gap: 'var(--s3)', alignItems: 'center' }}>
                  <b style={mono}>{last.tag}</b>
                  {last.dup ? <Pill>already scanned</Pill>
                    : rec.loading || !fresh ? <span style={mute}>checking…</span>
                    : lastUnexp ? <Pill tone="neg">not expected · {lastUnexp.status}</Pill>
                    : <Pill tone="pos">matched</Pill>}
                </div>
              )}
            </Sheet>
          </div>

          <div style={{ flex: 1 }}>
            <Sheet title="Not yet found" flush>
              {rec.loading && <Progress />}
              {done && <div style={{ ...mute, padding: 'var(--s3)' }}>{done}</div>}
              {allClear && <div style={{ padding: 'var(--s3)' }}><Empty title="All accounted for.">Every expected piece is scanned and nothing unexpected turned up.</Empty></div>}
              {!allClear && fresh && missing.length === 0 && (
                <div style={{ ...mute, padding: 'var(--s3)' }}>
                  {expected === 0 ? 'No in-stock pieces in this scope.' : 'Nothing left to find.'}
                </div>
              )}
              {(showAll ? missing : missing.slice(0, SHOW_MISSING)).map((p) => (
                <Row key={p.id}>
                  <span style={{ ...mono, flex: 1, color: 'var(--text-mute)' }}>{p.tagCode}</span>
                  <span style={{ ...mono, ...mute }}>{p.stamp ?? ''} · {fmtGrams(p.grossWtUg, 3)}</span>
                </Row>
              ))}
              {missing.length > SHOW_MISSING && !showAll && (
                <div style={{ padding: 'var(--s2) var(--s3)' }}>
                  <button className="btn" onClick={() => setShowAll(true)}>+ {missing.length - SHOW_MISSING} more…</button>
                </div>
              )}
              {missing.length > 0 && (
                <div style={{ padding: 'var(--s3)', display: 'flex', gap: 'var(--s3)', alignItems: 'center' }}>
                  <button className="btn btn--primary" disabled={confirm.loading || rec.loading || scanned.length === 0} onClick={() => void markMissing()}>
                    {confirm.loading ? 'Marking…' : `Mark ${missing.length} as missing…`}
                  </button>
                  <span style={mute}>{scanned.length === 0 ? 'scan pieces first' : 'asks you to confirm first'}</span>
                </div>
              )}
            </Sheet>

            {unexpected.length > 0 && (
              <div style={{ marginTop: 'var(--s3)' }}>
                <Sheet title="Unexpected — scanned but not in stock" flush>
                  {unexpected.map((u) => (
                    <Row key={u.tagCode}>
                      <span style={{ ...mono, flex: 1 }}>{u.tagCode}</span>
                      <Pill tone="neg">{u.status === 'unknown' ? 'unknown tag' : u.status}</Pill>
                    </Row>
                  ))}
                  <div style={{ ...mute, padding: 'var(--s3)' }}>Flagged for review only — their status is not changed.</div>
                </Sheet>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
