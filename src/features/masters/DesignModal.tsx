/* New design — a popup, so a design can be added from wherever one is being picked
 * (receive, tag, sale) without leaving the bill. The full master stays on the Designs screen. */

import { useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useMutation } from '@/lib/useAsync';
import { stampsFor } from '@shared/purity';
import type { Item } from '@shared/ipc';
import { Modal, Field, Button, InlineAlert } from '@/components/ui';

const CATEGORIES = ['gold', 'silver', 'stone', 'artificial'] as const;
const isMetal = (c: string) => c === 'gold' || c === 'silver';
const DEFAULT_UNIT: Record<string, Item['unit']> = { gold: 'gms', silver: 'gms', stone: 'carat', artificial: 'pcs' };
const DEFAULT_HSN: Record<string, string> = { gold: '7113', silver: '7113', stone: '7102', artificial: '7117' };

export function DesignModal({ initialName = '', onCreated, onClose }: {
  initialName?: string; onCreated: (it: Item) => void; onClose: () => void;
}) {
  const [sku, setSku] = useState('');
  const [name, setName] = useState(initialName);
  const [category, setCategory] = useState<Item['category']>('gold');
  const [stamp, setStamp] = useState(() => (stampsFor('gold').includes('22k') ? '22k' : stampsFor('gold')[0] ?? ''));
  const [unit, setUnit] = useState<Item['unit']>('gms');
  const [hsn, setHsn] = useState(DEFAULT_HSN.gold);
  const [gst, setGst] = useState('3');
  const save = useMutation<unknown, Item>((p) => invoke(CH.itemsCreate, p));

  const gstBp = Math.round(Number(gst) * 100);
  const valid = !!sku.trim() && !!name.trim() && (!isMetal(category) || !!stamp) && Number.isFinite(gstBp) && gstBp >= 0 && gstBp <= 10000;

  function pickCategory(c: Item['category']) {
    setCategory(c); setStamp(stampsFor(c)[0] ?? ''); setUnit(DEFAULT_UNIT[c]); setHsn(DEFAULT_HSN[c]);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault(); e.stopPropagation();
    if (!valid) return;
    try {
      onCreated(await save.run({
        sku: sku.trim(), name: name.trim(), category, unit,
        stamp: isMetal(category) ? stamp : null, hsn: hsn.trim(), gstBp,
        labourMode: 'per_gram', wastageMode: 'pct',
      }));
    } catch { /* surfaced via save.error */ }
  }

  return (
    <Modal title="New design" onClose={onClose}>
      <form onSubmit={submit} style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 'var(--s3)' }}>
        <div style={{ gridColumn: 'span 2' }}>
          <Field label="SKU" required autoFocus maxLength={40} value={sku} onChange={(e) => setSku(e.target.value)}
            hint="tag codes start with this" />
        </div>
        <div style={{ gridColumn: 'span 4' }}>
          <Field label="Design name" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field" style={{ gridColumn: 'span 2' }}>
          <label className="field__label" htmlFor="dm-cat">Category</label>
          <select id="dm-cat" className="input" value={category} onChange={(e) => pickCategory(e.target.value as Item['category'])}>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div className="field" style={{ gridColumn: 'span 2' }}>
          <label className="field__label" htmlFor="dm-stamp">Stamp</label>
          <select id="dm-stamp" className="input" value={stamp} disabled={!isMetal(category)} onChange={(e) => setStamp(e.target.value)}>
            {!isMetal(category) && <option value="">n/a</option>}
            {stampsFor(category).map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <div className="field" style={{ gridColumn: 'span 2' }}>
          <label className="field__label" htmlFor="dm-unit">Unit</label>
          <select id="dm-unit" className="input" value={unit} onChange={(e) => setUnit(e.target.value as Item['unit'])}>
            <option value="gms">gms</option><option value="carat">carat</option><option value="pcs">pcs</option>
          </select>
        </div>
        <div style={{ gridColumn: 'span 3' }}>
          <Field label="HSN" maxLength={10} value={hsn} onChange={(e) => setHsn(e.target.value)} />
        </div>
        <div style={{ gridColumn: 'span 3' }}>
          <Field label="GST %" numeric inputMode="decimal" value={gst} onChange={(e) => setGst(e.target.value)} />
        </div>
        {save.error && <div style={{ gridColumn: 'span 6' }}><InlineAlert message={save.error} onDismiss={save.clearError} /></div>}
        <div style={{ gridColumn: 'span 6', display: 'flex', gap: 'var(--s2)', alignItems: 'center' }}>
          <Button variant="primary" type="submit" disabled={!valid || save.loading}>{save.loading ? 'Adding…' : 'Add design'}</Button>
          <Button onClick={onClose}>Cancel</Button>
          <span style={{ marginLeft: 'auto', fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>
            Labour, wastage and photos are set on the Designs and Catalogue screens.
          </span>
        </div>
      </form>
    </Modal>
  );
}
