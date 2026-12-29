/* Parties / Ledger — per-party gold / silver / cash pots and the append-only movement history.
 * Sign convention (locked): Σ(debit − credit); NEGATIVE = the shop owes the party.
 * Read-only here except the two forms in PartyActions, which post via partyPay / partyConvert. */

import { useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync } from '@/lib/useAsync';
import { fmtFineGrams, fmtPaise } from '@/lib/format';
import { fineWeightUg } from '@shared/purity';
import type { Party } from '@shared/ipc';
import type { PartyPots } from '@shared/party-ledger';
import { PaymentForm, ConversionForm, DepositForm } from './PartyActions';
import { PartyModal } from '../masters/PartyModal';

interface LedgerRow {
  id: number; ts: number; refType: string; kind: 'cash' | 'metal';
  category: string | null; stamp: string | null; debit: number; credit: number; note: string | null; balance: number;
}
type Panel = 'payment' | 'conversion' | 'deposit' | null;
// Which slice of the movements to show — gold / silver / cash are never netted together.
type LedgerView = 'all' | 'gold' | 'silver' | 'cash';

/** Signed delta, same direction as the pots: − = we owe more (red), + = we owe less (green). */
function Delta({ value, text }: { value: number; text: string }) {
  if (value === 0) return <span style={{ color: 'var(--mut)' }}>—</span>;
  return <span className={value < 0 ? 'pos' : 'neg'}>{value < 0 ? '−' : '+'}{text}</span>;
}

const fineOf = (r: LedgerRow, ug: number) => fineWeightUg(ug, r.category ?? '', r.stamp ?? '');
const dateOf = (ts: number) => new Date(ts * 1000).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
const label = (r: LedgerRow) =>
  `${r.refType}${r.kind === 'metal' ? ` — ${r.category} ${r.stamp}` : ''}${r.note ? ` · ${r.note}` : ''}`;
const moneyText = (n: number) => `${n < 0 ? '−' : ''}${fmtPaise(Math.abs(n))}`;
// negative pot = the shop owes the party; positive = the party owes the shop
const oweTag = (v: number) => (v < 0 ? 'owe ' : v > 0 ? 'due ' : '');
const potNote = (v: number) => (v < 0 ? 'we owe' : v > 0 ? 'they owe' : '');

