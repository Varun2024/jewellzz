/* Orders — a piece made to a customer's order: metal, stones, or both, usually with pictures of
 * what they want. Each order is one card read top to bottom: who, what, the facts, the money, and
 * the next step. An advance is a credit on the customer's account, so it comes off the bill
 * automatically when the finished piece is sold on the Sale screen. */

import { useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation } from '@/lib/useAsync';
import { fmtGrams } from '@/lib/format';
import { stampsFor } from '@shared/purity';
import { MAX_ORDER_PHOTOS, type OrderInput, type OrderAdvance, type OrderRow } from '@shared/ipc';
import { Sheet, Button, Field, Rupee, Progress, Empty, Modal, InlineAlert, toast } from '@/components/ui';
import { StatusChip, Steps, Fact, dueText, fmtDate, rupeesIn } from './shared';
import { CustomerPick, KarigarPick } from './JobParty';

type Source = 'shop' | 'customer' | 'both';
const SOURCE: Record<Source, string> = { shop: "shop's", customer: "customer's own", both: 'part each' };
const STEPS = ['Booked', 'Being made', 'Ready', 'Delivered'];
const STEP_OF: Record<string, number> = { open: 0, in_progress: 1, ready: 2, delivered: 3 };
const NEXT: Record<string, { to: 'in_progress' | 'ready' | 'delivered'; label: string } | undefined> = {
  open: { to: 'in_progress', label: 'Start making' },
  in_progress: { to: 'ready', label: 'Mark ready' },
  ready: { to: 'delivered', label: 'Mark delivered' },
};
const UG_PER_CT = 200_000;

