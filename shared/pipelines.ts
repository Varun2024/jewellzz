import { z } from 'zod';
import { RepairStatus, OrderStatus } from './enums';

// ── Approval: tagged pieces sent out for a customer to see
export const ApprovalInput = z.object({
  partyId: z.number().int(),
  pieceIds: z.array(z.number().int().positive()).min(1).max(100),
  promisedReturnDate: z.string().max(20).default(''),
  notes: z.string().max(500).default(''),
});
export type ApprovalInput = z.input<typeof ApprovalInput>;

/** Pieces that came back. Pieces the customer keeps are billed on the Sale screen, which closes them here. */
export const ApprovalReturn = z.object({
  id: z.number().int(),
  pieceIds: z.array(z.number().int().positive()).min(1).max(100),
});
export type ApprovalReturn = z.infer<typeof ApprovalReturn>;

export type ApprovalPiece = { pieceId: number; tagCode: string; itemName: string; stamp: string | null; grossWtUg: number; state: 'out' | 'returned' | 'sold' };
export type ApprovalRow = {
  id: number; slipNo: string; ts: number; partyId: number; partyName: string; promisedReturnDate: string;
  status: 'open' | 'sold' | 'returned' | 'cancelled'; notes: string; pieces: ApprovalPiece[];
};

// ── Repair
export const RepairInput = z.object({
  partyId: z.number().int(),
  description: z.string().min(1).max(500),
  customerMaterialCategory: z.enum(['gold', 'silver', 'stone', 'artificial']).optional().nullable(),
  customerMaterialStamp: z.string().optional().nullable(),
  customerMaterialWeightUg: z.number().int().min(0).default(0),
  karigarId: z.number().int().optional().nullable(),
  additionPaise: z.number().int().min(0).default(0),
  labourPaise: z.number().int().min(0).default(0),
  promisedDate: z.string().default(''),
  notes: z.string().default(''),
});
export type RepairInput = z.input<typeof RepairInput>;

export const RepairDeliver = z.object({
  id: z.number().int(),
  paidCashPaise: z.number().int().min(0).default(0),
  paidBankPaise: z.number().int().min(0).default(0),
});
export type RepairDeliver = z.input<typeof RepairDeliver>;

export const RepairStatusUpdate = z.object({
  id: z.number().int(),
  status: RepairStatus,
});
export type RepairStatusUpdate = z.infer<typeof RepairStatusUpdate>;

// ── Order
const Source = z.enum(['shop', 'customer', 'both']);
/** A photo file kept in the photos folder: a bare file name, never a path. */
const PhotoFile = z.string().max(80).regex(/^[\w.-]+$/);
export const MAX_ORDER_PHOTOS = 12;

// A custom order: metal, stones, or both. Only the customer and what is to be made are required.
export const OrderInput = z.object({
  partyId: z.number().int(),
  title: z.string().trim().min(1).max(120),            // e.g. "Bangle pair", "Solitaire ring"
  spec: z.string().max(1000).default(''),              // the detail, in the shop's own words
  metalCategory: z.enum(['gold', 'silver']).nullable().default(null),
  metalStamp: z.string().max(20).nullable().default(null),
  targetWtUg: z.number().int().min(0).default(0),
  metalSource: Source.default('shop'),
  stones: z.string().max(300).default(''),
  stoneWtUg: z.number().int().min(0).default(0),
  stoneSource: Source.default('shop'),
  size: z.string().max(60).default(''),
  estimatedPaise: z.number().int().min(0).default(0),
  karigarId: z.number().int().optional().nullable(),
  promisedDate: z.string().max(20).default(''),
  notes: z.string().max(500).default(''),
  /** Reference pictures already copied into the photos folder by order.photos.pick. New orders only. */
  photos: z.array(PhotoFile).max(MAX_ORDER_PHOTOS).default([]),
});
export type OrderInput = z.input<typeof OrderInput>;

export type OrderPhoto = { id: number; filename: string };
export type OrderRow = {
  id: number; slipNo: string; ts: number; partyId: number; partyName: string; partyPhone: string | null;
  title: string; spec: string; metalCategory: 'gold' | 'silver' | null; metalStamp: string | null; targetWtUg: number;
  metalSource: 'shop' | 'customer' | 'both'; stones: string; stoneWtUg: number; stoneSource: 'shop' | 'customer' | 'both'; size: string;
  estimatedPaise: number; advancePaise: number; karigarId: number | null; karigarName: string | null;
  promisedDate: string; status: 'open' | 'in_progress' | 'ready' | 'delivered' | 'cancelled'; deliveredAt: number | null; notes: string;
  photos: OrderPhoto[];
};

export const OrderAdvance = z.object({
  id: z.number().int(),
  cashPaise: z.number().int().min(0).default(0),
  bankPaise: z.number().int().min(0).default(0),
}).refine((p) => p.cashPaise + p.bankPaise > 0, { message: 'enter cash, bank or both' });
export type OrderAdvance = z.input<typeof OrderAdvance>;

export const OrderStatusUpdate = z.object({
  id: z.number().int(),
  status: OrderStatus,
});
export type OrderStatusUpdate = z.infer<typeof OrderStatusUpdate>;
