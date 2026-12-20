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
  // Stones bought with the line: weight in µg (1 ct = 200,000) and their value, owed as cash.
  stoneWtUg: z.number().int().min(0).optional(),
  stonePaise: z.number().int().min(0).optional(),
  // how the stones were counted, and what they are — same description fields as a tagged piece
  stoneUnit: z.enum(['ct', 'g', 'pcs']).optional(),   // absent = carats
  stonePcs: z.number().int().min(0).optional(),        // piece count when counted by piece
  stoneShape: z.string().max(40).optional(),
  stoneColour: z.string().max(40).optional(),
  stoneClarity: z.string().max(40).optional(),
});

export const MetalGiven = z.object({
  category: z.enum(['gold', 'silver']),
  stamp: z.string().min(1).max(20),
  grossUg: z.number().int().min(1),
});

export const ReceiveInput = z.object({
  partyId: z.number().int(),
  // Blank = the shop's own running number (RCV-0001, …) is issued when the bill posts.
  billNo: z.string().max(40).default(''),
  docType: DocType.default('challan'),
  billDate: z.number().int(),
  // GST bills only: the taxable value and rate printed on the supplier's bill. Tax is owed as cash.
  gst: z.object({ taxablePaise: z.number().int().min(0), gstBp: z.number().int().min(0).max(2800) }).optional(),
  // Set when this bill is the corrected re-entry of a cancelled one.
  replacesBillId: z.number().int().positive().optional(),
  lines: z.array(ReceiveLine).min(1),
  settlement: z.object({
    metalGiven: z.array(MetalGiven).default([]),
    cashPaidPaise: z.number().int().min(0).default(0),
    // paid through the bank / UPI in the same settlement, alongside any cash
    bankPaidPaise: z.number().int().min(0).optional(),
    method: z.enum(['metal', 'cash', 'bank', 'owing']),
    includeMetal: z.boolean().default(true),
  }),
});
export type ReceiveInput = z.infer<typeof ReceiveInput>;

// ── fixing a received bill ──────────────────────────────────────────────
export const ReceiveCancelInput = z.object({ id: z.number().int().positive(), reason: z.string().trim().min(3).max(200) });
export type ReceiveCancelInput = z.infer<typeof ReceiveCancelInput>;

export const ReceiveReturnInput = z.object({
  billId: z.number().int().positive(),
  lines: z.array(z.object({ lotId: z.number().int().positive(), returnUg: z.number().int().min(1) })).min(1),
  // labour / stones / GST the shop no longer owes because the goods went back
  cashPaise: z.number().int().min(0),
  note: z.string().trim().max(200),
});
export type ReceiveReturnInput = z.infer<typeof ReceiveReturnInput>;

/** Turn a challan into a GST bill after the fact. */
export const ReceiveAddGstInput = z.object({
  billId: z.number().int().positive(),
  taxablePaise: z.number().int().min(1),
  gstBp: z.number().int().min(1).max(2800),
});
export type ReceiveAddGstInput = z.infer<typeof ReceiveAddGstInput>;

export type ReceiveBillRow = {
  id: number; billNo: string; billDate: number; partyId: number; partyName: string; docType: 'gst' | 'challan';
  taxablePaise: number; gstPaise: number; receivedUg: number; remainingUg: number; returnedUg: number; lots: number;
  cancelledAt: number | null; cancelReason: string | null; replacesBillNo: string | null; replacedByBillNo: string | null;
};
export type ReceiveBillLot = {
  id: number; itemId: number; itemName: string; category: string; stamp: string | null;
  receivedWtUg: number; remainingWtUg: number; panniWtUg: number; purchaseBhavPaise: number; makingPaise: number; wastageBp: number;
  stoneWtUg: number; stonePaise: number; stoneUnit: 'ct' | 'g' | 'pcs'; stonePcs: number;
  stoneShape: string | null; stoneColour: string | null; stoneClarity: string | null;
};
export type ReceiveBillDetail = { bill: ReceiveBillRow; lots: ReceiveBillLot[]; hasMetal: boolean; partyGstin: string | null };

/** Split an amount that already includes GST into its taxable part (paise). */
export const taxableFromInclusive = (amountPaise: number, gstBp: number): number => Math.round((amountPaise * 10_000) / (10_000 + gstBp));