export function OrdersTab() {
  const [rev, setRev] = useState(0);
  const [showDone, setShowDone] = useState(false);
  const [form, setForm] = useState<{ order?: OrderRow } | null>(null);
  const [advancing, setAdvancing] = useState<OrderRow | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const list = useAsync<OrderRow[]>(() => invoke(CH.ordersList), [rev]);
  const move = useMutation<{ id: number; status: string }, unknown>((p) => invoke(CH.orderStatus, p));
  const addPhoto = useMutation<{ orderId: number }, { files: string[] }>((p) => invoke(CH.orderPhotosPick, p));
  const delPhoto = useMutation<{ id: number }, unknown>((p) => invoke(CH.orderPhotoDelete, p));
  const all = list.data ?? [];
  const isOpen = (o: OrderRow) => o.status !== 'delivered' && o.status !== 'cancelled';
  const rows = all.filter((o) => showDone || isOpen(o));
  const changed = () => setRev((n) => n + 1);

  async function setStatus(o: OrderRow, status: string) {
    if (status === 'cancelled' && !window.confirm(`Cancel order ${o.slipNo}?${o.advancePaise > 0 ? '\n\nThe advance stays as credit on the customer\'s account until you pay it back from Parties.' : ''}`)) return;
    try {
      await move.run({ id: o.id, status });
      if (status === 'delivered') toast.success(`Order ${o.slipNo} delivered — bill it on the Sale screen; the advance comes off the balance`);
      changed();
    } catch { /* surfaced via move.error */ }
  }
  async function morePhotos(o: OrderRow) {
    try { const r = await addPhoto.run({ orderId: o.id }); if (r.files.length) changed(); } catch { /* surfaced via addPhoto.error */ }
  }
  async function removePhoto(id: number) {
    if (!window.confirm('Remove this picture from the order?')) return;
    try { await delPhoto.run({ id }); changed(); } catch { /* surfaced via delPhoto.error */ }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
      {form && <OrderForm {...(form.order ? { order: form.order } : {})} onClose={() => setForm(null)} onSaved={() => { setForm(null); changed(); }} />}
      {advancing && <AdvanceModal order={advancing} onClose={() => setAdvancing(null)} onPosted={() => { setAdvancing(null); changed(); }} />}
      {viewing && (
        <Modal title="Reference picture" onClose={() => setViewing(null)} width={760}>
          <img src={`photo://${viewing}`} alt="Reference for the order" style={{ maxWidth: '100%', maxHeight: '70vh', display: 'block', margin: '0 auto' }} />
        </Modal>
      )}
      {[list.error, move.error, addPhoto.error, delPhoto.error].filter(Boolean).map((m) => <InlineAlert key={m} message={m!} />)}

      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s3)', flexWrap: 'wrap' }}>
        <div style={{ fontSize: 'var(--t-lg)', fontWeight: 600 }}>{showDone ? 'All orders' : 'Orders in hand'} <span style={{ color: 'var(--text-mute)', fontWeight: 400 }}>({rows.length})</span></div>
        <span style={{ flex: 1 }} />
        <Button className="btn--sm" onClick={() => setShowDone((v) => !v)}>{showDone ? 'Hide finished' : 'Show finished too'}</Button>
        <Button variant="primary" onClick={() => setForm({})}>＋ Book an order</Button>
      </div>

      {list.loading && !list.data ? <Progress />
        : rows.length === 0 ? <Sheet><Empty mark="case" title="No orders in hand" /></Sheet>
        : (
          <div className="job-list">
            {rows.map((o) => {
              const open = isOpen(o);
              const next = NEXT[o.status];
              const due = dueText(o.promisedDate, open);
              const toPay = o.estimatedPaise - o.advancePaise;
              return (
                <article key={o.id} className={`job-card${open ? '' : ' job-card--closed'}`} aria-label={`Order ${o.slipNo}`}>
                  <header className="job-card__head">
                    <span className="job-card__slip">{o.slipNo}</span>
                    <span className="job-card__who">{o.partyName}</span>
                    {o.partyPhone && <span className="job-card__sub">{o.partyPhone}</span>}
                    <span className="job-card__sub">booked {fmtDate(o.ts)}</span>
                    {o.status === 'cancelled' ? <span style={{ marginLeft: 'auto' }}><StatusChip status="cancelled" /></span>
                      : <Steps steps={STEPS} current={STEP_OF[o.status] ?? 0} />}
                  </header>

                  <div className="job-card__body">
                    <div className="job-photos">
                      {o.photos.length === 0 && <div className="job-photo job-photo--first job-photo--none">no picture yet</div>}
                      {o.photos.map((p, i) => (
                        <div key={p.id} className={`job-photo${i === 0 ? ' job-photo--first' : ''}`}>
                          <button type="button" style={{ all: 'unset', cursor: 'pointer', display: 'block', width: '100%', height: '100%' }}
                            aria-label={`Open picture ${i + 1} of order ${o.slipNo}`} onClick={() => setViewing(p.filename)}>
                            <img src={`photo://${p.filename}`} alt="" loading="lazy" />
                          </button>
                          {open && <button type="button" className="job-photo__x" aria-label={`Remove picture ${i + 1}`} onClick={() => void removePhoto(p.id)}>×</button>}
                        </div>
                      ))}
                    </div>
                    <div className="job-card__main">
                      <div>
                        <div className="job-card__title">{o.title}</div>
                        {o.spec && o.spec !== o.title && <div className="job-card__spec">{o.spec}</div>}
                      </div>
                      <dl className="job-facts">
                        <Fact label="Metal">
                          {o.metalCategory ? <>{o.metalCategory} {o.metalStamp ?? ''}{o.targetWtUg > 0 ? ` · about ${fmtGrams(o.targetWtUg, 3)}` : ''}<small>{SOURCE[o.metalSource]} metal</small></> : '—'}
                        </Fact>
                        <Fact label="Stones">
                          {o.stones || o.stoneWtUg > 0 ? <>{o.stones || 'stones'}{o.stoneWtUg > 0 ? ` · ${(o.stoneWtUg / UG_PER_CT).toFixed(2)} ct` : ''}<small>{SOURCE[o.stoneSource]} stones</small></> : '—'}
                        </Fact>
                        <Fact label="Size">{o.size || '—'}</Fact>
                        <Fact label="Karigar">{o.karigarName ?? 'not given out yet'}</Fact>
                        <Fact label="Promised for" warn={!!due?.late}>{due ? due.text : 'no date'}</Fact>
                      </dl>
                      <dl className="job-money">
                        <Fact label="Estimate" num><Rupee paise={o.estimatedPaise} /></Fact>
                        <Fact label="Advance taken" num><Rupee paise={o.advancePaise} /></Fact>
                        <Fact label={toPay >= 0 ? 'Still to pay' : 'Paid over the estimate'} num><Rupee paise={Math.abs(toPay)} /></Fact>
                      </dl>
                      {o.notes && <div className="job-card__spec">Note: {o.notes}</div>}
                    </div>
                  </div>

                  {open && (
                    <footer className="job-card__foot">
                      {next && <Button variant="primary" disabled={move.loading} onClick={() => void setStatus(o, next.to)}>{next.label}</Button>}
                      <Button onClick={() => setAdvancing(o)}>Take advance</Button>
                      <Button onClick={() => setForm({ order: o })}>Edit details</Button>
                      <Button disabled={addPhoto.loading || o.photos.length >= MAX_ORDER_PHOTOS} onClick={() => void morePhotos(o)}>Add pictures</Button>
                      <span className="spacer" />
                      <Button className="btn--danger" disabled={move.loading} onClick={() => void setStatus(o, 'cancelled')}>Cancel order</Button>
                    </footer>
                  )}
                </article>
              );
            })}
          </div>
        )}
      <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>
        Metal for an order goes to the karigar from Workshop → Issue metal, and the finished piece comes back there as a lot to tag and sell.
      </div>
    </div>
  );
}

