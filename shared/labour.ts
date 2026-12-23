// Labour owed on a receive line, in integer paise, by formula. Labour is always CASH;
// wastage is metal and never feeds into it.
//   per_gram: ₹/g × net grams
//   per_pcs:  ₹/pc × piece count
//   pct:      % of the metal value (plain fine × bhav)
export type LabourMode = 'per_gram' | 'per_pcs' | 'pct';

export function labourPaise(input: {
  mode: LabourMode;
  rate: number;        // ₹/g, ₹/pc or percent, as typed
  netUg: number;       // net weight of the line
  pcs: number;         // piece count (per_pcs only)
  fineUg: number;      // plain fine (no wastage) of the line (pct only)
  bhavRupees: number;  // ₹ per gram of fine (pct only)
}): number {
  const { mode, rate, netUg, pcs, fineUg, bhavRupees } = input;
  if (!(rate > 0) || !(netUg > 0)) return 0;
  if (mode === 'per_gram') return Math.round((rate * 100 * netUg) / 1_000_000);
  if (mode === 'per_pcs') return pcs > 0 ? Math.round(rate * 100 * pcs) : 0;
  if (!(fineUg > 0) || !(bhavRupees > 0)) return 0;
  const metalPaise = (fineUg * bhavRupees * 100) / 1_000_000;
  return Math.round((metalPaise * rate) / 100);
}
