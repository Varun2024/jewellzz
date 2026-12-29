/* Tag / Convert — carve tagged pieces out of an untagged lot, or untag them back (Reverse).
 * Collects a ConvertInput; conservation + ledger math live in convertLot (electron/inventory.ts).
 * Everything derived here (scale wt, fine, remaining, tag preview) is display-only. */

import { useMemo, useState, Fragment } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation } from '@/lib/useAsync';
import { fmtGrams, fmtFineGrams, gramsToUg } from '@/lib/format';
import { fineWeightUg } from '@shared/purity';
import type { Item } from '@shared/ipc';
import type { OpenLot, Piece, ConvertInput, PieceDraft } from '@shared/inventory';
import { tagCode as makeTagCode, skuPrefix } from '../../../electron/tagcode';
import { Picker } from '@/components/ui';
import { TagReverse } from './TagReverse';
import { BunchPanel } from './BunchPanel';

type Kind = PieceDraft['kind'];
// panni: null = untouched, so this session's panni shows; any edit is kept verbatim.
interface StoneDraft { ct: string; rate: string; saleRate: string; shape: string; colour: string; clarity: string }
// stone: null = the piece carries no stone.
interface Row { key: number; metal: string; panni: string | null; stone: StoneDraft | null }
const EMPTY_STONE: StoneDraft = { ct: '', rate: '', saleRate: '', shape: '', colour: '', clarity: '' };
const UG_PER_CT = 200_000;

const toUg = (s: string) => (s.trim() === '' ? 0 : gramsToUg(Number(s)));
const validNum = (s: string) => s.trim() === '' || (Number.isFinite(Number(s)) && Number(s) >= 0);
const KIND_QTY: Record<Kind, number> = { single: 1, pair: 2 };

/** Deterministic bar pattern from the tag text. Illustrative only — the printed label is a real Code 128. */
function BarPreview({ text }: { text: string }) {
  return (
    <div aria-hidden className="barcode">
      {Array.from(text).flatMap((ch, i) => {
        const c = ch.charCodeAt(0);
        return [0, 1, 2].map((j) => (
          <i key={`${i}-${j}`} style={{ height: 10 + ((c >> j) * 7 + i * 3) % 25 }} />
        ));
      })}
    </div>
  );
}

