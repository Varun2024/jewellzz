import { z } from 'zod';
import { DocType } from './enums';

// All weights are integer µg, all money integer paise.
export const ReceiveLine = z.object({
  itemId: z.number().int(),
  stamp: z.string().max(20).nullable(),
  receivedWtUg: z.number().int().min(1),
  panniWtUg: z.number().int().min(0).default(0),
  purchaseDate: z.number().int(),
  purchaseBhavPaise: z.number().int().min(0).default(0),
  makingPaise: z.number().int().min(0).default(0), // labour / making, owed as cash
  // Wastage in basis points, owed as METAL: fine owed = net × (purity + wastage). Metal lines only.
  wastageBp: z.number().int().min(0).max(10000).optional(), // absent = 0
});

export const MetalGiven = z.object({
  category: z.enum(['gold', 'silver']),
  stamp: z.string().min(1).max(20),
  grossUg: z.number().int().min(1),
});

export const ReceiveInput = z.object({
  partyId: z.number().int(),
  billNo: z.string().min(1).max(40),
  docType: DocType.default('challan'),
  billDate: z.number().int(),
  lines: z.array(ReceiveLine).min(1),
  settlement: z.object({
    metalGiven: z.array(MetalGiven).default([]),
    cashPaidPaise: z.number().int().min(0).default(0),
    method: z.enum(['metal', 'cash', 'bank', 'owing']),
    includeMetal: z.boolean().default(true),
  }),
});
export type ReceiveInput = z.infer<typeof ReceiveInput>;
