/* One bill line of the Receive flow: design → stamp → gross/less → net→fine, labour, bhav. */

import { useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { errText } from '@/lib/useAsync';
import { fmtFineGrams, fmtGrams } from '@/lib/format';
import { InlineAlert } from '@/components/ui';
import { fineWeightUg, stampsFor } from '@shared/purity';
import type { Item } from '@shared/ipc';

export interface LineDraft {
  key: number;
  item: Item | null;
  stamp: string;
  gross: string;   // grams, as typed
  less: string;    // grams, as typed
  making: string;  // rupees, as typed (labour + wastage)
  bhav: string | null; // rupees/g override; null = use the live rate
}

export const isMetal = (c: string | undefined) => c === 'gold' || c === 'silver';
const mono = { fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' } as const;
const num = { ...mono, textAlign: 'right', width: 96 } as const;

interface Props {
  line: LineDraft;
  items: Item[];
  autoBhav: string;
  netUg: number;
  onChange: (patch: Partial<LineDraft>) => void;
  onRemove: () => void;
  onItemCreated: (it: Item) => void;
}

function NewDesign({ onCreated, onCancel }: { onCreated: (it: Item) => void; onCancel: () => void }) {
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState<Item['category']>('gold');
  const [stamp, setStamp] = useState('22k');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function create() {
    setBusy(true); setErr(null);
    try {
      const it = await invoke<Item>(CH.itemsCreate, {
        sku: sku.trim(), name: name.trim(), category, unit: 'gms',
        stamp: isMetal(category) ? stamp : null,
        labourMode: 'per_gram', wastageMode: 'pct',
      });
      onCreated(it);
    } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  }

  return (
    <div style={{ display: 'flex', gap: 'var(--s2)', flexWrap: 'wrap', alignItems: 'center', padding: 'var(--s2) 0' }}>
      <input className="input" placeholder="SKU" value={sku} onChange={(e) => setSku(e.target.value)} style={{ width: 110 }} />
      <input className="input" placeholder="Design name" value={name} onChange={(e) => setName(e.target.value)} style={{ width: 180 }} />
      <select className="input" value={category} style={{ width: 'auto' }}
        onChange={(e) => { const c = e.target.value as Item['category']; setCategory(c); setStamp(stampsFor(c)[0] ?? ''); }}>
        {(['gold', 'silver', 'stone', 'artificial'] as const).map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
      {isMetal(category) && (
        <select className="input" value={stamp} onChange={(e) => setStamp(e.target.value)} style={{ width: 'auto' }}>
          {stampsFor(category).map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      )}
      <button className="btn" disabled={busy || !sku.trim() || !name.trim()} onClick={() => void create()}>Create</button>
      <button className="btn" onClick={onCancel}>Cancel</button>
      {err && <InlineAlert message={err} onDismiss={() => setErr(null)} />}
    </div>
  );
}

export function ReceiveLineRow({ line, items, autoBhav, netUg, onChange, onRemove, onItemCreated }: Props) {
  const [creating, setCreating] = useState(false);
  const metal = isMetal(line.item?.category);
  const fine = line.item && metal && line.stamp ? fineWeightUg(netUg, line.item.category, line.stamp) : 0;

  function pick(id: string) {
    if (id === 'new') { setCreating(true); return; }
    const it = items.find((i) => i.id === Number(id)) ?? null;
    onChange({ item: it, stamp: it && isMetal(it.category) ? it.stamp ?? '' : '', bhav: null });
  }

  return (
    <tr>
      <td>
        {creating ? (
          <NewDesign onCancel={() => setCreating(false)}
            onCreated={(it) => { setCreating(false); onItemCreated(it); onChange({ item: it, stamp: it.stamp ?? '', bhav: null }); }} />
        ) : (
          <select className="input" aria-label="Design" value={line.item?.id ?? ''} onChange={(e) => pick(e.target.value)}>
            <option value="">Pick design…</option>
            {items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.sku})</option>)}
            <option value="new">+ New design…</option>
          </select>
        )}
      </td>
      <td>
        {metal ? (
          <select className="input" aria-label="Stamp" value={line.stamp} onChange={(e) => onChange({ stamp: e.target.value })} style={{ width: 80 }}>
            <option value="">—</option>
            {stampsFor(line.item!.category).map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        ) : <span style={{ color: 'var(--text-mute)' }}>—</span>}
      </td>
      <td><input className="input" aria-label="Gross grams" inputMode="decimal" placeholder="0.00000" value={line.gross} onChange={(e) => onChange({ gross: e.target.value })} style={num} /></td>
      <td><input className="input" aria-label="Less grams" inputMode="decimal" placeholder="0.00000" value={line.less} onChange={(e) => onChange({ less: e.target.value })} style={num} /></td>
      <td style={{ ...mono, textAlign: 'right' }}>
        <b>{fmtGrams(Math.max(0, netUg))}</b>
        {metal && <small style={{ display: 'block', color: 'var(--accent)' }}>= {fmtFineGrams(fine)} fine</small>}
      </td>
      <td><input className="input" aria-label="Labour and wastage rupees" inputMode="decimal" placeholder="0" value={line.making} onChange={(e) => onChange({ making: e.target.value })} style={num} /></td>
      <td>
        {metal ? (
          <input className="input" aria-label="Bhav rupees per gram" inputMode="decimal" value={line.bhav ?? autoBhav}
            onChange={(e) => onChange({ bhav: e.target.value })}
            style={{ ...num, background: 'var(--surface)', borderStyle: 'dashed', borderColor: 'var(--accent)' }} />
        ) : <span style={{ color: 'var(--text-mute)' }}>—</span>}
        {metal && !autoBhav && line.bhav === null && (
          <small style={{ display: 'block', color: 'var(--neg)' }}>no rate set — enter bhav</small>
        )}
      </td>
      <td><button className="btn" aria-label="Remove line" onClick={onRemove}>×</button></td>
    </tr>
  );
}
