import { z } from 'zod';
import { ChargeMode } from './enums';

export const KarigarInput = z.object({
  name: z.string().min(1).max(120),
  phone: z.string().max(20).optional().nullable(),
  address: z.string().max(500).default(''),
  defaultLabourMode: ChargeMode.default('per_gram'),
  defaultLabourValue: z.number().int().min(0).default(0),
  notes: z.string().default(''),
});
export type KarigarInput = z.infer<typeof KarigarInput>;

export const Karigar = z.object({
  id: z.number().int(),
  name: z.string(),
  phone: z.string().nullable(),
  address: z.string(),
  defaultLabourMode: ChargeMode,
  defaultLabourValue: z.number().int(),
  notes: z.string(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type Karigar = z.infer<typeof Karigar>;

// Metal issued to a karigar always comes out of stock: part of an untagged lot, or a whole piece of
// old gold / silver. The category and stamp are read from that source, never typed.
export const KarigarIssueLine = z.object({
  lotId: z.number().int().positive().optional(),
  oldMetalId: z.number().int().positive().optional(),
  weightUg: z.number().int().positive().optional(), // lot lines only; an old-metal piece goes whole
  note: z.string().max(200).default(''),
}).refine((l) => (l.lotId !== undefined) !== (l.oldMetalId !== undefined), { message: 'a line comes from a lot or from old metal' })
  .refine((l) => l.lotId === undefined || l.weightUg !== undefined, { message: 'enter the weight taken from the lot' });
export type KarigarIssueLine = z.input<typeof KarigarIssueLine>;

export const KarigarIssueInput = z.object({
  karigarId: z.number().int(),
  ts: z.number().int().optional(),
  purpose: z.string().max(200).default(''),
  notes: z.string().max(500).default(''),
  lines: z.array(KarigarIssueLine).min(1).max(50),
});
export type KarigarIssueInput = z.input<typeof KarigarIssueInput>;

// Finished work comes back as a new untagged lot of a design, ready for the Tag screen. wastageUg is
// the metal lost in the work: it settles the karigar's account but does not come back into stock.
export const KarigarReceiptLine = z.object({
  itemId: z.number().int().positive(),
  stamp: z.string().min(1).max(20),
  weightUg: z.number().int().min(0).default(0),
  wastageUg: z.number().int().min(0).default(0),
  note: z.string().max(200).default(''),
}).refine((l) => l.weightUg + l.wastageUg > 0, { message: 'enter the weight received or the wastage' });
export type KarigarReceiptLine = z.input<typeof KarigarReceiptLine>;

export const KarigarReceiptInput = z.object({
  karigarId: z.number().int(),
  relatedIssueId: z.number().int().optional().nullable(),
  ts: z.number().int().optional(),
  labourPaise: z.number().int().min(0).default(0),
  notes: z.string().max(500).default(''),
  lines: z.array(KarigarReceiptLine).min(1).max(50),
});
export type KarigarReceiptInput = z.input<typeof KarigarReceiptInput>;

export const KarigarPayInput = z.object({
  karigarId: z.number().int(),
  cashPaise: z.number().int().min(0).default(0),
  bankPaise: z.number().int().min(0).default(0),
  note: z.string().max(200).default(''),
}).refine((p) => p.cashPaise + p.bankPaise > 0, { message: 'enter cash, bank or both' });
export type KarigarPayInput = z.input<typeof KarigarPayInput>;

/** What a karigar holds and is owed. Positive metal = the karigar holds the shop's metal; negative cash = the shop owes labour. */
export type KarigarBalance = {
  id: number; name: string; phone: string | null;
  cashBalance: number; goldFineUg: number; silverFineUg: number;
  buckets: { category: string; stamp: string; grossUg: number; fineUg: number }[];
};
