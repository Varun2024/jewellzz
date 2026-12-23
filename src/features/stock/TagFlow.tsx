/* Tag / Convert — carve tagged pieces out of an untagged lot, or untag them back (Reverse).
 * Collects a ConvertInput; conservation + ledger math live in convertLot (electron/inventory.ts).
 * Everything derived here (scale wt, fine, remaining, tag preview) is display-only. */

import { useMemo, useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation } from '@/lib/useAsync';
import { fmtGrams, fmtFineGrams, gramsToUg } from '@/lib/format';
import { fineWeightUg } from '@shared/purity';
import type { Item } from '@shared/ipc';
import type { OpenLot, Piece, ConvertInput, PieceDraft } from '@shared/inventory';
import { tagCode as makeTagCode, acronym } from '../../../electron/tagcode';
import { TagReverse } from './TagReverse';

type Kind = PieceDraft['kind'];
// panni: null = untouched, so the saved default for the metal shows; any edit is kept verbatim.
interface Row { key: number; metal: string; panni: string | null }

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
  const [mode, setMode] = useState<'tag' | 'reverse'>('tag');
  const [rev, setRev] = useState(0);
  const [lotId, setLotId] = useState<number | null>(null);
  const [kind, setKind] = useState<Kind>('single');
  const [rows, setRows] = useState<Row[]>([{ key: 1, metal: '', panni: null }]);
  const [seq, setSeq] = useState(2);
  const [posted, setPosted] = useState<number[] | null>(null);
  const [printMsg, setPrintMsg] = useState<string | null>(null);

  const items = useAsync<Item[]>(() => invoke(CH.itemsList), [rev]);
  const lots = useAsync<OpenLot[]>(() => invoke(CH.lotsList), [rev]);
  const panniDefaults = useAsync<{ goldUg: number; silverUg: number }>(() => invoke(CH.panniDefaultsGet), []);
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

  // Saved default panni (packet) weight for this lot's metal — prefills every piece, editable per piece.
  const panniDefault = !item || !panniDefaults.data ? ''
    : (() => { const ug = item.category === 'gold' ? panniDefaults.data.goldUg : item.category === 'silver' ? panniDefaults.data.silverUg : 0; return ug > 0 ? String(ug / 1_000_000) : ''; })();
  const panniOf = (r: Row) => r.panni ?? panniDefault;

  const fineOf = (ug: number) => (item && lot?.stamp ? fineWeightUg(ug, item.category, lot.stamp) : 0);
  const grossOf = (r: Row) => toUg(r.metal);
  const taggingUg = rows.reduce((s, r) => s + grossOf(r), 0);
  const staysUg = lot ? lot.remainingWtUg - taggingUg : 0;

  const nextSeq = useMemo(() => {
    if (!item || !lot) return 1;
    const prefix = makeTagCode(item.name, lot.stamp ?? 'NA', 0).slice(0, -4);
    return (existing.data ?? []).reduce((m, p) => (p.tagCode.startsWith(prefix) ? Math.max(m, parseInt(p.tagCode.slice(prefix.length), 10) || 0) : m), 0) + 1;
  }, [item, lot, existing.data]);
  const codeFor = (i: number) => (item && lot ? makeTagCode(item.name, lot.stamp ?? 'NA', nextSeq + i) : '');

  function problem(): string | null {
    if (!lot || !item) return 'Pick a source lot.';
    for (const [i, r] of rows.entries()) {
      if (![r.metal, panniOf(r)].every(validNum)) return `Piece ${i + 1}: enter valid numbers.`;
      if (grossOf(r) < 1) return `Piece ${i + 1}: enter metal weight.`;
    }
    if (taggingUg > lot.remainingWtUg) return `Pieces total ${fmtGrams(taggingUg, 5)} — only ${fmtGrams(lot.remainingWtUg, 5)} left in the lot.`;
    return null;
  }
  const err = problem();

  function pickLot(id: number | null) {
    const next = (lots.data ?? []).find((l) => l.id === id);
    if (next && lot && next.itemId !== lot.itemId) setRows([{ key: seq, metal: '', panni: null }]);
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
        };
      }),
    };
    try {
      const r = await convert.run(payload);
      setPosted(r.pieceIds);
      setRows([{ key: seq, metal: '', panni: null }]); setSeq((s) => s + 1);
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
          </div>
          <div className="spacer" />
          <div className="hint">Source picked from the bill, or scan/search an untagged lot</div>
        </div>

        {mode === 'reverse' ? (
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
                  <select aria-label="Source lot" value={lotId ?? ''}
                    onChange={(e) => pickLot(e.target.value ? Number(e.target.value) : null)}>
                    <option value="">Pick a lot…</option>
                    {metalLots.map((l) => <option key={l.id} value={l.id}>{l.itemName} · {l.stamp} · {fmtGrams(l.remainingWtUg, 5)} · lot #{l.id}</option>)}
                  </select>
                )}
                {lot && item && (
                  <div className="card">
                    <h3>{lot.itemName}</h3>
                    <div className="sub">untagged lot · lot #{lot.id} · received {recvDate}</div>
                    <div className="big-wt">{fmtGrams(lot.remainingWtUg, 5)} g<small>remaining · {fmtFineGrams(fineOf(lot.remainingWtUg))} g fine</small></div>
                    <div className="meta">
                      stamp <b>{lot.stamp}</b><br />
                      in lot <b>{fmtFineGrams(fineOf(lot.remainingWtUg))} g</b> fine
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
                    tag code = {item ? `${acronym(item.name)}-${lot?.stamp?.toUpperCase()}-serial` : 'acronym-stamp-serial'}
                    {kind === 'pair' ? ' · one tag covers 2 pieces — enter combined weight' : ''}
                  </span>
                </div>

                <table className="pc">
                  <thead><tr>
                    <th>tag code</th><th>{kind === 'pair' ? 'metal g (both)' : 'metal g'}</th>
                    <th>panni</th><th>scale g</th><th>fine g</th><th />
                  </tr></thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={r.key}>
                        <td className="tagc">{codeFor(i) || '—'}</td>
                        <td><input aria-label="Metal grams" inputMode="decimal" value={r.metal} onChange={(e) => patch(r.key, { metal: e.target.value })} /></td>
                        <td><input aria-label="Panni grams" inputMode="decimal" value={panniOf(r)} onChange={(e) => patch(r.key, { panni: e.target.value })} /></td>
                        <td className="scale">{fmtGrams(grossOf(r) + toUg(panniOf(r)), 5)}</td>
                        <td>{fmtFineGrams(fineOf(grossOf(r)))}</td>
                        <td><button className="icbtn" aria-label="Remove piece"
                          onClick={() => setRows((rs) => (rs.length > 1 ? rs.filter((x) => x.key !== r.key) : rs))}>×</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <button className="addpc" onClick={() => { setRows((rs) => [...rs, { key: seq, metal: '', panni: null }]); setSeq((s) => s + 1); }}>＋ add piece</button>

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
