// Pure tag-code generator for inventory tags. No DB, no Electron.

// acronym rule: runs of A-Z letters are the words. Several words -> their
// initials (max 4). One word -> its first 4 letters. No letters -> 'ITEM'.
const FALLBACK_ACRONYM = 'ITEM';

export function acronym(name: string): string {
  const words = name.match(/[A-Za-z]+/g) ?? [];
  if (words.length === 0) return FALLBACK_ACRONYM;
  if (words.length === 1) return words[0].slice(0, 4).toUpperCase();
  return words.slice(0, 4).map((w) => w[0]).join('').toUpperCase();
}

export function tagCode(name: string, stamp: string, seq: number): string {
  return `${acronym(name)}-${stamp.toUpperCase()}-${String(seq).padStart(4, '0')}`;
}
