import { useMemo, useState } from 'react';
import type { Item, SaleLineInput, SalePaymentInput } from '@shared/ipc';
import { rupeesToPaise } from '@/lib/format';
import { oldGoldValue as oldGoldValue1, oldGoldLabel, oldGoldBp, type OldGoldDraft } from './OldGoldRows';
import { gramsToUg, caratToUg, ugPerUnit, UG_PER_GRAM } from '@shared/weight';

type ChargeModeT = 'pct' | 'per_gram' | 'per_pcs';

// UI-side line — free-typed values in display units, converted at post time.
export type DraftLine = {
  key: string;
  itemId: number;
  description: string;
  category: Item['category'];
  unit: Item['unit'];
  stamp: string | null;
  hsn: string;
  qty: number;                 // pcs
  weight: number;              // display units (g or ct); 0 for pcs items
  ratePerUnit: number;         // ₹ per g / ct / pcs
  makingMode: ChargeModeT;
  makingValue: number;         // % or ₹ — display units
  wastageMode: ChargeModeT;
  wastageValue: number;
  gstPct: number;
  stoneValue: number;          // ₹ — value of a stone carried by a tagged piece; 0 when none
  hasStone?: boolean;          // the scanned piece carries a stone → show its editable value on the line
  pieceId?: number;            // set only by tag-scan; carried into the payload so postSale flips the piece to sold
  lotId?: number;              // an untagged line drawn from this lot: postSale takes the line's weight off it
};

// rate lookup keyed as `${category}|${stamp}` → rate ₹/g (rupees, not paise)
export type RateMap = Record<string, number>;

function lookupRate(rates: RateMap | undefined, it: Item): number {
  if (!rates || !it.stamp) return 0;
  const perG = rates[`${it.category}|${it.stamp}`];
  if (!perG) return 0;
  // gms items: rate is per gram already. carat items: ₹/g × 0.2 = ₹/ct.
  // pcs items: no auto rate (per-pcs pricing is item-specific).
  if (it.unit === 'gms') return perG;
  if (it.unit === 'carat') return perG * 0.2;
  return 0;
}