export function TagFlow({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<'tag' | 'reverse' | 'bunch'>('tag');
  const [rev, setRev] = useState(0);
  const [lotId, setLotId] = useState<number | null>(null);
  const [kind, setKind] = useState<Kind>('single');
  const [rows, setRows] = useState<Row[]>([{ key: 1, metal: '', panni: null, stone: null }]);
  const [seq, setSeq] = useState(2);
  const [posted, setPosted] = useState<number[] | null>(null);
  const [printMsg, setPrintMsg] = useState<string | null>(null);

  const items = useAsync<Item[]>(() => invoke(CH.itemsList), [rev]);
  const lots = useAsync<OpenLot[]>(() => invoke(CH.lotsList), [rev]);
  // Packet weight for THIS tagging session only: typed once here, prefilled on every piece, never saved.
  const [sessionPanni, setSessionPanni] = useState('');
  const lot = (lots.data ?? []).find((l) => l.id === lotId) ?? null;
  const item = (items.data ?? []).find((i) => i.id === lot?.itemId) ?? null;
  // Existing tags of the design — only to guess the next serial for the preview.
  const existing = useAsync<Piece[]>(
    () => (lot ? invoke(CH.piecesList, { itemId: lot.itemId }) : Promise.resolve([])), [lot?.itemId, rev]);

  const convert = useMutation<ConvertInput, { pieceIds: number[] }>((p) => invoke(CH.convertLot, p));
  const print = useMutation<{ pieceIds: number[] }, { path: string; count: number }>((p) => invoke(CH.labelsPrint, p));

  const metalLots = useMemo(() => {
    const cat = new Map((items.data ?? []).map((i) => [i.id, i.category]));
    return (lots.data ?? []).filter((l) => { const c = cat.get(l.itemId); return c === 'gold' || c === 'silver'; })
      .sort((a, b) => a.purchaseDate - b.purchaseDate);
  }, [lots.data, items.data]);
  const sameDesign = lot ? metalLots.filter((l) => l.itemId === lot.itemId && l.id !== lot.id) : [];

  const panniOf = (r: Row) => r.panni ?? sessionPanni;

  const fineOf = (ug: number) => (item && lot?.stamp ? fineWeightUg(ug, item.category, lot.stamp) : 0);
  const grossOf = (r: Row) => toUg(r.metal);
  const taggingUg = rows.reduce((s, r) => s + grossOf(r), 0);
  const staysUg = lot ? lot.remainingWtUg - taggingUg : 0;

  const nextSeq = useMemo(() => {
    if (!item || !lot) return 1;
    const prefix = makeTagCode(item.sku, lot.stamp ?? 'NA', 0).slice(0, -4);
    return (existing.data ?? []).reduce((m, p) => (p.tagCode.startsWith(prefix) ? Math.max(m, parseInt(p.tagCode.slice(prefix.length), 10) || 0) : m), 0) + 1;
  }, [item, lot, existing.data]);
  const codeFor = (i: number) => (item && lot ? makeTagCode(item.sku, lot.stamp ?? 'NA', nextSeq + i) : '');

  function problem(): string | null {
    if (!lot || !item) return 'Pick a source lot.';
    for (const [i, r] of rows.entries()) {
      if (![r.metal, panniOf(r)].every(validNum)) return `Piece ${i + 1}: enter valid numbers.`;
      if (grossOf(r) < 1) return `Piece ${i + 1}: enter metal weight.`;
      if (r.stone) {
        if (![r.stone.ct, r.stone.rate, r.stone.saleRate].every(validNum)) return `Piece ${i + 1}: enter valid stone numbers.`;
        if (!(Number(r.stone.ct) > 0)) return `Piece ${i + 1}: enter the stone weight in carats, or remove the stone.`;
      }
    }
    if (taggingUg > lot.remainingWtUg) return `Pieces total ${fmtGrams(taggingUg, 5)} — only ${fmtGrams(lot.remainingWtUg, 5)} left in the lot.`;
    return null;
  }
  const err = problem();

  function pickLot(id: number | null) {
    const next = (lots.data ?? []).find((l) => l.id === id);
    if (next && lot && next.itemId !== lot.itemId) setRows([{ key: seq, metal: '', panni: null, stone: null }]);
    setSeq((s) => s + 1);
    setLotId(id); setPosted(null); setPrintMsg(null);
  }
  const patch = (key: number, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));

  async function submit() {
    if (err || !lot || !item) return;
    const payload: ConvertInput = {
      lotId: lot.id,
      pieces: rows.map((r) => {
        const gross = grossOf(r);
        return {
          itemId: lot.itemId, kind, qty: KIND_QTY[kind], stamp: lot.stamp,
          grossWtUg: gross, lessWtUg: 0, netWtUg: gross, panniWtUg: toUg(panniOf(r)),
          labourMode: item.labourMode, labourPurchaseValue: item.labourPurchaseValue, labourSaleValue: item.labourSaleValue,
          wastageMode: item.wastageMode, wastagePurchaseValue: item.wastagePurchaseValue, wastageSaleValue: item.wastageSaleValue,
          ...(r.stone ? {
            stoneWtUg: Math.round(Number(r.stone.ct) * UG_PER_CT),
            stoneRatePaise: Math.round((Number(r.stone.rate) || 0) * 100),
            stoneSaleRatePaise: Math.round((Number(r.stone.saleRate) || 0) * 100),
            stoneShape: r.stone.shape.trim() || undefined,
            stoneColour: r.stone.colour.trim() || undefined,
            stoneClarity: r.stone.clarity.trim() || undefined,
          } : {}),
        };
      }),
    };
    try {
      const r = await convert.run(payload);
      setPosted(r.pieceIds);
      setRows([{ key: seq, metal: '', panni: null, stone: null }]); setSeq((s) => s + 1);
      setRev((n) => n + 1);
    } catch { /* surfaced via convert.error */ }
  }

  async function onPrint() {
    if (!posted) return;
    try { const r = await print.run({ pieceIds: posted }); setPrintMsg(`Sent ${r.count} label(s) — ${r.path}`); } catch { /* print.error */ }
  }

  const loading = items.loading || lots.loading;
  const loadErr = items.error ?? lots.error;
  const recvDate = lot ? new Date(lot.purchaseDate * 1000).toLocaleDateString('en-IN') : '';

  return (
    <>
      {loadErr && <div className="jz-alert">{loadErr}</div>}
      {convert.error && <div className="jz-alert">{convert.error}</div>}
      {print.error && <div className="jz-alert">{print.error}</div>}
      {posted && (
        <div className="tag-ok">
          <span>✓ Tagged {posted.length} piece(s).</span>
          <button className="go" disabled={print.loading} onClick={() => void onPrint()}>
            {print.loading ? 'Printing…' : `Print ${posted.length} tag${posted.length > 1 ? 's' : ''}`}
          </button>
          <button className="sec" onClick={onDone}>Back to Register</button>
          {printMsg && <span className="note">{printMsg}</span>}
        </div>
      )}

      <div className="tz-frame">
        <div className="tz-head">
          <div className="tz-mode">
            <button className={mode === 'tag' ? 'on' : ''} aria-pressed={mode === 'tag'} onClick={() => setMode('tag')}>Tag ▸ bulk → pieces</button>
            <button className={mode === 'reverse' ? 'on' : ''} aria-pressed={mode === 'reverse'} onClick={() => setMode('reverse')}>◂ Reverse: pieces → bulk</button>
            <button className={mode === 'bunch' ? 'on' : ''} aria-pressed={mode === 'bunch'} onClick={() => setMode('bunch')}>Bunch: pieces → one tag</button>
          </div>
          <div className="spacer" />
          <div className="hint">Source picked from the bill, or scan/search an untagged lot</div>
        </div>

        {mode === 'bunch' ? <BunchPanel items={items.data ?? []} /> : mode === 'reverse' ? (
          <div style={{ padding: 18 }}>
            <TagReverse items={(items.data ?? []).filter((i) => i.category === 'gold' || i.category === 'silver')}
              onChanged={() => setRev((n) => n + 1)} />
          </div>
        ) : (
          <>
            <div className="tz-body">
              <div className="src">
                {!loading && metalLots.length === 0 ? (
                  <div className="jz-state">No untagged lots. Receive a bill first.</div>
                ) : (
                  <Picker ariaLabel="Source lot" placeholder="Pick or search a lot…" value={lotId} onChange={pickLot}
                    options={metalLots.map((l) => ({
                      id: l.id, label: `${l.itemName} · ${l.stamp} · ${fmtGrams(l.remainingWtUg, 5)}`,
                      sub: `lot #${l.id} · ${l.itemSku} · ${l.supplierName ?? 'opening stock'}${l.billNo ? ` · bill ${l.billNo}` : ''}`,
                    }))} />
                )}
                {lot && item && (
                  <div className="card">
                    <h3>{lot.itemName}</h3>
                    <div className="sub">untagged lot · lot #{lot.id} · received {recvDate}</div>
                    {/* live: drops as pieces are entered; the lot itself only changes on post */}
                    <div className="big-wt" style={staysUg < 0 ? { color: '#b03a24' } : undefined}>
                      {fmtGrams(Math.max(0, staysUg), 5)}
                      <small>left untagged{taggingUg > 0 ? ` · was ${fmtGrams(lot.remainingWtUg, 5)}` : ''} · {fmtFineGrams(fineOf(Math.max(0, staysUg)))} g fine</small>
                    </div>
                    <div className="meta">
                      stamp <b>{lot.stamp}</b><br />
                      from <b>{lot.supplierName ?? 'opening stock'}</b>{lot.billNo ? <> · bill <b>{lot.billNo}</b></> : null}
                    </div>
                    {sameDesign.length > 0 && (
                      <div style={{ marginTop: 10 }}>
                        <div style={{ fontSize: 12, color: 'var(--mut)' }}>Pull from older stock of this design</div>
                        {sameDesign.map((l) => (
                          <button key={l.id} className="pull" onClick={() => pickLot(l.id)}>
                            ＋ lot #{l.id} · {fmtGrams(l.remainingWtUg, 5)} · {new Date(l.purchaseDate * 1000).toLocaleDateString('en-IN')}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="work">
                <div className="toprow">
                  <div className="seg">
                    <button className={kind === 'single' ? 'on' : ''} aria-pressed={kind === 'single'} onClick={() => setKind('single')}>Individuals</button>
                    <button className={kind === 'pair' ? 'on' : ''} aria-pressed={kind === 'pair'} onClick={() => setKind('pair')}>Pairs</button>
                  </div>
                  <span style={{ fontSize: 13, color: 'var(--mut)' }}>
                    tag code = {item ? `${skuPrefix(item.sku)}-${lot?.stamp?.toUpperCase()}-serial` : 'SKU-stamp-serial'}
                    {kind === 'pair' ? ' · one tag covers 2 pieces — enter combined weight' : ''}
                  </span>
                  <label className="tz-panni" style={{ marginLeft: 'auto' }}>panni this session (g)
                    <input aria-label="Panni grams for this session" inputMode="decimal" placeholder="0" value={sessionPanni}
                      onChange={(e) => setSessionPanni(e.target.value)} />
                  </label>
                </div>

                <table className="pc">
                  <thead><tr>
                    <th>tag code</th><th>{kind === 'pair' ? 'metal g (both)' : 'metal g'}</th>
                    <th>panni</th><th>scale g</th><th>fine g</th><th />
                  </tr></thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <Fragment key={r.key}>
                      <tr>
                        <td className="tagc">{codeFor(i) || '—'}</td>
                        <td><input aria-label="Metal grams" inputMode="decimal" value={r.metal} onChange={(e) => patch(r.key, { metal: e.target.value })} /></td>
                        <td><input aria-label="Panni grams" inputMode="decimal" value={panniOf(r)} onChange={(e) => patch(r.key, { panni: e.target.value })} /></td>
                        <td className="scale">{fmtGrams(grossOf(r) + toUg(panniOf(r)), 5)}</td>
                        <td>{fmtFineGrams(fineOf(grossOf(r)))}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <button className="pull" style={{ margin: 0 }} aria-pressed={!!r.stone}
                            onClick={() => patch(r.key, { stone: r.stone ? null : { ...EMPTY_STONE } })}>{r.stone ? '− stone' : '＋ stone'}</button>
                          <button className="icbtn" aria-label="Remove piece"
                            onClick={() => setRows((rs) => (rs.length > 1 ? rs.filter((x) => x.key !== r.key) : rs))}>×</button>
                        </td>
                      </tr>
                      {r.stone && (
                        <tr>
                          <td colSpan={6}>
                            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 12, color: 'var(--mut)' }}>
                              stone
                              <input aria-label="Stone carats" inputMode="decimal" placeholder="carats" value={r.stone.ct} style={{ width: 80 }}
                                onChange={(e) => patch(r.key, { stone: { ...r.stone!, ct: e.target.value } })} />
                              <input aria-label="Stone rate rupees per carat" inputMode="decimal" placeholder="rate ₹/ct" value={r.stone.rate} style={{ width: 100 }}
                                onChange={(e) => patch(r.key, { stone: { ...r.stone!, rate: e.target.value } })} />
                              <input aria-label="Stone sale rate rupees per carat" inputMode="decimal" placeholder="sale ₹/ct" value={r.stone.saleRate} style={{ width: 100 }}
                                onChange={(e) => patch(r.key, { stone: { ...r.stone!, saleRate: e.target.value } })} />
                              <span>diamond / precious:</span>
                              <input aria-label="Stone shape" placeholder="shape" value={r.stone.shape} maxLength={40} style={{ width: 90 }}
                                onChange={(e) => patch(r.key, { stone: { ...r.stone!, shape: e.target.value } })} />
                              <input aria-label="Stone colour" placeholder="colour" value={r.stone.colour} maxLength={40} style={{ width: 80 }}
                                onChange={(e) => patch(r.key, { stone: { ...r.stone!, colour: e.target.value } })} />
                              <input aria-label="Stone clarity" placeholder="clarity" value={r.stone.clarity} maxLength={40} style={{ width: 80 }}
                                onChange={(e) => patch(r.key, { stone: { ...r.stone!, clarity: e.target.value } })} />
                            </div>
                          </td>
                        </tr>
                      )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
                <button className="addpc" onClick={() => { setRows((rs) => [...rs, { key: seq, metal: '', panni: null, stone: null }]); setSeq((s) => s + 1); }}>＋ add piece</button>

                {rows[0] && codeFor(0) && (
                  <div className="tagprev">
                    <BarPreview text={codeFor(0)} />
                    <div className="t">tag preview<b>{codeFor(0)}</b></div>
                    <div className="t">prints<b>{lot?.stamp} · {fmtGrams(grossOf(rows[0]), 3)}</b></div>
                  </div>
                )}
              </div>
            </div>

            <div className="remain">
              <span>Tagging now: <b>{rows.length} piece(s) · {fmtGrams(taggingUg, 5)}</b></span>
              <span className="warn">Stays untagged: <b>{lot ? fmtGrams(staysUg, 5) : '—'}</b></span>
              <span>of <b>{lot ? fmtGrams(lot.remainingWtUg, 5) : '—'}</b> lot</span>
            </div>
            <div className="cta">
              <button className="go" disabled={!!err || convert.loading} onClick={() => void submit()}>
                {convert.loading ? 'Posting…' : `Print ${rows.length} tag${rows.length > 1 ? 's' : ''} & move to stock`}
              </button>
              {err && <span className="note">{err}</span>}
            </div>
          </>
        )}
      </div>
    </>
  );
}
