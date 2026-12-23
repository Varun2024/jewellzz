/* One bill line of the Receive flow: design → stamp → gross/less → net→fine, labour, bhav. */

import { useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { errText } from '@/lib/useAsync';
import { fmtFineGrams, fmtGrams, fmtPaise } from '@/lib/format';
import { fineWithWastageUg, stampsFor } from '@shared/purity';
import type { Item } from '@shared/ipc';
import { labourPaise, type LabourMode } from '@shared/labour';
export type { LabourMode };

export interface LineDraft {
  key: number;
  item: Item | null;
  stamp: string;
  gross: string;   // grams, as typed
  less: string;    // grams, as typed
  wastage: string; // percent, as typed — owed as METAL (added to purity), not cash
  making: string;  // labour RATE as typed: ₹/g, ₹/pc or % of metal value, per labourMode (owed as cash)
  labourMode: LabourMode;
  pcs: string;     // piece count, only used by the ₹/pc formula
  bhav: string | null; // rupees/g override; null = use the live rate
}

export const isMetal = (c: string | undefined) => c === 'gold' || c === 'silver';
const posNum = (s: string): number => { const n = Number(s); return s.trim() !== '' && Number.isFinite(n) && n > 0 ? n : 0; };

/** Labour owed on a line, in paise — the formula lives in shared/labour.ts. */
export function labourPaiseOf(line: LineDraft, netUg: number, bhavRupees: string): number {
  const metal = !!line.item && isMetal(line.item.category) && !!line.stamp;
  return labourPaise({
    mode: line.labourMode, rate: posNum(line.making), netUg, pcs: posNum(line.pcs),
    fineUg: metal ? fineWithWastageUg(netUg, line.item!.category, line.stamp, 0) : 0,
    bhavRupees: posNum(bhavRupees),
  });
}
/** Typed wastage percent → basis points (0 when blank or invalid). */
export const wastageBpOf = (s: string): number => {
  const n = Number(s);
  return s.trim() !== '' && Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : 0;
};
const ndInput = { border: '1px solid var(--line)', borderRadius: 7, padding: '6px 8px', fontFamily: 'inherit' } as const;

interface Props {
  line: LineDraft;
  items: Item[];
  autoBhav: string;
  netUg: number;
  onChange: (patch: Partial<LineDraft>) => void;
  onRemove: () => void;
  onItemCreated: (it: Item) => void;
  /** True when this is the last row; Enter in a field then appends a fresh line. */
  isLast?: boolean;
  onEnterAddLine?: () => void;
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

export function ReceiveLineRow({ line, items, autoBhav, netUg, onChange, onRemove, onItemCreated, isLast, onEnterAddLine }: Props) {
  const [creating, setCreating] = useState(false);
  const metal = isMetal(line.item?.category);
  const wastageBp = metal ? wastageBpOf(line.wastage) : 0;
  const fine = line.item && metal && line.stamp ? fineWithWastageUg(netUg, line.item.category, line.stamp, wastageBp) : 0;

  // The design's own purchase wastage (stored in basis points when its mode is %) prefills the line.
  const itemWastage = (it: Item | null) =>
    it && isMetal(it.category) && it.wastageMode === 'pct' && it.wastagePurchaseValue > 0 ? String(it.wastagePurchaseValue / 100) : '';

  function pick(id: string) {
    if (id === 'new') { setCreating(true); return; }
    const it = items.find((i) => i.id === Number(id)) ?? null;
    onChange({
      item: it, stamp: it && isMetal(it.category) ? it.stamp ?? '' : '', bhav: null, wastage: itemWastage(it),
      // the design's own purchase labour (stored ×100) and its formula prefill the line
      ...(it ? { labourMode: it.labourMode, making: it.labourPurchaseValue > 0 ? String(it.labourPurchaseValue / 100) : '' } : {}),
    });
  }

  // Enter in any field of the last row appends a new line (skipped while the
  // inline "new design" editor is open, where Enter belongs to that form).
  function onKey(e: ReactKeyboardEvent<HTMLTableRowElement>) {
    if (e.key === 'Enter' && isLast && !creating && onEnterAddLine) {
      e.preventDefault();
      onEnterAddLine();
    }
  }

  return (
    <tr onKeyDown={onKey}>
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
        {metal && <small>= {fmtFineGrams(fine)} fine{wastageBp > 0 ? ' incl. wastage' : ''}</small>}
      </td>
      <td>
        {metal
          ? <input aria-label="Wastage percent" inputMode="decimal" placeholder="0" value={line.wastage} onChange={(e) => onChange({ wastage: e.target.value })} style={{ maxWidth: 64 }} />
          : <span style={{ color: 'var(--mut)' }}>—</span>}
      </td>
      <td className="net">
        <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
          <input aria-label="Labour rate" inputMode="decimal" placeholder="0" value={line.making} onChange={(e) => onChange({ making: e.target.value })} style={{ maxWidth: 70 }} />
          <select aria-label="Labour formula" value={line.labourMode} onChange={(e) => onChange({ labourMode: e.target.value as LabourMode })} style={{ maxWidth: 62 }}>
            <option value="per_gram">₹/g</option><option value="per_pcs">₹/pc</option><option value="pct">%</option>
          </select>
          {line.labourMode === 'per_pcs' && (
            <input aria-label="Pieces" inputMode="numeric" placeholder="pcs" value={line.pcs} onChange={(e) => onChange({ pcs: e.target.value })} style={{ maxWidth: 48 }} />
          )}
        </span>
        <small>= {fmtPaise(labourPaiseOf(line, netUg, line.bhav ?? autoBhav))}</small>
      </td>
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
