import { z } from 'zod';
import { ItemCategory, ItemUnit, ChargeMode } from './enums';

export const SaleLineInput = z.object({
  itemId: z.number().int(),
  description: z.string().min(1).max(200),
  category: ItemCategory,
  unit: ItemUnit,
  stamp: z.string().nullable(),
  hsn: z.string().default(''),
  qty: z.number().int().default(0),
  weightUg: z.number().int().min(0).default(0),   // canonical µg
  ratePaise: z.number().int().min(0).default(0),  // per gram / per carat / per pcs
  makingMode: ChargeMode,
  makingValue: z.number().int().min(0).default(0),
  wastageMode: ChargeMode,
  wastageValue: z.number().int().min(0).default(0),
  gstBp: z.number().int().min(0).max(10000).default(300),
  // Value of a stone carried by the piece, added to the line's taxable amount (absent = none).
  stonePaise: z.number().int().min(0).optional(),
  // tagged-piece line (pieceId) | bulk line off a lot (lotId) | legacy untagged (neither). Never both.
  pieceId: z.number().int().positive().optional(),
  lotId: z.number().int().positive().optional(),
});
export type SaleLineInput = z.infer<typeof SaleLineInput>;

export const SalePaymentInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('cash'), amountPaise: z.number().int().min(0) }),
  z.object({ kind: z.literal('bank'), amountPaise: z.number().int().min(0), note: z.string().default('') }),
  z.object({
    kind: z.literal('old_gold'),
    metalCategory: z.enum(['gold', 'silver']),
    metalStamp: z.string().min(1),
    metalWeightUg: z.number().int().min(0),
    metalRatePaise: z.number().int().min(0), // per gram of FINE metal when metalPurityBp is given, else per gram as weighed
    // tested purity of this piece, basis points (8750 = 87.5%). Absent on older callers.
    metalPurityBp: z.number().int().min(1).max(10_000).optional(),
  }),
]);
export type SalePaymentInput = z.infer<typeof SalePaymentInput>;

/** Value of one old-gold entry: weight × purity × fine rate (or weight × rate when no purity is given). */
export function oldGoldValuePaise(weightUg: number, ratePaise: number, purityBp?: number): number {
  const ug = purityBp === undefined ? weightUg : Math.round((weightUg * purityBp) / 10_000);
  return Math.round((ug * ratePaise) / 1_000_000);
}

export const SaleInput = z.object({
  partyId: z.number().int(),
  ts: z.number().int().optional(),
  discountPaise: z.number().int().min(0).default(0),
  roundOffPaise: z.number().int().default(0),
  notes: z.string().default(''),
  // true = the rates typed on the lines already include GST; the tax is worked back out of them
  gstInclusive: z.boolean().optional(),
  // Set when this bill is the corrected re-issue of a cancelled one.
  replacesSaleId: z.number().int().positive().optional(),
  lines: z.array(SaleLineInput).min(1),
  payments: z.array(SalePaymentInput).default([]),
});
export type SaleInput = z.infer<typeof SaleInput>;

export const SalePosted = z.object({
  id: z.number().int(),
  billNo: z.string(),
  totalPaise: z.number().int(),
  balancePaise: z.number().int(),
});
export type SalePosted = z.infer<typeof SalePosted>;
