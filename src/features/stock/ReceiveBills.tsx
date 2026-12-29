/* Receive area — the stock-in form, plus the list of received bills and what can happen to one
 * afterwards: cancel (optionally correcting it into a new bill), send stock back to the supplier,
 * or turn a non-GST bill into a GST bill. All ledger work is in electron/receivefix.ts. */

import { useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation } from '@/lib/useAsync';
import { fmtGrams, gramsToUg, rupeesToPaise } from '@/lib/format';
import {
  taxableFromInclusive,
  type ReceiveBillRow, type ReceiveBillDetail, type ReceiveCancelInput, type ReceiveReturnInput, type ReceiveAddGstInput,
} from '@shared/receive';
import { Sheet, Button, Field, Rupee, Pill, Progress, Empty, Modal, InlineAlert, toast } from '@/components/ui';
import { ReceiveFlow } from './ReceiveFlow';

const isoDay = (d: Date) => d.toLocaleDateString('en-CA');
const dayStart = (iso: string) => Math.floor(new Date(`${iso}T00:00:00`).getTime() / 1000);
const fmtDate = (ts: number) => new Date(ts * 1000).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' });
const rupees = (s: string): number | null => {
  if (s.trim() === '') return 0;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? rupeesToPaise(n) : null;
};

export function ReceiveArea({ onDone, partyId }: { onDone: () => void; partyId?: number }) {
  const [view, setView] = useState<'new' | 'bills'>('new');
  const [correct, setCorrect] = useState<ReceiveBillDetail | null>(null);
  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
        <button className="pull" style={{ margin: 0 }} onClick={() => { setView(view === 'new' ? 'bills' : 'new'); setCorrect(null); }}>
          {view === 'new' ? 'received bills · cancel, correct, return →' : '← new receive'}
        </button>
      </div>
      {view === 'bills' ? <ReceiveBillsView onCorrect={(d) => { setCorrect(d); setView('new'); }} />
        : (
          <>
            {correct && (
              <div className="jz-alert" style={{ marginBottom: 10 }}>
                Correcting bill {correct.bill.billNo}: it is cancelled. Check the lines, enter the settlement again and post to re-enter it.
                Labour comes back as a ₹/g rate.
              </div>
            )}
            {/* key: a correction remounts the form so its lines are seeded fresh */}
            <ReceiveFlow key={correct?.bill.id ?? 'new'} onDone={onDone} {...(correct ? { correct } : {})} {...(partyId !== undefined ? { initialPartyId: partyId } : {})} />
          </>
        )}
    </>
  );
}

