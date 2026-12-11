/* Tag / Convert — carve tagged pieces out of an untagged lot, or untag them back (Reverse).
 * Collects a ConvertInput; conservation + ledger math live in convertLot (electron/inventory.ts).
 * Everything derived here (scale wt, fine, remaining, tag preview) is display-only. */

import { useMemo, useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation } from '@/lib/useAsync';
import { fmtGrams, fmtFineGrams, gramsToUg } from '@/lib/format';
import { Sheet, Progress, InlineAlert, Empty } from '@/components/ui';
import { fineWeightUg } from '@shared/purity';
import type { Item } from '@shared/ipc';
import type { OpenLot, Piece, ConvertInput, PieceDraft } from '@shared/inventory';
import { tagCode as makeTagCode, acronym } from '../../../electron/tagcode';
import { TagReverse } from './TagReverse';

type Kind = PieceDraft['kind'];
interface Row { key: number; metal: string; panni: string }

const mono = { fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' } as const;
const mute = { color: 'var(--text-mute)', fontSize: 'var(--t-sm)' } as const;
const toUg = (s: string) => (s.trim() === '' ? 0 : gramsToUg(Number(s)));
const validNum = (s: string) => s.trim() === '' || (Number.isFinite(Number(s)) && Number(s) >= 0);
const KIND_QTY: Record<Kind, number> = { single: 1, pair: 2 };

/** Deterministic bar pattern from the tag text. Illustrative only — the printed label is a real Code 128. */
function BarPreview({ text }: { text: string }) {
  return (
    <div aria-hidden style={{ height: 34, display: 'flex', alignItems: 'flex-end', gap: 1 }}>
      {Array.from(text).flatMap((ch, i) => {
        const c = ch.charCodeAt(0);
        return [0, 1, 2].map((j) => (
          <i key={`${i}-${j}`} style={{ display: 'block', width: 2, background: 'var(--text)', height: 10 + ((c >> j) * 7 + i * 3) % 25 }} />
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
  const [rows, setRows] = useState<Row[]>([{ key: 1, metal: '', panni: '' }]);
  const [seq, setSeq] = useState(2);
  const [posted, setPosted] = useState<number[] | null>(null);
  const [printMsg, setPrintMsg] = useState<string | null>(null);

  const items = useAsync<Item[]>(() => invoke(CH.itemsList), [rev]);
  const lots = useAsync<OpenLot[]>(() => invoke(CH.lotsList), [rev]);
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
      if (![r.metal, r.panni].every(validNum)) return `Piece ${i + 1}: enter valid numbers.`;
      if (grossOf(r) < 1) return `Piece ${i + 1}: enter metal weight.`;
    }
    if (taggingUg > lot.remainingWtUg) return `Pieces total ${fmtGrams(taggingUg, 5)} — only ${fmtGrams(lot.remainingWtUg, 5)} left in the lot.`;
    return null;
  }
  const err = problem();

  function pickLot(id: number | null) {
    const next = (lots.data ?? []).find((l) => l.id === id);
    if (next && lot && next.itemId !== lot.itemId) setRows([{ key: seq, metal: '', panni: '' }]);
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
          grossWtUg: gross, lessWtUg: 0, netWtUg: gross, panniWtUg: toUg(r.panni),
          labourMode: item.labourMode, labourPurchaseValue: item.labourPurchaseValue, labourSaleValue: item.labourSaleValue,
          wastageMode: item.wastageMode, wastagePurchaseValue: item.wastagePurchaseValue, wastageSaleValue: item.wastageSaleValue,
        };
      }),
    };
    try {
      const r = await convert.run(payload);
      setPosted(r.pieceIds);
      setRows([{ key: seq, metal: '', panni: '' }]); setSeq((s) => s + 1);
      setRev((n) => n + 1);
    } catch { /* surfaced via convert.error */ }
  }

  async function onPrint() {
    if (!posted) return;
    try { const r = await print.run({ pieceIds: posted }); setPrintMsg(`Sent ${r.count} label(s) — ${r.path}`); } catch { /* print.error */ }
  }

  const loading = items.loading || lots.loading;
  const loadErr = items.error ?? lots.error;
  const th = { textAlign: 'right', ...mute, fontWeight: 500, padding: 'var(--s2)' } as const;
  const td = { textAlign: 'right', padding: 'var(--s2)', ...mono } as const;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)', padding: 'var(--container-pad)' }}>
      <div style={{ display: 'flex', gap: 'var(--s1)' }}>
        <button className={mode === 'tag' ? 'btn btn--primary' : 'btn'} aria-pressed={mode === 'tag'} onClick={() => setMode('tag')}>Tag ▸ bulk → pieces</button>
        <button className={mode === 'reverse' ? 'btn btn--primary' : 'btn'} aria-pressed={mode === 'reverse'} onClick={() => setMode('reverse')}>◂ Reverse: pieces → bulk</button>
      </div>
      {loading && <Progress />}
      {loadErr && <InlineAlert message={loadErr} onDismiss={() => { void items.reload(); void lots.reload(); }} />}

      {mode === 'reverse' ? (
        <TagReverse items={(items.data ?? []).filter((i) => i.category === 'gold' || i.category === 'silver')}
          onChanged={() => setRev((n) => n + 1)} />
      ) : (
        <>
          {convert.error && <InlineAlert message={convert.error} onDismiss={convert.clearError} />}
          {print.error && <InlineAlert message={print.error} onDismiss={print.clearError} />}
          {posted && (
            <Sheet title={`Tagged ${posted.length} piece(s)`}>
              <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'center' }}>
                <button className="btn btn--primary" disabled={print.loading} onClick={() => void onPrint()}>
                  {print.loading ? 'Printing…' : `Print ${posted.length} tag${posted.length > 1 ? 's' : ''}`}
                </button>
                <button className="btn" onClick={onDone}>Back to Register</button>
                {printMsg && <span style={mute}>{printMsg}</span>}
              </div>
            </Sheet>
          )}
          <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'flex-start' }}>
            <div style={{ flex: 1 }}>
              <Sheet title="Source — untagged lot">
                {!loading && metalLots.length === 0 && <Empty title="No untagged lots." >Receive a bill first.</Empty>}
                {metalLots.length > 0 && (
                  <select className="input" aria-label="Source lot" value={lotId ?? ''} style={{ width: '100%' }}
                    onChange={(e) => pickLot(e.target.value ? Number(e.target.value) : null)}>
                    <option value="">Pick a lot…</option>
                    {metalLots.map((l) => <option key={l.id} value={l.id}>{l.itemName} · {l.stamp} · {fmtGrams(l.remainingWtUg, 5)} · lot #{l.id}</option>)}
                  </select>
                )}
                {lot && item && (
                  <div style={{ marginTop: 'var(--s3)' }}>
                    <div style={{ fontWeight: 600 }}>{lot.itemName}</div>
                    <div style={{ ...mono, fontSize: 'var(--t-lg)', fontWeight: 700 }}>{fmtGrams(lot.remainingWtUg, 5)}</div>
                    <div style={{ ...mute, ...mono }}>remaining · {fmtFineGrams(fineOf(lot.remainingWtUg))} g fine</div>
                    <div style={{ ...mute, marginTop: 'var(--s2)' }}>
                      stamp <b style={mono}>{lot.stamp}</b> · received {new Date(lot.purchaseDate * 1000).toLocaleDateString('en-IN')}
                    </div>
                    {sameDesign.length > 0 && (
                      <div style={{ marginTop: 'var(--s3)' }}>
                        <div style={mute}>Pull from older stock of this design</div>
                        {sameDesign.map((l) => (
                          <button key={l.id} className="btn" style={{ marginTop: 'var(--s1)', display: 'block' }} onClick={() => pickLot(l.id)}>
                            lot #{l.id} · {fmtGrams(l.remainingWtUg, 5)} · {new Date(l.purchaseDate * 1000).toLocaleDateString('en-IN')}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </Sheet>
            </div>

            <div style={{ flex: 2 }}>
              <Sheet title="Pieces to tag" flush>
                <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center', padding: 'var(--s3)' }}>
                  <button className={kind === 'single' ? 'btn btn--primary' : 'btn'} aria-pressed={kind === 'single'} onClick={() => setKind('single')}>Individuals</button>
                  <button className={kind === 'pair' ? 'btn btn--primary' : 'btn'} aria-pressed={kind === 'pair'} onClick={() => setKind('pair')}>Pairs</button>
                  <span style={mute}>
                    tag code = {item ? `${acronym(item.name)}-${lot?.stamp?.toUpperCase()}-serial` : 'acronym-stamp-serial'}
                    {kind === 'pair' ? ' · one tag covers 2 pieces — enter the combined weight' : ''}
                  </span>
                </div>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead><tr>
                    <th style={{ ...th, textAlign: 'left' }}>Tag code (preview)</th><th style={th}>{kind === 'pair' ? 'Metal g (both)' : 'Metal g'}</th>
                    <th style={th}>Panni g</th><th style={th}>Scale g</th><th style={th}>Fine g</th><th />
                  </tr></thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={r.key}>
                        <td style={{ ...td, textAlign: 'left', fontWeight: 600 }}>{codeFor(i) || '—'}</td>
                        <td style={td}><input className="input" aria-label="Metal grams" inputMode="decimal" value={r.metal}
                          onChange={(e) => patch(r.key, { metal: e.target.value })} style={{ ...mono, textAlign: 'right', width: 110 }} /></td>
                        <td style={td}><input className="input" aria-label="Panni grams" inputMode="decimal" value={r.panni}
                          onChange={(e) => patch(r.key, { panni: e.target.value })} style={{ ...mono, textAlign: 'right', width: 90 }} /></td>
                        <td style={{ ...td, color: 'var(--text-mute)' }}>{fmtGrams(grossOf(r) + toUg(r.panni), 5)}</td>
                        <td style={td}>{fmtFineGrams(fineOf(grossOf(r)))}</td>
                        <td style={td}><button className="btn" aria-label="Remove piece"
                          onClick={() => setRows((rs) => (rs.length > 1 ? rs.filter((x) => x.key !== r.key) : rs))}>×</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div style={{ padding: 'var(--s3)', display: 'flex', gap: 'var(--s4)', alignItems: 'center' }}>
                  <button className="btn" onClick={() => { setRows((rs) => [...rs, { key: seq, metal: '', panni: '' }]); setSeq((s) => s + 1); }}>＋ Add piece</button>
                  {rows[0] && codeFor(0) && (
                    <div style={{ display: 'inline-flex', gap: 'var(--s3)', alignItems: 'center', border: '1px solid var(--border)', padding: 'var(--s2) var(--s3)' }}>
                      <BarPreview text={codeFor(0)} />
                      <div style={mute}>label preview<b style={{ ...mono, display: 'block', color: 'var(--text)' }}>{codeFor(0)}</b></div>
                      <div style={mute}>prints<b style={{ ...mono, display: 'block', color: 'var(--text)' }}>{lot?.stamp} · {fmtGrams(grossOf(rows[0]), 3)}</b></div>
                    </div>
                  )}
                </div>
              </Sheet>
            </div>
          </div>

          <div style={{ ...mono, ...mute, display: 'flex', gap: 'var(--s4)' }}>
            <span>Tagging now: <b style={{ color: 'var(--text)' }}>{rows.length} piece(s) · {fmtGrams(taggingUg, 5)}</b></span>
            <span>Stays untagged: <b style={{ color: staysUg < 0 ? 'var(--neg, #b00020)' : 'var(--text)' }}>{lot ? fmtGrams(staysUg, 5) : '—'}</b></span>
            <span>of <b style={{ color: 'var(--text)' }}>{lot ? fmtGrams(lot.remainingWtUg, 5) : '—'}</b> lot</span>
          </div>
          <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'center' }}>
            <button className="btn btn--primary" disabled={!!err || convert.loading} onClick={() => void submit()}>
              {convert.loading ? 'Posting…' : `Tag ${rows.length} piece${rows.length > 1 ? 's' : ''} & move to stock`}
            </button>
            {err && <span style={mute}>{err}</span>}
          </div>
        </>
      )}
    </div>
  );
}
