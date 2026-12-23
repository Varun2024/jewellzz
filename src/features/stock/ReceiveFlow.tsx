/* Receive — stock-in bill. Collects a ReceiveInput; all ledger/sign math lives in postReceive (electron/receive.ts).
 * The "balance after" panel is display-only. Pot sign: negative = the shop owes the party. */

import { useMemo, useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation } from '@/lib/useAsync';
import { fmtFineGrams, fmtPaise, gramsToUg, rupeesToPaise } from '@/lib/format';
import { fineWeightUg, fineWithWastageUg, stampsFor } from '@shared/purity';
import type { Item, Party, MetalRate } from '@shared/ipc';
import type { PartyPots } from '@shared/party-ledger';
import type { ReceiveInput } from '@shared/receive';
import { ReceiveLineRow, isMetal, wastageBpOf, labourPaiseOf, type LineDraft } from './ReceiveLineRow';

type Method = ReceiveInput['settlement']['method'];
interface GivenDraft { key: number; category: 'gold' | 'silver'; stamp: string; gross: string }

/** Balance chips in the mockup style: negative pot = the shop owes the party. */
function BalChips({ goldFineUg, silverFineUg, cashPaise }: { goldFineUg: number; silverFineUg: number; cashPaise: number }) {
  const g = (ug: number) => (ug < 0 ? 'owe ' : ug > 0 ? 'has ' : '');
  const c = cashPaise < 0 ? 'owe ' : cashPaise > 0 ? 'has ' : '';
  return (
    <div className="rz-bal">
      <span className="chip au"><span className="k">gold (fine)</span> {g(goldFineUg)}<b>{fmtFineGrams(Math.abs(goldFineUg))} g</b></span>
      <span className="chip ag"><span className="k">silver (fine)</span> {g(silverFineUg)}<b>{fmtFineGrams(Math.abs(silverFineUg))} g</b></span>
      <span className="chip"><span className="k">cash</span> {c}<b>{fmtPaise(Math.abs(cashPaise))}</b></span>
    </div>
  );
}

