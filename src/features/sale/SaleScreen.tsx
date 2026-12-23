/* Sale screen — ported to the v2 design system (see design-system.md).
 *
 * The useSaleDraft hook is unchanged; only presentation moved. Keyboard flow
 * is preserved: type party, Enter picks first hit, cursor jumps to item,
 * Enter adds, F9 posts + prints.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useMutation, errText } from '@/lib/useAsync';
import type { Item, Party, SearchHit, SalePosted, MetalRate } from '@shared/ipc';
import type { Piece } from '@shared/inventory';
import { UG_PER_GRAM, UG_PER_CARAT } from '@shared/weight';
import { useSaleDraft, makeDraftLine, type RateMap, type DraftLine } from './useSaleDraft';
import { useAnimatedNumber } from '@/lib/useAnimatedNumber';
import { Weighing } from '@/components/Weighing';
import { bell as playBell } from '@/lib/sound';
import {
  Sheet, Button, Field, Rupee, Weight, Pill, Empty, InlineAlert, toast,
} from '@/components/ui';
import { AssaySweep } from '@/components/BrandGraphics';

export function SaleScreen() {
  const [companyStateCode, setCompanyStateCode] = useState('');
  const [items, setItems] = useState<Item[]>([]);
  const [parties, setParties] = useState<Party[]>([]);
  const [rates, setRates] = useState<RateMap>({});
  const [partyQ, setPartyQ] = useState('');
  const [partyHits, setPartyHits] = useState<Party[]>([]);
  const [itemQ, setItemQ] = useState('');
  const [itemHits, setItemHits] = useState<Item[]>([]);
  const [bootLoading, setBootLoading] = useState(true);
  const [bootErr, setBootErr] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [lastPosted, setLastPosted] = useState<SalePosted | null>(null);
  // Reserved emphasize moment on the TOTAL row — fires once per successful post.
  const [emphasizePost, setEmphasizePost] = useState(false);
  // Short accent wash whenever the running total actually ticks. Distinct
  // animation from the reserved post-success emphasize moment. The ref starts
  // at `-1` so the first legitimate change seeds `prev` without firing a
  // cosmetic flash on initial mount.
  const prevTotalRef = useRef<number>(-1);
  const [totalTickKey, setTotalTickKey] = useState(0);
  // The Weighing — signature identity animation. Shown ~1.4s on sale-post success.
  const [weighingBill, setWeighingBill] = useState<string | null>(null);

  const postMut = useMutation<any, SalePosted>((p) => invoke(CH.salePost, p));
  const printMut = useMutation<{ id: number }, unknown>((p) => invoke(CH.salePrint, p));

  const scanMut = useMutation<string, Piece | null>((tagCode) => invoke(CH.pieceByTag, { tagCode }));
  const [scanQ, setScanQ] = useState('');
  const [scanErr, setScanErr] = useState('');

  const partyInputRef = useRef<HTMLInputElement>(null);
  const itemInputRef = useRef<HTMLInputElement>(null);

  const {
    draft, setDraft, addLine, updLine, delLine, reset, totals, interstate, toPayload,
  } = useSaleDraft(companyStateCode, rates);

  // Bump a key whenever `totals.total` changes value — React re-mounts the
  // flash wrapper, replaying the `.num-tick` keyframe exactly once per edit.
  // Skip the very first change (prev === -1) so the mount flash is suppressed.
  useMemo(() => {
    if (prevTotalRef.current === -1) {
      prevTotalRef.current = totals.total;
      return;
    }
    if (prevTotalRef.current !== totals.total) {
      prevTotalRef.current = totals.total;
      setTotalTickKey((k) => k + 1);
    }
  }, [totals.total]);

  // Smoothly roll the TOTAL from its previous value to the new one.
  const liveTotal = useAnimatedNumber(totals.total, 420);

  useEffect(() => {
    (async () => {
      try {
        const [co, its, ps, rs] = await Promise.all([
          invoke<any>(CH.companyGet),
          invoke<Item[]>(CH.itemsList),
          invoke<Party[]>(CH.partiesList),
          invoke<MetalRate[]>(CH.ratesList),
        ]);
        if (co?.state_code) setCompanyStateCode(co.state_code);
        setItems(its); setParties(ps);
        const rateMap: RateMap = {};
        for (const r of rs) rateMap[`${r.category}|${r.stamp}`] = r.ratePaisePerG / 100;
        setRates(rateMap);
        setTimeout(() => partyInputRef.current?.focus(), 50);
      } catch (e) {
        setBootErr(errText(e));
      } finally {
        setBootLoading(false);
      }
    })();
  }, []);

  // debounced party search
  useEffect(() => {
    if (!partyQ.trim() || draft.partyId) { setPartyHits([]); return; }
    const t = setTimeout(async () => {
      const hits = await invoke<SearchHit[]>(CH.search, { q: partyQ, scope: 'parties', limit: 8 });
      const ids = new Set(hits.filter((h) => h.kind === 'party').map((h) => h.id));
      setPartyHits(parties.filter((p) => ids.has(p.id)));
    }, 100);
    return () => clearTimeout(t);
  }, [partyQ, draft.partyId, parties]);

  // debounced item search
  useEffect(() => {
    if (!itemQ.trim()) { setItemHits([]); return; }
    const t = setTimeout(async () => {
      const hits = await invoke<SearchHit[]>(CH.search, { q: itemQ, scope: 'items', limit: 8 });
      const ids = new Set(hits.filter((h) => h.kind === 'item').map((h) => h.id));
      setItemHits(items.filter((i) => ids.has(i.id)));
    }, 100);
    return () => clearTimeout(t);
  }, [itemQ, items]);

  // F9 = post + print
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'F9') { e.preventDefault(); post(); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  function pickParty(p: Party) {
    setDraft((d) => ({ ...d, partyId: p.id, partyStateCode: p.stateCode }));
    setPartyQ(p.name); setPartyHits([]);
    setTimeout(() => itemInputRef.current?.focus(), 20);
  }
  function pickItem(it: Item) {
    addLine(it);
    setItemQ(''); setItemHits([]);
    itemInputRef.current?.focus();
  }

  // Scan-to-fill: resolve a tag to an in_stock piece and add ONE pre-filled line carrying its pieceId.
  // Unavailable/unknown/duplicate tags show an inline error and add nothing.
  async function scanTag() {
    const tag = scanQ.trim().toUpperCase();
    if (!tag || scanMut.loading) return;
    setScanErr('');
    let piece: Piece | null;
    try { piece = await scanMut.run(tag); } catch (e) { setScanErr(errText(e)); return; }
    if (!piece) { setScanErr(`Tag ${tag} not found`); return; }
    if (piece.status !== 'in_stock' || piece.active !== 1) {
      setScanErr(`Piece ${piece.tagCode} not available (${piece.active !== 1 ? 'melted' : piece.status})`);
      return;
    }
    if (draft.lines.some((l) => l.pieceId === piece!.id)) { setScanErr(`Piece ${piece.tagCode} is already on this bill`); return; }
    const it = items.find((i) => i.id === piece!.itemId);
    if (!it) { setScanErr(`Item for ${piece.tagCode} not found`); return; }
    const base = makeDraftLine(it, rates);
    // A stone carried by the piece: its value (carats × sale rate) is added to the line, still editable.
    const stoneCt = piece.stoneWtUg / UG_PER_CARAT;
    const stoneNote = piece.stoneWtUg > 0
      ? ` · stone ${stoneCt} ct${[piece.stoneShape, piece.stoneColour, piece.stoneClarity].filter(Boolean).map((x) => ` ${x}`).join('')}`
      : '';
    const line: DraftLine = {
      ...base,
      pieceId: piece.id,
      qty: piece.qty,
      weight: it.unit === 'carat' ? piece.netWtUg / UG_PER_CARAT : it.unit === 'gms' ? piece.netWtUg / UG_PER_GRAM : 0,
      makingMode: piece.labourMode as DraftLine['makingMode'],
      makingValue: piece.labourSaleValue / 100,
      wastageMode: piece.wastageMode as DraftLine['wastageMode'],
      wastageValue: piece.wastageSaleValue / 100,
      description: `${it.name} · ${piece.tagCode}${stoneNote}`,
      hasStone: piece.stoneWtUg > 0,
      stoneValue: Math.round((piece.stoneWtUg * piece.stoneSaleRatePaise) / UG_PER_CARAT) / 100,
    };
    setDraft((d) => ({ ...d, lines: [...d.lines, line] }));
    setScanQ('');
  }

  async function post() {
    if (postMut.loading || printMut.loading) return;
    setErr('');
    let payload;
    try { payload = toPayload(); } catch (e: any) { setErr(e.message ?? String(e)); return; }
    try {
      const res = await postMut.run(payload);
      setLastPosted(res);
      setEmphasizePost(true);
      setTimeout(() => setEmphasizePost(false), 500);
      setWeighingBill(res.billNo);
      setTimeout(() => setWeighingBill(null), 1400);
      playBell();
      try { await printMut.run({ id: res.id }); } catch { /* print is best-effort */ }
      toast.success(`Bill ${res.billNo} posted`, {
        action: { label: 'print again', onClick: () => printMut.run({ id: res.id }) },
      });
      reset();
      setPartyQ(''); setItemQ('');
      partyInputRef.current?.focus();
    } catch { /* postMut.error surfaces below */ }
  }

  if (bootLoading) {
    return (
      <div className="ds-v2" style={{
        height: '100%', display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center', gap: 'var(--s4)',
      }}>
        <div style={{ color: 'var(--ink-400)' }}><AssaySweep size={116} /></div>
        <div style={{
          fontSize: 'var(--t-sm)',
          color: 'var(--text-mute)', textTransform: 'uppercase', letterSpacing: '0.08em',
        }}>opening the ledger…</div>
      </div>
    );
  }
  if (bootErr) {
    return (
      <div className="ds-v2" style={{ padding: 16 }}>
        <InlineAlert message={bootErr} onDismiss={() => window.location.reload()} />
      </div>
    );
  }

  const canPost = !!draft.partyId && draft.lines.length > 0 && !postMut.loading && !printMut.loading;
  const saleDate = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }).toUpperCase();

  return (
    <div
      className="ds-v2"
      style={{
        padding: 'var(--container-pad)',
        height: '100%',
        boxSizing: 'border-box',
      }}
    >
      <div className="ledger-frame" style={{ height: '100%' }}>
        <div className="ledger-head">
          <span className="ledger-title">— new sale</span>
          <span className="meta">{saleDate} · counter bill</span>
        </div>
        <div className="ledger-body" style={{ padding: 0 }}>
      <div style={{
        display: 'grid',
        gridTemplateColumns: '1fr 340px',
        gap: 'var(--s4)',
        height: '100%',
        minHeight: 0,
        padding: 'var(--s4)',
        boxSizing: 'border-box',
      }}>
        {/* ---------- MAIN COLUMN — the entry desk, the worktop ---------- */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s4)', minWidth: 0 }}>

          <div className="sale-entry">
            <div className="sale-kicker">— customer &amp; items</div>

          {/* Party picker */}
          <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'flex-end' }}>
            <div style={{ flex: 1, position: 'relative' }}>
              <Field
                label={
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    Buyer
                    {draft.partyId
                      ? <Pill tone="pos">selected</Pill>
                      : <span style={{ textTransform: 'none', letterSpacing: 0, color: 'var(--text-faint)' }}>
                          — type a name, then ↵
                        </span>}
                  </span>
                }
                inputRef={partyInputRef}
                value={partyQ}
                onChange={(e) => {
                  setPartyQ(e.target.value);
                  setDraft((d) => ({ ...d, partyId: null, partyStateCode: '' }));
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && partyHits[0]) { e.preventDefault(); pickParty(partyHits[0]); }
                }}
                placeholder="customer name"
              />
              {partyHits.length > 0 && (
                <div className="menu">
                  {partyHits.map((p, i) => (
                    <button
                      key={p.id}
                      className="menu__item"
                      data-focused={i === 0 ? 'true' : undefined}
                      onClick={() => pickParty(p)}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                        <span>{p.name}</span>
                        <span style={{
                          fontSize: 'var(--t-xs)', color: 'var(--text-mute)',
                          textTransform: 'uppercase', letterSpacing: '0.08em',
                        }}>{p.role}</span>
                      </div>
                      <div className="menu__item__meta">
                        {p.phone ?? '—'} · {p.stateCode || 'no state'}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div style={{ paddingBottom: 4 }}>
              {draft.partyId && (
                <Pill tone={interstate ? 'accent' : 'default'}>
                  {interstate ? 'IGST · interstate' : 'CGST + SGST'}
                </Pill>
              )}
            </div>
          </div>

          {/* Item picker */}
          <div style={{ position: 'relative' }}>
            <Field
              label="Add item"
              inputRef={itemInputRef}
              value={itemQ}
              onChange={(e) => setItemQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && itemHits[0]) { e.preventDefault(); pickItem(itemHits[0]); }
              }}
              placeholder="scan SKU or search item"
            />
            {itemHits.length > 0 && (
              <div className="menu">
                {itemHits.map((it, i) => (
                  <button
                    key={it.id}
                    className="menu__item"
                    data-focused={i === 0 ? 'true' : undefined}
                    onClick={() => pickItem(it)}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                      <span>{it.name}</span>
                      <span style={{
                        fontFamily: 'var(--font-mono)',
                        color: 'var(--text-mute)',
                        fontSize: 'var(--t-sm)',
                      }}>{it.sku}</span>
                    </div>
                    <div className="menu__item__meta">
                      {it.category}{it.stamp ? ` · ${it.stamp}` : ''} · {it.unit}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Tag scan */}
          <div>
            <Field
              label="Scan tag"
              value={scanQ}
              onChange={(e) => setScanQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void scanTag(); } }}
              placeholder="scan tag code, e.g. ACR-STAMP-0042"
            />
            {scanErr && <InlineAlert message={scanErr} onDismiss={() => setScanErr('')} />}
          </div>
          </div>

          {/* Line items */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s2)', flex: 1, minHeight: 0 }}>
            <div className="sale-kicker">— line items</div>
            <Sheet flush style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
            {draft.lines.length === 0 ? (
              <Empty mark="case" title="No lines yet">
                Pick an item above — scan a SKU or search — and press ↵ to begin the bill.
              </Empty>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="num" style={{ width: 60 }}>Qty</th>
                    <th className="num" style={{ width: 92 }}>Weight</th>
                    <th className="num" style={{ width: 108 }}>Rate</th>
                    <th className="num" style={{ width: 128 }}>Making</th>
                    <th className="num" style={{ width: 128 }}>Wastage</th>
                    <th className="num" style={{ width: 120 }}>Taxable</th>
                    <th className="num" style={{ width: 100 }}>Tax</th>
                    <th className="num" style={{ width: 120 }}>Total</th>
                    <th style={{ width: 28 }} />
                  </tr>
                </thead>
                <tbody>
                  {draft.lines.map((l, i) => {
                    const t = totals.perLine[i];
                    return (
                      <tr
                        key={l.key}
                        className="row-enter"
                        onKeyDown={(e) => {
                          // Enter while editing a line = done with it; jump back
                          // to the item box to add the next line.
                          if (e.key === 'Enter') { e.preventDefault(); itemInputRef.current?.focus(); }
                        }}
                      >
                        <td>
                          <div>{l.description}</div>
                          <div style={{
                            fontFamily: 'var(--font-mono)',
                            fontSize: 'var(--t-xs)',
                            color: 'var(--text-mute)',
                          }}>
                            {l.category}{l.stamp ? ` · ${l.stamp}` : ''} · {l.unit}
                          </div>
                          {l.hasStone && (
                            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 4, fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>
                              stone ₹
                              <input
                                className="input input--num"
                                style={{ width: 92, height: 24 }}
                                type="number" step="0.01" min="0"
                                aria-label="Stone value rupees"
                                value={l.stoneValue}
                                onChange={(e) => updLine(l.key, { stoneValue: Number(e.target.value) || 0 })}
                              />
                            </label>
                          )}
                        </td>
                        <td className="num">
                          <input
                            className="input input--num"
                            style={{ width: 48, height: 24 }}
                            type="number" step="1"
                            value={l.qty}
                            onChange={(e) => updLine(l.key, { qty: Number(e.target.value) || 0 })}
                          />
                        </td>
                        <td className="num">
                          {l.unit === 'pcs'
                            ? <span style={{ color: 'var(--text-faint)' }}>—</span>
                            : <input
                                className="input input--num"
                                style={{ width: 76, height: 24 }}
                                type="number" step="0.001"
                                value={l.weight}
                                onChange={(e) => updLine(l.key, { weight: Number(e.target.value) || 0 })}
                              />}
                        </td>
                        <td className="num">
                          <input
                            className="input input--num"
                            style={{ width: 92, height: 24 }}
                            type="number" step="0.01"
                            value={l.ratePerUnit}
                            onChange={(e) => updLine(l.key, { ratePerUnit: Number(e.target.value) || 0 })}
                          />
                        </td>
                        <td className="num">
                          <ChargeCell
                            value={l.makingValue}
                            mode={l.makingMode}
                            onChange={(patch) => updLine(l.key, {
                              makingValue: patch.value ?? l.makingValue,
                              makingMode: patch.mode ?? l.makingMode,
                            })}
                          />
                        </td>
                        <td className="num">
                          <ChargeCell
                            value={l.wastageValue}
                            mode={l.wastageMode}
                            onChange={(patch) => updLine(l.key, {
                              wastageValue: patch.value ?? l.wastageValue,
                              wastageMode: patch.mode ?? l.wastageMode,
                            })}
                          />
                        </td>
                        <td className="num"><Rupee paise={t.taxable} /></td>
                        <td className="num"><Rupee paise={t.cgst + t.sgst + t.igst} /></td>
                        <td className="num"><Rupee paise={t.total} /></td>
                        <td className="num">
                          <button
                            onClick={() => delLine(l.key)}
                            aria-label="remove line"
                            style={{
                              background: 'none', border: 'none', cursor: 'pointer',
                              color: 'var(--text-faint)',
                              fontSize: 16, lineHeight: 1,
                            }}
                            onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--neg)')}
                            onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--text-faint)')}
                          >×</button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            </Sheet>
          </div>
        </div>

        {/* ---------- RECEIPT RAIL — the bill as a torn counter slip ---------- */}
        <div className="sale-receipt">
          {weighingBill && (
            <div key={weighingBill} className="weighing-stage">
              <Weighing size={72} />
              <div className="weighing-caption">bill {weighingBill} · weighed</div>
            </div>
          )}

          <div className="sale-receipt__head">
            <span className="sale-receipt__kicker">counter bill · {saleDate}</span>
            {draft.partyId && (
              <span className="sale-receipt__kicker" style={{ color: 'var(--accent-press)' }}>
                {interstate ? 'IGST' : 'CGST + SGST'}
              </span>
            )}
          </div>

          {/* running total — the receipt's hero, gold-ruled */}
          <div className={`sale-receipt__total${emphasizePost ? ' rate-cell-flash' : ''}`}>
            <span className="lbl">Total</span>
            <span
              key={totalTickKey}
              className={totalTickKey > 0 && !emphasizePost ? 'amt num-tick' : 'amt'}
            >
              <Rupee paise={liveTotal} />
            </span>
          </div>

          {/* breakdown */}
          <dl className="kv">
            <dt>Subtotal</dt>
            <dd><Rupee paise={totals.subtotal} /></dd>
            {totals.cgst > 0 && (<><dt>CGST</dt><dd><Rupee paise={totals.cgst} /></dd></>)}
            {totals.sgst > 0 && (<><dt>SGST</dt><dd><Rupee paise={totals.sgst} /></dd></>)}
            {totals.igst > 0 && (<><dt>IGST</dt><dd><Rupee paise={totals.igst} /></dd></>)}
            <dt>Discount <span style={{ color: 'var(--text-faint)' }}>₹</span></dt>
            <dd>
              <input
                className="input input--num"
                style={{ width: 100, height: 24 }}
                type="number" step="0.01"
                value={draft.discount}
                onChange={(e) => setDraft((d) => ({ ...d, discount: Number(e.target.value) || 0 }))}
              />
            </dd>
            <dt>Round-off <span style={{ color: 'var(--text-faint)' }}>₹</span></dt>
            <dd>
              <input
                className="input input--num"
                style={{ width: 100, height: 24 }}
                type="number" step="0.01"
                value={draft.roundOff}
                onChange={(e) => setDraft((d) => ({ ...d, roundOff: Number(e.target.value) || 0 }))}
              />
            </dd>
          </dl>

          {/* payment */}
          <div className="sale-receipt__sec">payment</div>
          <dl className="kv">
            <dt>Cash</dt>
            <dd>
              <input
                className="input input--num"
                style={{ width: 100, height: 24 }}
                type="number" step="0.01"
                value={draft.cash}
                onChange={(e) => setDraft((d) => ({ ...d, cash: Number(e.target.value) || 0 }))}
              />
            </dd>
            <dt>Bank</dt>
            <dd>
              <input
                className="input input--num"
                style={{ width: 100, height: 24 }}
                type="number" step="0.01"
                value={draft.bank}
                onChange={(e) => setDraft((d) => ({ ...d, bank: Number(e.target.value) || 0 }))}
              />
            </dd>
          </dl>

          {/* old gold — metal taken in part-exchange against this bill */}
          <div className="sale-receipt__sec">old gold</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 4 }}>
            <span className="og-cap">metal</span>
            <span className="og-cap">stamp</span>
            <span className="og-cap">weight&nbsp;·&nbsp;g</span>
            <span className="og-cap">rate&nbsp;·&nbsp;₹/g</span>
          </div>
          <div className="sale-oldgold" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 4 }}>
            <select
              className="input"
              style={{ height: 24, fontSize: 'var(--t-sm)' }}
              value={draft.oldGold?.category ?? 'gold'}
              onChange={(e) => setDraft((d) => ({
                ...d,
                oldGold: {
                  category: e.target.value as 'gold' | 'silver',
                  stamp: d.oldGold?.stamp ?? '22k',
                  weight: d.oldGold?.weight ?? 0,
                  rate: d.oldGold?.rate ?? 0,
                },
              }))}
            >
              <option value="gold">gold</option>
              <option value="silver">silver</option>
            </select>
            <input
              className="input"
              style={{ height: 24, fontFamily: 'var(--font-mono)' }}
              placeholder="stamp"
              value={draft.oldGold?.stamp ?? ''}
              onChange={(e) => setDraft((d) => ({
                ...d,
                oldGold: {
                  ...(d.oldGold ?? { category: 'gold', weight: 0, rate: 0 }),
                  stamp: e.target.value,
                },
              }))}
            />
            <input
              className="input input--num"
              style={{ height: 24 }}
              placeholder="g"
              type="number" step="0.001"
              value={draft.oldGold?.weight ?? 0}
              onChange={(e) => setDraft((d) => ({
                ...d,
                oldGold: {
                  ...(d.oldGold ?? { category: 'gold', stamp: '22k', rate: 0 }),
                  weight: Number(e.target.value) || 0,
                },
              }))}
            />
            <input
              className="input input--num"
              style={{ height: 24 }}
              placeholder="₹/g"
              type="number" step="0.01"
              value={draft.oldGold?.rate ?? 0}
              onChange={(e) => setDraft((d) => ({
                ...d,
                oldGold: {
                  ...(d.oldGold ?? { category: 'gold', stamp: '22k', weight: 0 }),
                  rate: Number(e.target.value) || 0,
                },
              }))}
            />
          </div>
          </div>

          {/* paid + balance — gold-ruled */}
          <div className="sale-receipt__paid">
            <dl className="kv">
              <dt>Paid</dt>
              <dd><Rupee paise={totals.paid} /></dd>
              <dt className="kv__grand-label">Balance</dt>
              <dd className={`kv__grand-value ${totals.balance > 0 ? 'kv__neg' : totals.balance < 0 ? 'kv__pos' : ''}`}>
                <Rupee paise={totals.balance} />
              </dd>
            </dl>
          </div>

          <Button
            variant="primary"
            kbd="F9"
            onClick={post}
            disabled={!canPost}
            style={{ height: 40, fontSize: 'var(--t-md)' }}
          >
            {postMut.loading ? 'Weighing…'
              : printMut.loading ? 'Printing…'
              : 'Weigh & print'}
          </Button>

          {err && <InlineAlert message={err} onDismiss={() => setErr('')} />}
          {postMut.error && <InlineAlert message={postMut.error} onDismiss={postMut.clearError} />}

          {lastPosted && !err && !postMut.error && (
            <div style={{
              fontSize: 'var(--t-sm)', color: 'var(--text-mute)',
              display: 'inline-flex', alignItems: 'center', gap: 8,
            }}>
              <Pill tone="pos">weighed</Pill>
              <span style={{ fontFamily: 'var(--font-mono)' }}>
                bill {lastPosted.billNo} · <Rupee paise={lastPosted.totalPaise} />
              </span>
            </div>
          )}
        </div>
      </div>
        </div>
        <div className="ledger-foot">
          <span>Lines <b>{draft.lines.length}</b></span>
          <span>Total <b><Rupee paise={liveTotal} /></b></span>
          <span style={{ marginLeft: 'auto' }}>
            Balance <b className={totals.balance > 0 ? 'kv__neg' : totals.balance < 0 ? 'kv__pos' : ''}><Rupee paise={totals.balance} /></b>
          </span>
          <span style={{ color: 'var(--text-faint)' }}>F9 · weigh &amp; print</span>
        </div>
      </div>
    </div>
  );
}

function ChargeCell({
  value, mode, onChange,
}: {
  value: number;
  mode: 'pct' | 'per_gram' | 'per_pcs';
  onChange: (patch: { value?: number; mode?: 'pct' | 'per_gram' | 'per_pcs' }) => void;
}) {
  return (
    <div style={{ display: 'flex', gap: 2, justifyContent: 'flex-end' }}>
      <input
        className="input input--num"
        style={{ width: 60, height: 24 }}
        type="number" step="0.01"
        value={value}
        onChange={(e) => onChange({ value: Number(e.target.value) || 0 })}
      />
      <select
        className="input"
        style={{ height: 24, fontSize: 'var(--t-sm)', padding: '0 4px' }}
        value={mode}
        onChange={(e) => onChange({ mode: e.target.value as 'pct' | 'per_gram' | 'per_pcs' })}
      >
        <option value="pct">%</option>
        <option value="per_gram">/g</option>
        <option value="per_pcs">/pc</option>
      </select>
    </div>
  );
}

/* Keep the `Weight` import live even if unused inline — some column cells use
 * it in the printed register (see electron/print.ts). */
void Weight;
