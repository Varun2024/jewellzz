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

// Upfront deposit: the party hands over metal OR cash, and its value is credited
// to them, auto-converted into the other denomination at the live (editable) rate.
// Deposit metal → credits cash; deposit cash → credits metal. The credit reduces
// their dues or builds their advance by sign — no direction toggle needed.
export const DepositInput = z
  .object({
    partyId: z.number().int().positive(),
    category: z.enum(['gold', 'silver']),
    stamp: z.string().min(1).max(20),
    ratePaisePerG: z.number().int().positive(), // per gram of FINE metal; used verbatim
    metalGrossUg: z.number().int().min(1).optional(), // deposit metal → credits cash
    cashPaise: z.number().int().min(1).optional(),      // deposit cash  → credits metal
  })
  .refine((p) => (p.metalGrossUg === undefined) !== (p.cashPaise === undefined), {
    message: 'a deposit is exactly one of metal or cash',
  });
export type DepositInput = z.infer<typeof DepositInput>;

export const PaymentInput = z
  .object({
    partyId: z.number().int().positive(),
    // 'out' = the shop pays the party (default); 'in' = the party pays the shop.
    direction: z.enum(['out', 'in']).optional(),
    // Direction of the metal leg when it differs from the cash leg (e.g. they pay cash, we give metal).
    metalDirection: z.enum(['out', 'in']).optional(),
    cashPaise: z.number().int().min(0).default(0),
    // bank / UPI money, moving the same way as the cash leg
    bankPaise: z.number().int().min(0).optional(),
    metal: z
      .object({
        category: z.enum(['gold', 'silver']),
        stamp: z.string().min(1).max(20),
        grossUg: z.number().int().min(1),
      })
      .optional(),
  })
  .refine((p) => p.cashPaise > 0 || (p.bankPaise ?? 0) > 0 || p.metal !== undefined, { message: 'payment needs cash, bank or metal' });
export type PaymentInput = z.infer<typeof PaymentInput>;
