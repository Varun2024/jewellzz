import { z } from 'zod';

export type PartyPots = {
  goldFineUg: number;
  silverFineUg: number;
  cashPaise: number;
  byStamp: { category: 'gold' | 'silver'; stamp: string; grossUg: number; fineUg: number }[];
};

export const ConversionInput = z.object({
  partyId: z.number().int().positive(),
  direction: z.enum(['metalToCash', 'cashToMetal']),
  category: z.enum(['gold', 'silver']),
  stamp: z.string().min(1).max(20),
  grossUg: z.number().int().min(1),
  ratePaisePerG: z.number().int().positive(), // per gram of FINE metal; caller's value, used verbatim
});
export type ConversionInput = z.infer<typeof ConversionInput>;

export const PaymentInput = z
  .object({
    partyId: z.number().int().positive(),
    cashPaise: z.number().int().min(0).default(0),
    metal: z
      .object({
        category: z.enum(['gold', 'silver']),
        stamp: z.string().min(1).max(20),
        grossUg: z.number().int().min(1),
      })
      .optional(),
  })
  .refine((p) => p.cashPaise > 0 || p.metal !== undefined, { message: 'payment needs cash or metal' });
export type PaymentInput = z.infer<typeof PaymentInput>;
