/* Repairs — a customer's own piece taken in to be mended. It is never shop stock; the slip tracks
 * the job, what it will cost, and the money taken when it is handed back. */

import { useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation } from '@/lib/useAsync';
import { fmtGrams, gramsToUg } from '@/lib/format';
import type { RepairInput, RepairDeliver } from '@shared/ipc';
import { Sheet, Button, Field, Rupee, Progress, Empty, Modal, InlineAlert, toast } from '@/components/ui';
import { StatusChip, Steps, Fact, dueText, fmtDate, rupeesIn } from './shared';
import { CustomerPick, KarigarPick } from './JobParty';

interface RepairRow {
  id: number; slipNo: string; ts: number; partyName: string; description: string;
  customerMaterialCategory: string | null; customerMaterialStamp: string | null; customerMaterialWeightUg: number;
  karigarName: string | null; additionPaise: number; labourPaise: number; totalPaise: number; balancePaise: number;
  paidCashPaise: number; paidBankPaise: number; promisedDate: string; status: string; notes: string;
}
const NEXT: Record<string, { to: 'in_progress' | 'ready'; label: string } | undefined> = {
  received: { to: 'in_progress', label: 'Start work' },
  in_progress: { to: 'ready', label: 'Mark ready' },
};
const STEPS = ['Taken in', 'Being repaired', 'Ready', 'Handed back'];
const STEP_OF: Record<string, number> = { received: 0, in_progress: 1, ready: 2, delivered: 3 };

export function RepairsTab() {
  const [rev, setRev] = useState(0);
  const [showDone, setShowDone] = useState(false);
  const [adding, setAdding] = useState(false);
  const [delivering, setDelivering] = useState<RepairRow | null>(null);
  const list = useAsync<RepairRow[]>(() => invoke(CH.repairsList, {}), [rev]);
  const move = useMutation<{ id: number; status: string }, unknown>((p) => invoke(CH.repairStatus, p));
  const rows = (list.data ?? []).filter((r) => showDone || (r.status !== 'delivered' && r.status !== 'cancelled'));
  const changed = () => setRev((n) => n + 1);

  async function setStatus(r: RepairRow, status: string) {
    if (status === 'cancelled' && !window.confirm(`Cancel repair ${r.slipNo}? The piece goes back to ${r.partyName} unrepaired.`)) return;
    try { await move.run({ id: r.id, status }); changed(); } catch { /* surfaced via move.error */ }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
      {adding && <NewRepair onClose={() => setAdding(false)} onPosted={() => { setAdding(false); changed(); }} />}
      {delivering && <DeliverRepair repair={delivering} onClose={() => setDelivering(null)} onPosted={() => { setDelivering(null); changed(); }} />}
      {[list.error, move.error].filter(Boolean).map((m) => <InlineAlert key={m} message={m!} />)}
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s3)', flexWrap: 'wrap' }}>
        <div style={{ fontSize: 'var(--t-lg)', fontWeight: 600 }}>{showDone ? 'All repairs' : 'Repairs in hand'} <span style={{ color: 'var(--text-mute)', fontWeight: 400 }}>({rows.length})</span></div>
        <span style={{ flex: 1 }} />
        <Button className="btn--sm" onClick={() => setShowDone((v) => !v)}>{showDone ? 'Hide finished' : 'Show finished too'}</Button>
        <Button variant="primary" onClick={() => setAdding(true)}>＋ Take in a repair</Button>
      </div>
      {list.loading && !list.data ? <Progress />
        : rows.length === 0 ? <Sheet><Empty mark="case" title="No repairs in hand" /></Sheet>
        : (
          <div className="job-list">
            {rows.map((r) => {
              const next = NEXT[r.status];
              const open = r.status !== 'delivered' && r.status !== 'cancelled';
              const due = dueText(r.promisedDate, open);
              return (
                <article key={r.id} className={`job-card${open ? '' : ' job-card--closed'}`} aria-label={`Repair ${r.slipNo}`}>
                  <header className="job-card__head">
                    <span className="job-card__slip">{r.slipNo}</span>
                    <span className="job-card__who">{r.partyName}</span>
                    <span className="job-card__sub">taken in {fmtDate(r.ts)}</span>
                    {r.status === 'cancelled' ? <span style={{ marginLeft: 'auto' }}><StatusChip status="cancelled" /></span>
                      : <Steps steps={STEPS} current={STEP_OF[r.status] ?? 0} />}
                  </header>
                  <div className="job-card__body">
                    <div className="job-card__main">
                      <div className="job-card__title">{r.description}</div>
                      <dl className="job-facts">
                        <Fact label="Their piece">
                          {r.customerMaterialWeightUg > 0
                            ? <>{r.customerMaterialCategory ?? 'piece'} {r.customerMaterialStamp ?? ''} · {fmtGrams(r.customerMaterialWeightUg, 3)}<small>weight when taken in</small></>
                            : 'weight not recorded'}
                        </Fact>
                        <Fact label="Karigar">{r.karigarName ?? 'not given out yet'}</Fact>
                        <Fact label="Promised for" warn={!!due?.late}>{due ? due.text : 'no date'}</Fact>
                        <Fact label="Charge" num><Rupee paise={r.totalPaise} /></Fact>
                        {r.status === 'delivered' && (
                          <Fact label={r.balancePaise > 0 ? 'Still owed' : 'Paid'} num warn={r.balancePaise > 0}>
                            <Rupee paise={r.balancePaise > 0 ? r.balancePaise : r.paidCashPaise + r.paidBankPaise} />
                          </Fact>
                        )}
                      </dl>
                      {r.notes && <div className="job-card__spec">Note: {r.notes}</div>}
                    </div>
                  </div>
                  {open && (
                    <footer className="job-card__foot">
                      {next && <Button variant="primary" disabled={move.loading} onClick={() => void setStatus(r, next.to)}>{next.label}</Button>}
                      <Button variant={next ? 'secondary' : 'primary'} onClick={() => setDelivering(r)}>Hand back and take payment</Button>
                      <span className="spacer" />
                      <Button className="btn--danger" disabled={move.loading} onClick={() => void setStatus(r, 'cancelled')}>Cancel repair</Button>
                    </footer>
                  )}
                </article>
              );
            })}
          </div>
        )}
    </div>
  );
}

