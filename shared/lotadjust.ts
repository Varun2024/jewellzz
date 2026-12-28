import { z } from 'zod';

/** Accept what the scale says for an untagged lot. bookUg is what the screen showed, so a lot that
 *  moved in the meantime is refused instead of silently overwritten. */
export const LotCountInput = z.object({
  lotId: z.number().int().positive(),
  bookUg: z.number().int().min(0),
  weighedUg: z.number().int().min(0),
});
export type LotCountInput = z.infer<typeof LotCountInput>;

export const LotDamageInput = z.object({
  lotId: z.number().int().positive(),
  damagedUg: z.number().int().min(1),
  note: z.string().trim().max(200).default(''),
});
export type LotDamageInput = z.input<typeof LotDamageInput>;

export const LotRestoreInput = z.object({ id: z.number().int().positive() });
export type LotRestoreInput = z.infer<typeof LotRestoreInput>;

export const LotAdjustListInput = z.object({ kind: z.enum(['count_diff', 'damage']), openOnly: z.boolean().default(true) });

export type LotAdjustment = {
  id: number; ts: number; lotId: number; itemId: number; itemName: string; category: string; stamp: string | null;
  kind: 'count_diff' | 'damage'; deltaUg: number; note: string; actor: string | null;
  status: 'open' | 'restored'; restoredTs: number | null;
};
