// Weight helpers. Canonical unit is the microgram (integer); 1 g = 1e6 µg, 1 carat = 0.2 g.
// Pure functions only.

export const UG_PER_GRAM = 1_000_000;
export const UG_PER_CARAT = 200_000;

export function ugPerUnit(unit: string): number {
  if (unit === 'gms') return UG_PER_GRAM;
  if (unit === 'carat') return UG_PER_CARAT;
  return 0;
}

export function gramsToUg(grams: number): number {
  return Math.round(grams * UG_PER_GRAM);
}

export function caratToUg(carats: number): number {
  return Math.round(carats * UG_PER_CARAT);
}

export function ugToGrams(ug: number): string {
  return (ug / UG_PER_GRAM).toFixed(5);
}