function NewRepair({ onClose, onPosted }: { onClose: () => void; onPosted: () => void }) {
  const [partyId, setPartyId] = useState<number | null>(null);
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('gold');
  const [stamp, setStamp] = useState('');
  const [weight, setWeight] = useState('');
  const [karigar, setKarigar] = useState('');
  const [addition, setAddition] = useState('');
  const [labour, setLabour] = useState('');
  const [date, setDate] = useState('');
  const [notes, setNotes] = useState('');
  const post = useMutation<RepairInput, { slipNo: string }>((p) => invoke(CH.repairCreate, p));
  const w = Number(weight);
  const weightUg = weight.trim() === '' ? 0 : Number.isFinite(w) && w >= 0 ? gramsToUg(w) : null;
  const add = rupeesIn(addition); const lab = rupeesIn(labour);
  const problem = !partyId ? 'Pick the customer.' : description.trim() === '' ? 'Say what needs doing.' : weightUg === null || add === null || lab === null ? 'Check the numbers.' : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault(); e.stopPropagation();
    if (problem || !partyId || weightUg === null || add === null || lab === null) return;
    try {
      const r = await post.run({
        partyId, description: description.trim(), customerMaterialCategory: weightUg > 0 ? category as 'gold' | 'silver' | 'stone' | 'artificial' : null,
        customerMaterialStamp: stamp.trim() || null, customerMaterialWeightUg: weightUg, karigarId: karigar ? Number(karigar) : null,
        additionPaise: add, labourPaise: lab, promisedDate: date, notes: notes.trim(),
      });
      toast.success(`Repair ${r.slipNo} taken in`);
      onPosted();
    } catch { /* surfaced via post.error */ }
  }

  return (
    <Modal title="Take in a repair" onClose={onClose} width={640}>
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
        <CustomerPick value={partyId} onChange={setPartyId} />
        <Field label="What needs doing" required maxLength={500} placeholder="e.g. chain clasp broken, re-solder" value={description} onChange={(e) => setDescription(e.target.value)} />
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 'var(--s3)' }}>
          <div className="field">
            <label className="field__label" htmlFor="rp-cat">Their piece</label>
            <select id="rp-cat" className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="gold">gold</option><option value="silver">silver</option><option value="stone">stone</option><option value="artificial">artificial</option>
            </select>
          </div>
          <Field label="Stamp" maxLength={20} placeholder="e.g. 22k" value={stamp} onChange={(e) => setStamp(e.target.value)} />
          <Field label="Weight taken in (g)" numeric inputMode="decimal" placeholder="0.000" value={weight} onChange={(e) => setWeight(e.target.value)} hint="weigh it in front of the customer" />
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 'var(--s3)' }}>
          <Field label="Added metal / parts (₹)" numeric inputMode="decimal" placeholder="0" value={addition} onChange={(e) => setAddition(e.target.value)} />
          <Field label="Labour (₹)" numeric inputMode="decimal" placeholder="0" value={labour} onChange={(e) => setLabour(e.target.value)} />
          <Field label="Promised for" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 'var(--s3)' }}>
          <KarigarPick value={karigar} onChange={setKarigar} />
          <Field label="Note" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        {post.error && <InlineAlert message={post.error} onDismiss={post.clearError} />}
        <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center' }}>
          <Button variant="primary" type="submit" disabled={!!problem || post.loading}>{post.loading ? 'Saving…' : 'Take it in'}</Button>
          <Button onClick={onClose}>Cancel</Button>
          <span style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>{problem ?? <>charge <Rupee paise={(add ?? 0) + (lab ?? 0)} /></>}</span>
        </div>
      </form>
    </Modal>
  );
}

