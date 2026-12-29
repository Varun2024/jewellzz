import { z } from 'zod';
import { ChargeMode, DocType, PieceKind, PieceStatus } from './enums';

const Ug = z.number().int();

// One lot per bill line. fine_wt_ug is derived server-side from stamp purity.
export const StockLotInput = z.object({
  itemId: z.number().int(),
  stamp: z.string().max(20).nullable(),
  receivedWtUg: Ug.min(1),
  panniWtUg: Ug.min(0).default(0),
  purchaseDate: z.number().int(),
  purchaseBhavPaise: z.number().int().min(0).default(0),
});
export type StockLotInput = z.infer<typeof StockLotInput>;

export const PurchaseBillInput = z.object({
  partyId: z.number().int(),
  billNo: z.string().min(1).max(40),
  docType: DocType,
  billDate: z.number().int(),
  lines: z.array(StockLotInput).min(1),
});
export type PurchaseBillInput = z.infer<typeof PurchaseBillInput>;

// Σ gross ≤ lot.remaining is a handler check (needs DB), not enforced here.
export const PieceDraft = z
  .object({
    itemId: z.number().int(),
    kind: PieceKind,
    qty: z.number().int(),
    stamp: z.string().max(20).nullable(),
    grossWtUg: Ug.min(1),
    lessWtUg: Ug.min(0),
    netWtUg: Ug,
    panniWtUg: Ug.min(0).default(0),
    labourMode: ChargeMode,
    labourPurchaseValue: z.number().int().min(0),
    labourSaleValue: z.number().int().min(0),
    wastageMode: ChargeMode,
    wastagePurchaseValue: z.number().int().min(0),
    wastageSaleValue: z.number().int().min(0),
    // Optional stone carried by the piece. Weight in µg (1 ct = 200,000 µg), rates in paise per carat.
    stoneWtUg: Ug.min(0).optional(),
    stoneRatePaise: z.number().int().min(0).optional(),
    stoneSaleRatePaise: z.number().int().min(0).optional(),
    stoneShape: z.string().max(40).optional(),
    stoneColour: z.string().max(40).optional(),
    stoneClarity: z.string().max(40).optional(),
  })
  .refine((v) => v.netWtUg === v.grossWtUg - v.lessWtUg, {
    message: 'net must equal gross - less',
    path: ['netWtUg'],
  })
  .refine((v) => v.lessWtUg <= v.grossWtUg, {
    message: 'less cannot exceed gross',
    path: ['lessWtUg'],
  })
  .refine((v) => (v.kind === 'single' && v.qty === 1) || (v.kind === 'pair' && v.qty === 2), {
    message: 'single needs qty 1, pair needs qty 2',
    path: ['qty'],
  });
export type PieceDraft = z.infer<typeof PieceDraft>;

export const ConvertInput = z.object({
  lotId: z.number().int(),
  pieces: z.array(PieceDraft).min(1),
});
export type ConvertInput = z.infer<typeof ConvertInput>;

export const MoveStatusInput = z.object({
  pieceId: z.number().int(),
  toStatus: PieceStatus,
  refType: z.string().max(40).optional(),
  refId: z.number().int().optional(),
});
export type MoveStatusInput = z.infer<typeof MoveStatusInput>;

export const AuditInput = z.object({ seenTagCodes: z.array(z.string().min(1)) });
export type AuditInput = z.infer<typeof AuditInput>;

export const AuditReconcileInput = z.object({
  seenTagCodes: z.array(z.string().min(1)),
  scope: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('all') }),
    z.object({ kind: z.literal('category'), category: z.enum(['gold', 'silver']) }),
    z.object({ kind: z.literal('item'), itemId: z.number().int().positive() }),
  ]),
});
export type AuditReconcileInput = z.infer<typeof AuditReconcileInput>;
export type AuditReconcileResult = {
  expectedCount: number;
  scannedCount: number;
  missing: Piece[];
  unexpected: { tagCode: string; status: string }[];
};

export const AuditConfirmInput = z.object({ pieceIds: z.array(z.number().int().positive()).min(1) });
export type AuditConfirmInput = z.infer<typeof AuditConfirmInput>;

export type Piece = {
  id: number; itemId: number; sourceLotId: number | null; tagCode: string; kind: 'single' | 'pair'; qty: number;
  stamp: string | null; grossWtUg: number; lessWtUg: number; netWtUg: number; panniWtUg: number; fineWtUg: number;
  labourMode: string; labourPurchaseValue: number; labourSaleValue: number;
  wastageMode: string; wastagePurchaseValue: number; wastageSaleValue: number;
  purchaseDate: number; purchaseBhavPaise: number;
  stoneWtUg: number; stoneRatePaise: number; stoneSaleRatePaise: number;
  stoneShape: string | null; stoneColour: string | null; stoneClarity: string | null;
  status: 'in_stock' | 'sold' | 'repair' | 'damaged' | 'missing';
  statusRefType: string | null; statusRefId: number | null; active: number; createdAt: number; updatedAt: number;
  /** set while the piece is under a bunch tag / out with a customer on approval */
  bunchId?: number | null; approvalId?: number | null;
};

export type OpenLot = {
  id: number; itemId: number; stamp: string | null; remainingWtUg: number; receivedWtUg: number;
  purchaseDate: number; itemName: string; itemSku: string;
  category: string;
  /** Who the lot was bought from, and on which bill. Null for opening stock. */
  supplierName: string | null; billNo: string | null;
};

// Age buckets in whole days since inflow (purchase_date). Upper bound inclusive; last is open-ended.
export const AGEING_BUCKETS = [
  { label: '0-30', maxDays: 30 },
  { label: '31-90', maxDays: 90 },
  { label: '91-180', maxDays: 180 },
  { label: '180+', maxDays: Number.POSITIVE_INFINITY },
] as const;

export type AgeingRow = {
  kind: 'lot' | 'piece'; refId: number; ref: string; itemId: number; itemName: string;
  stamp: string | null; wtUg: number; fineWtUg: number; qty: number;
  purchaseDate: number; bhavPaise: number; ageDays: number; bucket: string;
};
