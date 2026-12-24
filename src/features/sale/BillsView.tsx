/* Bills — posted bills, and the three things that can happen to one afterwards:
 * print again, cancel (optionally correcting it into a new bill), or take lines back as a return.
 * All ledger work is in electron/salefix.ts; the figures shown in the popups are previews only. */

import { useMemo, useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation } from '@/lib/useAsync';
import { rupeesToPaise } from '@/lib/format';
import { returnMoney, type SaleCancelInput, type SaleReturnInput, type SaleReturned } from '@shared/ipc';
import { Sheet, Button, Field, Rupee, Pill, Progress, Empty, Modal, InlineAlert, toast } from '@/components/ui';

export interface BillRow {
  id: number; billNo: string; ts: number; partyId: number; partyName: string;
  totalPaise: number; balancePaise: number;
  cancelledAt: number | null; cancelReason: string | null;
  replacesBillNo: string | null; replacedByBillNo: string | null; returnedPaise: number;
}
// raw rows from sale.get (snake_case, straight from SQLite)
interface RawLine { id: number; description: string; stamp: string | null; weight_ug: number; qty: number; total_paise: number; return_id: number | null }
interface RawSale { sale: { discount_paise: number; discount_pre_tax: number; round_off_paise: number }; lines: RawLine[]; billDuePaise: number }

const isoDay = (d: Date) => d.toLocaleDateString('en-CA');
const dayStart = (iso: string) => Math.floor(new Date(`${iso}T00:00:00`).getTime() / 1000);
const fmtDate = (ts: number) => new Date(ts * 1000).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' });
const amount = (s: string): number | null => {
  if (s.trim() === '') return 0;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? rupeesToPaise(n) : null;
};