/** `opening` = cash pot minus the ledger's cash deltas; ledgerParty's running cash balance starts at 0. */
function History({ rows, opening, view }: { rows: LedgerRow[]; opening: number; view: LedgerView }) {
  // gold/silver/cash are separate ledgers — filter the blended movement list by view.
  const filtered = view === 'all' ? rows
    : view === 'cash' ? rows.filter((r) => r.kind === 'cash')
    : rows.filter((r) => r.kind === 'metal' && r.category === view);
  // The opening cash balance only belongs in the cash and all views.
  const showOpening = (view === 'all' || view === 'cash') ? opening : 0;
  if (filtered.length === 0 && showOpening === 0) return <div className="jz-state">No movements in this ledger.</div>;
  return (
    <table className="lg">
      <thead><tr>
        <th>date</th><th>movement</th><th>metal Δ (fine g)</th><th>cash Δ</th><th>balance</th>
      </tr></thead>
      <tbody>
        {[...filtered].reverse().map((r) => {
          const net = r.debit - r.credit;
          const fine = r.kind === 'metal' ? fineOf(r, net) : 0;
          return (
            <tr key={r.id}>
              <td>{dateOf(r.ts)}</td>
              <td className="w">{label(r)}</td>
              <td>{r.kind === 'metal' ? <Delta value={net} text={fmtFineGrams(Math.abs(fine))} /> : <span style={{ color: 'var(--mut)' }}>—</span>}</td>
              <td>{r.kind === 'cash' ? <Delta value={net} text={fmtPaise(Math.abs(net))} /> : <span style={{ color: 'var(--mut)' }}>—</span>}</td>
              <td className="runbal">
                {r.kind === 'metal'
                  ? `${r.category} ${r.stamp}: ${r.balance < 0 ? '−' : ''}${fmtFineGrams(Math.abs(fineOf(r, r.balance)))} g`
                  : moneyText(r.balance + opening)}
              </td>
            </tr>
          );
        })}
        {showOpening !== 0 && (
          <tr>
            <td>—</td>
            <td className="w">Opening balance</td>
            <td><span style={{ color: 'var(--mut)' }}>—</span></td>
            <td><Delta value={showOpening} text={fmtPaise(Math.abs(showOpening))} /></td>
            <td className="runbal">{moneyText(showOpening)}</td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

function MiniChips({ pots }: { pots: PartyPots }) {
  const settled = pots.goldFineUg === 0 && pots.silverFineUg === 0 && pots.cashPaise === 0;
  return (
    <div className="mini">
      {pots.goldFineUg !== 0 && <span className="au">Au {oweTag(pots.goldFineUg)}<b>{fmtFineGrams(Math.abs(pots.goldFineUg))}</b></span>}
      {pots.silverFineUg !== 0 && <span className="ag">Ag {oweTag(pots.silverFineUg)}<b>{fmtFineGrams(Math.abs(pots.silverFineUg))}</b></span>}
      {pots.cashPaise !== 0 && <span>{oweTag(pots.cashPaise)}<b>{fmtPaise(Math.abs(pots.cashPaise))}</b></span>}
      {settled && <span>settled</span>}
    </div>
  );
}

/** onNewBill opens a stock-in bill for a supplier; onNewSale opens a sale bill for a customer. */
export function PartiesLedger({ onNewBill, onNewSale }: { onNewBill?: (partyId: number) => void; onNewSale?: (partyId: number) => void }) {
  const [partyId, setPartyId] = useState<number | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [query, setQuery] = useState('');
  const [view, setView] = useState<LedgerView>('all');
  const [modal, setModal] = useState<'new' | 'edit' | null>(null);
  // the movement history lives on its own page, opened from a small link on the party
  const [trail, setTrail] = useState(false);

  const parties = useAsync<Party[]>(() => invoke(CH.partiesList), []);
  const potsAll = useAsync<Record<number, PartyPots>>(async () => {
    const list = parties.data ?? [];
    const all = await Promise.all(list.map((p) => invoke<PartyPots>(CH.partyPots, { partyId: p.id })));
    return Object.fromEntries(list.map((p, i) => [p.id, all[i]]));
  }, [parties.data]);
  const history = useAsync<LedgerRow[]>(
    () => (partyId ? invoke(CH.ledgerParty, { partyId }) : Promise.resolve([])), [partyId]);

  const selected = (parties.data ?? []).find((p) => p.id === partyId) ?? null;
  const pots = partyId ? potsAll.data?.[partyId] : undefined;
  const q = query.trim().toLowerCase();
  const shown = (parties.data ?? []).filter((p) => p.name.toLowerCase().includes(q));

  function refresh() { void potsAll.reload(); void history.reload(); }
  const posted = () => { setPanel(null); refresh(); };

  const opening = pots && history.data
    ? pots.cashPaise - history.data.filter((r) => r.kind === 'cash').reduce((a, r) => a + r.debit - r.credit, 0)
    : 0;

  return (
    <>
      {parties.error && <div className="jz-alert">{parties.error}</div>}
      {potsAll.error && <div className="jz-alert">{potsAll.error}</div>}

      {modal && (
        <PartyModal {...(modal === 'edit' && selected ? { party: selected } : { defaultRole: 'supplier' as const })}
          onClose={() => setModal(null)}
          onSaved={(p) => { setModal(null); setPartyId(p.id); void parties.reload(); }} />
      )}

      <div className="pz-frame">
        <div className="pz-body">
          <div className="plist">
            <div className="psearch">
              <input aria-label="Search parties" placeholder="🔍 search parties…" value={query} onChange={(e) => setQuery(e.target.value)} />
              <button className="act act--go" style={{ marginTop: 8, width: '100%' }} onClick={() => setModal('new')}>＋ New party</button>
            </div>
            <div className="plist-scroll">
              {parties.loading && <div className="jz-state">Loading…</div>}
              {!parties.loading && shown.length === 0 && <div className="jz-state">No parties.</div>}
              {shown.map((p) => {
                const pp = potsAll.data?.[p.id];
                return (
                  <button key={p.id} className={`prow${p.id === partyId ? ' sel' : ''}`} aria-pressed={p.id === partyId}
                    onClick={() => { setPartyId(p.id); setPanel(null); setTrail(false); }}>
                    <div className="nm">{p.name}</div>
                    <div className="ty">{p.role}</div>
                    {pp && <MiniChips pots={pp} />}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pdet">
            {!selected ? (
              <div className="jz-state" style={{ margin: 'auto' }}>Pick a party.</div>
            ) : trail ? (
              <>
                <div className="pdhead" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <button className="pull" style={{ margin: 0 }} onClick={() => setTrail(false)}>← {selected.name}</button>
                  <h3 style={{ margin: 0 }}>Audit trail <span className="ty">· every movement, newest first</span></h3>
                </div>
                <div className="led">
                  <div className="ledhead">
                    <span style={{ display: 'inline-flex', gap: 4 }}>
                      Movements —
                      {(['all', 'gold', 'silver', 'cash'] as LedgerView[]).map((v) => (
                        <button key={v} className={`chipbtn${view === v ? ' on' : ''}`} onClick={() => setView(v)} aria-pressed={view === v}>{v}</button>
                      ))}
                    </span>
                    <span>append-only · reversal = contra row</span>
                  </div>
                  {history.loading && <div className="jz-state">Loading…</div>}
                  {history.error && <div className="jz-alert">{history.error}</div>}
                  {history.data && pots && <History rows={history.data} opening={opening} view={view} />}
                </div>
              </>
            ) : (
              <>
                <div className="pdhead">
                  <h3>{selected.name} <span className="ty">· {selected.role}{selected.gstin ? ` · ${selected.gstin}` : ''}</span>
                    <button className="pull" style={{ margin: '0 0 0 10px' }} onClick={() => setModal('edit')}>edit</button>
                  </h3>
                  {pots ? (
                    <div className="pots">
                      <div className={`pot${pots.goldFineUg < 0 ? ' owe' : pots.goldFineUg > 0 ? ' due' : ''}`}>
                        <div className="k">gold · fine</div>
                        <div className="v">{fmtFineGrams(Math.abs(pots.goldFineUg))} <small>g {potNote(pots.goldFineUg)}</small></div>
                      </div>
                      <div className={`pot${pots.silverFineUg < 0 ? ' owe' : pots.silverFineUg > 0 ? ' due' : ''}`}>
                        <div className="k">silver · fine</div>
                        <div className="v">{fmtFineGrams(Math.abs(pots.silverFineUg))} <small>g {potNote(pots.silverFineUg)}</small></div>
                      </div>
                      <div className={`pot${pots.cashPaise < 0 ? ' owe' : pots.cashPaise > 0 ? ' due' : ''}`}>
                        <div className="k">cash</div>
                        <div className="v">{fmtPaise(Math.abs(pots.cashPaise))} <small>{potNote(pots.cashPaise)}</small></div>
                      </div>
                    </div>
                  ) : <div className="jz-state">Loading balances…</div>}
                </div>

                <div className="acts">
                  {/* the bill a party gets depends on who they are: a customer is sold to, a supplier is received from */}
                  {onNewSale && selected.role !== 'supplier' && <button className="act act--go" onClick={() => onNewSale(selected.id)}>＋ New sale bill</button>}
                  {onNewBill && selected.role !== 'customer' && <button className={`act${selected.role === 'supplier' ? ' act--go' : ''}`} onClick={() => onNewBill(selected.id)}>＋ New received bill</button>}
                  <button className={`act${panel === 'deposit' ? ' on' : ''}`} aria-pressed={panel === 'deposit'}
                    onClick={() => setPanel(panel === 'deposit' ? null : 'deposit')}>Record deposit</button>
                  <button className={`act${panel === 'payment' ? ' on' : ''}`} aria-pressed={panel === 'payment'}
                    onClick={() => setPanel(panel === 'payment' ? null : 'payment')}>Record payment</button>
                  <button className={`act${panel === 'conversion' ? ' on' : ''}`} aria-pressed={panel === 'conversion'}
                    onClick={() => setPanel(panel === 'conversion' ? null : 'conversion')}>Record conversion</button>
                </div>

                {panel === 'deposit' && <DepositForm partyId={selected.id} onPosted={posted} />}
                {panel === 'payment' && <PaymentForm partyId={selected.id} pots={pots} onPosted={posted} />}
                {panel === 'conversion' && <ConversionForm partyId={selected.id} pots={pots} onPosted={posted} />}

                <div className="pnote" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>{history.data ? `${history.data.length} movement${history.data.length === 1 ? '' : 's'} on record` : 'loading movements…'}</span>
                  <button className="pull" style={{ margin: 0 }} onClick={() => setTrail(true)}>audit trail →</button>
                </div>
                <div className="pnote">
                  Red = we owe the party · green = the party owes us, or what we owe going down. A balance can go either side of zero.
                  Gold and silver never net against cash.
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
