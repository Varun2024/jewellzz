/* Num / Rupee / Weight — the three numeric primitives.
 *
 * Every number in the app renders through one of these. Screens never format
 * numbers inline. If a screen needs a new numeric format, extend a primitive.
 *
 *   <Rupee paise={sale.total} />           →  ₹ 12,34,568
 *   <Weight ug={item.weightUg} />          →  12.345 g
 *   <Weight ug={stone.ug} unit="ct" />     →  0.615 ct
 *   <Num value={42} />                     →  42     (tabular, mono)
 */

import type { HTMLAttributes } from 'react';

// whole rupees on screen; paise stay exact in storage
const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
// a per-gram rate is the one amount that keeps its paise (silver at ₹78.50/g is not ₹79)
const inrExact = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const intFmt = new Intl.NumberFormat('en-IN');

type Sign = 'pos' | 'neg' | 'zero';

function signOf(n: number): Sign {
  if (n > 0) return 'pos';
  if (n < 0) return 'neg';
  return 'zero';
}

interface NumBaseProps extends HTMLAttributes<HTMLSpanElement> {
  signed?: boolean;
}

export interface NumProps extends NumBaseProps {
  value: number;
  fractionDigits?: number;
}

export function Num({ value, fractionDigits, signed, className, ...rest }: NumProps) {
  const fmt = fractionDigits === undefined
    ? intFmt
    : new Intl.NumberFormat('en-IN', {
        minimumFractionDigits: fractionDigits,
        maximumFractionDigits: fractionDigits,
      });
  const sign = signed ? signOf(value) : undefined;
  return (
    <span
      className={['num', className].filter(Boolean).join(' ')}
      data-sign={sign}
      {...rest}
    >
      {fmt.format(value)}
    </span>
  );
}

export interface RupeeProps extends NumBaseProps {
  paise: number;
  glyph?: boolean;
  /** Show paise. For per-gram rates only; amounts round to the rupee. */
  exact?: boolean;
}

export function Rupee({ paise, signed, glyph = true, exact, className, ...rest }: RupeeProps) {
  const sign = signed ? signOf(paise) : undefined;
  const abs = Math.abs(paise) / 100;
  const magnitude = signed ? abs : paise / 100;
  return (
    <span
      className={['num', className].filter(Boolean).join(' ')}
      data-sign={sign}
      {...rest}
    >
      {glyph && <span className="num__glyph">₹</span>}
      {signed && sign === 'neg' ? '−' : ''}
      {(exact ? inrExact : inr).format(magnitude)}
    </span>
  );
}

type WeightUnit = 'g' | 'mg' | 'ct';

export interface WeightProps extends NumBaseProps {
  ug: number;
  unit?: WeightUnit;
  fractionDigits?: number;
}

import { UG_PER_GRAM, UG_PER_CARAT } from '@shared/weight';

const UG_PER_MG = 1000;

export function Weight({
  ug,
  unit = 'g',
  fractionDigits,
  className,
  ...rest
}: WeightProps) {
  const value =
    unit === 'g'  ? ug / UG_PER_GRAM :
    unit === 'ct' ? ug / UG_PER_CARAT :
                    ug / UG_PER_MG;
  const dp = fractionDigits ?? (unit === 'mg' ? 0 : 3);
  const fmt = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: dp,
    maximumFractionDigits: dp,
  });
  return (
    <span
      className={['num', className].filter(Boolean).join(' ')}
      {...rest}
    >
      {fmt.format(value)}
      <span className="num__unit">{unit}</span>
    </span>
  );
}