export function BillsView({ onCorrect }: { onCorrect: (bill: BillRow) => void }) {
  const [from, setFrom] = useState(() => { const d = new Date(); d.setDate(d.getDate() - 30); return isoDay(d); });
  const [to, setTo] = useState(() => isoDay(new Date()));
  const [q, setQ] = useState('');
  const [cancelling, setCancelling] = useState<{ bill: BillRow; correct: boolean } | null>(null);
  const [returning, setReturning] = useState<BillRow | null>(null);

  const list = useAsync<BillRow[]>(() => invoke(CH.salesList, { fromTs: dayStart(from), toTs: dayStart(to) + 86399 }), [from, to]);
  const print = useMutation<{ id: number }, unknown>((p) => invoke(CH.salePrint, p));

  const needle = q.trim().toLowerCase();
  const shown = (list.data ?? []).filter((b) => !needle || `${b.billNo} ${b.partyName}`.toLowerCase().includes(needle));

  return (
    <div style={{ padding: 'var(--s4)', display: 'flex', flexDirection: 'column', gap: 'var(--s3)', height: '100%', boxSizing: 'border-box', overflow: 'auto' }}>
      {cancelling && (
        <CancelModal bill={cancelling.bill} correct={cancelling.correct} onClose={() => setCancelling(null)}
          onDone={() => {
            const c = cancelling; setCancelling(null); void list.reload();
            if (c.correct) onCorrect(c.bill); else toast.success(`Bill ${c.bill.billNo} cancelled`);
          }} />
      )}
      {returning && (
        <ReturnModal bill={returning} onClose={() => setReturning(null)}
          onDone={(r) => { setReturning(null); void list.reload(); toast.success(`Return ${r.returnNo} posted`); }} />
      )}

      <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <Field label="From" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        <Field label="To" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        <div style={{ flex: 1, minWidth: 220 }}>
          <Field label="Find" placeholder="bill number or customer" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>
      {list.error && <InlineAlert message={list.error} onDismiss={() => void list.reload()} />}
      {print.error && <InlineAlert message={print.error} onDismiss={print.clearError} />}

      <Sheet flush>
        {list.loading ? <div style={{ padding: 12 }}><Progress /></div>
          : shown.length === 0 ? <Empty mark="case" title="No bills in this range" />
          : (
            <table className="table">
              <thead>
                <tr>
                  <th style={{ width: 120 }}>Bill</th><th style={{ width: 96 }}>Date</th><th>Customer</th>
                  <th className="num" style={{ width: 120 }}>Total</th><th className="num" style={{ width: 110 }}>Balance</th>
                  <th style={{ width: 230 }}>Status</th><th style={{ width: 250 }} />
                </tr>
              </thead>
              <tbody>
                {shown.map((b) => {
                  const cancelled = b.cancelledAt !== null;
                  return (
                    <tr key={b.id} style={cancelled ? { color: 'var(--text-mute)' } : undefined}>
                      <td style={{ fontFamily: 'var(--font-mono)', textDecoration: cancelled ? 'line-through' : undefined }}>{b.billNo}</td>
                      <td>{fmtDate(b.ts)}</td>
                      <td>{b.partyName}</td>
                      <td className="num"><Rupee paise={b.totalPaise} /></td>
                      <td className="num">{cancelled ? '—' : <Rupee paise={b.balancePaise} />}</td>
                      <td>
                        <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                          {cancelled && <Pill tone="neg">cancelled</Pill>}
                          {b.replacedByBillNo && <span style={{ fontSize: 'var(--t-xs)' }}>→ {b.replacedByBillNo}</span>}
                          {b.replacesBillNo && <Pill tone="accent">replaces {b.replacesBillNo}</Pill>}
                          {b.returnedPaise > 0 && <Pill>returned <Rupee paise={b.returnedPaise} /></Pill>}
                          {cancelled && b.cancelReason && <span style={{ fontSize: 'var(--t-xs)' }} title={b.cancelReason}>“{b.cancelReason.slice(0, 28)}{b.cancelReason.length > 28 ? '…' : ''}”</span>}
                        </span>
                      </td>
                      <td className="num">
                        <span style={{ display: 'inline-flex', gap: 'var(--s2)' }}>
                          <Button variant="link" disabled={print.loading} onClick={() => void print.run({ id: b.id }).catch(() => undefined)}>print</Button>
                          {!cancelled && <Button variant="link" onClick={() => setReturning(b)}>return…</Button>}
                          {!cancelled && b.returnedPaise === 0 && <Button variant="link" onClick={() => setCancelling({ bill: b, correct: true })}>correct…</Button>}
                          {!cancelled && b.returnedPaise === 0 && <Button variant="link" style={{ color: 'var(--neg)' }} onClick={() => setCancelling({ bill: b, correct: false })}>cancel…</Button>}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
      </Sheet>
      <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>
        A posted bill is never edited. Cancelling keeps it in the books with its number and reverses every entry it made;
        correcting cancels it and opens its lines as a new bill with the next number.
      </div>
    </div>
  );
}

function CancelModal({ bill, correct, onClose, onDone }: { bill: BillRow; correct: boolean; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const cancel = useMutation<SaleCancelInput, unknown>((p) => invoke(CH.saleCancel, p));
  const valid = reason.trim().length >= 3;

  async function submit(e: React.FormEvent) {
    e.preventDefault(); e.stopPropagation();
    if (!valid) return;
    try { await cancel.run({ id: bill.id, reason: reason.trim() }); onDone(); } catch { /* surfaced via cancel.error */ }
  }

  return (
    <Modal title={correct ? `Correct bill ${bill.billNo}` : `Cancel bill ${bill.billNo}`} onClose={onClose}>
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
        <div style={{ fontSize: 'var(--t-sm)', lineHeight: 1.55 }}>
          {bill.partyName} · <Rupee paise={bill.totalPaise} />. Cancelling puts the stock back and reverses the cash, metal and
          balance entries of this bill. The bill keeps its number and is marked cancelled.
          {correct && <> Its lines then open as a new sale: <b>the corrected bill is only issued once you post that sale</b>, and it takes the next bill number.</>}
        </div>
        <Field label="Reason" required autoFocus maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. wrong weight entered" hint="kept on the bill and in the audit log" />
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

function ReturnModal({ bill, onClose, onDone }: { bill: BillRow; onClose: () => void; onDone: (r: SaleReturned) => void }) {
  const detail = useAsync<RawSale | null>(() => invoke(CH.saleGet, { id: bill.id }), [bill.id]);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [deduction, setDeduction] = useState('');
  const [refund, setRefund] = useState('');
  const [method, setMethod] = useState<'cash' | 'bank'>('cash');
  const [note, setNote] = useState('');
  const post = useMutation<SaleReturnInput, SaleReturned>((p) => invoke(CH.saleReturn, p));

  const lines = detail.data?.lines ?? [];
  // preview of the backend's sum: line totals less the lines' share of any bill discount
  const gross = useMemo(() => {
    const all = lines.reduce((s, l) => s + l.total_paise, 0);
    const sel = lines.filter((l) => picked.has(l.id)).reduce((s, l) => s + l.total_paise, 0);
    const sale = detail.data?.sale;
    // newer bills already carry the discount inside each line
    const share = all > 0 && sale && !sale.discount_pre_tax ? Math.round((sale.discount_paise * sel) / all) : 0;
    return sel - share;
  }, [lines, picked, detail.data]);
  const deductionPaise = amount(deduction);
  const refundPaise = amount(refund);
  // the bill's round-off comes back with its last line, so a full return equals the bill total
  const completes = picked.size > 0 && lines.every((l) => l.return_id !== null || picked.has(l.id));
  const roundOff = completes ? detail.data?.sale.round_off_paise ?? 0 : 0;
  const owed = detail.data?.billDuePaise ?? 0;
  const { total, maxRefund } = returnMoney(gross, roundOff, deductionPaise ?? 0, owed);
  const problem = picked.size === 0 ? 'Tick the lines that came back.'
    : deductionPaise === null ? 'Enter a valid deduction.'
    : deductionPaise > gross + roundOff ? 'The deduction is more than the value returned.'
    : refundPaise === null ? 'Enter a valid refund.'
    : refundPaise > maxRefund ? `At most ₹${(maxRefund / 100).toFixed(2)} can be refunded${owed > 0 ? ' — the unpaid part of this bill is cleared first' : ''}.` : null;
  const credit = total - (refundPaise ?? 0);
  const clears = Math.min(owed, Math.max(0, credit));

  function toggle(id: number) {
    setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault(); e.stopPropagation();
    if (problem || deductionPaise === null || refundPaise === null) return;
    try {
      onDone(await post.run({ saleId: bill.id, lineIds: [...picked], deductionPaise, refundPaise, refundMethod: method, note: note.trim() }));
    } catch { /* surfaced via post.error */ }
  }

  return (
    <Modal title={`Return on bill ${bill.billNo}`} onClose={onClose} width={640}>
      {detail.loading && <Progress />}
      {detail.error && <InlineAlert message={detail.error} />}
      {detail.data && (
        <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
          <table className="table">
            <thead><tr><th style={{ width: 32 }} /><th>Line</th><th className="num">Bill value</th></tr></thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.id} style={l.return_id !== null ? { color: 'var(--text-mute)' } : undefined}>
                  <td><input type="checkbox" aria-label={`Return ${l.description}`} disabled={l.return_id !== null}
                    checked={picked.has(l.id)} onChange={() => toggle(l.id)} /></td>
                  <td>{l.description}{l.stamp ? ` · ${l.stamp}` : ''}{l.weight_ug > 0 ? ` · ${(l.weight_ug / 1_000_000).toFixed(3)} g` : ''}
                    {l.return_id !== null && <> · <Pill>already returned</Pill></>}</td>
                  <td className="num"><Rupee paise={l.total_paise} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 'var(--s3)', alignItems: 'start' }}>
            <Field label="Deduction (₹)" numeric inputMode="decimal" placeholder="0" value={deduction}
              onChange={(e) => setDeduction(e.target.value)} hint="kept back by the shop" />
            <Field label="Refund now (₹)" numeric inputMode="decimal" placeholder="0" value={refund}
              onChange={(e) => setRefund(e.target.value)} hint="the rest goes to their account" />
            <div className="field">
              <label className="field__label" htmlFor="ret-method">Refund by</label>
              <select id="ret-method" className="input" value={method} onChange={(e) => setMethod(e.target.value as 'cash' | 'bank')}>
                <option value="cash">cash</option><option value="bank">bank / UPI</option>
              </select>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 'var(--s2)', flexWrap: 'wrap' }}>
            <Button onClick={() => setRefund(String(Math.max(0, maxRefund) / 100))} disabled={picked.size === 0 || maxRefund <= 0}>refund all that was paid</Button>
            <Button onClick={() => setRefund('')} disabled={picked.size === 0}>no cash, all to account</Button>
          </div>
          <dl className="kv">
            <dt>Value on the bill</dt><dd><Rupee paise={gross} exact /></dd>
            {roundOff !== 0 && (<><dt>Bill round-off</dt><dd><Rupee paise={roundOff} signed exact /></dd></>)}
            <dt>Less deduction</dt><dd><Rupee paise={deductionPaise ?? 0} /></dd>
            <dt>Value given back</dt><dd><Rupee paise={total} exact /></dd>
            {owed > 0 && (<><dt>Clears this bill's unpaid <span style={{ color: 'var(--text-faint)' }}><Rupee paise={owed} /></span></dt><dd><Rupee paise={clears} /></dd></>)}
            <dt>Refunded now ({method === 'cash' ? 'cash' : 'bank / UPI'})</dt><dd><Rupee paise={refundPaise ?? 0} /></dd>
            <dt className="kv__grand-label">To {bill.partyName}'s account</dt><dd className="kv__grand-value"><Rupee paise={Math.max(0, credit - clears)} /></dd>
          </dl>
          <Field label="Note" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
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
