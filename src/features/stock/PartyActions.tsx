/* Record payment / Record conversion forms. They only collect a payload; all ledger/sign/conversion
 * math lives in recordPayment / postConversion (electron/party-ledger.ts). The ₹ result is display-only. */

import { useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation } from '@/lib/useAsync';
import { fmtFineGrams, fmtPaise, gramsToUg, rupeesToPaise } from '@/lib/format';
import { fineWeightUg, purityFactorBp, stampsFor } from '@shared/purity';
import type { MetalRate } from '@shared/ipc';
import type { ConversionInput, PaymentInput, DepositInput, PartyPots } from '@shared/party-ledger';

type Category = 'gold' | 'silver';
const num = (s: string) => (s.trim() !== '' && Number.isFinite(Number(s)) && Number(s) > 0 ? Number(s) : 0);

function StampPick({ category, stamp, onCategory, onStamp }: {
  category: Category; stamp: string; onCategory: (c: Category) => void; onStamp: (s: string) => void;
}) {
  return (
    <>
      <select aria-label="Metal" value={category} onChange={(e) => onCategory(e.target.value as Category)}>
        <option value="gold">gold</option><option value="silver">silver</option>
      </select>
      <select aria-label="Stamp" value={stamp} onChange={(e) => onStamp(e.target.value)}>
        <option value="">stamp</option>
        {stampsFor(category).map((s) => <option key={s} value={s}>{s}</option>)}
      </select>
    </>
  );
}

/** Fine-metal rate (24K gold / 999 silver) in ₹/g as a string, or '' when none is set. */
function marketRate(category: Category, rates: MetalRate[]): string {
  const stamp = category === 'gold' ? '24k' : '999';
  const r = rates.find((x) => x.category === category && x.stamp === stamp);
  return r ? String(r.ratePaisePerG / 100) : '';
}

type Dir = 'out' | 'in';
function DirPick({ value, onChange, out, into }: { value: Dir; onChange: (d: Dir) => void; out: string; into: string }) {
  return (
    <span className="dir">
      <button className={value === 'out' ? 'on' : ''} aria-pressed={value === 'out'} onClick={() => onChange('out')}>{out}</button>
      <button className={value === 'in' ? 'on' : ''} aria-pressed={value === 'in'} onClick={() => onChange('in')}>{into}</button>
    </span>
  );
}

/** One payment can carry cash and metal together, each going its own way
 *  (they pay cash while we hand back metal, and so on). */
export function PaymentForm({ partyId, pots, onPosted }: { partyId: number; pots: PartyPots | undefined; onPosted: () => void }) {
  // Each leg defaults to the direction that brings its own balance towards zero.
  const [cashDirEdit, setCashDirEdit] = useState<Dir | null>(null);
  const [metalDirEdit, setMetalDirEdit] = useState<Dir | null>(null);
  const [cash, setCash] = useState('');
  const [bank, setBank] = useState('');
  const [category, setCategory] = useState<Category>('gold');
  const [stamp, setStamp] = useState('');
  const [gross, setGross] = useState('');
  const pay = useMutation<PaymentInput, unknown>((p) => invoke(CH.partyPay, p));

  const metalPot = !pots ? 0 : category === 'gold' ? pots.goldFineUg : pots.silverFineUg;
  const cashDir: Dir = cashDirEdit ?? (pots && pots.cashPaise > 0 ? 'in' : 'out');
  const metalDir: Dir = metalDirEdit ?? (metalPot > 0 ? 'in' : 'out');

  const cashBad = cash.trim() !== '' && !num(cash);
  const cashPaise = num(cash) ? rupeesToPaise(num(cash)) : 0;
  const bankBad = bank.trim() !== '' && !num(bank);
  const bankPaise = num(bank) ? rupeesToPaise(num(bank)) : 0;
  const grossBad = gross.trim() !== '' && !num(gross);
  const grossUg = num(gross) ? gramsToUg(num(gross)) : 0;
  const hasMetal = grossUg >= 1;
  const stampOk = stampsFor(category).includes(stamp);
  const problem = cashBad ? 'Enter a valid cash amount, or clear it.'
    : bankBad ? 'Enter a valid bank amount, or clear it.'
    : grossBad ? 'Enter a valid metal weight, or clear it.'
    : hasMetal && !stampOk ? 'Pick the stamp of the metal.'
    : cashPaise === 0 && bankPaise === 0 && !hasMetal ? 'Enter cash, bank, metal, or any mix.' : null;

  async function submit() {
    if (problem) return;
    const payload: PaymentInput = {
      partyId,
      direction: cashDir,
      cashPaise,
      bankPaise,
      ...(hasMetal ? { metalDirection: metalDir, metal: { category, stamp, grossUg } } : {}),
    };
    try {
      await pay.run(payload);
      setCash(''); setBank(''); setGross(''); setStamp(''); setCashDirEdit(null); setMetalDirEdit(null);
      onPosted();
    } catch { /* surfaced via pay.error */ }
  }

  return (
    <div className="composer">
      <div className="ct">Record payment · cash, bank, metal, or any mix in one entry</div>
      {pay.error && <div className="jz-alert">{pay.error}</div>}
      <div className="crow">
        <span className="arrow" style={{ minWidth: 44 }}>money</span>
        <DirPick value={cashDir} onChange={setCashDirEdit} out="we pay" into="they pay" />
        <input aria-label="Cash ₹" inputMode="decimal" placeholder="cash ₹" value={cash} onChange={(e) => setCash(e.target.value)} style={{ width: 130 }} />
        <input aria-label="Bank or UPI ₹" inputMode="decimal" placeholder="bank / UPI ₹" value={bank} onChange={(e) => setBank(e.target.value)} style={{ width: 130 }} />
      </div>
      <div className="crow" style={{ marginTop: 8 }}>
        <span className="arrow" style={{ minWidth: 44 }}>metal</span>
        <DirPick value={metalDir} onChange={setMetalDirEdit} out="we give" into="they give" />
        <StampPick category={category} stamp={stamp} onCategory={(c) => { setCategory(c); setStamp(''); setMetalDirEdit(null); }} onStamp={setStamp} />
        <input aria-label="Gross grams" inputMode="decimal" placeholder="gross g" value={gross} onChange={(e) => setGross(e.target.value)} style={{ width: 100 }} />
        <button className="post" disabled={!!problem || pay.loading} onClick={() => void submit()}>
          {pay.loading ? 'Posting…' : 'Post payment'}
        </button>
      </div>
      {problem && (cash.trim() !== '' || bank.trim() !== '' || gross.trim() !== '') && <div className="blocked">{problem}</div>}
    </div>
  );
}