// ── book or edit an order ───────────────────────────────────────────────
function SourcePick({ id, label, value, onChange }: { id: string; label: string; value: Source; onChange: (s: Source) => void }) {
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>{label}</label>
      <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value as Source)}>
        <option value="shop">the shop&apos;s</option><option value="customer">the customer&apos;s own</option><option value="both">part each</option>
      </select>
    </div>
  );
}

function OrderForm({ order, onClose, onSaved }: { order?: OrderRow; onClose: () => void; onSaved: () => void }) {
  const [partyId, setPartyId] = useState<number | null>(order?.partyId ?? null);
  const [title, setTitle] = useState(order?.title ?? '');
  const [spec, setSpec] = useState(order && order.spec !== order.title ? order.spec : '');
  const [metal, setMetal] = useState<'' | 'gold' | 'silver'>(order?.metalCategory ?? 'gold');
  const [stamp, setStamp] = useState(order?.metalStamp ?? '');
  const [weight, setWeight] = useState(order && order.targetWtUg > 0 ? String(order.targetWtUg / 1_000_000) : '');
  const [metalSource, setMetalSource] = useState<Source>(order?.metalSource ?? 'shop');
  const [stones, setStones] = useState(order?.stones ?? '');
  const [carats, setCarats] = useState(order && order.stoneWtUg > 0 ? String(order.stoneWtUg / UG_PER_CT) : '');
  const [stoneSource, setStoneSource] = useState<Source>(order?.stoneSource ?? 'shop');
  const [size, setSize] = useState(order?.size ?? '');
  const [estimate, setEstimate] = useState(order && order.estimatedPaise > 0 ? String(order.estimatedPaise / 100) : '');
  const [karigar, setKarigar] = useState(order?.karigarId ? String(order.karigarId) : '');
  const [date, setDate] = useState(order?.promisedDate ?? '');
  const [notes, setNotes] = useState(order?.notes ?? '');
  const [photos, setPhotos] = useState<string[]>([]);
  const save = useMutation<OrderInput & { id?: number }, unknown>((p) => invoke(order ? CH.orderUpdate : CH.orderCreate, p));
  const pick = useMutation<Record<string, never>, { files: string[] }>((p) => invoke(CH.orderPhotosPick, p));

  const num = (s: string, unit: number): number | null => {
    if (s.trim() === '') return 0;
    const n = Number(s);
    return Number.isFinite(n) && n >= 0 ? Math.round(n * unit) : null;
  };
  const targetWtUg = num(weight, 1_000_000); const stoneWtUg = num(carats, UG_PER_CT); const est = rupeesIn(estimate);
  const problem = !partyId ? 'Pick the customer.'
    : title.trim() === '' ? 'Say what is to be made.'
    : targetWtUg === null || stoneWtUg === null || est === null ? 'Check the numbers.' : null;

  async function pickPhotos() {
    try { const r = await pick.run({}); setPhotos((ps) => [...ps, ...r.files].slice(0, MAX_ORDER_PHOTOS)); } catch { /* surfaced via pick.error */ }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault(); e.stopPropagation();
    if (problem || !partyId || targetWtUg === null || stoneWtUg === null || est === null) return;
    try {
      await save.run({
        ...(order ? { id: order.id } : { photos }),
        partyId, title: title.trim(), spec: spec.trim(), metalCategory: metal || null, metalStamp: metal ? stamp || null : null,
        targetWtUg: metal ? targetWtUg : 0, metalSource, stones: stones.trim(), stoneWtUg, stoneSource, size: size.trim(),
        estimatedPaise: est, karigarId: karigar ? Number(karigar) : null, promisedDate: date, notes: notes.trim(),
      });
      toast.success(order ? `Order ${order.slipNo} updated` : 'Order booked');
      onSaved();
    } catch { /* surfaced via save.error */ }
  }

  const three = { display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 'var(--s3)' } as const;
  return (
    <Modal title={order ? `Edit order ${order.slipNo}` : 'Book an order'} onClose={onClose} width={760}>
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
        {order
          ? <div style={{ fontSize: 'var(--t-sm)' }}>Customer: <b>{order.partyName}</b></div>
          : <CustomerPick value={partyId} onChange={setPartyId} />}
        <Field label="What is to be made" required maxLength={120} placeholder="e.g. Bangle pair, Solitaire ring, Mangalsutra" value={title} onChange={(e) => setTitle(e.target.value)} />
        <div className="field">
          <label className="field__label" htmlFor="or-spec">Details</label>
          <textarea id="or-spec" className="input" rows={3} maxLength={1000} style={{ height: 'auto', padding: 8, resize: 'vertical' }}
            placeholder="design, finish, engraving, anything the karigar must know" value={spec} onChange={(e) => setSpec(e.target.value)} />
        </div>

        <div className="section-head" style={{ fontSize: 'var(--t-xs)', textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--text-mute)' }}>Metal</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 'var(--s3)' }}>
          <div className="field">
            <label className="field__label" htmlFor="or-metal">Metal</label>
            <select id="or-metal" className="input" value={metal} onChange={(e) => { setMetal(e.target.value as '' | 'gold' | 'silver'); setStamp(''); }}>
              <option value="gold">gold</option><option value="silver">silver</option><option value="">no metal (stones only)</option>
            </select>
          </div>
          <div className="field">
            <label className="field__label" htmlFor="or-stamp">Purity</label>
            <select id="or-stamp" className="input" value={stamp} disabled={!metal} onChange={(e) => setStamp(e.target.value)}>
              <option value="">not decided</option>
              {metal && stampsFor(metal).map((st) => <option key={st} value={st}>{st}</option>)}
            </select>
          </div>
          <Field label="About how heavy (g)" numeric inputMode="decimal" placeholder="0.000" disabled={!metal} value={weight} onChange={(e) => setWeight(e.target.value)} />
          <SourcePick id="or-msrc" label="Whose metal" value={metalSource} onChange={setMetalSource} />
        </div>

        <div className="section-head" style={{ fontSize: 'var(--t-xs)', textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--text-mute)' }}>Stones</div>
        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: 'var(--s3)' }}>
          <Field label="Which stones" maxLength={300} placeholder="e.g. 1 round diamond VS, 6 small rubies — or leave blank" value={stones} onChange={(e) => setStones(e.target.value)} />
          <Field label="Total carats" numeric inputMode="decimal" placeholder="0.00" value={carats} onChange={(e) => setCarats(e.target.value)} />
          <SourcePick id="or-ssrc" label="Whose stones" value={stoneSource} onChange={setStoneSource} />
        </div>

        <div style={three}>
          <Field label="Size" maxLength={60} placeholder="ring 14, bangle 2-6, 18 inch" value={size} onChange={(e) => setSize(e.target.value)} />
          <Field label="Estimate (₹)" numeric inputMode="decimal" placeholder="0" value={estimate} onChange={(e) => setEstimate(e.target.value)} />
          <Field label="Promised for" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 'var(--s3)' }}>
          <KarigarPick value={karigar} onChange={setKarigar} />
          <Field label="Note" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>

        {!order && (
          <div className="field">
            <span className="field__label">Pictures of what the customer wants</span>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              {photos.map((f, i) => (
                <div key={f} className="job-photo">
                  <img src={`photo://${f}`} alt={`Reference picture ${i + 1}`} />
                  <button type="button" className="job-photo__x" aria-label={`Remove picture ${i + 1}`} onClick={() => setPhotos((ps) => ps.filter((x) => x !== f))}>×</button>
                </div>
              ))}
              <Button onClick={() => void pickPhotos()} disabled={pick.loading || photos.length >= MAX_ORDER_PHOTOS}>{pick.loading ? 'Choosing…' : photos.length ? 'Add more' : 'Add pictures'}</Button>
            </div>
            <div className="field__hint">Photos, sketches or screenshots — up to {MAX_ORDER_PHOTOS}. More can be added later from the order.</div>
          </div>
        )}
        {[save.error, pick.error].filter(Boolean).map((m) => <InlineAlert key={m} message={m!} />)}
        <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center' }}>
          <Button variant="primary" type="submit" disabled={!!problem || save.loading}>{save.loading ? 'Saving…' : order ? 'Save changes' : 'Book the order'}</Button>
          <Button onClick={onClose}>Cancel</Button>
          {problem && <span style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>{problem}</span>}
        </div>
      </form>
    </Modal>
  );
}