export function makeDraftLine(it: Item, rates?: RateMap): DraftLine {
  return {
    key: `${it.id}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    itemId: it.id,
    description: it.name,
    category: it.category,
    unit: it.unit,
    stamp: it.stamp,
    hsn: it.hsn,
    qty: it.unit === 'pcs' ? 1 : 0,
    weight: 0,
    ratePerUnit: lookupRate(rates, it),
    makingMode: it.labourMode,
    makingValue: it.labourMode === 'pct' ? it.labourValue / 100 : it.labourValue / 100,
    wastageMode: it.wastageMode,
    wastageValue: it.wastageValue / 100,
    gstPct: it.gstBp / 100,
    stoneValue: 0,
  };
}

// Convert one draft line → canonical SaleLineInput (paise / µg / bp).
export function toLineInput(l: DraftLine): SaleLineInput {
  const weightUg = l.unit === 'carat' ? caratToUg(l.weight) : l.unit === 'gms' ? gramsToUg(l.weight) : 0;
  const ratePaise = rupeesToPaise(l.ratePerUnit);
  const makingValue = l.makingMode === 'pct' ? Math.round(l.makingValue * 100) : rupeesToPaise(l.makingValue);
  const wastageValue = l.wastageMode === 'pct' ? Math.round(l.wastageValue * 100) : rupeesToPaise(l.wastageValue);
  return {
    itemId: l.itemId,
    description: l.description,
    category: l.category,
    unit: l.unit,
    stamp: l.stamp,
    hsn: l.hsn,
    qty: Math.round(l.qty),
    weightUg,
    ratePaise,
    makingMode: l.makingMode,
    makingValue,
    wastageMode: l.wastageMode,
    wastageValue,
    gstBp: Math.round(l.gstPct * 100),
    ...(l.stoneValue > 0 ? { stonePaise: rupeesToPaise(l.stoneValue) } : {}),
    ...(l.pieceId !== undefined ? { pieceId: l.pieceId } : {}),
    // a line is a tagged piece or loose weight from a lot, never both
    ...(l.pieceId === undefined && l.lotId !== undefined ? { lotId: l.lotId } : {}),
  };
}

// Preview totals — same math as electron/txn.ts, kept small.
/** Line value before discount and tax (paise) — what a bill discount is shared out against. */
export function lineGrossPaise(l: DraftLine): number {
  return computeLineTotals(l, false).taxable;
}

/** Same split as electron/txn.ts allocateDiscount: proportional, leftover paise to the largest lines. */
export function allocateDiscount(gross: number[], discountPaise: number): number[] {
  const sum = gross.reduce((a, b) => a + b, 0);
  if (discountPaise <= 0 || discountPaise > sum) return gross.map(() => 0);
  const shares = gross.map((g) => Math.floor((discountPaise * g) / sum));
  let left = discountPaise - shares.reduce((a, b) => a + b, 0);
  for (const [g, i] of gross.map((g, i) => [g, i] as const).sort((a, b) => b[0] - a[0])) {
    if (left === 0) break;
    const add = Math.min(left, g - shares[i]);
    shares[i] += add; left -= add;
  }
  return shares;
}

export function computeLineTotals(l: DraftLine, interstate: boolean, discountPaise = 0, gstInclusive = false) {
  const li = toLineInput(l);
  const metal = li.unit === 'pcs' ? li.qty * li.ratePaise :
    Math.round((li.weightUg * li.ratePaise) / ugPerUnit(li.unit));
  const making = charge(li.makingMode, li.makingValue, metal, li.weightUg, li.qty);
  const wastage = charge(li.wastageMode, li.wastageValue, metal, li.weightUg, li.qty);
  const stone = li.stonePaise ?? 0;
  const value = metal + making + wastage + stone - discountPaise;
  // same rule as electron/txn.ts computeLine: inclusive rates carry the tax, so it is worked back out
  const taxable = gstInclusive ? Math.round((value * 10000) / (10000 + li.gstBp)) : value;
  const gst = gstInclusive ? value - taxable : Math.round((taxable * li.gstBp) / 10000);
  const cgst = interstate ? 0 : Math.round(gst / 2);
  const sgst = interstate ? 0 : gst - cgst;
  const igst = interstate ? gst : 0;
  return { metal, making, wastage, stone, taxable, cgst, sgst, igst, total: taxable + cgst + sgst + igst };
}

function charge(mode: string, value: number, metal: number, weightUg: number, qty: number): number {
  if (mode === 'pct') return Math.round((metal * value) / 10000);
  if (mode === 'per_gram') return Math.round((value * weightUg) / UG_PER_GRAM);
  if (mode === 'per_pcs') return value * qty;
  return 0;
}

// ────────────────────────────────────────────────────────────
export type Draft = {
  partyId: number | null;
  partyStateCode: string;
  lines: DraftLine[];
  discount: number;      // ₹
  gstInclusive: boolean;  // rates typed on the lines already include GST
  roundOff: number | null; // ₹, signed; null = auto to the nearest rupee
  cash: number;          // ₹
  bank: number;          // ₹
  oldGold: OldGoldDraft[];
  notes: string;
};

export const EMPTY_DRAFT: Draft = {
  partyId: null,
  partyStateCode: '',
  lines: [],
  discount: 0,
  gstInclusive: false,
  roundOff: null,
  cash: 0,
  bank: 0,
  oldGold: [],
  notes: '',
};

export function useSaleDraft(companyStateCode: string, rates?: RateMap) {
  const [d, setD] = useState<Draft>(EMPTY_DRAFT);

  const interstate = !!(companyStateCode && d.partyStateCode && companyStateCode !== d.partyStateCode);

  const totals = useMemo(() => {
    let subtotal = 0, cgst = 0, sgst = 0, igst = 0;
    // the discount comes off the taxable value before tax, shared across the lines
    const discountPaise = rupeesToPaise(d.discount);
    const shares = allocateDiscount(d.lines.map(lineGrossPaise), discountPaise);
    const gross = d.lines.reduce((s, l) => s + lineGrossPaise(l), 0);
    const perLine = d.lines.map((l, i) => computeLineTotals(l, interstate, shares[i], d.gstInclusive));
    for (const t of perLine) {
      subtotal += t.taxable; cgst += t.cgst; sgst += t.sgst; igst += t.igst;
    }
    const exact = subtotal + cgst + sgst + igst;
    const roundOffPaise = d.roundOff === null ? Math.round(exact / 100) * 100 - exact : rupeesToPaise(d.roundOff);
    const total = exact + roundOffPaise;
    const oldGoldValue = d.oldGold.reduce((s, o) => s + oldGoldValue1(o), 0);
    const paid = rupeesToPaise(d.cash) + rupeesToPaise(d.bank) + oldGoldValue;
    return { gross, subtotal, cgst, sgst, igst, discountPaise, roundOffPaise, total, oldGoldValue, paid, balance: total - paid, perLine };
  }, [d, interstate]);

  function reset() { setD(EMPTY_DRAFT); }
  function addLine(it: Item) { setD((d) => ({ ...d, lines: [...d.lines, makeDraftLine(it, rates)] })); }
  function updLine(key: string, patch: Partial<DraftLine>) {
    setD((d) => ({ ...d, lines: d.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) }));
  }
  function delLine(key: string) { setD((d) => ({ ...d, lines: d.lines.filter((l) => l.key !== key) })); }

  function toPayload(): { partyId: number; discountPaise: number; roundOffPaise: number; gstInclusive: boolean; notes: string; lines: SaleLineInput[]; payments: SalePaymentInput[] } {
    if (!d.partyId) throw new Error('party required');
    if (d.lines.length === 0) throw new Error('at least one line required');
    const payments: SalePaymentInput[] = [];
    if (d.cash > 0) payments.push({ kind: 'cash', amountPaise: rupeesToPaise(d.cash) });
    if (d.bank > 0) payments.push({ kind: 'bank', amountPaise: rupeesToPaise(d.bank), note: '' });
    for (const o of d.oldGold) {
      if (o.weight <= 0) continue;
      payments.push({
        kind: 'old_gold', metalCategory: o.category, metalStamp: oldGoldLabel(o),
        metalWeightUg: gramsToUg(o.weight), metalRatePaise: rupeesToPaise(o.rate), metalPurityBp: oldGoldBp(o),
      });
    }
    return {
      partyId: d.partyId,
      discountPaise: totals.discountPaise,
      roundOffPaise: totals.roundOffPaise,
      gstInclusive: d.gstInclusive,
      notes: d.notes,
      lines: d.lines.map(toLineInput),
      payments,
    };
  }

  return { draft: d, setDraft: setD, addLine, updLine, delLine, reset, totals, interstate, toPayload };
}
