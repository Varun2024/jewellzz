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

/** Known stamps for a metal category, in table order (empty for stone/artificial). */
export function stampsFor(category: string): string[] {
  const table = category === 'gold' ? GOLD_BP : category === 'silver' ? SILVER_BP : undefined;
  return table ? Object.keys(table) : [];
}
