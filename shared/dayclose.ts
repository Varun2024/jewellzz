import { z } from 'zod';

// The renderer owns the shop's local calendar, so it sends the day plus that day's second range.
export const DayRange = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  fromTs: z.number().int(),
  toTs: z.number().int(),
}).refine((v) => v.toTs > v.fromTs, { message: 'empty day range' });
export type DayRange = z.infer<typeof DayRange>;

export const DayCloseInput = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  fromTs: z.number().int(),
  toTs: z.number().int(),
  countedCashPaise: z.number().int().min(0),
  note: z.string().max(300).default(''),
}).refine((v) => v.toTs > v.fromTs, { message: 'empty day range' });
export type DayCloseInput = z.infer<typeof DayCloseInput>;

export type DayClose = {
  id: number; day: string; closedAt: number; closedBy: string;
  expectedCashPaise: number; countedCashPaise: number; diffPaise: number; note: string;
};

export type DaySummary = {
  day: string;
  sales: { count: number; totalPaise: number; cashPaise: number; bankPaise: number; oldGoldPaise: number; balancePaise: number };
  purchases: { count: number; totalPaise: number };
  cash: { openingPaise: number; inPaise: number; outPaise: number; expectedPaise: number };
  metal: { category: string; stamp: string; inUg: number; outUg: number }[];
  closed: DayClose | null;
};
