// Pure tag-code generator for inventory tags. No DB, no Electron.

// The tag starts with the design's own SKU (letters and digits only, uppercased), so the code on
// the tag is the code the shop already uses for the design. A SKU with nothing usable -> 'ITEM'.
const FALLBACK_PREFIX = 'ITEM';

export function skuPrefix(sku: string): string {
  return sku.replace(/[^A-Za-z0-9]/g, '').toUpperCase() || FALLBACK_PREFIX;
}

export function tagCode(sku: string, stamp: string, seq: number): string {
  return `${skuPrefix(sku)}-${stamp.toUpperCase()}-${String(seq).padStart(4, '0')}`;
}
