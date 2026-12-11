/* Reverse — untag a piece back into its source lot. All math lives in reverseConvert (electron/inventory.ts). */

import { useMemo, useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation } from '@/lib/useAsync';
import { fmtGrams, fmtFineGrams } from '@/lib/format';
import type { Item } from '@shared/ipc';
import type { Piece } from '@shared/inventory';

const mute = { color: 'var(--mut)', fontSize: 12 } as const;
const selStyle = { border: '1px solid var(--line)', borderRadius: 8, padding: '8px 10px', minWidth: 240, fontFamily: 'inherit', background: 'var(--parch)' } as const;

export function TagReverse({ items, onChanged }: { items: Item[]; onChanged: () => void }) {
  const [itemId, setItemId] = useState<number | null>(null);
  const [rev, setRev] = useState(0);
  const [done, setDone] = useState<string | null>(null);

  const pieces = useAsync<Piece[]>(
    () => (itemId ? invoke(CH.piecesList, { itemId }) : Promise.resolve([])), [itemId, rev]);
  const reverse = useMutation<{ pieceId: number }, { lotId: number }>((p) => invoke(CH.reverseConvert, p));

  const tagged = useMemo(() => (pieces.data ?? []).filter((p) => p.status === 'in_stock'), [pieces.data]);

  async function onReverse(p: Piece) {
    if (!window.confirm(`Untag ${p.tagCode} (${fmtGrams(p.grossWtUg)}) back into bulk?`)) return;
    try {
      const r = await reverse.run({ pieceId: p.id });
      setDone(`${p.tagCode} returned to lot #${r.lotId}.`);
      setRev((n) => n + 1);
      onChanged();
    } catch { /* surfaced via reverse.error */ }
  }

  return (
    <div>
      <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginBottom: 14, flexWrap: 'wrap' }}>
        <select aria-label="Design" value={itemId ?? ''} style={selStyle}
          onChange={(e) => { setItemId(e.target.value ? Number(e.target.value) : null); setDone(null); }}>
          <option value="">Pick a design…</option>
          {items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.sku})</option>)}
        </select>
        <span style={mute}>Only in-stock tagged pieces can be untagged.</span>
      </div>
      {pieces.loading && itemId && <div className="jz-state">Loading…</div>}
      {pieces.error && <div className="jz-alert">{pieces.error}</div>}
      {reverse.error && <div className="jz-alert">{reverse.error}</div>}
      {done && <div style={{ ...mute, marginBottom: 8 }}>{done}</div>}
      {itemId && !pieces.loading && tagged.length === 0 && <div className="jz-state">No in-stock tagged pieces for this design.</div>}
      {tagged.map((p) => (
        <div className="cit" key={p.id}>
          <span className="tagc">{p.tagCode}</span>
          <span style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <span style={mute}>{p.kind === 'pair' ? 'pair · ' : ''}{p.stamp ?? ''} · {fmtGrams(p.grossWtUg, 5)} · {fmtFineGrams(p.fineWtUg)} g fine</span>
            <button className="sec" style={{ padding: '6px 12px', fontSize: 13 }} disabled={reverse.loading} onClick={() => void onReverse(p)}>Untag</button>
          </span>
        </div>
      ))}
    </div>
  );
}
