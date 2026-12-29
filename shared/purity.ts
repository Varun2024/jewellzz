// Fine-metal purity factors in basis points (10000 = 100% pure).
// Unknown stamps and non-metal categories return 0: fine weight is then 0, never a guess.

export type PurityTable = { gold: Record<string, number>; silver: Record<string, number> };

export const DEFAULT_PURITY: PurityTable = {
  gold: { '9k': 3750, '14k': 5830, '18k': 7500, '20k': 8330, '22k': 9166, '24k': 9999 },
  silver: { '50': 5000, '60': 6000, '70': 7000, '80': 8000, '92.5': 9250, '99.99': 9999, '925': 9250, '999': 9990 },
};

// The shop's own stamp list (Settings → Stamps & purity). Each process loads it once at start
// and again after a save; until then the defaults above apply.
let table: PurityTable = DEFAULT_PURITY;

const cleanSide = (side: unknown): Record<string, number> => {
  const out: Record<string, number> = {};
  if (!side || typeof side !== 'object') return out;
  for (const [stamp, bp] of Object.entries(side as Record<string, unknown>)) {
    const key = stamp.trim();
    if (key && key.length <= 20 && Number.isInteger(bp) && (bp as number) > 0 && (bp as number) <= 10000) out[key] = bp as number;
  }
  return out;
};

/** Replace the active table. Anything malformed is dropped; an empty side falls back to its default. */
export function setPurityTable(next: unknown): PurityTable {
  const src = (next ?? {}) as { gold?: unknown; silver?: unknown };
  const gold = cleanSide(src.gold); const silver = cleanSide(src.silver);
  table = {
    gold: Object.keys(gold).length ? gold : DEFAULT_PURITY.gold,
    silver: Object.keys(silver).length ? silver : DEFAULT_PURITY.silver,
  };
  return table;
}
export const getPurityTable = (): PurityTable => table;

export function purityFactorBp(category: string, stamp: string): number {
  const side = category === 'gold' ? table.gold : category === 'silver' ? table.silver : undefined;
  if (!side || !Object.prototype.hasOwnProperty.call(side, stamp)) return 0;
  return side[stamp];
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
  const side = category === 'gold' ? table.gold : category === 'silver' ? table.silver : undefined;
  return side ? Object.keys(side) : [];
}
