// Money is stored as paise (integer). Weight as micrograms. Display helpers below.

import { UG_PER_GRAM, UG_PER_CARAT } from '@shared/weight';
export { gramsToUg, caratToUg } from '@shared/weight';

// Amounts show as whole rupees (paise are still stored and summed exactly underneath).
// Five decimals are for metal weights only.
const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

export function fmtPaise(paise: number): string {
  return `₹${inr.format(paise / 100)}`;
}

export function fmtGrams(ug: number, dp = 3): string {
  return `${(ug / UG_PER_GRAM).toFixed(dp)} g`;
}

export function fmtCarat(ug: number, dp = 3): string {
  return `${(ug / UG_PER_CARAT).toFixed(dp)} ct`;
}

export function rupeesToPaise(r: number): number {
  return Math.round(r * 100);
}

/** Fine-metal grams, 5 decimals (e.g. 29_697_840 µg → "29.69784"). */
export function fmtFineGrams(ug: number): string {
  return (ug / UG_PER_GRAM).toFixed(5);
}
