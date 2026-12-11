/* Reverse — untag a piece back into its source lot. All math lives in reverseConvert (electron/inventory.ts). */

import { useMemo, useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation } from '@/lib/useAsync';
import { fmtGrams, fmtFineGrams } from '@/lib/format';
import { Sheet, Row, Empty, Progress, InlineAlert } from '@/components/ui';
import type { Item } from '@shared/ipc';
import type { Piece } from '@shared/inventory';

const mono = { fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' } as const;
const mute = { color: 'var(--text-mute)', fontSize: 'var(--t-sm)' } as const;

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
    <Sheet title="Reverse — pieces back to bulk">
      <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'center', marginBottom: 'var(--s3)' }}>
        <select className="input" aria-label="Design" value={itemId ?? ''} style={{ minWidth: 240 }}
          onChange={(e) => { setItemId(e.target.value ? Number(e.target.value) : null); setDone(null); }}>
          <option value="">Pick a design…</option>
          {items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.sku})</option>)}
        </select>
        <span style={mute}>Only in-stock tagged pieces can be untagged.</span>
      </div>
      {pieces.loading && itemId && <Progress />}
      {pieces.error && <InlineAlert message={pieces.error} onDismiss={() => void pieces.reload()} />}
      {reverse.error && <InlineAlert message={reverse.error} onDismiss={reverse.clearError} />}
      {done && <div style={{ ...mute, marginBottom: 'var(--s2)' }}>{done}</div>}
      {itemId && !pieces.loading && tagged.length === 0 && <Empty title="No in-stock tagged pieces for this design." />}
      {tagged.map((p) => (
        <Row key={p.id}>
          <span style={{ ...mono, fontWeight: 600, flex: 1 }}>{p.tagCode}</span>
          <span style={{ ...mono, ...mute, marginRight: 'var(--s3)' }}>
            {p.kind === 'pair' ? 'pair · ' : ''}{p.stamp ?? ''} · {fmtGrams(p.grossWtUg, 5)} · {fmtFineGrams(p.fineWtUg)} g fine
          </span>
          <button className="btn" disabled={reverse.loading} onClick={() => void onReverse(p)}>Untag</button>
        </Row>
      ))}
    </Sheet>
  );
}