export function DepositForm({ partyId, onPosted }: { partyId: number; onPosted: () => void }) {
  const [kind, setKind] = useState<'metal' | 'cash'>('metal');
  const [category, setCategory] = useState<Category>('gold');
  const [stamp, setStamp] = useState('');
  const [gross, setGross] = useState('');
  const [cash, setCash] = useState('');
  // null = untouched → show market rate; any edit is kept verbatim and posted.
  const [rateEdit, setRateEdit] = useState<string | null>(null);
  const rates = useAsync<MetalRate[]>(() => invoke(CH.ratesList), []);
  const dep = useMutation<DepositInput, unknown>((p) => invoke(CH.partyDeposit, p));

  const market = marketRate(category, rates.data ?? []);
  const rateStr = rateEdit ?? market;
  const ratePaisePerG = num(rateStr) ? rupeesToPaise(num(rateStr)) : 0;
  const grossUg = num(gross) ? gramsToUg(num(gross)) : 0;
  const cashPaise = num(cash) ? rupeesToPaise(num(cash)) : 0;
  const stampOk = stampsFor(category).includes(stamp);
  const valid = stampOk && ratePaisePerG >= 1 && (kind === 'metal' ? grossUg >= 1 : cashPaise >= 1);

  // Display-only preview; the backend recomputes and persists from the posted rate.
  const fineUg = !valid ? 0
    : kind === 'metal' ? fineWeightUg(grossUg, category, stamp)
    : Math.round((cashPaise * 1_000_000) / ratePaisePerG);
  const creditPaise = kind === 'metal' ? (valid ? Math.round((fineUg * ratePaisePerG) / 1_000_000) : 0) : cashPaise;
  const creditGrossUg = kind === 'cash' && valid ? Math.round((fineUg * 10_000) / purityFactorBp(category, stamp)) : 0;

  async function submit() {
    if (!valid) return;
    const payload: DepositInput = kind === 'metal'
      ? { partyId, category, stamp, ratePaisePerG, metalGrossUg: grossUg }
      : { partyId, category, stamp, ratePaisePerG, cashPaise };
    try {
      await dep.run(payload);
      setGross(''); setCash(''); setRateEdit(null);
      onPosted();
    } catch { /* surfaced via dep.error */ }
  }

  return (
    <div className="composer">
      <div className="ct">Record deposit · party hands over metal or cash · credited at today's rate, editable</div>
      {dep.error && <div className="jz-alert">{dep.error}</div>}
      {rates.error && <div className="jz-alert">{rates.error}</div>}
      <div className="crow">
        <span className="dir">
          <button className={kind === 'metal' ? 'on' : ''} aria-pressed={kind === 'metal'}
            onClick={() => setKind('metal')}>gave metal</button>
          <button className={kind === 'cash' ? 'on' : ''} aria-pressed={kind === 'cash'}
            onClick={() => setKind('cash')}>gave cash</button>
        </span>
        <StampPick category={category} stamp={stamp}
          onCategory={(c) => { setCategory(c); setStamp(''); setRateEdit(null); }} onStamp={setStamp} />
        {kind === 'metal'
          ? <input aria-label="Gross grams given" inputMode="decimal" placeholder="gross g" value={gross} onChange={(e) => setGross(e.target.value)} style={{ width: 100 }} />
          : <input aria-label="Cash given ₹" inputMode="decimal" placeholder="cash ₹" value={cash} onChange={(e) => setCash(e.target.value)} style={{ width: 120 }} />}
        <span className="arrow">@ ₹/g fine ✎</span>
        <input aria-label="Rate ₹ per gram of fine metal" inputMode="decimal" value={rateStr} onChange={(e) => setRateEdit(e.target.value)} style={{ width: 100 }} />
        {rateEdit !== null && rateEdit !== market && (
          <button className="dir" style={{ padding: '5px 10px', cursor: 'pointer' }} onClick={() => setRateEdit(null)}>reset</button>
        )}
        <span className="arrow">=</span>
        <span className="res">
          {!valid ? '—'
            : kind === 'metal'
              ? `credit ${fmtPaise(creditPaise)} · fine ${fmtFineGrams(fineUg)} g`
              : `credit ${fmtFineGrams(fineUg)} g fine (${fmtFineGrams(creditGrossUg)} g gross)`}
        </span>
        <button className="post" disabled={!valid || dep.loading} onClick={() => void submit()}>
          {dep.loading ? 'Posting…' : 'Post deposit'}
        </button>
      </div>
      {!market && !rates.loading && <div className="blocked" style={{ color: 'var(--mut)' }}>No market rate set for this metal — enter the rate.</div>}
    </div>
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
  // The conversion moves value out of the SOURCE pot into the other one. Whichever side owes it, the
  // backend picks the matching pair of legs, so a balance at or past zero is never a blocker.
  const source = !pots ? 0 : direction === 'metalToCash' ? (category === 'gold' ? pots.goldFineUg : pots.silverFineUg) : pots.cashPaise;
  const who = source > 0 ? 'the party owes this — it moves to what they owe in' : 'the shop owes this — it moves to what the shop owes in';
  const valid = stampsFor(category).includes(stamp) && grossUg >= 1 && ratePaisePerG >= 1;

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
    <div className="composer">
      <div className="ct">Convert metal ↔ cash · today's rate, editable</div>
      {conv.error && <div className="jz-alert">{conv.error}</div>}
      {rates.error && <div className="jz-alert">{rates.error}</div>}
      <div className="crow">
        <span className="dir">
          <button className={direction === 'metalToCash' ? 'on' : ''} aria-pressed={direction === 'metalToCash'}
            onClick={() => setDirection('metalToCash')}>metal → cash</button>
          <button className={direction === 'cashToMetal' ? 'on' : ''} aria-pressed={direction === 'cashToMetal'}
            onClick={() => setDirection('cashToMetal')}>cash → metal</button>
        </span>
        <StampPick category={category} stamp={stamp}
          onCategory={(c) => { setCategory(c); setStamp(''); setRateEdit(null); }} onStamp={setStamp} />
        <input aria-label="Gross grams" inputMode="decimal" placeholder="gross g" value={gross} onChange={(e) => setGross(e.target.value)} style={{ width: 100 }} />
        <span className="arrow">× ₹/g ✎</span>
        <input aria-label="Rate ₹ per gram of fine metal" inputMode="decimal" value={rateStr} onChange={(e) => setRateEdit(e.target.value)} style={{ width: 100 }} />
        {rateEdit !== null && rateEdit !== market && (
          <button className="dir" style={{ padding: '5px 10px', cursor: 'pointer' }} onClick={() => setRateEdit(null)}>reset</button>
        )}
        <span className="arrow">=</span>
        <span className="res">{valid ? `${fmtPaise(previewPaise)} · fine ${fmtFineGrams(fineUg)} g` : '—'}</span>
        <button className="post" disabled={!valid || conv.loading} onClick={() => void submit()}>
          {conv.loading ? 'Posting…' : 'Post conversion'}
        </button>
      </div>
      {pots && <div className="blocked" style={{ color: 'var(--mut)' }}>{who} {direction === 'metalToCash' ? 'cash' : 'metal'}.</div>}
      {!market && !rates.loading && <div className="blocked" style={{ color: 'var(--mut)' }}>No market rate set for this metal — enter the rate.</div>}
    </div>
  );
}
