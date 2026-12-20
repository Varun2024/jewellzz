import { z } from 'zod';

// Cancel a posted bill. Any staff member may; the reason is kept on the bill and in the audit log.
export const SaleCancelInput = z.object({
  id: z.number().int().positive(),
  reason: z.string().trim().min(3).max(200),
});
export type SaleCancelInput = z.infer<typeof SaleCancelInput>;

// Return whole lines of a posted bill. The value is given back at the price on the bill:
// `refundPaise` leaves the shop now (cash drawer or bank), the rest stays as credit on the party.
export const SaleReturnInput = z.object({
  saleId: z.number().int().positive(),
  lineIds: z.array(z.number().int().positive()).min(1),
  // Amount the shop keeps back (making charges, a handling cut…). Comes off what is given back.
  deductionPaise: z.number().int().min(0).default(0),
  refundPaise: z.number().int().min(0).default(0),
  refundMethod: z.enum(['cash', 'bank']).default('cash'),
  note: z.string().max(200).default(''),
});
export type SaleReturnInput = z.infer<typeof SaleReturnInput>;

export type SaleReturned = { id: number; returnNo: string; deductionPaise: number; totalPaise: number; refundPaise: number; creditPaise: number };

/** What a return is worth and how much of it may leave as money. Shared by the popup preview and the post. */
export function returnMoney(lineTotal: number, roundOff: number, deduction: number, partyDue: number): { total: number; maxRefund: number } {
  const total = lineTotal + roundOff - deduction;
  // an unpaid balance is cleared first: only money the customer actually paid in can be handed back
  const maxRefund = Math.min(total, Math.max(0, total - Math.max(0, partyDue)));
  return { total, maxRefund };
}
