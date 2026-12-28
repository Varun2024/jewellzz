import { z } from 'zod';

/** One piece of old gold / silver held in stock. fineUg is derived, never stored. */
export type OldMetalRow = {
  id: number; ts: number; saleId: number | null; billNo: string | null; partyName: string | null;
  category: 'gold' | 'silver'; stamp: string; purityBp: number; grossUg: number; fineUg: number;
  ratePaise: number; valuePaise: number; status: 'in_stock' | 'out' | 'cancelled';
  outTs: number | null; outNote: string;
};

export const OldMetalOutInput = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(500),
  note: z.string().trim().min(3).max(200), // where it went: refinery, melted, exchanged…
});
export type OldMetalOutInput = z.infer<typeof OldMetalOutInput>;