function ReceiveBillsView({ onCorrect }: { onCorrect: (d: ReceiveBillDetail) => void }) {
  const [from, setFrom] = useState(() => { const d = new Date(); d.setDate(d.getDate() - 30); return isoDay(d); });
  const [to, setTo] = useState(() => isoDay(new Date()));
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<{ kind: 'cancel' | 'correct' | 'return' | 'gst'; bill: ReceiveBillRow } | null>(null);
  const list = useAsync<ReceiveBillRow[]>(() => invoke(CH.receiveBills, { fromTs: dayStart(from), toTs: dayStart(to) + 86399 }), [from, to]);
  const needle = q.trim().toLowerCase();
  const shown = (list.data ?? []).filter((b) => !needle || `${b.billNo} ${b.partyName}`.toLowerCase().includes(needle));
  const close = () => setOpen(null);
  const done = (msg: string) => { close(); void list.reload(); toast.success(msg); };

  return (
    <div className="ds-v2" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
      {open?.kind === 'cancel' && <CancelModal bill={open.bill} correct={false} onClose={close} onDone={() => done(`Bill ${open.bill.billNo} cancelled`)} />}
      {open?.kind === 'correct' && (
        <CancelModal bill={open.bill} correct onClose={close}
          onDone={(detail) => { close(); if (detail) onCorrect(detail); }} />
      )}
      {open?.kind === 'return' && <ReturnModal bill={open.bill} onClose={close} onDone={(no) => done(`Return ${no} posted`)} />}
      {open?.kind === 'gst' && <GstModal bill={open.bill} onClose={close} onDone={() => done(`Bill ${open.bill.billNo} is now a GST bill`)} />}

      <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <Field label="From" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        <Field label="To" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        <div style={{ flex: 1, minWidth: 220 }}>
          <Field label="Find" placeholder="bill number or supplier" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>
      {list.error && <InlineAlert message={list.error} onDismiss={() => void list.reload()} />}

      <Sheet flush>
        {list.loading && !list.data ? <div style={{ padding: 12 }}><Progress /></div>
          : shown.length === 0 ? <Empty mark="case" title="No received bills in this range" />
          : (
            <table className="table">
              <thead><tr>
                <th style={{ width: 130 }}>Bill</th><th style={{ width: 96 }}>Date</th><th>Supplier</th>
                <th className="num" style={{ width: 120 }}>Received</th><th className="num" style={{ width: 120 }}>Still in lots</th>
                <th style={{ width: 200 }}>Status</th><th style={{ width: 1 }} aria-label="Actions" />
              </tr></thead>
              <tbody>
                {shown.map((b) => {
                  const cancelled = b.cancelledAt !== null;
                  const whole = b.remainingUg === b.receivedUg && b.returnedUg === 0;
                  return (
                    <tr key={b.id} style={cancelled ? { color: 'var(--text-mute)' } : undefined}>
                      <td style={{ fontFamily: 'var(--font-mono)', textDecoration: cancelled ? 'line-through' : undefined }}>{b.billNo}</td>
                      <td>{fmtDate(b.billDate)}</td>
                      <td>{b.partyName}</td>
                      <td className="num">{fmtGrams(b.receivedUg, 3)}</td>
                      <td className="num">{cancelled ? '—' : fmtGrams(b.remainingUg, 3)}</td>
                      <td>
                        <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                          <Pill tone={b.docType === 'gst' ? 'accent' : 'default'}>{b.docType === 'gst' ? 'GST' : 'non-GST'}</Pill>
                          {cancelled && <Pill tone="neg">cancelled</Pill>}
                          {b.replacedByBillNo && <span style={{ fontSize: 'var(--t-xs)' }}>→ {b.replacedByBillNo}</span>}
                          {b.replacesBillNo && <Pill>replaces {b.replacesBillNo}</Pill>}
                          {b.returnedUg > 0 && <Pill>returned {fmtGrams(b.returnedUg, 3)}</Pill>}
                          {cancelled && b.cancelReason && <span style={{ fontSize: 'var(--t-xs)' }} title={b.cancelReason}>“{b.cancelReason.slice(0, 24)}{b.cancelReason.length > 24 ? '…' : ''}”</span>}
                        </span>
                      </td>
                      <td className="num">
                        {!cancelled && (
                          <span className="btn-row">
                            {b.docType !== 'gst' && <Button className="btn--sm" onClick={() => setOpen({ kind: 'gst', bill: b })}>Make GST</Button>}
                            {b.remainingUg > 0 && <Button className="btn--sm" onClick={() => setOpen({ kind: 'return', bill: b })}>Return</Button>}
                            {whole && <Button className="btn--sm" onClick={() => setOpen({ kind: 'correct', bill: b })}>Correct</Button>}
                            {whole && <Button className="btn--sm btn--danger" onClick={() => setOpen({ kind: 'cancel', bill: b })}>Cancel</Button>}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
      </Sheet>
      <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>
        A bill can be cancelled or corrected only while all its stock is still untouched in its lots. Once some has been tagged, sold or adjusted, send back what is left with a return.
      </div>
    </div>
  );
}

function CancelModal({ bill, correct, onClose, onDone }: { bill: ReceiveBillRow; correct: boolean; onClose: () => void; onDone: (detail: ReceiveBillDetail | null) => void }) {
  const [reason, setReason] = useState('');
  const cancel = useMutation<ReceiveCancelInput, unknown>((p) => invoke(CH.receiveCancel, p));
  const valid = reason.trim().length >= 3;
  async function submit(e: React.FormEvent) {
    e.preventDefault(); e.stopPropagation();
    if (!valid) return;
    try {
      // read the lines before cancelling so a correction can reopen them
      const detail = correct ? await invoke<ReceiveBillDetail | null>(CH.receiveGet, { id: bill.id }) : null;
      await cancel.run({ id: bill.id, reason: reason.trim() });
      onDone(detail);
    } catch { /* surfaced via cancel.error */ }
  }
  return (
    <Modal title={correct ? `Correct bill ${bill.billNo}` : `Cancel bill ${bill.billNo}`} onClose={onClose}>
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
        <div style={{ fontSize: 'var(--t-sm)', lineHeight: 1.55 }}>
          {bill.partyName} · {fmtGrams(bill.receivedUg, 3)}. Cancelling takes the stock out again and reverses the metal, cash, bank and
          balance entries of this bill. The bill stays in the books, marked cancelled.
          {correct && <> Its lines then open in the receive form: <b>the corrected bill exists only once you post it</b>.</>}
        </div>
        <Field label="Reason" required autoFocus maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. wrong weight entered" hint="kept on the bill and in the audit trail" />
        {cancel.error && <InlineAlert message={cancel.error} onDismiss={cancel.clearError} />}
        <div style={{ display: 'flex', gap: 'var(--s2)' }}>
          <Button variant="primary" type="submit" disabled={!valid || cancel.loading}>
            {cancel.loading ? 'Cancelling…' : correct ? 'Cancel it and open the correction' : 'Cancel this bill'}
          </Button>
          <Button onClick={onClose}>Keep the bill</Button>
        </div>
      </form>
    </Modal>
  );
}

function ReturnModal({ bill, onClose, onDone }: { bill: ReceiveBillRow; onClose: () => void; onDone: (returnNo: string) => void }) {
  const detail = useAsync<ReceiveBillDetail | null>(() => invoke(CH.receiveGet, { id: bill.id }), [bill.id]);
  const [grams, setGrams] = useState<Record<number, string>>({});
  const [cashEdit, setCashEdit] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const post = useMutation<ReceiveReturnInput, { returnNo: string }>((p) => invoke(CH.receiveReturn, p));

  const lots = (detail.data?.lots ?? []).filter((l) => l.remainingWtUg > 0);
  const ugOf = (id: number): number | null => {
    const raw = (grams[id] ?? '').trim();
    if (raw === '') return 0;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? gramsToUg(n) : null;
  };
  const lines = lots.map((l) => ({ lot: l, ug: ugOf(l.id) }));
  const bad = lines.find((x) => x.ug === null || x.ug > x.lot.remainingWtUg);
  const picked = lines.filter((x) => (x.ug ?? 0) > 0);
  const totalUg = picked.reduce((s, x) => s + (x.ug ?? 0), 0);
  // suggestion: each lot's labour and stones in proportion to the weight going back, plus the same share of the bill's GST
  const billUg = (detail.data?.lots ?? []).reduce((s, l) => s + l.receivedWtUg, 0);
  const suggested = Math.round(
    picked.reduce((s, x) => s + ((x.lot.makingPaise + x.lot.stonePaise) * (x.ug ?? 0)) / x.lot.receivedWtUg, 0)
    + (billUg > 0 ? (bill.gstPaise * totalUg) / billUg : 0));
  const cashPaise = cashEdit === null ? suggested : rupees(cashEdit);
  const problem = bad ? `Lot #${bad.lot.id} holds only ${fmtGrams(bad.lot.remainingWtUg, 3)}.`
    : picked.length === 0 ? 'Enter the weight going back.'
    : cashPaise === null ? 'Enter a valid amount.' : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault(); e.stopPropagation();
    if (problem || cashPaise === null) return;
    try {
      const r = await post.run({ billId: bill.id, lines: picked.map((x) => ({ lotId: x.lot.id, returnUg: x.ug! })), cashPaise, note: note.trim() });
      onDone(r.returnNo);
    } catch { /* surfaced via post.error */ }
  }

  return (
    <Modal title={`Return to supplier · bill ${bill.billNo}`} onClose={onClose} width={680}>
      {detail.loading && <Progress />}
      {detail.error && <InlineAlert message={detail.error} />}
      {detail.data && (
        <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
          <table className="table">
            <thead><tr><th>Lot</th><th className="num" style={{ width: 130 }}>In the lot</th><th className="num" style={{ width: 150 }}>Going back (g)</th></tr></thead>
            <tbody>
              {lots.map((l) => (
                <tr key={l.id}>
                  <td>{l.itemName}{l.stamp ? ` · ${l.stamp}` : ''} · lot #{l.id}</td>
                  <td className="num">{fmtGrams(l.remainingWtUg, 3)}</td>
                  <td className="num">
                    <input className="input input--num" style={{ width: 120, height: 28 }} inputMode="decimal" placeholder="0.000"
                      aria-label={`Grams going back from lot ${l.id}`} value={grams[l.id] ?? ''}
                      onChange={(e) => setGrams((g) => ({ ...g, [l.id]: e.target.value }))} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ display: 'grid', gridTemplateColumns: '220px 1fr', gap: 'var(--s3)', alignItems: 'start' }}>
            <Field label="No longer owed (₹)" numeric inputMode="decimal" value={cashEdit ?? (suggested > 0 ? String(suggested / 100) : '')}
              onChange={(e) => setCashEdit(e.target.value)} hint="labour, stones and GST on what goes back" />
            <Field label="Note" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <dl className="kv">
            <dt>Weight going back</dt><dd>{fmtGrams(totalUg, 3)}</dd>
            <dt>{detail.data.hasMetal ? 'Metal owed to the supplier goes down by' : 'Metal was not tracked on this bill'}</dt>
            <dd>{detail.data.hasMetal ? `${fmtGrams(totalUg, 3)} + its wastage` : '—'}</dd>
            <dt className="kv__grand-label">Cash owed goes down by</dt><dd className="kv__grand-value"><Rupee paise={cashPaise ?? 0} /></dd>
          </dl>
          {post.error && <InlineAlert message={post.error} onDismiss={post.clearError} />}
          <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center' }}>
            <Button variant="primary" type="submit" disabled={!!problem || post.loading}>{post.loading ? 'Posting…' : 'Post return'}</Button>
            <Button onClick={onClose}>Close</Button>
            {problem && <span style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>{problem}</span>}
          </div>
        </form>
      )}
    </Modal>
  );
}

function GstModal({ bill, onClose, onDone }: { bill: ReceiveBillRow; onClose: () => void; onDone: () => void }) {
  const detail = useAsync<ReceiveBillDetail | null>(() => invoke(CH.receiveGet, { id: bill.id }), [bill.id]);
  const [value, setValue] = useState('');
  const [pct, setPct] = useState('3');
  const [incl, setIncl] = useState(false);
  const add = useMutation<ReceiveAddGstInput, unknown>((p) => invoke(CH.receiveAddGst, p));

  const entered = rupees(value);
  const rate = Number(pct);
  const gstBp = pct.trim() !== '' && Number.isFinite(rate) && rate > 0 && rate <= 28 ? Math.round(rate * 100) : 0;
  const taxable = entered === null ? 0 : incl ? taxableFromInclusive(entered, gstBp) : entered;
  const gstPaise = Math.round((taxable * gstBp) / 10_000);
  const noGstin = !!detail.data && !detail.data.partyGstin;
  const problem = noGstin ? 'Add the supplier’s GSTIN on the Parties page first.'
    : entered === null || taxable < 1 ? 'Enter the value on the GST bill.'
    : gstBp === 0 ? 'Enter the GST rate.' : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault(); e.stopPropagation();
    if (problem) return;
    try { await add.run({ billId: bill.id, taxablePaise: taxable, gstBp }); onDone(); } catch { /* surfaced via add.error */ }
  }

  return (
    <Modal title={`Make bill ${bill.billNo} a GST bill`} onClose={onClose}>
      {detail.loading && <Progress />}
      {detail.error && <InlineAlert message={detail.error} />}
      {detail.data && (
        <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
          <div style={{ fontSize: 'var(--t-sm)', lineHeight: 1.55 }}>
            {bill.partyName}{detail.data.partyGstin ? ` · GSTIN ${detail.data.partyGstin}` : ''}. The tax is added to what the shop owes the supplier. This cannot be undone here.
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: 'var(--s3)' }}>
            <Field label={incl ? 'Bill value incl. GST (₹)' : 'Taxable value (₹)'} required autoFocus numeric inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
            <Field label="GST %" numeric inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} />
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 'var(--t-sm)' }}>
            <input type="checkbox" checked={incl} onChange={(e) => setIncl(e.target.checked)} /> the value already includes GST
          </label>
          <dl className="kv">
            <dt>Taxable value</dt><dd><Rupee paise={taxable} exact /></dd>
            <dt className="kv__grand-label">GST added to what is owed</dt><dd className="kv__grand-value"><Rupee paise={gstPaise} exact /></dd>
          </dl>
          {add.error && <InlineAlert message={add.error} onDismiss={add.clearError} />}
          <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center' }}>
            <Button variant="primary" type="submit" disabled={!!problem || add.loading}>{add.loading ? 'Saving…' : 'Make it a GST bill'}</Button>
            <Button onClick={onClose}>Close</Button>
            {problem && <span style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>{problem}</span>}
          </div>
        </form>
      )}
    </Modal>
  );
}
