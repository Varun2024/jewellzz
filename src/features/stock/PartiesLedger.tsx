/* Parties / Ledger — per-party gold / silver / cash pots and the append-only movement history.
 * Sign convention (locked): Σ(debit − credit); NEGATIVE = the shop owes the party (PotChips "we owe").
 * Read-only here except the two forms in PartyActions, which post via partyPay / partyConvert. */

import { useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync } from '@/lib/useAsync';
import { fmtFineGrams, fmtPaise } from '@/lib/format';
import { Sheet, Progress, InlineAlert, Empty } from '@/components/ui';
import { fineWeightUg } from '@shared/purity';
import type { Party } from '@shared/ipc';
import type { PartyPots } from '@shared/party-ledger';
import { PotChips } from './PotChips';
import { PaymentForm, ConversionForm } from './PartyActions';

interface LedgerRow {
  id: number; ts: number; refType: string; kind: 'cash' | 'metal';
  category: string | null; stamp: string | null; debit: number; credit: number; note: string | null; balance: number;
}
type Panel = 'payment' | 'conversion' | null;

const mono = { fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' } as const;
const mute = { color: 'var(--text-mute)', fontSize: 'var(--t-sm)' } as const;
const th = { textAlign: 'right', ...mute, fontWeight: 500, padding: 'var(--s2)' } as const;
const td = { textAlign: 'right', padding: 'var(--s2)', borderTop: '1px solid var(--border)', ...mono } as const;

/** Signed delta, same direction as the pots: + = party owes more / we owe less, − = we owe more. */
function Delta({ value, text }: { value: number; text: string }) {
  if (value === 0) return <span style={mute}>—</span>;
  return <span style={{ color: value < 0 ? 'var(--neg)' : 'var(--pos)' }}>{value < 0 ? '−' : '+'}{text}</span>;
}

const fineOf = (r: LedgerRow, ug: number) => fineWeightUg(ug, r.category ?? '', r.stamp ?? '');
const dateOf = (ts: number) => new Date(ts * 1000).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
const label = (r: LedgerRow) =>
  `${r.refType}${r.kind === 'metal' ? ` — ${r.category} ${r.stamp}` : ''}${r.note ? ` · ${r.note}` : ''}`;

const moneyText = (n: number) => `${n < 0 ? '−' : ''}${fmtPaise(Math.abs(n))}`;

/** `opening` = cash pot minus the ledger's cash deltas (parties.opening_cash); ledgerParty's running cash balance starts at 0. */
function History({ rows, opening }: { rows: LedgerRow[]; opening: number }) {
  if (rows.length === 0 && opening === 0) return <Empty mark="ledger" title="No movements yet" />;
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--t-sm)' }}>
      <thead><tr>
        <th style={{ ...th, textAlign: 'left' }}>Date</th><th style={{ ...th, textAlign: 'left' }}>Movement</th>
        <th style={th}>Metal Δ fine g</th><th style={th}>Cash Δ</th><th style={th}>Balance</th>
      </tr></thead>
      <tbody>
        {[...rows].reverse().map((r) => {
          const net = r.debit - r.credit;
          const fine = r.kind === 'metal' ? fineOf(r, net) : 0;
          return (
            <tr key={r.id}>
              <td style={{ ...td, textAlign: 'left' }}>{dateOf(r.ts)}</td>
              <td style={{ ...td, textAlign: 'left', fontFamily: 'inherit' }}>{label(r)}</td>
              <td style={td}>{r.kind === 'metal' ? <Delta value={net} text={fmtFineGrams(Math.abs(fine))} /> : <span style={mute}>—</span>}</td>
              <td style={td}>{r.kind === 'cash' ? <Delta value={net} text={fmtPaise(Math.abs(net))} /> : <span style={mute}>—</span>}</td>
              <td style={{ ...td, color: 'var(--text-mute)' }}>
                {r.kind === 'metal'
                  ? `${r.category} ${r.stamp}: ${r.balance < 0 ? '−' : ''}${fmtFineGrams(Math.abs(fineOf(r, r.balance)))} g`
                  : moneyText(r.balance + opening)}
              </td>
            </tr>
          );
        })}
        {opening !== 0 && (
          <tr>
            <td style={{ ...td, textAlign: 'left' }}>—</td>
            <td style={{ ...td, textAlign: 'left', fontFamily: 'inherit' }}>Opening balance</td>
            <td style={td}><span style={mute}>—</span></td>
            <td style={td}><Delta value={opening} text={fmtPaise(Math.abs(opening))} /></td>
            <td style={{ ...td, color: 'var(--text-mute)' }}>{moneyText(opening)}</td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

export function PartiesLedger({ onNewBill }: { onNewBill: () => void }) {
  const [partyId, setPartyId] = useState<number | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [query, setQuery] = useState('');

  const parties = useAsync<Party[]>(() => invoke(CH.partiesList), []);
  // No batched pots channel: one read per party (small list in a single shop).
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

  return (
    <div style={{ display: 'flex', minHeight: 380 }}>
      <div style={{ width: '30%', borderRight: '1px solid var(--border)' }}>
        <div style={{ padding: 'var(--s3)', borderBottom: '1px solid var(--border)' }}>
          <input className="input" aria-label="Search parties" placeholder="search parties…" value={query}
            onChange={(e) => setQuery(e.target.value)} />
        </div>
        {parties.loading && <Progress />}
        {parties.error && <InlineAlert message={parties.error} onDismiss={() => void parties.reload()} />}
        {!parties.loading && !parties.error && shown.length === 0 && <Empty mark="ledger" title="No parties" />}
        {shown.map((p) => {
          const pp = potsAll.data?.[p.id];
          return (
            <button key={p.id} onClick={() => { setPartyId(p.id); setPanel(null); }} aria-pressed={p.id === partyId}
              style={{
                display: 'block', width: '100%', textAlign: 'left', cursor: 'pointer', padding: 'var(--s3)',
                border: 0, borderBottom: '1px solid var(--border)', color: 'inherit',
                background: p.id === partyId ? 'var(--surface)' : 'transparent',
                boxShadow: p.id === partyId ? 'inset 3px 0 0 var(--accent)' : 'none',
              }}>
              <div style={{ fontWeight: 600 }}>{p.name}</div>
              <div style={mute}>{p.role}</div>
              <div style={{ marginTop: 'var(--s2)', minHeight: 24 }}>
                {pp && <PotChips goldFineUg={pp.goldFineUg} silverFineUg={pp.silverFineUg} cashPaise={pp.cashPaise} />}
              </div>
            </button>
          );
        })}
      </div>

      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 'var(--s3)', padding: 'var(--container-pad)' }}>
        {!selected ? <Empty mark="ledger" title="Pick a party" /> : (
          <>
            <Sheet title={`${selected.name} · ${selected.role}`}>
              {potsAll.error && <InlineAlert message={potsAll.error} onDismiss={() => void potsAll.reload()} />}
              {pots ? <PotChips goldFineUg={pots.goldFineUg} silverFineUg={pots.silverFineUg} cashPaise={pots.cashPaise} /> : <Progress />}
              <div style={{ display: 'flex', gap: 'var(--s2)', marginTop: 'var(--s3)' }}>
                <button className="btn" onClick={onNewBill}>＋ New bill (receive)</button>
                <button className={panel === 'payment' ? 'btn btn--primary' : 'btn'} aria-pressed={panel === 'payment'}
                  onClick={() => setPanel(panel === 'payment' ? null : 'payment')}>Record payment</button>
                <button className={panel === 'conversion' ? 'btn btn--primary' : 'btn'} aria-pressed={panel === 'conversion'}
                  onClick={() => setPanel(panel === 'conversion' ? null : 'conversion')}>Record conversion</button>
              </div>
            </Sheet>
            {panel === 'payment' && <PaymentForm partyId={selected.id} pots={pots} onPosted={posted} />}
            {panel === 'conversion' && <ConversionForm partyId={selected.id} pots={pots} onPosted={posted} />}
            <Sheet title="Movements — newest first" flush>
              {history.loading && <Progress />}
              {history.error && <InlineAlert message={history.error} onDismiss={() => void history.reload()} />}
              {history.data && pots && (
                <History rows={history.data} opening={pots.cashPaise - history.data.filter((r) => r.kind === 'cash').reduce((a, r) => a + r.debit - r.credit, 0)} />
              )}
              <div style={{ ...mute, padding: 'var(--s3)' }}>
                Append-only; reversal = contra row. <span style={{ color: 'var(--neg)' }}>Red</span> = we owe the party,{' '}
                <span style={{ color: 'var(--pos)' }}>green</span> = party owes us. Gold and silver never net against cash.
              </div>
            </Sheet>
          </>
        )}
      </div>
    </div>
  );
}
