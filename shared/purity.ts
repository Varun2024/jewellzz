// Fine-metal purity factors in basis points (10000 = 100% pure).
// Unknown stamps and non-metal categories return 0: fine weight is then 0, never a guess.

const GOLD_BP: Record<string, number> = {
  '9k': 3750,
  '14k': 5830,
  '18k': 7500,
  '20k': 8330,
  '22k': 9166,
  '24k': 9999,
};

const SILVER_BP: Record<string, number> = {
  '50': 5000,
  '60': 6000,
  '70': 7000,
  '80': 8000,
  '92.5': 9250,
  '99.99': 9999,
  '925': 9250,
  '999': 9990,
};

export function purityFactorBp(category: string, stamp: string): number {
  const table = category === 'gold' ? GOLD_BP : category === 'silver' ? SILVER_BP : undefined;
  if (!table || !Object.prototype.hasOwnProperty.call(table, stamp)) return 0;
  return table[stamp];
}

export function fineWeightUg(netUg: number, category: string, stamp: string): number {
  return Math.round((netUg * purityFactorBp(category, stamp)) / 10000);
}

/**
 * Fine metal OWED on a receive: wastage is added to purity before the fine is taken,
 * fine = net × (purity + wastage). E.g. silver 925 + 10% wastage → net × 102.5%.
 * Unknown stamp → 0 (never a guess), same as fineWeightUg.
 */
export function fineWithWastageUg(netUg: number, category: string, stamp: string, wastageBp: number): number {
  const purity = purityFactorBp(category, stamp);
  if (purity === 0) return 0;
  return Math.round((netUg * (purity + wastageBp)) / 10000);
}

/**
 * The wastage part of that obligation expressed as GROSS µg of the same stamp, so it can sit in
 * party_ledger (which stores gross per stamp and derives fine): gross × purity ≈ net × wastage.
 */
export function wastageGrossUg(netUg: number, category: string, stamp: string, wastageBp: number): number {
  const purity = purityFactorBp(category, stamp);
  if (purity === 0 || wastageBp === 0) return 0;
  return Math.round((netUg * wastageBp) / purity);
}

/** Known stamps for a metal category, in table order (empty for stone/artificial). */
export function stampsFor(category: string): string[] {
  const table = category === 'gold' ? GOLD_BP : category === 'silver' ? SILVER_BP : undefined;
  return table ? Object.keys(table) : [];
}
