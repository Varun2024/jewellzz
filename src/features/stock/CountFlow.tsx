/* Count — physical audit, as two separate sessions: tagged pieces (scan → reconcile) and untagged
 * lots (weigh → accept the difference). A shortage accepted on a lot is kept as missing weight.
 * All diff math lives in auditReconcile (read-only, electron/inventory.ts). Marking missing goes through
 * auditConfirm and is only ever fed the pieces the latest reconcile returned in `missing`.
 * Unexpected tags (sold / repair / unknown) are flag-only: no status-change call is made on them. */

import { useCallback, useRef, useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation } from '@/lib/useAsync';
import { fmtGrams, gramsToUg } from '@/lib/format';
import { AssaySweep } from '@/components/BrandGraphics';
import type { Item } from '@shared/ipc';
import type { AuditReconcileInput, AuditReconcileResult, OpenLot } from '@shared/inventory';
import type { LotAdjustment, LotCountInput } from '@shared/ipc';
import { useScanner } from './useScanner';

type Scope = AuditReconcileInput['scope'];
type Reconciled = { key: string; result: AuditReconcileResult };
interface MissingPiece { id: number; tagCode: string; stamp: string | null; grossWtUg: number; itemName: string; updatedAt: number }

const SHOW_MISSING = 12;
// a weighed difference above this share of the lot asks for a second look before it is accepted
const ASK_ABOVE_SHARE = 0.01;

const scopeKey = (s: Scope | null) => (!s ? '' : s.kind === 'item' ? `item:${s.itemId}` : s.kind === 'category' ? `cat:${s.category}` : 'all');