const toUg = (s: string) => (s.trim() === '' ? 0 : gramsToUg(Number(s)));
const toPaise = (s: string) => (s.trim() === '' ? 0 : rupeesToPaise(Number(s)));
const validNum = (s: string) => s.trim() === '' || (Number.isFinite(Number(s)) && Number(s) >= 0);
const todayIso = () => new Date().toLocaleDateString('en-CA');
const isoToSec = (d: string) => Math.floor(new Date(`${d}T00:00:00`).getTime() / 1000);
const emptyLine = (key: number): LineDraft => ({ key, item: null, stamp: '', gross: '', less: '', wastage: '', making: '', labourMode: 'per_gram', pcs: '', bhav: null });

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
  // Settlement is simultaneous: give metal and/or pay cash at once. "Leave owing"
  // is simply the state where nothing is settled yet, shown as a default-on box.
  const [given, setGiven] = useState<GivenDraft[]>([]);
  const [cashPaid, setCashPaid] = useState('');
  const [cashChannel, setCashChannel] = useState<'cash' | 'bank'>('cash');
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
  const labourOf = (l: LineDraft) => labourPaiseOf(l, netOf(l), l.bhav ?? autoBhavFor(l.item?.category, rates.data ?? []));

  const cashPaise = validNum(cashPaid) ? toPaise(cashPaid) : 0;
  const owing = given.length === 0 && cashPaise === 0;
  // Derived settlement method for the payload: cash/bank channel when cash is paid,
  // else metal when metal is given, else nothing settled (leave owing).
  const method: Method = cashPaise > 0 ? cashChannel : given.length > 0 ? 'metal' : 'owing';

  // Metal on the bill (or given back) must always record its obligation: lock includeMetal on.
  const metalLocked = given.length > 0 || lines.some((l) => !!l.item && isMetal(l.item.category));
  const includeMetal = metalLocked || includeMetalPref;

  // Bill totals, display only (backend derives its own).
  const totals = useMemo(() => {
    let gold = 0, silver = 0, making = 0, netGold = 0, netSilver = 0;
    for (const l of lines) {
      making += labourOf(l);
      const c = l.item?.category;
      if (c !== 'gold' && c !== 'silver') continue;
      const net = Math.max(0, netOf(l));
      // fine OWED on the bill: wastage is added to purity (metal, not cash)
      const f = l.stamp ? fineWithWastageUg(net, c, l.stamp, wastageBpOf(l.wastage)) : 0;
      if (c === 'gold') { gold += f; netGold += net; } else { silver += f; netSilver += net; }
    }
    let givenGold = 0, givenSilver = 0;
    for (const g of given) {
      const f = g.stamp ? fineWeightUg(toUg(g.gross), g.category, g.stamp) : 0;
      if (g.category === 'gold') givenGold += f; else givenSilver += f;
    }
    const cash = validNum(cashPaid) ? toPaise(cashPaid) : 0;
    return { gold, silver, making, netGold, netSilver, givenGold, givenSilver, cash };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, given, cashPaid, rates.data]);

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
      if (![l.gross, l.less, l.making, l.wastage, l.pcs].every(validNum) || Number(l.wastage || 0) > 100 || (l.bhav !== null && !validNum(l.bhav))) return `${n}enter valid numbers.`;
      if (toUg(l.gross) < 1) return `${n}enter gross weight.`;
      if (toUg(l.less) >= toUg(l.gross)) return `${n}less must be below gross.`;
      if (isMetal(l.item.category) && !stampsFor(l.item.category).includes(l.stamp)) return `${n}pick a stamp.`;
    }
    for (const g of given) {
      if (!validNum(g.gross) || toUg(g.gross) < 1 || !stampsFor(g.category).includes(g.stamp)) return 'Metal given: enter stamp and weight.';
    }
    if (cashPaid.trim() !== '' && (!validNum(cashPaid) || toPaise(cashPaid) < 1)) return 'Enter a valid cash amount, or clear it.';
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
        makingPaise: labourOf(l),
        wastageBp: isMetal(l.item!.category) ? wastageBpOf(l.wastage) : 0,
      })),
      settlement: {
        metalGiven: includeMetal ? given.map((g) => ({ category: g.category, stamp: g.stamp, grossUg: toUg(g.gross) })) : [],
        cashPaidPaise: cashPaise,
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

  const loadErr = parties.error ?? items.error ?? rates.error;
  const oweText = (ug: number) => `${ug < 0 ? 'owe ' : ug > 0 ? 'has ' : ''}${fmtFineGrams(Math.abs(ug))} g`;
  const oweCash = (p: number) => `${p < 0 ? 'owe ' : p > 0 ? 'has ' : ''}${fmtPaise(Math.abs(p))}`;

  return (
    <>
      {loadErr && <div className="jz-alert">{loadErr}</div>}
      {pots.error && <div className="jz-alert">{pots.error}</div>}
      {post.error && <div className="jz-alert">{post.error}</div>}

      <div className="rz-frame">
        <div className="rz-head">
          <div className="rz-party">
            <select aria-label="Party" value={partyId ?? ''}
              onChange={(e) => setPartyId(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Pick supplier…</option>
              {suppliers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            {pots.loading && partyId ? <div className="rz-bal"><span className="chip"><span className="k">loading…</span></span></div>
              : pots.data ? <BalChips goldFineUg={pots.data.goldFineUg} silverFineUg={pots.data.silverFineUg} cashPaise={pots.data.cashPaise} />
              : null}
          </div>
          <div className="spacer" />
          <label className="rz-fld">date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
          <label className="rz-fld">bill / challan<input value={billNo} maxLength={40} onChange={(e) => setBillNo(e.target.value)} /></label>
          <div className="rz-fld">tax
            <div className="rz-toggle">
              <button className={gst ? '' : 'on'} aria-pressed={!gst} onClick={() => setGst(false)}>Non-GST</button>
              <button className={gst ? 'on' : ''} aria-pressed={gst} onClick={() => setGst(true)}>GST</button>
            </div>
          </div>
        </div>

        <table className="lines">
          <thead><tr>
            <th>item</th><th>stamp</th><th>gross</th><th>less</th><th>net</th>
            <th>wastage %</th><th>labour</th><th>bhav ₹/g (fine)</th><th />
          </tr></thead>
          <tbody>
            {lines.map((l, idx) => (
              <ReceiveLineRow key={l.key} line={l} items={items.data ?? []}
                autoBhav={autoBhavFor(l.item?.category, rates.data ?? [])} netUg={netOf(l)}
                isLast={idx === lines.length - 1}
                onEnterAddLine={() => setLines((ls) => [...ls, emptyLine(nextKey())])}
                onChange={(p) => patchLine(l.key, p)}
                onRemove={() => setLines((ls) => (ls.length > 1 ? ls.filter((x) => x.key !== l.key) : ls))}
                onItemCreated={() => setItemRev((r) => r + 1)} />
            ))}
          </tbody>
        </table>
        <button className="addline" onClick={() => setLines((ls) => [...ls, emptyLine(nextKey())])}>＋ add item line</button>

        <div className="rz-settle">
          <div className="settle-l">
            <div className="lbl">Settlement — give metal and / or pay cash</div>
            <label className="rz-check" style={{ marginBottom: 10 }}>
              <input type="checkbox" checked={owing}
                onChange={() => { if (!owing) { setGiven([]); setCashPaid(''); } }} />
              Leave owing{owing ? ' — nothing settled now, the full bill stays owing' : ' (clears the entries below)'}
            </label>

            <div className="lbl">Metal given to the party</div>
            {given.map((g) => (
              <div key={g.key} className="given-row">
                <select aria-label="Metal" value={g.category}
                  onChange={(e) => { const c = e.target.value as 'gold' | 'silver'; patchGiven(g.key, { category: c, stamp: '' }); }}>
                  <option value="gold">gold</option><option value="silver">silver</option>
                </select>
                <select aria-label="Stamp" value={g.stamp} onChange={(e) => patchGiven(g.key, { stamp: e.target.value })}>
                  <option value="">stamp</option>
                  {stampsFor(g.category).map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
                <input aria-label="Gross grams given" inputMode="decimal" placeholder="gross g" value={g.gross}
                  onChange={(e) => patchGiven(g.key, { gross: e.target.value })} style={{ width: 110 }} />
                <button className="icbtn" aria-label="Remove" onClick={() => setGiven((gs) => gs.filter((x) => x.key !== g.key))}>×</button>
              </div>
            ))}
            <button className="pull" onClick={() => setGiven((gs) => [...gs, { key: nextKey(), category: 'gold', stamp: '', gross: '' }])}>＋ add metal given</button>

            {given.length > 0 && (
              <>
                <div className="lbl" style={{ marginTop: 14 }}>Conversion — fine metal</div>
                <div className="conv">
                  <div className="r"><span className="k">Fine on bill (Au / Ag)</span><span>{fmtFineGrams(totals.gold)} / {fmtFineGrams(totals.silver)} g</span></div>
                  <div className="r"><span className="k">Metal given (fine Au / Ag)</span><span>{fmtFineGrams(totals.givenGold)} / {fmtFineGrams(totals.givenSilver)} g</span></div>
                  <div className="r" style={{ fontWeight: 700 }}><span className="k">Net to party (fine gold)</span><span>{fmtFineGrams(totals.gold - totals.givenGold)} g</span></div>
                </div>
              </>
            )}

            <div className="lbl" style={{ marginTop: 14 }}>Cash paid</div>
            <div className="given-row">
              <input aria-label="Cash paid ₹" inputMode="decimal" placeholder="₹ 0" value={cashPaid}
                onChange={(e) => setCashPaid(e.target.value)} style={{ width: 140 }} />
              <div className="rz-toggle">
                <button className={cashChannel === 'cash' ? 'on' : ''} aria-pressed={cashChannel === 'cash'}
                  onClick={() => setCashChannel('cash')}>Cash</button>
                <button className={cashChannel === 'bank' ? 'on' : ''} aria-pressed={cashChannel === 'bank'}
                  onClick={() => setCashChannel('bank')}>Bank / UPI</button>
              </div>
            </div>
          </div>

          <div className="settle-r">
            <div className="lbl">Bill totals — per metal</div>
            <div className="tot">
              <div className="r"><span className="k">Fine gold (incl. wastage)</span><span>{fmtFineGrams(totals.gold)} g</span></div>
              <div className="r"><span className="k">Fine silver (incl. wastage)</span><span>{fmtFineGrams(totals.silver)} g</span></div>
              <div className="r"><span className="k">Cash (labour)</span><span>{fmtPaise(totals.making)}</span></div>
              {cashPaise > 0 && <div className="r"><span className="k">Paid now ({cashChannel === 'bank' ? 'bank / UPI' : 'cash'})</span><span>{fmtPaise(totals.cash)}</span></div>}
              <div className="r big"><span className="k">Total</span><span>{fmtFineGrams(totals.gold)} g Au<br />+ {fmtPaise(totals.making)}</span></div>
            </div>
            <label className="rz-check">
              <input type="checkbox" checked={includeMetal} disabled={metalLocked} onChange={(e) => setIncludeMetal(e.target.checked)} />
              include metal in this transaction{metalLocked ? ' (tracked on this bill)' : ''}
            </label>
            <div className="after">
              <div className="t">Balance after</div>
              {after ? (
                <div className="bal">
                  <span className="chip au"><span className="k">gold (fine)</span> <b>{oweText(after.goldFineUg)}</b></span>
                  <span className="chip ag"><span className="k">silver (fine)</span> <b>{oweText(after.silverFineUg)}</b></span>
                  <span className="chip"><span className="k">cash</span> <b>{oweCash(after.cashPaise)}</b></span>
                </div>
              ) : <span style={{ color: 'var(--mut)', fontSize: 13 }}>Pick a party to preview.</span>}
            </div>
          </div>
        </div>

        <div className="cta">
          <button className="go" disabled={!!err || post.loading} onClick={() => void submit()}>
            {post.loading ? 'Posting…' : 'Post to stock + party ledger'}
          </button>
          <button className="sec" onClick={onDone}>Cancel</button>
          {err && <span className="note">{err}</span>}
        </div>
      </div>
    </>
  );
}
