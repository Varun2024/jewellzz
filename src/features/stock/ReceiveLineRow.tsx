/* One bill line of the Receive flow: design → stamp → gross/less → net→fine, labour, bhav. */

import { useState, Fragment, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { fmtFineGrams, fmtGrams, fmtPaise, rupeesToPaise } from '@/lib/format';
import { Picker } from '@/components/ui';
import { DesignModal } from '../masters/DesignModal';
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
  /** Stones bought with the line (owed as cash); null = none. `ct` is the quantity in the chosen unit, as typed. */
  stone: StoneDraft | null;
}

export type StoneUnit = 'ct' | 'g' | 'pcs';
export interface StoneDraft { unit: StoneUnit; ct: string; rate: string; shape: string; colour: string; clarity: string }
export const EMPTY_STONE: StoneDraft = { unit: 'ct', ct: '', rate: '', shape: '', colour: '', clarity: '' };
const STONE_UNIT_LABEL: Record<StoneUnit, string> = { ct: 'carats', g: 'grams', pcs: 'pieces' };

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
const UG_PER_CT = 200_000;
/** Stone weight (µg) and value (paise) of a line; zeros when it carries none or the entry is not a number. */
export function stoneOf(line: LineDraft): { wtUg: number; paise: number; pcs: number } {
  if (!line.stone) return { wtUg: 0, paise: 0, pcs: 0 };
  const qty = posNum(line.stone.ct);
  // stones counted by the piece carry no weight
  const wtUg = line.stone.unit === 'ct' ? Math.round(qty * UG_PER_CT) : line.stone.unit === 'g' ? Math.round(qty * 1_000_000) : 0;
  return { wtUg, paise: rupeesToPaise(qty * posNum(line.stone.rate)), pcs: line.stone.unit === 'pcs' ? Math.round(qty) : 0 };
}
/** Typed wastage percent → basis points (0 when blank or invalid). */
export const wastageBpOf = (s: string): number => {
  const n = Number(s);
  return s.trim() !== '' && Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : 0;
};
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

export function ReceiveLineRow({ line, items, autoBhav, netUg, onChange, onRemove, onItemCreated, isLast, onEnterAddLine }: Props) {
  // null = closed; a string = the popup is open, seeded with what was typed in the search list
  const [creating, setCreating] = useState<string | null>(null);
  const metal = isMetal(line.item?.category);
  const wastageBp = metal ? wastageBpOf(line.wastage) : 0;
  const fine = line.item && metal && line.stamp ? fineWithWastageUg(netUg, line.item.category, line.stamp, wastageBp) : 0;

  // The design's own purchase wastage (stored in basis points when its mode is %) prefills the line.
  const itemWastage = (it: Item | null) =>
    it && isMetal(it.category) && it.wastageMode === 'pct' && it.wastagePurchaseValue > 0 ? String(it.wastagePurchaseValue / 100) : '';

  function pick(id: number | null) {
    const it = items.find((i) => i.id === id) ?? null;
    onChange({
      item: it, stamp: it && isMetal(it.category) ? it.stamp ?? '' : '', bhav: null, wastage: itemWastage(it),
      // the design's own purchase labour (stored ×100) and its formula prefill the line
      ...(it ? { labourMode: it.labourMode, making: it.labourPurchaseValue > 0 ? String(it.labourPurchaseValue / 100) : '' } : {}),
    });
  }

  // Enter adds a new line only from the LAST input of the LAST row, so Enter elsewhere
  // (picking a design, moving through the weights) never spawns an empty line.
  function onKey(e: ReactKeyboardEvent<HTMLTableRowElement>) {
    if (e.key !== 'Enter' || !isLast || !onEnterAddLine) return;
    const inputs = document.querySelectorAll<HTMLInputElement>(`tr[data-line="${line.key}"] input:not([disabled])`);
    if (inputs.length === 0 || e.target !== inputs[inputs.length - 1]) return;
    e.preventDefault();
    onEnterAddLine();
  }

  const stone = stoneOf(line);

  return (
    <Fragment>
    <tr onKeyDown={onKey} data-line={line.key}>
      <td>
        <Picker ariaLabel="Design" placeholder="Pick design…" thumbs
          options={items.map((i) => ({ id: i.id, label: i.name, sub: `${i.sku} · ${i.category}${i.stamp ? ` ${i.stamp}` : ''}`, thumb: i.primaryPhoto, category: i.category }))}
          value={line.item?.id ?? null} onChange={pick}
          onCreate={(typed) => setCreating(typed)} createLabel="New design" />
        {creating !== null && (
          <DesignModal initialName={creating} onClose={() => setCreating(null)}
            onCreated={(it) => { setCreating(null); onItemCreated(it); onChange({ item: it, stamp: it.stamp ?? '', bhav: null }); }} />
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
      <td style={{ whiteSpace: 'nowrap' }}>
        <button className="pull" style={{ margin: 0 }} aria-pressed={!!line.stone}
          onClick={() => onChange({ stone: line.stone ? null : { ...EMPTY_STONE } })}>{line.stone ? '− stone' : '＋ stone'}</button>
        <button className="icbtn" aria-label="Remove line" onClick={onRemove}>×</button>
      </td>
    </tr>
    {line.stone && (
      <tr onKeyDown={onKey} data-line={line.key}>
        <td colSpan={9}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12, color: 'var(--mut)' }}>
            stones on this line
            <select aria-label="Stone unit" value={line.stone.unit} onChange={(e) => onChange({ stone: { ...line.stone!, unit: e.target.value as StoneUnit } })}>
              <option value="ct">by carat</option><option value="g">by gram</option><option value="pcs">by piece</option>
            </select>
            <input aria-label={`Stone ${STONE_UNIT_LABEL[line.stone.unit]}`} inputMode="decimal" placeholder={STONE_UNIT_LABEL[line.stone.unit]} value={line.stone.ct} style={{ width: 90 }}
              onChange={(e) => onChange({ stone: { ...line.stone!, ct: e.target.value } })} />
            <input aria-label={`Stone rate rupees per ${line.stone.unit}`} inputMode="decimal" placeholder={`₹ / ${line.stone.unit === 'pcs' ? 'pc' : line.stone.unit}`} value={line.stone.rate} style={{ width: 110 }}
              onChange={(e) => onChange({ stone: { ...line.stone!, rate: e.target.value } })} />
            <input aria-label="Stone shape" placeholder="shape" value={line.stone.shape} maxLength={40} style={{ width: 90 }}
              onChange={(e) => onChange({ stone: { ...line.stone!, shape: e.target.value } })} />
            <input aria-label="Stone colour" placeholder="colour" value={line.stone.colour} maxLength={40} style={{ width: 80 }}
              onChange={(e) => onChange({ stone: { ...line.stone!, colour: e.target.value } })} />
            <input aria-label="Stone clarity" placeholder="clarity" value={line.stone.clarity} maxLength={40} style={{ width: 80 }}
              onChange={(e) => onChange({ stone: { ...line.stone!, clarity: e.target.value } })} />
            <span>= <b>{fmtPaise(stone.paise)}</b> owed as cash</span>
          </div>
        </td>
      </tr>
    )}
    </Fragment>
  );
}