export function CountFlow({ onDone }: { onDone: () => void }) {
  const [scope, setScope] = useState<Scope | null>(null);
  const [session, setSession] = useState<'tagged' | 'untagged'>('tagged');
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

  // Untagged session: every open lot in scope is put on the scale and compared with the book. A small
  // difference is accepted line by line, which sets the lot to the weighed figure.
  const lots = useAsync<OpenLot[]>(() => invoke(CH.lotsList), []);
  const [weighed, setWeighed] = useState<Record<number, string>>({});
  const scopeLots = (lots.data ?? []).filter((l) =>
    !scope ? false : scope.kind === 'item' ? l.itemId === scope.itemId : scope.kind === 'category' ? l.category === scope.category : true);
  const lotDiff = (l: OpenLot): number | null => {
    const raw = (weighed[l.id] ?? '').trim();
    const n = Number(raw);
    return raw === '' || !Number.isFinite(n) || n < 0 ? null : gramsToUg(n) - l.remainingWtUg;
  };
  const lotsChecked = scopeLots.filter((l) => lotDiff(l) !== null).length;
  const lotsOff = scopeLots.filter((l) => { const d = lotDiff(l); return d !== null && d !== 0; }).length;
  const accept = useMutation<LotCountInput, { deltaUg: number }>((p) => invoke(CH.lotCountAccept, p));
  const restore = useMutation<{ id: number }, { restoredUg: number }>((p) => invoke(CH.lotAdjustRestore, p));
  const [lotMsg, setLotMsg] = useState<string | null>(null);

  async function acceptLot(l: OpenLot) {
    const d = lotDiff(l);
    if (d === null || d === 0) return;
    const signed = `${d > 0 ? '+' : '−'}${fmtGrams(Math.abs(d), 3)}`;
    if (Math.abs(d) > l.remainingWtUg * ASK_ABOVE_SHARE
      && !window.confirm(`Lot #${l.id} is off by ${signed}, more than 1% of the lot.\n\nAccept the weighed figure anyway?`)) return;
    try {
      await accept.run({ lotId: l.id, bookUg: l.remainingWtUg, weighedUg: l.remainingWtUg + d });
      setLotMsg(d < 0 ? `Lot #${l.id}: ${fmtGrams(-d, 3)} moved to missing stock.` : `Lot #${l.id}: ${fmtGrams(d, 3)} extra added to the lot.`);
      setWeighed((w) => { const n = { ...w }; delete n[l.id]; return n; });
      lots.reload(); setRev((n) => n + 1);
    } catch { /* surfaced via accept.error */ }
  }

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
  // weight short on untagged lots, accepted in a count and not found since
  const shortLots = useAsync<LotAdjustment[]>(
    async () => (await invoke<LotAdjustment[]>(CH.lotAdjustList, { kind: 'count_diff', openOnly: true })).filter((a) => a.deltaUg < 0), [rev]);
  const missingCount = (bucket.data?.length ?? 0) + (shortLots.data?.length ?? 0);

  async function weightFound(a: LotAdjustment) {
    try {
      const r = await restore.run({ id: a.id });
      setFoundMsg(`${fmtGrams(r.restoredUg, 3)} is back in lot #${a.lotId}.`);
      lots.reload(); setRev((n) => n + 1);
    } catch { /* surfaced via restore.error */ }
  }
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
    setScanned([]); setLast(null); setDone(null); setShowAll(false); setWeighed({}); setRev((n) => n + 1);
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
      {lots.error && <div className="jz-alert">{lots.error}</div>}
      {rec.error && <div className="jz-alert">{rec.error}</div>}
      {confirm.error && <div className="jz-alert">{confirm.error}</div>}
      {undo.error && <div className="jz-alert">{undo.error}</div>}
      {accept.error && <div className="jz-alert">{accept.error}</div>}
      {restore.error && <div className="jz-alert">{restore.error}</div>}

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
          <div className="rz-toggle" role="group" aria-label="Count session">
            <button className={session === 'tagged' ? 'on' : ''} aria-pressed={session === 'tagged'} onClick={() => setSession('tagged')}>Tagged pieces</button>
            <button className={session === 'untagged' ? 'on' : ''} aria-pressed={session === 'untagged'} onClick={() => setSession('untagged')}>Untagged lots</button>
          </div>
          <div className="spacer" />
          {scope && session === 'tagged' && <span className="meta">{fresh ? `${expected} piece(s) expected` : 'counting…'}</span>}
          {scope && session === 'untagged' && <span className="meta">{lotsChecked} of {scopeLots.length} lot(s) weighed</span>}
          <button className="pull" style={{ margin: 0 }} aria-pressed={showMissing} onClick={() => { setShowMissing((v) => !v); setFoundMsg(null); }}>
            {showMissing ? 'Hide missing' : `Missing stock (${missingCount})`}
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
            {(shortLots.data ?? []).length > 0 && (
              <div className="gh miss" style={{ marginTop: 14 }}><span>Missing weight from untagged lots</span><span>{shortLots.data?.length ?? 0}</span></div>
            )}
            {shortLots.error && <div className="jz-alert">{shortLots.error}</div>}
            {(shortLots.data ?? []).map((a) => (
              <div className="cit pending" key={`w${a.id}`}>
                <span>{a.itemName} · {a.stamp ?? ''} · lot #{a.lotId}</span>
                <span style={{ display: 'inline-flex', gap: 10, alignItems: 'center' }}>
                  {fmtGrams(-a.deltaUg, 3)} · since {new Date(a.ts * 1000).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' })}
                  <button className="pull" style={{ margin: 0 }} disabled={restore.loading} onClick={() => void weightFound(a)}>Found</button>
                </span>
              </div>
            ))}
            {foundMsg && <div style={{ color: 'var(--mut)', fontSize: 13, marginTop: 8 }}>{foundMsg}</div>}
          </div>
        )}

        {!scope ? (
          <div className="jz-state" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 }}>
            <AssaySweep size={96} />
            <span>Pick what you are counting — full gold, full silver or one design. Tagged pieces are scanned; untagged lots are weighed. Each is its own session.</span>
          </div>
        ) : (
          <>
            <div className="cz-body">
              {session === 'tagged' && <div className="scan-col">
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
              </div>}

              <div className="list-col">
                {session === 'tagged' && <div className="grp">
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
                </div>}

                {session === 'untagged' && <div className="grp">
                  <div className="gh"><span>Untagged lots — weigh each one, accept a small difference</span><span>{lotsChecked} / {scopeLots.length}{lotsOff > 0 ? ` · ${lotsOff} off` : ''}</span></div>
                  {scopeLots.length === 0 && <div style={{ color: 'var(--mut)', fontSize: 13 }}>No untagged stock in this scope.</div>}
                  {scopeLots.length > 0 && (
                    <div className="cz-lot" style={{ color: 'var(--mut)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                      <span>lot</span><span>book g</span><span>weighed g</span><span>difference</span><span />
                    </div>
                  )}
                  {scopeLots.map((l) => {
                    const d = lotDiff(l);
                    return (
                      <div className="cz-lot" key={l.id}>
                        <span>{l.itemName} · {l.stamp} · lot #{l.id}<br /><small style={{ color: 'var(--mut)' }}>{l.supplierName ?? 'opening stock'}</small></span>
                        <span style={{ fontFamily: 'var(--font-mono)' }}>{fmtGrams(l.remainingWtUg, 3)}</span>
                        <input aria-label={`Weighed grams for lot ${l.id}`} inputMode="decimal" placeholder="0.000" value={weighed[l.id] ?? ''}
                          onChange={(e) => setWeighed((w) => ({ ...w, [l.id]: e.target.value }))} />
                        <span className={d === null ? '' : d === 0 ? 'd-ok' : 'd-off'} style={{ fontFamily: 'var(--font-mono)' }}>
                          {d === null ? '—' : d === 0 ? '✓ tallies' : `${d > 0 ? '+' : '−'}${fmtGrams(Math.abs(d), 3)}`}
                        </span>
                        <span>{d !== null && d !== 0 && (
                          <button className="pull" style={{ margin: 0 }} disabled={accept.loading} onClick={() => void acceptLot(l)}>accept</button>
                        )}</span>
                      </div>
                    );
                  })}
                  {lotsOff > 0 && <div style={{ color: 'var(--mut)', fontSize: 12, marginTop: 6 }}>Accepting sets the lot to the weighed figure. A shortage goes to missing stock and can be marked found later.</div>}
                  {lotMsg && <div style={{ color: 'var(--mut)', fontSize: 13, marginTop: 8 }}>{lotMsg}</div>}
                </div>}

                {session === 'tagged' && unexpected.length > 0 && (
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
              {session === 'tagged' && (
                <button className="warnbtn" disabled={confirm.loading || rec.loading || scanned.length === 0 || missing.length === 0}
                  onClick={() => void markMissing()}>
                  {confirm.loading ? 'Marking…' : `Mark ${missing.length} as missing…`}
                </button>
              )}
              <button className="go" onClick={onDone}>Finish count</button>
              <span className="note">{session === 'untagged' ? (lotsOff > 0 ? `${lotsOff} lot(s) still off` : 'weigh each lot')
                : scanned.length === 0 ? 'scan pieces first' : 'marking missing asks you to confirm first'}</span>
            </div>
          </>
        )}
      </div>
    </>
  );
}
