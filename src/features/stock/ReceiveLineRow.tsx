/* One bill line of the Receive flow: design → stamp → gross/less → net→fine, labour, bhav. */

import { useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { errText } from '@/lib/useAsync';
import { fmtFineGrams, fmtGrams } from '@/lib/format';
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
const ndInput = { border: '1px solid var(--line)', borderRadius: 7, padding: '6px 8px', fontFamily: 'inherit' } as const;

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
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', padding: '6px 0' }}>
      <input placeholder="SKU" value={sku} onChange={(e) => setSku(e.target.value)} style={{ ...ndInput, width: 90 }} />
      <input placeholder="Design name" value={name} onChange={(e) => setName(e.target.value)} style={{ ...ndInput, width: 160 }} />
      <select value={category} style={ndInput}
        onChange={(e) => { const c = e.target.value as Item['category']; setCategory(c); setStamp(stampsFor(c)[0] ?? ''); }}>
        {(['gold', 'silver', 'stone', 'artificial'] as const).map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
      {isMetal(category) && (
        <select value={stamp} onChange={(e) => setStamp(e.target.value)} style={ndInput}>
          {stampsFor(category).map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      )}
      <button className="pull" style={{ margin: 0 }} disabled={busy || !sku.trim() || !name.trim()} onClick={() => void create()}>Create</button>
      <button className="icbtn" onClick={onCancel} aria-label="Cancel">×</button>
      {err && <span className="lines warn" style={{ width: '100%' }}>{err}</span>}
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
          <select aria-label="Design" value={line.item?.id ?? ''} onChange={(e) => pick(e.target.value)}>
            <option value="">Pick design…</option>
            {items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.sku})</option>)}
            <option value="new">+ New design…</option>
          </select>
        )}
      </td>
      <td>
        {metal ? (
          <select aria-label="Stamp" value={line.stamp} onChange={(e) => onChange({ stamp: e.target.value })} style={{ maxWidth: 80 }}>
            <option value="">—</option>
            {stampsFor(line.item!.category).map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        ) : <span style={{ color: 'var(--mut)' }}>—</span>}
      </td>
      <td><input aria-label="Gross grams" inputMode="decimal" placeholder="0.00000" value={line.gross} onChange={(e) => onChange({ gross: e.target.value })} /></td>
      <td><input aria-label="Less grams" inputMode="decimal" placeholder="0.00000" value={line.less} onChange={(e) => onChange({ less: e.target.value })} /></td>
      <td className="net">
        <b>{fmtGrams(Math.max(0, netUg))}</b>
        {metal && <small>= {fmtFineGrams(fine)} fine</small>}
      </td>
      <td><input aria-label="Labour and wastage rupees" inputMode="decimal" placeholder="0" value={line.making} onChange={(e) => onChange({ making: e.target.value })} /></td>
      <td className="bhav">
        {metal ? (
          <input aria-label="Bhav rupees per gram" inputMode="decimal" value={line.bhav ?? autoBhav}
            onChange={(e) => onChange({ bhav: e.target.value })} />
        ) : <span style={{ color: 'var(--mut)' }}>—</span>}
        {metal && !autoBhav && line.bhav === null && <small className="warn">no rate — enter bhav</small>}
      </td>
      <td><button className="icbtn" aria-label="Remove line" onClick={onRemove}>×</button></td>
    </tr>
  );
}
