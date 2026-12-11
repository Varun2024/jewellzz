/* Receive — stock-in bill. Collects a ReceiveInput; all ledger/sign math lives in postReceive (electron/receive.ts).
 * The "balance after" panel is display-only. Pot sign: negative = the shop owes the party. */

import { useMemo, useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation } from '@/lib/useAsync';
import { fmtFineGrams, fmtPaise, gramsToUg, rupeesToPaise } from '@/lib/format';
import { Sheet, Progress, InlineAlert } from '@/components/ui';
import { fineWeightUg, stampsFor } from '@shared/purity';
import type { Item, Party, MetalRate } from '@shared/ipc';
import type { PartyPots } from '@shared/party-ledger';
import type { ReceiveInput } from '@shared/receive';
import { PotChips } from './PotChips';
import { ReceiveLineRow, isMetal, type LineDraft } from './ReceiveLineRow';

type Method = ReceiveInput['settlement']['method'];
const METHODS: { id: Method; label: string }[] = [
  { id: 'metal', label: 'Metal exchange' },
  { id: 'cash', label: 'Cash' },
  { id: 'bank', label: 'Bank / UPI' },
  { id: 'owing', label: 'Leave owing' },
];
interface GivenDraft { key: number; category: 'gold' | 'silver'; stamp: string; gross: string }

