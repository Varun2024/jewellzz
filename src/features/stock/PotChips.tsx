import { fmtFineGrams, fmtPaise } from '@/lib/format';

interface PotChipsProps {
  goldFineUg: number;
  silverFineUg: number;
  cashPaise: number;
}

/**
 * Party-pot sign convention is Σ(debit−credit): negative = the shop OWES the
 * party, positive = the party owes the shop.
 */
function Chip({ label, value, unit, abs }: { label: string; value: number; unit: string; abs: string }) {
  const owe = value < 0;
  const color = value === 0 ? 'var(--text-mute)' : owe ? 'var(--neg)' : 'var(--pos)';
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'baseline', gap: 6,
      padding: '2px 10px', borderRadius: 999,
      border: `1px solid color-mix(in oklab, ${color} 35%, transparent)`,
      background: `color-mix(in oklab, ${color} 8%, var(--surface))`,
      fontSize: 'var(--t-sm)',
    }}>
      <span style={{ color: 'var(--text-mute)' }}>{label}</span>
      <span style={{ color, fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' }}>
        {abs}{unit}
      </span>
      {owe && <span style={{ color, fontSize: 'var(--t-xs)', fontWeight: 600 }}>we owe</span>}
    </span>
  );
}

export function PotChips({ goldFineUg, silverFineUg, cashPaise }: PotChipsProps) {
  return (
    <span style={{ display: 'inline-flex', gap: 'var(--s2)', flexWrap: 'wrap' }}>
      <Chip label="Au fine" value={goldFineUg} unit=" g" abs={fmtFineGrams(Math.abs(goldFineUg))} />
      <Chip label="Ag fine" value={silverFineUg} unit=" g" abs={fmtFineGrams(Math.abs(silverFineUg))} />
      <Chip label="Cash" value={cashPaise} unit="" abs={fmtPaise(Math.abs(cashPaise))} />
    </span>
  );
}
