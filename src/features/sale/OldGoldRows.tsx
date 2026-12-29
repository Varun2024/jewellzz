/* Old gold on a bill — any number of pieces, each with the purity it was tested at.
 * Value = weight × purity × fine rate. The figures here are a preview; postSale recomputes them. */

import { purityFactorBp, stampsFor } from '@shared/purity';
import { oldGoldValuePaise } from '@shared/sale';
import { gramsToUg } from '@shared/weight';
import { rupeesToPaise } from '@/lib/format';
import { Button, Rupee } from '@/components/ui';
import type { RateMap } from './useSaleDraft';

export interface OldGoldDraft {
  key: string;
  category: 'gold' | 'silver';
  stamp: string;    // '' = a tested purity that is not one of the stamps
  purity: number;   // percent, e.g. 87.5
  weight: number;   // grams as weighed
  rate: number;     // ₹ per gram of fine metal
}

/** ₹/g of fine metal from the rates set in Settings: the 24k / 999 rate, else worked back from any stamp. */
export function fineRate(category: 'gold' | 'silver', rates: RateMap): number {
  const pure = rates[`${category}|${category === 'gold' ? '24k' : '999'}`];
  if (pure) return pure;
  for (const st of stampsFor(category)) {
    const r = rates[`${category}|${st}`]; const bp = purityFactorBp(category, st);
    if (r && bp) return Math.round((r * 10_000 * 100) / bp) / 100;
  }
  return 0;
}

export const oldGoldBp = (o: OldGoldDraft): number => Math.round(o.purity * 100);
export const oldGoldValue = (o: OldGoldDraft): number =>
  oldGoldValuePaise(gramsToUg(o.weight), rupeesToPaise(o.rate), oldGoldBp(o));
/** Label stored with the piece: the stamp, or the tested percentage. */
export const oldGoldLabel = (o: OldGoldDraft): string => o.stamp || `${o.purity}%`;

export function newOldGold(rates: RateMap, category: 'gold' | 'silver' = 'gold'): OldGoldDraft {
  const stamp = stampsFor(category).find((s) => s === '22k' || s === '925') ?? stampsFor(category)[0] ?? '';
  return {
    key: `og-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    category, stamp, purity: stamp ? purityFactorBp(category, stamp) / 100 : 0, weight: 0, rate: fineRate(category, rates),
  };
}

const num = (s: string): number => Number(s) || 0;

export function OldGoldRows({ rows, rates, onChange }: { rows: OldGoldDraft[]; rates: RateMap; onChange: (rows: OldGoldDraft[]) => void }) {
  const upd = (key: string, patch: Partial<OldGoldDraft>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {rows.length > 0 && (
        <div className="og-grid">
          <span className="og-cap">metal</span><span className="og-cap">stamp</span><span className="og-cap">purity&nbsp;%</span>
          <span className="og-cap">weight&nbsp;·&nbsp;g</span><span className="og-cap">₹/g&nbsp;fine</span><span className="og-cap">value</span>
        </div>
      )}
      {rows.map((o, i) => (
        <div key={o.key} className="og-grid sale-oldgold">
          <select className="input" aria-label={`Old metal ${i + 1}`} value={o.category}
            onChange={(e) => onChange(rows.map((r) => (r.key === o.key ? { ...newOldGold(rates, e.target.value as 'gold' | 'silver'), key: o.key, weight: o.weight } : r)))}>
            <option value="gold">gold</option><option value="silver">silver</option>
          </select>
          <select className="input" aria-label={`Old metal ${i + 1} stamp`} value={o.stamp}
            onChange={(e) => upd(o.key, e.target.value ? { stamp: e.target.value, purity: purityFactorBp(o.category, e.target.value) / 100 } : { stamp: '' })}>
            {stampsFor(o.category).map((st) => <option key={st} value={st}>{st}</option>)}
            <option value="">tested</option>
          </select>
          {/* typing a purity makes it a tested piece; picking a stamp fills the purity back in */}
          <input className="input input--num" aria-label={`Old metal ${i + 1} purity percent`} type="number" step="0.01" min="0" max="100" value={o.purity}
            onChange={(e) => upd(o.key, { purity: Math.min(100, Math.max(0, num(e.target.value))), stamp: '' })} />
          <input className="input input--num" aria-label={`Old metal ${i + 1} weight grams`} type="number" step="0.001" min="0" value={o.weight}
            onChange={(e) => upd(o.key, { weight: Math.max(0, num(e.target.value)) })} />
          <input className="input input--num" aria-label={`Old metal ${i + 1} rate per gram fine`} type="number" step="0.01" min="0" value={o.rate}
            onChange={(e) => upd(o.key, { rate: Math.max(0, num(e.target.value)) })} />
          <span className="og-val">
            <Rupee paise={oldGoldValue(o)} />
            <button type="button" className="og-x" aria-label={`Remove old metal ${i + 1}`} onClick={() => onChange(rows.filter((r) => r.key !== o.key))}>×</button>
          </span>
        </div>
      ))}
      <div><Button variant="link" onClick={() => onChange([...rows, newOldGold(rates)])}>＋ add old gold / silver</Button></div>
    </div>
  );
}