const mono = { fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' } as const;
const mute = { color: 'var(--text-mute)', fontSize: 'var(--t-sm)' } as const;
const label = { ...mute, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 'var(--s2)' } as const;

const toUg = (s: string) => (s.trim() === '' ? 0 : gramsToUg(Number(s)));
const toPaise = (s: string) => (s.trim() === '' ? 0 : rupeesToPaise(Number(s)));
const validNum = (s: string) => s.trim() === '' || (Number.isFinite(Number(s)) && Number(s) >= 0);
const todayIso = () => new Date().toLocaleDateString('en-CA');
const isoToSec = (d: string) => Math.floor(new Date(`${d}T00:00:00`).getTime() / 1000);
const emptyLine = (key: number): LineDraft => ({ key, item: null, stamp: '', gross: '', less: '', making: '', bhav: null });

/** 24K gold / 999 silver rate in ₹/g as a string, or '' when none is set. */
function autoBhavFor(category: string | undefined, rates: MetalRate[]): string {
  const stamp = category === 'gold' ? '24k' : category === 'silver' ? '999' : null;
  const r = stamp && rates.find((x) => x.category === category && x.stamp === stamp);
  return r ? String(r.ratePaisePerG / 100) : '';
}

export function ReceiveFlow({ onDone }: { onDone: () => void }) {
  const [partyId, setPartyId] = useState<number | null>(null);
  const [billNo, setBillNo] = useState('');
  const [date, setDate] = useState(todayIso);
  const [gst, setGst] = useState(false);
  const [lines, setLines] = useState<LineDraft[]>([emptyLine(1)]);
  const [method, setMethod] = useState<Method>('owing');
  const [given, setGiven] = useState<GivenDraft[]>([]);
  const [cashPaid, setCashPaid] = useState('');
  const [includeMetalPref, setIncludeMetal] = useState(true);
  const [seq, setSeq] = useState(2);
  const [itemRev, setItemRev] = useState(0);

  const parties = useAsync<Party[]>(() => invoke(CH.partiesList), []);
  const items = useAsync<Item[]>(() => invoke(CH.itemsList), [itemRev]);
  const rates = useAsync<MetalRate[]>(() => invoke(CH.ratesList), []);
  const pots = useAsync<PartyPots | null>(
    () => (partyId ? invoke(CH.partyPots, { partyId }) : Promise.resolve(null)), [partyId]);
  const post = useMutation<ReceiveInput, { billId: number }>((p) => invoke(CH.receivePost, p));

  const suppliers = (parties.data ?? []).filter((p) => p.role !== 'customer');
  const nextKey = () => { setSeq((s) => s + 1); return seq; };
  const patchLine = (key: number, patch: Partial<LineDraft>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const patchGiven = (key: number, patch: Partial<GivenDraft>) =>
    setGiven((gs) => gs.map((g) => (g.key === key ? { ...g, ...patch } : g)));

  const netOf = (l: LineDraft) => toUg(l.gross) - toUg(l.less);

  // Metal on the bill (or paying in metal) must always record its obligation: lock includeMetal on.
  const metalLocked = method === 'metal' || lines.some((l) => !!l.item && isMetal(l.item.category));
  const includeMetal = metalLocked || includeMetalPref;

  // Bill totals, display only (backend derives its own).
  const totals = useMemo(() => {
    let gold = 0, silver = 0, making = 0, netGold = 0, netSilver = 0;
    for (const l of lines) {
      making += toPaise(l.making);
      const c = l.item?.category;
      if (c !== 'gold' && c !== 'silver') continue;
      const net = Math.max(0, netOf(l));
      const f = l.stamp ? fineWeightUg(net, c, l.stamp) : 0;
      if (c === 'gold') { gold += f; netGold += net; } else { silver += f; netSilver += net; }
    }
    let givenGold = 0, givenSilver = 0;
    if (method === 'metal') {
      for (const g of given) {
        const f = g.stamp ? fineWeightUg(toUg(g.gross), g.category, g.stamp) : 0;
        if (g.category === 'gold') givenGold += f; else givenSilver += f;
      }
    }
    const cash = method === 'cash' || method === 'bank' ? toPaise(cashPaid) : 0;
    return { gold, silver, making, netGold, netSilver, givenGold, givenSilver, cash };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, given, method, cashPaid]);

  // Receiving credits the party (shop owes more → more negative); metal given / cash paid debit it back.
  const after = pots.data && {
    goldFineUg: pots.data.goldFineUg - (includeMetal ? totals.gold - totals.givenGold : 0),
    silverFineUg: pots.data.silverFineUg - (includeMetal ? totals.silver - totals.givenSilver : 0),
    cashPaise: pots.data.cashPaise - totals.making + totals.cash,
  };

  function problem(): string | null {
    if (!partyId) return 'Pick a party.';
    if (!billNo.trim()) return 'Enter the bill / challan number.';
    for (const [i, l] of lines.entries()) {
      const n = `Line ${i + 1}: `;
      if (!l.item) return `${n}pick a design.`;
      if (![l.gross, l.less, l.making].every(validNum) || (l.bhav !== null && !validNum(l.bhav))) return `${n}enter valid numbers.`;
      if (toUg(l.gross) < 1) return `${n}enter gross weight.`;
      if (toUg(l.less) >= toUg(l.gross)) return `${n}less must be below gross.`;
      if (isMetal(l.item.category) && !stampsFor(l.item.category).includes(l.stamp)) return `${n}pick a stamp.`;
    }
    if (method === 'metal') {
      for (const g of given) {
        if (!validNum(g.gross) || toUg(g.gross) < 1 || !stampsFor(g.category).includes(g.stamp)) return 'Metal given: enter stamp and weight.';
      }
    }
    if ((method === 'cash' || method === 'bank') && (!validNum(cashPaid) || toPaise(cashPaid) < 1)) return 'Enter the amount paid.';
    return null;
  }
  const err = problem();

  async function submit() {
    if (err || !partyId) return;
    const sec = isoToSec(date);
    const payload: ReceiveInput = {
      partyId,
      billNo: billNo.trim(),
      docType: gst ? 'gst' : 'challan',
      billDate: sec,
      lines: lines.map((l) => ({
        itemId: l.item!.id,
        stamp: isMetal(l.item!.category) ? l.stamp : null,
        receivedWtUg: toUg(l.gross),
        panniWtUg: toUg(l.less),
        purchaseDate: sec,
        purchaseBhavPaise: isMetal(l.item!.category) ? toPaise(l.bhav ?? autoBhavFor(l.item!.category, rates.data ?? [])) : 0,
        makingPaise: toPaise(l.making),
      })),
      settlement: {
        metalGiven: method === 'metal' ? given.map((g) => ({ category: g.category, stamp: g.stamp, grossUg: toUg(g.gross) })) : [],
        cashPaidPaise: method === 'cash' || method === 'bank' ? toPaise(cashPaid) : 0,
        method,
        includeMetal,
      },
    };
    try {
      await post.run(payload);
      await pots.reload();
      onDone();
    } catch { /* surfaced via post.error */ }
  }

  const loading = parties.loading || items.loading || rates.loading;
  const loadErr = parties.error ?? items.error ?? rates.error;
  const th = { textAlign: 'right', ...mute, fontWeight: 500, padding: 'var(--s2)' } as const;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)', padding: 'var(--container-pad)' }}>
      {loading && <Progress />}
      {loadErr && <InlineAlert message={loadErr} onDismiss={() => { void parties.reload(); void items.reload(); void rates.reload(); }} />}
      {post.error && <InlineAlert message={post.error} onDismiss={post.clearError} />}

      <Sheet title="Receive — new bill">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--s4)', alignItems: 'flex-end' }}>
          <div>
            <div style={label}>Party</div>
            <select className="input" aria-label="Party" value={partyId ?? ''} style={{ minWidth: 220 }}
              onChange={(e) => setPartyId(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Pick supplier…</option>
              {suppliers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <div style={{ marginTop: 'var(--s2)', minHeight: 26 }}>
              {pots.loading && partyId ? <Progress /> : pots.data
                ? <PotChips goldFineUg={pots.data.goldFineUg} silverFineUg={pots.data.silverFineUg} cashPaise={pots.data.cashPaise} />
                : null}
            </div>
            {pots.error && <InlineAlert message={pots.error} onDismiss={() => void pots.reload()} />}
          </div>
          <div style={{ flex: 1 }} />
          <label><div style={label}>Date</div>
            <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} style={mono} /></label>
          <label><div style={label}>Bill / challan</div>
            <input className="input" value={billNo} maxLength={40} onChange={(e) => setBillNo(e.target.value)} style={mono} /></label>
          <div><div style={label}>Tax</div>
            <div style={{ display: 'flex', gap: 'var(--s1)' }}>
              <button className={gst ? 'btn' : 'btn btn--primary'} aria-pressed={!gst} onClick={() => setGst(false)}>Non-GST</button>
              <button className={gst ? 'btn btn--primary' : 'btn'} aria-pressed={gst} onClick={() => setGst(true)}>GST</button>
            </div></div>
        </div>
      </Sheet>

      <Sheet title="Items" flush>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr>
            <th style={{ ...th, textAlign: 'left' }}>Design</th><th style={th}>Stamp</th><th style={th}>Gross g</th>
            <th style={th}>Less g</th><th style={th}>Net → fine</th><th style={th}>Labour + wastage ₹</th>
            <th style={th}>Bhav ₹/g (fine)</th><th />
          </tr></thead>
          <tbody>
            {lines.map((l) => (
              <ReceiveLineRow key={l.key} line={l} items={items.data ?? []}
                autoBhav={autoBhavFor(l.item?.category, rates.data ?? [])} netUg={netOf(l)}
                onChange={(p) => patchLine(l.key, p)}
                onRemove={() => setLines((ls) => (ls.length > 1 ? ls.filter((x) => x.key !== l.key) : ls))}
                onItemCreated={() => setItemRev((r) => r + 1)} />
            ))}
          </tbody>
        </table>
        <div style={{ padding: 'var(--s3)' }}>
          <button className="btn" onClick={() => setLines((ls) => [...ls, emptyLine(nextKey())])}>＋ Add item line</button>
        </div>
      </Sheet>

      <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'flex-start' }}>
        <div style={{ flex: 1.2 }}>
          <Sheet title="How is this settled?">
            <div style={{ display: 'flex', gap: 'var(--s2)', flexWrap: 'wrap', marginBottom: 'var(--s3)' }}>
              {METHODS.map((m) => (
                <button key={m.id} className={method === m.id ? 'btn btn--primary' : 'btn'} aria-pressed={method === m.id}
                  onClick={() => setMethod(m.id)}>{m.label}</button>
              ))}
            </div>
            {method === 'metal' && (
              <div>
                <div style={label}>Metal given to the party</div>
                {given.map((g) => (
                  <div key={g.key} style={{ display: 'flex', gap: 'var(--s2)', marginBottom: 'var(--s2)' }}>
                    <select className="input" aria-label="Metal" value={g.category} style={{ width: 'auto' }}
                      onChange={(e) => { const c = e.target.value as 'gold' | 'silver'; patchGiven(g.key, { category: c, stamp: '' }); }}>
                      <option value="gold">gold</option><option value="silver">silver</option>
                    </select>
                    <select className="input" aria-label="Stamp" value={g.stamp} style={{ width: 90 }} onChange={(e) => patchGiven(g.key, { stamp: e.target.value })}>
                      <option value="">stamp</option>
                      {stampsFor(g.category).map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                    <input className="input" aria-label="Gross grams given" inputMode="decimal" placeholder="gross g" value={g.gross}
                      onChange={(e) => patchGiven(g.key, { gross: e.target.value })} style={{ ...mono, textAlign: 'right', width: 110 }} />
                    <button className="btn" aria-label="Remove" onClick={() => setGiven((gs) => gs.filter((x) => x.key !== g.key))}>×</button>
                  </div>
                ))}
                <button className="btn" onClick={() => setGiven((gs) => [...gs, { key: nextKey(), category: 'gold', stamp: '', gross: '' }])}>＋ Add metal given</button>
              </div>
            )}
            {(method === 'cash' || method === 'bank') && (
              <label><div style={label}>{method === 'cash' ? 'Cash paid ₹' : 'Paid by bank / UPI ₹'}</div>
                <input className="input" inputMode="decimal" value={cashPaid} onChange={(e) => setCashPaid(e.target.value)}
                  style={{ ...mono, textAlign: 'right', width: 160 }} /></label>
            )}
            {method === 'owing' && <div style={mute}>Nothing paid now — the full bill stays owing.</div>}
          </Sheet>
        </div>

        <div style={{ flex: 1 }}>
          <Sheet title="Bill totals — per metal">
            <div style={{ ...mono, display: 'grid', gridTemplateColumns: '1fr auto', rowGap: 'var(--s2)' }}>
              <span style={mute}>Fine gold</span><span>{fmtFineGrams(totals.gold)} g</span>
              <span style={mute}>Fine silver</span><span>{fmtFineGrams(totals.silver)} g</span>
              <span style={mute}>Cash (labour, wastage)</span><span>{fmtPaise(totals.making)}</span>
              {method === 'metal' && <><span style={mute}>Metal given (fine Au / Ag)</span>
                <span>{fmtFineGrams(totals.givenGold)} / {fmtFineGrams(totals.givenSilver)} g</span></>}
              {(method === 'cash' || method === 'bank') && <><span style={mute}>Paid now</span><span>{fmtPaise(totals.cash)}</span></>}
            </div>
            <label style={{ ...mute, display: 'flex', gap: 'var(--s2)', alignItems: 'center', margin: 'var(--s3) 0' }}>
              <input type="checkbox" checked={includeMetal} disabled={metalLocked} onChange={(e) => setIncludeMetal(e.target.checked)} />
              include metal in this transaction{metalLocked ? ' (metal is tracked on this bill)' : ''}
            </label>
            <div style={label}>Balance after</div>
            {after ? <PotChips {...after} /> : <span style={mute}>Pick a party to preview.</span>}
          </Sheet>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'center' }}>
        <button className="btn btn--primary" disabled={!!err || post.loading} onClick={() => void submit()}>
          {post.loading ? 'Posting…' : 'Post to stock + party ledger'}
        </button>
        <button className="btn" onClick={onDone}>Cancel</button>
        {err && <span style={mute}>{err}</span>}
      </div>
    </div>
  );
}
