/* Old gold & silver — every piece taken in on a bill, kept as its own stock entry with the purity
 * it was tested at. Pieces leave together (to the refinery, melted, exchanged) with a note. */

import { useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation } from '@/lib/useAsync';
import { fmtGrams, fmtFineGrams } from '@/lib/format';
import type { OldMetalRow, OldMetalOutInput } from '@shared/ipc';
import { Sheet, Button, Field, Rupee, Pill, Tabs, Progress, Empty, Modal, InlineAlert, toast } from '@/components/ui';

type View = 'in_stock' | 'out';
const day = (ts: number) => new Date(ts * 1000).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' });
const sumOf = (rows: OldMetalRow[], cat: 'gold' | 'silver', k: 'grossUg' | 'fineUg') => rows.filter((r) => r.category === cat).reduce((s, r) => s + r[k], 0);

export function OldMetalView() {
  const [view, setView] = useState<View>('in_stock');
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [asking, setAsking] = useState(false);
  const list = useAsync<OldMetalRow[]>(() => invoke(CH.oldMetalList, { status: view }), [view]);
  const rows = list.data ?? [];
  const chosen = rows.filter((r) => picked.has(r.id));

  function toggle(id: number) {
    setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }
  const allPicked = rows.length > 0 && chosen.length === rows.length;

  return (
    <div className="ds-v2" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
      {asking && (
        <OutModal rows={chosen} onClose={() => setAsking(false)}
          onDone={(n) => { setAsking(false); setPicked(new Set()); void list.reload(); toast.success(`${n} piece${n === 1 ? '' : 's'} taken out of old-metal stock`); }} />
      )}
      <Tabs<View> value={view} onChange={(v) => { setView(v); setPicked(new Set()); }}
        tabs={[{ value: 'in_stock', label: 'In stock' }, { value: 'out', label: 'Taken out' }]} />
      {list.error && <InlineAlert message={list.error} onDismiss={() => void list.reload()} />}

      {view === 'in_stock' && rows.length > 0 && (
        <div style={{ display: 'flex', gap: 'var(--s3)', flexWrap: 'wrap' }}>
          {(['gold', 'silver'] as const).filter((c) => rows.some((r) => r.category === c)).map((c) => (
            <Sheet key={c} title={`Old ${c}`}>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--t-md)' }}>{fmtGrams(sumOf(rows, c, 'grossUg'))} as weighed</div>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>{fmtFineGrams(sumOf(rows, c, 'fineUg'))} g fine</div>
            </Sheet>
          ))}
        </div>
      )}

      <Sheet flush title={view === 'in_stock' ? 'Old gold & silver in stock' : 'Taken out'}
        action={view === 'in_stock' ? <Button variant="primary" disabled={chosen.length === 0} onClick={() => setAsking(true)}>Take out{chosen.length ? ` (${chosen.length})` : ''}…</Button> : undefined}>
        {list.loading && !list.data ? <div style={{ padding: 12 }}><Progress /></div>
          : rows.length === 0 ? <Empty mark="scale" title={view === 'in_stock' ? 'No old gold or silver in stock' : 'Nothing has been taken out yet'} />
          : (
            <table className="table">
              <thead><tr>
                {view === 'in_stock' && <th style={{ width: 32 }}><input type="checkbox" aria-label="Pick all" checked={allPicked}
                  onChange={() => setPicked(allPicked ? new Set() : new Set(rows.map((r) => r.id)))} /></th>}
                <th style={{ width: 96 }}>Date</th><th style={{ width: 110 }}>Bill</th><th>From</th><th style={{ width: 80 }}>Metal</th>
                <th className="num" style={{ width: 90 }}>Purity</th><th className="num" style={{ width: 120 }}>Weight</th>
                <th className="num" style={{ width: 120 }}>Fine</th><th className="num" style={{ width: 110 }}>Value</th>
                {view === 'out' && <th>Went to</th>}
              </tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    {view === 'in_stock' && <td><input type="checkbox" aria-label={`Pick ${r.billNo ?? r.id}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} /></td>}
                    <td>{day(r.ts)}</td>
                    <td style={{ fontFamily: 'var(--font-mono)' }}>{r.billNo ?? '—'}</td>
                    <td>{r.partyName ?? '—'}</td>
                    <td><Pill>{r.category}</Pill></td>
                    <td className="num" title={r.stamp}>{(r.purityBp / 100).toFixed(2)}%</td>
                    <td className="num">{fmtGrams(r.grossUg)}</td>
                    <td className="num">{fmtFineGrams(r.fineUg)} g</td>
                    <td className="num"><Rupee paise={r.valuePaise} /></td>
                    {view === 'out' && <td style={{ fontSize: 'var(--t-sm)' }}>{r.outTs ? `${day(r.outTs)} · ` : ''}{r.outNote}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </Sheet>
      <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>
        Old gold and silver come in from the Sale screen. A piece from a bill that is later cancelled drops off this list.
      </div>
    </div>
  );
}

function OutModal({ rows, onClose, onDone }: { rows: OldMetalRow[]; onClose: () => void; onDone: (n: number) => void }) {
  const [note, setNote] = useState('');
  const out = useMutation<OldMetalOutInput, { count: number }>((p) => invoke(CH.oldMetalOut, p));
  const valid = note.trim().length >= 3;
  async function submit(e: React.FormEvent) {
    e.preventDefault(); e.stopPropagation();
    if (!valid) return;
    try { onDone((await out.run({ ids: rows.map((r) => r.id), note: note.trim() })).count); } catch { /* surfaced via out.error */ }
  }
  return (
    <Modal title="Take out of old-metal stock" onClose={onClose}>
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
        <div style={{ fontSize: 'var(--t-sm)', lineHeight: 1.55 }}>
          {rows.length} piece{rows.length === 1 ? '' : 's'}
          {(['gold', 'silver'] as const).filter((c) => rows.some((r) => r.category === c))
            .map((c) => ` · ${c} ${fmtGrams(sumOf(rows, c, 'grossUg'))} (${fmtFineGrams(sumOf(rows, c, 'fineUg'))} g fine)`).join('')}.
          They leave stock and the metal ledger. This cannot be undone here.
        </div>
        <Field label="Where is it going" required autoFocus maxLength={200} value={note} onChange={(e) => setNote(e.target.value)}
          placeholder="e.g. sent to refinery, melted for stock" hint="kept with each piece and in the audit trail" />
        {out.error && <InlineAlert message={out.error} onDismiss={out.clearError} />}
        <div style={{ display: 'flex', gap: 'var(--s2)' }}>
          <Button variant="primary" type="submit" disabled={!valid || out.loading}>{out.loading ? 'Taking out…' : 'Take out'}</Button>
          <Button onClick={onClose}>Keep in stock</Button>
        </div>
      </form>
    </Modal>
  );
}
