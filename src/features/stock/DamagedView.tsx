/* Damaged stock — kept apart from saleable stock. Two sources: a tagged piece marked damaged on the
 * register, and weight written off an untagged lot here. Weight from a lot can be put back. */

import { useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation } from '@/lib/useAsync';
import { fmtGrams, gramsToUg } from '@/lib/format';
import type { LotAdjustment, LotDamageInput } from '@shared/ipc';
import type { OpenLot, Piece } from '@shared/inventory';
import { Sheet, Button, Field, Pill, Progress, Empty, InlineAlert, toast } from '@/components/ui';

type DamagedPiece = Piece & { itemName: string; category: string };
const day = (ts: number) => new Date(ts * 1000).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' });

export function DamagedView() {
  const [rev, setRev] = useState(0);
  const lots = useAsync<OpenLot[]>(() => invoke(CH.lotsList), [rev]);
  const fromLots = useAsync<LotAdjustment[]>(() => invoke(CH.lotAdjustList, { kind: 'damage', openOnly: true }), [rev]);
  const pieces = useAsync<DamagedPiece[]>(() => invoke(CH.piecesDamaged), [rev]);
  const damage = useMutation<LotDamageInput, unknown>((p) => invoke(CH.lotDamage, p));
  const restore = useMutation<{ id: number }, { restoredUg: number }>((p) => invoke(CH.lotAdjustRestore, p));

  const [lotId, setLotId] = useState('');
  const [grams, setGrams] = useState('');
  const [note, setNote] = useState('');
  const lot = (lots.data ?? []).find((l) => String(l.id) === lotId);
  const g = Number(grams);
  const ug = grams.trim() !== '' && Number.isFinite(g) && g > 0 ? gramsToUg(g) : 0;
  const problem = !lot ? 'Pick the lot.' : ug === 0 ? 'Enter the damaged weight.' : ug > lot.remainingWtUg ? `Lot #${lot.id} holds only ${fmtGrams(lot.remainingWtUg, 3)}.` : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (problem || !lot) return;
    try {
      await damage.run({ lotId: lot.id, damagedUg: ug, note: note.trim() });
      toast.success(`${fmtGrams(ug, 3)} from lot #${lot.id} moved to damaged stock`);
      setGrams(''); setNote(''); setRev((n) => n + 1);
    } catch { /* surfaced via damage.error */ }
  }
  async function putBack(a: LotAdjustment) {
    try {
      const r = await restore.run({ id: a.id });
      toast.success(`${fmtGrams(r.restoredUg, 3)} is back in lot #${a.lotId}`);
      setRev((n) => n + 1);
    } catch { /* surfaced via restore.error */ }
  }

  const total = (cat: string) =>
    (fromLots.data ?? []).filter((a) => a.category === cat).reduce((s, a) => s - a.deltaUg, 0)
    + (pieces.data ?? []).filter((p) => p.category === cat).reduce((s, p) => s + p.grossWtUg, 0);
  const cats = ['gold', 'silver'].filter((c) => total(c) > 0);

  return (
    <div className="ds-v2" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
      {[lots.error, fromLots.error, pieces.error].filter(Boolean).map((m) => <InlineAlert key={m} message={m!} />)}
      {restore.error && <InlineAlert message={restore.error} onDismiss={restore.clearError} />}

      {cats.length > 0 && (
        <div style={{ display: 'flex', gap: 'var(--s3)', flexWrap: 'wrap' }}>
          {cats.map((c) => (
            <Sheet key={c} title={`Damaged ${c}`}>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--t-md)' }}>{fmtGrams(total(c), 3)}</div>
            </Sheet>
          ))}
        </div>
      )}

      <Sheet title="Damage from an untagged lot">
        <form onSubmit={submit} style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 2fr) 130px minmax(160px, 2fr) auto', gap: 'var(--s3)', alignItems: 'end' }}>
          <div className="field">
            <label className="field__label" htmlFor="dmg-lot">Lot</label>
            <select id="dmg-lot" className="input" value={lotId} onChange={(e) => setLotId(e.target.value)}>
              <option value="">pick a lot…</option>
              {(lots.data ?? []).map((l) => (
                <option key={l.id} value={l.id}>{l.itemName} · {l.stamp ?? ''} · lot #{l.id} · {fmtGrams(l.remainingWtUg, 3)}</option>
              ))}
            </select>
          </div>
          <Field label="Damaged (g)" numeric inputMode="decimal" placeholder="0.000" value={grams} onChange={(e) => setGrams(e.target.value)} />
          <Field label="Note" maxLength={200} placeholder="what happened" value={note} onChange={(e) => setNote(e.target.value)} />
          <Button variant="primary" type="submit" disabled={!!problem || damage.loading}>{damage.loading ? 'Moving…' : 'Move to damaged'}</Button>
        </form>
        {problem && grams.trim() !== '' && <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 8 }}>{problem}</div>}
        {damage.error && <div style={{ marginTop: 8 }}><InlineAlert message={damage.error} onDismiss={damage.clearError} /></div>}
      </Sheet>

      <Sheet flush title="Damaged weight from untagged lots">
        {fromLots.loading && !fromLots.data ? <div style={{ padding: 12 }}><Progress /></div>
          : (fromLots.data ?? []).length === 0 ? <Empty mark="scale" title="No damage recorded from untagged lots" />
          : (
            <table className="table">
              <thead><tr><th style={{ width: 96 }}>Date</th><th>Lot</th><th style={{ width: 80 }}>Metal</th><th className="num" style={{ width: 120 }}>Weight</th><th>Note</th><th style={{ width: 90 }} /></tr></thead>
              <tbody>
                {(fromLots.data ?? []).map((a) => (
                  <tr key={a.id}>
                    <td>{day(a.ts)}</td>
                    <td>{a.itemName} · {a.stamp ?? ''} · lot #{a.lotId}</td>
                    <td><Pill>{a.category}</Pill></td>
                    <td className="num">{fmtGrams(-a.deltaUg, 3)}</td>
                    <td style={{ fontSize: 'var(--t-sm)' }}>{a.note}</td>
                    <td className="num"><Button variant="link" disabled={restore.loading} onClick={() => void putBack(a)}>put back</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </Sheet>

      <Sheet flush title="Damaged tagged pieces">
        {pieces.loading && !pieces.data ? <div style={{ padding: 12 }}><Progress /></div>
          : (pieces.data ?? []).length === 0 ? <Empty mark="case" title="No tagged piece is marked damaged" />
          : (
            <table className="table">
              <thead><tr><th style={{ width: 96 }}>Since</th><th style={{ width: 200 }}>Tag</th><th>Design</th><th style={{ width: 80 }}>Metal</th><th className="num" style={{ width: 120 }}>Weight</th></tr></thead>
              <tbody>
                {(pieces.data ?? []).map((p) => (
                  <tr key={p.id}>
                    <td>{day(p.updatedAt)}</td>
                    <td style={{ fontFamily: 'var(--font-mono)' }}>{p.tagCode}</td>
                    <td>{p.itemName}{p.stamp ? ` · ${p.stamp}` : ''}</td>
                    <td><Pill>{p.category}</Pill></td>
                    <td className="num">{fmtGrams(p.grossWtUg, 3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </Sheet>
      <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>
        A tagged piece is marked damaged from its row on the stock register. Damaged stock is not counted as on hand and cannot be sold.
      </div>
    </div>
  );
}