function DeliverRepair({ repair, onClose, onPosted }: { repair: RepairRow; onClose: () => void; onPosted: () => void }) {
  const [cash, setCash] = useState(String(repair.totalPaise / 100));
  const [bank, setBank] = useState('');
  const post = useMutation<RepairDeliver, { balancePaise: number }>((p) => invoke(CH.repairDeliver, p));
  const c = rupeesIn(cash); const b = rupeesIn(bank);
  const balance = repair.totalPaise - (c ?? 0) - (b ?? 0);
  const problem = c === null || b === null ? 'Enter valid amounts.' : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault(); e.stopPropagation();
    if (problem || c === null || b === null) return;
    try {
      const r = await post.run({ id: repair.id, paidCashPaise: c, paidBankPaise: b });
      toast.success(r.balancePaise > 0 ? `Repair ${repair.slipNo} handed back · ₹${(r.balancePaise / 100).toLocaleString('en-IN')} left on the customer's account` : `Repair ${repair.slipNo} handed back`);
      onPosted();
    } catch { /* surfaced via post.error */ }
  }

  return (
    <Modal title={`Hand back repair ${repair.slipNo}`} onClose={onClose}>
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
        <div style={{ fontSize: 'var(--t-sm)' }}>{repair.partyName} · {repair.description}</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--s3)' }}>
          <Field label="Cash taken (₹)" autoFocus numeric inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} />
          <Field label="Bank / UPI taken (₹)" numeric inputMode="decimal" placeholder="0" value={bank} onChange={(e) => setBank(e.target.value)} />
        </div>
        <dl className="kv">
          <dt>Charge</dt><dd><Rupee paise={repair.totalPaise} /></dd>
          <dt className="kv__grand-label">{balance >= 0 ? "Left on the customer's account" : 'Paid over, kept as their credit'}</dt>
          <dd className="kv__grand-value"><Rupee paise={Math.abs(balance)} /></dd>
        </dl>
        {post.error && <InlineAlert message={post.error} onDismiss={post.clearError} />}
        <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center' }}>
          <Button variant="primary" type="submit" disabled={!!problem || post.loading}>{post.loading ? 'Saving…' : 'Hand it back'}</Button>
          <Button onClick={onClose}>Close</Button>
          {problem && <span style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>{problem}</span>}
        </div>
      </form>
    </Modal>
  );
}