function AdvanceModal({ order, onClose, onPosted }: { order: OrderRow; onClose: () => void; onPosted: () => void }) {
  const [cash, setCash] = useState('');
  const [bank, setBank] = useState('');
  const post = useMutation<OrderAdvance, { advanceTotalPaise: number }>((p) => invoke(CH.orderAdvance, p));
  const c = rupeesIn(cash); const b = rupeesIn(bank);
  const problem = c === null || b === null ? 'Enter valid amounts.' : c + b === 0 ? 'Enter cash, bank or both.' : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault(); e.stopPropagation();
    if (problem || c === null || b === null) return;
    try {
      const r = await post.run({ id: order.id, cashPaise: c, bankPaise: b });
      toast.success(`Advance taken on ${order.slipNo} · ₹${(r.advanceTotalPaise / 100).toLocaleString('en-IN')} in all`);
      onPosted();
    } catch { /* surfaced via post.error */ }
  }

  return (
    <Modal title={`Advance on order ${order.slipNo}`} onClose={onClose}>
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
        <div style={{ fontSize: 'var(--t-sm)' }}>{order.partyName} · {order.title}</div>
        <dl className="job-money">
          <Fact label="Estimate" num><Rupee paise={order.estimatedPaise} /></Fact>
          <Fact label="Taken so far" num><Rupee paise={order.advancePaise} /></Fact>
        </dl>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--s3)' }}>
          <Field label="Cash (₹)" autoFocus numeric inputMode="decimal" placeholder="0" value={cash} onChange={(e) => setCash(e.target.value)} />
          <Field label="Bank / UPI (₹)" numeric inputMode="decimal" placeholder="0" value={bank} onChange={(e) => setBank(e.target.value)} />
        </div>
        {post.error && <InlineAlert message={post.error} onDismiss={post.clearError} />}
        <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center' }}>
          <Button variant="primary" type="submit" disabled={!!problem || post.loading}>{post.loading ? 'Saving…' : 'Take the advance'}</Button>
          <Button onClick={onClose}>Close</Button>
          {problem && (cash !== '' || bank !== '') && <span style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>{problem}</span>}
        </div>
      </form>
    </Modal>
  );
}
