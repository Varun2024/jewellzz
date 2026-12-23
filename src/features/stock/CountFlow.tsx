/* Count — physical audit. Scope → scan pieces → reconcile.
 * All diff math lives in auditReconcile (read-only, electron/inventory.ts). Marking missing goes through
 * auditConfirm and is only ever fed the pieces the latest reconcile returned in `missing`.
 * Unexpected tags (sold / repair / unknown) are flag-only: no status-change call is made on them. */

import { useCallback, useRef, useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation } from '@/lib/useAsync';
import { fmtGrams } from '@/lib/format';
import { AssaySweep } from '@/components/BrandGraphics';
import type { Item } from '@shared/ipc';
import type { AuditReconcileInput, AuditReconcileResult } from '@shared/inventory';
import { useScanner } from './useScanner';

type Scope = AuditReconcileInput['scope'];
type Reconciled = { key: string; result: AuditReconcileResult };
interface MissingPiece { id: number; tagCode: string; stamp: string | null; grossWtUg: number; itemName: string; updatedAt: number }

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
  const undo = useMutation<{ pieceIds: number[] }, { movedIds: number[] }>((p) => invoke(CH.auditUndo, p));
  // Pieces from the last "mark missing" action, offered for one-click undo.
  const [lastMarked, setLastMarked] = useState<number[]>([]);
  // The missing bucket: pieces marked missing in any past count, so one found later can be returned to stock.
  const [showMissing, setShowMissing] = useState(false);
  const bucket = useAsync<MissingPiece[]>(() => invoke(CH.piecesMissing), [rev]);
  const [foundMsg, setFoundMsg] = useState<string | null>(null);

  async function markFound(p: MissingPiece) {
    try {
      await undo.run({ pieceIds: [p.id] });
      setFoundMsg(`${p.tagCode} is back in stock.`);
      setLastMarked((ids) => ids.filter((id) => id !== p.id));
      setRev((n) => n + 1);
    } catch { /* surfaced via undo.error */ }
  }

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
      setLastMarked(r.movedIds);
      setRev((n) => n + 1);
    } catch { /* surfaced via confirm.error */ }
  }

  async function undoMissing() {
    if (lastMarked.length === 0) return;
    try {
      const r = await undo.run({ pieceIds: lastMarked });
      setDone(`Undone — ${r.movedIds.length} piece(s) back in stock.`);
      setLastMarked([]);
      setRev((n) => n + 1);
    } catch { /* surfaced via undo.error */ }
  }

  const missing = fresh?.missing ?? [];
  const unexpected = fresh?.unexpected ?? [];
  const expected = shown?.expectedCount ?? 0;
  const matched = shown ? expected - shown.missing.length : 0; // expected pieces found; unexpected scans are not counted
  const pct = expected > 0 ? Math.min(100, Math.round((matched / expected) * 100)) : 0;
  const allClear = !!fresh && scanned.length > 0 && missing.length === 0 && unexpected.length === 0;
  const lastUnexp = last && unexpected.find((u) => u.tagCode === last.tag);

  const lastClass = last ? (last.dup ? ' dup' : lastUnexp ? ' unexp' : '') : '';

  return (
    <>
      {items.error && <div className="jz-alert">{items.error}</div>}
      {rec.error && <div className="jz-alert">{rec.error}</div>}
      {confirm.error && <div className="jz-alert">{confirm.error}</div>}
      {undo.error && <div className="jz-alert">{undo.error}</div>}

      <div className="cz-frame">
        <div className="cz-head">
          <select aria-label="Count scope" value={scopeValue} onChange={(e) => pickScope(e.target.value)}>
            <option value="">Pick a scope…</option>
            <option value="gold">Full gold stock</option>
            <option value="silver">Full silver stock</option>
            <optgroup label="One design">
              {designs.map((i) => <option key={i.id} value={`item:${i.id}`}>{i.name} ({i.sku})</option>)}
            </optgroup>
          </select>
          <div className="spacer" />
          {scope && <span className="meta">{fresh ? `${expected} piece(s) expected` : 'counting…'}</span>}
          <button className="pull" style={{ margin: 0 }} aria-pressed={showMissing} onClick={() => { setShowMissing((v) => !v); setFoundMsg(null); }}>
            {showMissing ? 'Hide missing' : `Missing pieces (${bucket.data?.length ?? 0})`}
          </button>
        </div>

        {showMissing && (
          <div className="grp" style={{ padding: '12px 16px' }}>
            <div className="gh miss"><span>Missing — found one later? Return it to stock</span><span>{bucket.data?.length ?? 0}</span></div>
            {bucket.error && <div className="jz-alert">{bucket.error}</div>}
            {bucket.data && bucket.data.length === 0 && <div style={{ color: 'var(--mut)', fontSize: 13 }}>Nothing is marked missing.</div>}
            {(bucket.data ?? []).map((p) => (
              <div className="cit pending" key={p.id}>
                <span>{p.tagCode} · {p.itemName}</span>
                <span style={{ display: 'inline-flex', gap: 10, alignItems: 'center' }}>
                  {p.stamp ?? ''} · {fmtGrams(p.grossWtUg, 3)} · since {new Date(p.updatedAt * 1000).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' })}
                  <button className="pull" style={{ margin: 0 }} disabled={undo.loading} onClick={() => void markFound(p)}>Found</button>
                </span>
              </div>
            ))}
            {foundMsg && <div style={{ color: 'var(--mut)', fontSize: 13, marginTop: 8 }}>{foundMsg}</div>}
          </div>
        )}

        {!scope ? (
          <div className="jz-state" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 }}>
            <AssaySweep size={96} />
            <span>Pick what you are counting — full gold, full silver or one design. Then scan every piece on the shelf.</span>
          </div>
        ) : (
          <>
            <div className="cz-body">
              <div className="scan-col">
                <div className="scanbox">
                  <span className="cz-pulse" />
                  <input autoFocus aria-label="Scan or type a tag" placeholder="Scan next piece…"
                    value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown} />
                </div>
                <div className="ring">
                  <div className="num">{matched}<span> / {expected}</span></div>
                  <div className="cap">pieces found{scanned.length > matched ? ` · ${scanned.length} scanned` : ''}</div>
                  <div className="cbar" role="progressbar" aria-valuemin={0} aria-valuemax={expected} aria-valuenow={matched}>
                    <i style={{ width: `${pct}%` }} />
                  </div>
                </div>
                {last && (
                  <div className={`last${lastClass}`}>
                    <span className="tick">{last.dup ? '•' : lastUnexp ? '!' : '✓'}</span>
                    <div>
                      <div className="tc">{last.tag}</div>
                      <div className="st">
                        {last.dup ? 'already scanned'
                          : rec.loading || !fresh ? 'checking…'
                          : lastUnexp ? `not expected · ${lastUnexp.status}`
                          : 'matched'}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="list-col">
                <div className="grp">
                  <div className="gh miss"><span>Not yet found — will be marked missing</span><span>{missing.length}</span></div>
                  {allClear && <div className="jz-state" style={{ padding: 20 }}>All accounted for.</div>}
                  {!allClear && fresh && missing.length === 0 && (
                    <div style={{ color: 'var(--mut)', fontSize: 13 }}>{expected === 0 ? 'No in-stock pieces in this scope.' : 'Nothing left to find.'}</div>
                  )}
                  {(showAll ? missing : missing.slice(0, SHOW_MISSING)).map((p) => (
                    <div className="cit pending" key={p.id}>
                      <span>{p.tagCode}</span><span>{p.stamp ?? ''} · {fmtGrams(p.grossWtUg, 3)}</span>
                    </div>
                  ))}
                  {missing.length > SHOW_MISSING && !showAll && (
                    <button className="pull" onClick={() => setShowAll(true)}>+ {missing.length - SHOW_MISSING} more…</button>
                  )}
                  {done && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 8 }}>
                      <span style={{ color: 'var(--mut)', fontSize: 13 }}>{done}</span>
                      {lastMarked.length > 0 && (
                        <button className="pull" style={{ margin: 0 }} disabled={undo.loading}
                          onClick={() => void undoMissing()}>
                          {undo.loading ? 'Undoing…' : `Undo (${lastMarked.length})`}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {unexpected.length > 0 && (
                  <div className="grp">
                    <div className="gh"><span>Unexpected — scanned but not in-stock</span><span>{unexpected.length}</span></div>
                    {unexpected.map((u) => (
                      <div className="cit unexp" key={u.tagCode}>
                        <span>{u.tagCode}</span>
                        <span className={`tag2 ${u.status === 'sold' ? 'sold' : u.status === 'repair' ? 'rep' : 'neg'}`}>
                          {u.status === 'unknown' ? 'unknown tag' : `was ${u.status}`}
                        </span>
                      </div>
                    ))}
                    <div style={{ color: 'var(--mut)', fontSize: 12, marginTop: 4 }}>Flagged for review only — status is not changed.</div>
                  </div>
                )}
              </div>
            </div>

            <div className="cta">
              <button className="warnbtn" disabled={confirm.loading || rec.loading || scanned.length === 0 || missing.length === 0}
                onClick={() => void markMissing()}>
                {confirm.loading ? 'Marking…' : `Mark ${missing.length} as missing…`}
              </button>
              <button className="go" onClick={onDone}>Finish count</button>
              <span className="note">{scanned.length === 0 ? 'scan pieces first' : 'marking missing asks you to confirm first'}</span>
            </div>
          </>
        )}
      </div>
    </>
  );
}
