/* Record payment / Record conversion forms. They only collect a payload; all ledger/sign/conversion
 * math lives in recordPayment / postConversion (electron/party-ledger.ts). The ₹ result is display-only. */

import { useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation } from '@/lib/useAsync';
import { fmtFineGrams, fmtPaise, gramsToUg, rupeesToPaise } from '@/lib/format';
import { Sheet, InlineAlert } from '@/components/ui';
import { fineWeightUg, stampsFor } from '@shared/purity';
import type { MetalRate } from '@shared/ipc';
import type { ConversionInput, PaymentInput, PartyPots } from '@shared/party-ledger';

import { PotChips } from './PotChips';

const mono = { fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' } as const;
const mute = { color: 'var(--text-mute)', fontSize: 'var(--t-sm)' } as const;
const row = { display: 'flex', alignItems: 'center', gap: 'var(--s2)', flexWrap: 'wrap' } as const;

type Category = 'gold' | 'silver';
const num = (s: string) => (s.trim() !== '' && Number.isFinite(Number(s)) && Number(s) > 0 ? Number(s) : 0);

function StampPick({ category, stamp, onCategory, onStamp }: {
  category: Category; stamp: string; onCategory: (c: Category) => void; onStamp: (s: string) => void;
}) {
  return (
    <>
      <select className="input" aria-label="Metal" value={category} style={{ width: 'auto' }}
        onChange={(e) => onCategory(e.target.value as Category)}>
        <option value="gold">gold</option><option value="silver">silver</option>
      </select>
      <select className="input" aria-label="Stamp" value={stamp} style={{ width: 90 }} onChange={(e) => onStamp(e.target.value)}>
        <option value="">stamp</option>
        {stampsFor(category).map((s) => <option key={s} value={s}>{s}</option>)}
      </select>
    </>
  );
}

const NOT_PAYABLE = "This party owes the shop — settling a receivable isn't supported yet.";
// Backend postConversion/recordPayment only post correctly against a pot the shop OWES (negative).
const owed = (pots: PartyPots, c: Category) => (c === 'gold' ? pots.goldFineUg : pots.silverFineUg) < 0;

function PotsNote({ pots, blocked }: { pots: PartyPots | undefined; blocked: string | null }) {
  return (
    <div style={{ marginBottom: 'var(--s2)' }}>
      {pots && <PotChips goldFineUg={pots.goldFineUg} silverFineUg={pots.silverFineUg} cashPaise={pots.cashPaise} />}
      {blocked && <div style={{ ...mute, color: 'var(--neg)', marginTop: 'var(--s1)' }}>{blocked}</div>}
    </div>
  );
}

/** Fine-metal rate (24K gold / 999 silver) in ₹/g as a string, or '' when none is set. */
function marketRate(category: Category, rates: MetalRate[]): string {
  const stamp = category === 'gold' ? '24k' : '999';
  const r = rates.find((x) => x.category === category && x.stamp === stamp);
  return r ? String(r.ratePaisePerG / 100) : '';
}

export function PaymentForm({ partyId, pots, onPosted }: { partyId: number; pots: PartyPots | undefined; onPosted: () => void }) {
  const [cash, setCash] = useState('');
  const [withMetal, setWithMetal] = useState(false);
  const [category, setCategory] = useState<Category>('gold');
  const [stamp, setStamp] = useState('');
  const [gross, setGross] = useState('');
  const pay = useMutation<PaymentInput, unknown>((p) => invoke(CH.partyPay, p));

  const cashPaise = cash.trim() === '' ? 0 : num(cash) ? rupeesToPaise(num(cash)) : -1;
  const grossUg = num(gross) ? gramsToUg(num(gross)) : 0;
  const metalOk = !withMetal || (stampsFor(category).includes(stamp) && grossUg >= 1);
  const blocked = !pots ? 'Loading balances…'
    : cashPaise > 0 && pots.cashPaise >= 0 ? NOT_PAYABLE
    : withMetal && !owed(pots, category) ? NOT_PAYABLE : null;
  const valid = !blocked && cashPaise >= 0 && metalOk && (cashPaise > 0 || (withMetal && grossUg >= 1));

  async function submit() {
    if (!valid) return;
    const payload: PaymentInput = {
      partyId,
      cashPaise,
      ...(withMetal ? { metal: { category, stamp, grossUg } } : {}),
    };
    try {
      await pay.run(payload);
      setCash(''); setGross(''); setStamp(''); setWithMetal(false);
      onPosted();
    } catch { /* surfaced via pay.error */ }
  }

  return (
    <Sheet title="Record payment — shop pays the party">
      {pay.error && <InlineAlert message={pay.error} onDismiss={pay.clearError} />}
      <PotsNote pots={pots} blocked={blocked} />
      <div style={row}>
        <input className="input" aria-label="Cash paid ₹" inputMode="decimal" placeholder="cash ₹" value={cash}
          onChange={(e) => setCash(e.target.value)} style={{ ...mono, textAlign: 'right', width: 140 }} />
        <label style={{ ...mute, ...row }}>
          <input type="checkbox" checked={withMetal} onChange={(e) => setWithMetal(e.target.checked)} />
          include metal
        </label>
        {withMetal && (
          <>
            <StampPick category={category} stamp={stamp} onCategory={(c) => { setCategory(c); setStamp(''); }} onStamp={setStamp} />
            <input className="input" aria-label="Gross grams paid" inputMode="decimal" placeholder="gross g" value={gross}
              onChange={(e) => setGross(e.target.value)} style={{ ...mono, textAlign: 'right', width: 110 }} />
          </>
        )}
        <button className="btn btn--primary" style={{ marginLeft: 'auto' }} disabled={!valid || pay.loading} onClick={() => void submit()}>
          {pay.loading ? 'Posting…' : 'Post payment'}
        </button>
      </div>
    </Sheet>
  );
}

export function ConversionForm({ partyId, pots, onPosted }: { partyId: number; pots: PartyPots | undefined; onPosted: () => void }) {
  const [direction, setDirection] = useState<ConversionInput['direction']>('metalToCash');
  const [category, setCategory] = useState<Category>('gold');
  const [stamp, setStamp] = useState('');
  const [gross, setGross] = useState('');
  // null = operator has not touched the rate, so the market rate shows; any edit is kept verbatim and posted.
  const [rateEdit, setRateEdit] = useState<string | null>(null);
  const rates = useAsync<MetalRate[]>(() => invoke(CH.ratesList), []);
  const conv = useMutation<ConversionInput, unknown>((p) => invoke(CH.partyConvert, p));

  const market = marketRate(category, rates.data ?? []);
  const rateStr = rateEdit ?? market;
  const ratePaisePerG = num(rateStr) ? rupeesToPaise(num(rateStr)) : 0;
  const grossUg = num(gross) ? gramsToUg(num(gross)) : 0;
  // metal -> cash draws down the metal pot; cash -> metal draws down the cash pot. Each must be one the shop owes.
  const blocked = !pots ? 'Loading balances…'
    : direction === 'metalToCash' ? (owed(pots, category) ? null : NOT_PAYABLE)
    : pots.cashPaise < 0 ? null : NOT_PAYABLE;
  const valid = !blocked && stampsFor(category).includes(stamp) && grossUg >= 1 && ratePaisePerG >= 1;

  // Display-only preview; the backend recomputes and persists the real amount from the posted rate.
  const fineUg = valid ? fineWeightUg(grossUg, category, stamp) : 0;
  const previewPaise = valid ? Math.round((fineUg * ratePaisePerG) / 1_000_000) : 0;

  async function submit() {
    if (!valid) return;
    const payload: ConversionInput = { partyId, direction, category, stamp, grossUg, ratePaisePerG };
    try {
      await conv.run(payload);
      setGross(''); setRateEdit(null);
      onPosted();
    } catch { /* surfaced via conv.error */ }
  }

  return (
    <Sheet title="Convert metal ↔ cash — market rate, editable">
      {conv.error && <InlineAlert message={conv.error} onDismiss={conv.clearError} />}
      {rates.error && <InlineAlert message={rates.error} onDismiss={() => void rates.reload()} />}
      <PotsNote pots={pots} blocked={blocked} />
      <div style={row}>
        <button className={direction === 'metalToCash' ? 'btn btn--primary' : 'btn'} aria-pressed={direction === 'metalToCash'}
          onClick={() => setDirection('metalToCash')}>metal → cash</button>
        <button className={direction === 'cashToMetal' ? 'btn btn--primary' : 'btn'} aria-pressed={direction === 'cashToMetal'}
          onClick={() => setDirection('cashToMetal')}>cash → metal</button>
        <StampPick category={category} stamp={stamp}
          onCategory={(c) => { setCategory(c); setStamp(''); setRateEdit(null); }} onStamp={setStamp} />
        <input className="input" aria-label="Gross grams" inputMode="decimal" placeholder="gross g" value={gross}
          onChange={(e) => setGross(e.target.value)} style={{ ...mono, textAlign: 'right', width: 110 }} />
        <span style={mute}>× fine rate ₹/g ✎</span>
        <input className="input" aria-label="Rate ₹ per gram of fine metal" inputMode="decimal" value={rateStr}
          onChange={(e) => setRateEdit(e.target.value)} style={{ ...mono, textAlign: 'right', width: 110 }} />
        {rateEdit !== null && rateEdit !== market && (
          <button className="btn" onClick={() => setRateEdit(null)}>reset to market</button>
        )}
        <span style={mute}>=</span>
        <span style={{ ...mono, fontWeight: 700 }}>
          {valid ? `${fmtPaise(previewPaise)} · fine ${fmtFineGrams(fineUg)} g` : '—'}
        </span>
        <button className="btn btn--primary" style={{ marginLeft: 'auto' }} disabled={!valid || conv.loading} onClick={() => void submit()}>
          {conv.loading ? 'Posting…' : 'Post conversion'}
        </button>
      </div>
      {!market && !rates.loading && <div style={{ ...mute, marginTop: 'var(--s2)' }}>No market rate set for this metal — enter the rate.</div>}
    </Sheet>
  );
}
