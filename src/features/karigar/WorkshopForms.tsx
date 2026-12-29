/* The four panels of the Workshop screen for one karigar. Figures shown are previews; the posting
 * functions in electron/karigar.ts recompute everything and move the stock. */

import { useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation } from '@/lib/useAsync';
import { fmtGrams, gramsToUg, rupeesToPaise } from '@/lib/format';
import { stampsFor } from '@shared/purity';
import type { Item, KarigarBalance, KarigarIssueInput, KarigarReceiptInput, KarigarPayInput, OldMetalRow } from '@shared/ipc';
import type { OpenLot } from '@shared/inventory';
import { Sheet, Button, Field, Rupee, Picker, Progress, Empty, InlineAlert, toast } from '@/components/ui';

const grams = (s: string): number | null => {
  if (s.trim() === '') return 0;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? gramsToUg(n) : null;
};
const rupees = (s: string): number | null => {
  if (s.trim() === '') return 0;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? rupeesToPaise(n) : null;
};
const when = (ts: number) => new Date(ts * 1000).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' });

// ── Issue: metal out of a lot or old-metal stock ────────────────────────
type IssueLine = { key: number; lot?: OpenLot; old?: OldMetalRow; grams: string };

export function IssueForm({ karigarId, onPosted }: { karigarId: number; onPosted: () => void }) {
  const [rev, setRev] = useState(0);
  const lots = useAsync<OpenLot[]>(() => invoke(CH.lotsList), [rev]);
  const old = useAsync<OldMetalRow[]>(() => invoke(CH.oldMetalList, { status: 'in_stock' }), [rev]);
  const [lines, setLines] = useState<IssueLine[]>([]);
  const [purpose, setPurpose] = useState('');
  const [seq, setSeq] = useState(1);
  const post = useMutation<KarigarIssueInput, { slipNo: string; totalUg: number }>((p) => invoke(CH.karigarIssuePost, p));

  const metalLots = (lots.data ?? []).filter((l) => (l.category === 'gold' || l.category === 'silver') && !lines.some((x) => x.lot?.id === l.id));
  const oldLeft = (old.data ?? []).filter((o) => !lines.some((x) => x.old?.id === o.id));
  const add = (line: Omit<IssueLine, 'key' | 'grams'>) => { setLines((ls) => [...ls, { ...line, key: seq, grams: '' }]); setSeq((n) => n + 1); };
  const ugOf = (l: IssueLine): number | null => (l.old ? l.old.grossUg : grams(l.grams));
  const bad = lines.find((l) => { const ug = ugOf(l); return ug === null || ug <= 0 || (l.lot !== undefined && ug > l.lot.remainingWtUg); });
  const total = lines.reduce((s, l) => s + (ugOf(l) ?? 0), 0);
  const problem = lines.length === 0 ? 'Add the metal going out.' : bad ? (bad.lot ? `Lot #${bad.lot.id}: enter a weight up to ${fmtGrams(bad.lot.remainingWtUg, 3)}.` : 'Check the weights.') : null;

  async function submit() {
    if (problem) return;
    try {
      const r = await post.run({
        karigarId, purpose: purpose.trim(),
        lines: lines.map((l) => (l.lot ? { lotId: l.lot.id, weightUg: ugOf(l)! } : { oldMetalId: l.old!.id })),
      });
      toast.success(`Issue ${r.slipNo} posted · ${fmtGrams(r.totalUg, 3)} out`);
      setLines([]); setPurpose(''); setRev((n) => n + 1); onPosted();
    } catch { /* surfaced via post.error */ }
  }

  return (
    <Sheet title="Issue metal to the karigar">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
        {[lots.error, old.error].filter(Boolean).map((m) => <InlineAlert key={m} message={m!} />)}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--s3)' }}>
          <div className="field">
            <span className="field__label">From an untagged lot</span>
            <Picker inputClassName="input" ariaLabel="Lot to issue from" placeholder="pick a lot…" value={null}
              options={metalLots.map((l) => ({ id: l.id, label: `${l.itemName} · ${l.stamp ?? ''} · lot #${l.id}`, sub: `${fmtGrams(l.remainingWtUg, 3)} in the lot` }))}
              onChange={(lotId) => { const l = metalLots.find((x) => x.id === lotId); if (l) add({ lot: l }); }} />
          </div>
          <div className="field">
            <span className="field__label">From old gold / silver</span>
            <Picker inputClassName="input" ariaLabel="Old metal to issue" placeholder="pick a piece…" value={null}
              options={oldLeft.map((o) => ({ id: o.id, label: `${o.category} ${(o.purityBp / 100).toFixed(2)}% · ${fmtGrams(o.grossUg, 3)}`, sub: `${o.billNo ?? ''} ${o.partyName ?? ''}`.trim() }))}
              onChange={(oid) => { const o = oldLeft.find((x) => x.id === oid); if (o) add({ old: o }); }} />
          </div>
        </div>
        {lines.length > 0 && (
          <table className="table">
            <thead><tr><th>Metal</th><th className="num" style={{ width: 150 }}>Available</th><th className="num" style={{ width: 150 }}>Issue (g)</th><th style={{ width: 96 }} /></tr></thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.key}>
                  <td>{l.lot ? `${l.lot.itemName} · ${l.lot.stamp ?? ''} · lot #${l.lot.id}` : `old ${l.old!.category} ${(l.old!.purityBp / 100).toFixed(2)}% · ${l.old!.billNo ?? ''}`}</td>
                  <td className="num">{fmtGrams(l.lot ? l.lot.remainingWtUg : l.old!.grossUg, 3)}</td>
                  <td className="num">
                    {l.lot
                      ? <input className="input input--num" style={{ width: 120, height: 28 }} inputMode="decimal" placeholder="0.000" aria-label={`Grams from lot ${l.lot.id}`}
                          value={l.grams} onChange={(e) => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, grams: e.target.value } : x)))} />
                      : <span title="An old-metal piece goes out whole">whole piece</span>}
                  </td>
                  <td><Button className="btn--sm" aria-label="Remove line" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>Remove</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <Field label="What it is for" maxLength={200} placeholder="e.g. 10 bangles, order OR-0004" value={purpose} onChange={(e) => setPurpose(e.target.value)} />
        {post.error && <InlineAlert message={post.error} onDismiss={post.clearError} />}
        <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center' }}>
          <Button variant="primary" disabled={!!problem || post.loading} onClick={() => void submit()}>{post.loading ? 'Posting…' : `Issue ${fmtGrams(total, 3)}`}</Button>
          {problem && lines.length > 0 && <span style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>{problem}</span>}
        </div>
        <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>The metal leaves stock and is held against the karigar until the work comes back.</div>
      </div>
    </Sheet>
  );
}

// ── Receive: finished work back as a new untagged lot ───────────────────
type RecvLine = { key: number; itemId: number | null; stamp: string; grams: string; wastage: string };
interface IssueRow { id: number; slipNo: string; ts: number; totalUg: number; purpose: string }

export function ReceiveForm({ karigarId, onPosted }: { karigarId: number; onPosted: () => void }) {
  const items = useAsync<Item[]>(() => invoke(CH.itemsList), []);
  const issues = useAsync<IssueRow[]>(() => invoke(CH.karigarIssuesList, { karigarId }), [karigarId]);
  const [lines, setLines] = useState<RecvLine[]>([{ key: 1, itemId: null, stamp: '', grams: '', wastage: '' }]);
  const [seq, setSeq] = useState(2);
  const [issueId, setIssueId] = useState('');
  const [labour, setLabour] = useState('');
  const post = useMutation<KarigarReceiptInput, { slipNo: string; lotIds: number[] }>((p) => invoke(CH.karigarReceiptPost, p));

  const designs = (items.data ?? []).filter((i) => i.category === 'gold' || i.category === 'silver');
  const patch = (key: number, p: Partial<RecvLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const labourPaise = rupees(labour);
  const lineProblem = (l: RecvLine): string | null => {
    const it = designs.find((d) => d.id === l.itemId);
    if (!it) return 'pick the design';
    if (!stampsFor(it.category).includes(l.stamp)) return 'pick the stamp';
    const g = grams(l.grams); const w = grams(l.wastage);
    if (g === null || w === null) return 'check the weights';
    return g + w > 0 ? null : 'enter the weight received or the wastage';
  };
  const firstBad = lines.map(lineProblem).find(Boolean) ?? null;
  const problem = firstBad ? `A line is incomplete: ${firstBad}.` : labourPaise === null ? 'Enter a valid labour amount.' : null;
  const back = lines.reduce((s, l) => s + (grams(l.grams) ?? 0), 0);
  const lost = lines.reduce((s, l) => s + (grams(l.wastage) ?? 0), 0);

  async function submit() {
    if (problem || labourPaise === null) return;
    try {
      const r = await post.run({
        karigarId, relatedIssueId: issueId ? Number(issueId) : null, labourPaise,
        lines: lines.map((l) => ({ itemId: l.itemId!, stamp: l.stamp, weightUg: grams(l.grams)!, wastageUg: grams(l.wastage)! })),
      });
      toast.success(r.lotIds.length ? `Receipt ${r.slipNo} posted · lot ${r.lotIds.map((x) => `#${x}`).join(', ')} is ready to tag` : `Receipt ${r.slipNo} posted`);
      setLines([{ key: seq, itemId: null, stamp: '', grams: '', wastage: '' }]); setSeq((n) => n + 1); setLabour(''); setIssueId('');
      onPosted();
    } catch { /* surfaced via post.error */ }
  }

  return (
    <Sheet title="Receive finished work">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
        {[items.error, issues.error].filter(Boolean).map((m) => <InlineAlert key={m} message={m!} />)}
        <table className="table">
          <thead><tr><th>Design</th><th style={{ width: 120 }}>Stamp</th><th className="num" style={{ width: 140 }}>Received (g)</th><th className="num" style={{ width: 140 }}>Wastage (g)</th><th style={{ width: 40 }} /></tr></thead>
          <tbody>
            {lines.map((l) => {
              const it = designs.find((d) => d.id === l.itemId);
              return (
                <tr key={l.key}>
                  <td>
                    <Picker inputClassName="input" ariaLabel="Design received" placeholder="pick a design…" thumbs value={l.itemId}
                      options={designs.map((d) => ({ id: d.id, label: d.name, sub: `${d.sku} · ${d.category}`, thumb: d.primaryPhoto ?? null, category: d.category }))}
                      onChange={(itemId) => { const d = designs.find((x) => x.id === itemId); patch(l.key, { itemId, stamp: d?.stamp ?? '' }); }} />
                  </td>
                  <td>
                    <select className="input" aria-label="Stamp" value={l.stamp} disabled={!it} onChange={(e) => patch(l.key, { stamp: e.target.value })}>
                      <option value="">stamp</option>
                      {it && stampsFor(it.category).map((st) => <option key={st} value={st}>{st}</option>)}
                    </select>
                  </td>
                  <td className="num"><input className="input input--num" style={{ width: 120, height: 28 }} inputMode="decimal" placeholder="0.000" aria-label="Grams received"
                    value={l.grams} onChange={(e) => patch(l.key, { grams: e.target.value })} /></td>
                  <td className="num"><input className="input input--num" style={{ width: 120, height: 28 }} inputMode="decimal" placeholder="0.000" aria-label="Grams of wastage"
                    value={l.wastage} onChange={(e) => patch(l.key, { wastage: e.target.value })} /></td>
                  <td>{lines.length > 1 && <Button variant="link" aria-label="Remove line" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>×</Button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div><Button className="btn--sm" onClick={() => { setLines((ls) => [...ls, { key: seq, itemId: null, stamp: '', grams: '', wastage: '' }]); setSeq((n) => n + 1); }}>＋ Add a line</Button></div>
        <div style={{ display: 'grid', gridTemplateColumns: '200px 1fr', gap: 'var(--s3)', alignItems: 'start' }}>
          <Field label="Labour charged (₹)" numeric inputMode="decimal" placeholder="0" value={labour} onChange={(e) => setLabour(e.target.value)} hint="owed to the karigar" />
          <div className="field">
            <label className="field__label" htmlFor="ws-issue">Against issue</label>
            <select id="ws-issue" className="input" value={issueId} onChange={(e) => setIssueId(e.target.value)}>
              <option value="">not linked to one issue</option>
              {(issues.data ?? []).map((i) => <option key={i.id} value={i.id}>{i.slipNo} · {fmtGrams(i.totalUg ?? 0, 3)}{i.purpose ? ` · ${i.purpose}` : ''}</option>)}
            </select>
          </div>
        </div>
        {post.error && <InlineAlert message={post.error} onDismiss={post.clearError} />}
        <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center' }}>
          <Button variant="primary" disabled={!!problem || post.loading} onClick={() => void submit()}>{post.loading ? 'Posting…' : 'Post receipt'}</Button>
          <span style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>
            {problem && (back + lost > 0 || lines.some((l) => l.itemId)) ? problem : `${fmtGrams(back, 3)} back into stock · ${fmtGrams(lost, 3)} wastage · ${fmtGrams(back + lost, 3)} off the karigar's account`}
          </span>
        </div>
        <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>Each line comes back as a new untagged lot of that design. Tag it from Stock → Tag.</div>
      </div>
    </Sheet>
  );
}

// ── Pay labour ──────────────────────────────────────────────────────────
export function PayForm({ karigar, onPosted }: { karigar: KarigarBalance; onPosted: () => void }) {
  const [cash, setCash] = useState('');
  const [bank, setBank] = useState('');
  const [note, setNote] = useState('');
  const pay = useMutation<KarigarPayInput, { paidPaise: number }>((p) => invoke(CH.karigarPay, p));
  const cashPaise = rupees(cash); const bankPaise = rupees(bank);
  const due = Math.max(0, -karigar.cashBalance);
  const problem = cashPaise === null || bankPaise === null ? 'Enter valid amounts.' : cashPaise + bankPaise === 0 ? 'Enter cash, bank or both.' : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (problem || cashPaise === null || bankPaise === null) return;
    try {
      const r = await pay.run({ karigarId: karigar.id, cashPaise, bankPaise, note: note.trim() });
      toast.success(`Paid ₹${(r.paidPaise / 100).toLocaleString('en-IN')} to ${karigar.name}`);
      setCash(''); setBank(''); setNote(''); onPosted();
    } catch { /* surfaced via pay.error */ }
  }

  return (
    <Sheet title="Pay labour">
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
        <div style={{ fontSize: 'var(--t-sm)' }}>
          {due > 0 ? <>Labour due to {karigar.name}: <b><Rupee paise={due} /></b></> : `Nothing is due to ${karigar.name} right now; a payment will sit as paid ahead.`}
          {due > 0 && <> <Button className="btn--sm" onClick={() => { setCash(String(due / 100)); setBank(''); }}>Fill it all as cash</Button></>}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '160px 160px 1fr', gap: 'var(--s3)' }}>
          <Field label="Cash (₹)" numeric inputMode="decimal" placeholder="0" value={cash} onChange={(e) => setCash(e.target.value)} />
          <Field label="Bank / UPI (₹)" numeric inputMode="decimal" placeholder="0" value={bank} onChange={(e) => setBank(e.target.value)} />
          <Field label="Note" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        {pay.error && <InlineAlert message={pay.error} onDismiss={pay.clearError} />}
        <div><Button variant="primary" type="submit" disabled={!!problem || pay.loading}>{pay.loading ? 'Paying…' : 'Record payment'}</Button></div>
      </form>
    </Sheet>
  );
}

// ── Account ─────────────────────────────────────────────────────────────
interface LedgerRow { id: number; ts: number; refType: string; kind: 'cash' | 'metal'; category: string | null; stamp: string | null; debit: number; credit: number; note: string; balance: number }

export function KarigarLedger({ karigarId, karigarName }: { karigarId: number; karigarName: string }) {
  const rows = useAsync<LedgerRow[]>(() => invoke(CH.karigarLedger, { karigarId }), [karigarId]);
  const list = [...(rows.data ?? [])].reverse();
  // on a karigar's own account their name in every entry is noise
  const short = (note: string) => note.replace(` to ${karigarName}`, '').replace(` from ${karigarName}`, '').replace(` paid to ${karigarName}`, ' paid');
  const metal = list.filter((r) => r.kind === 'metal');
  const cash = list.filter((r) => r.kind === 'cash');
  if (rows.error) return <InlineAlert message={rows.error} onDismiss={() => void rows.reload()} />;
  if (rows.loading && !rows.data) return <Progress />;
  if (list.length === 0) return <Sheet><Empty mark="ledger" title="Nothing on this account yet" /></Sheet>;
  // metal and money are two separate accounts, so each gets its own table
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
      <Sheet flush title="Metal account" action={<span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>newest first · balance = metal the karigar is holding</span>}>
        {metal.length === 0 ? <div style={{ padding: 'var(--s3) var(--s4)', color: 'var(--text-mute)', fontSize: 'var(--t-sm)' }}>No metal has moved yet.</div> : (
          <table className="table">
            <thead><tr>
              <th style={{ width: 140 }}>When</th><th>Entry</th>
              <th className="num" style={{ width: 120 }}>Given out</th><th className="num" style={{ width: 120 }}>Came back</th><th className="num" style={{ width: 120 }}>Holding</th>
            </tr></thead>
            <tbody>
              {metal.map((r) => (
                <tr key={r.id}>
                  <td style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--t-sm)' }}>{when(r.ts)}</td>
                  <td>{short(r.note)}<span className="t-sub">{r.category ?? ''} {r.stamp ?? ''}</span></td>
                  <td className="num">{r.debit ? fmtGrams(r.debit, 3) : ''}</td>
                  <td className="num">{r.credit ? fmtGrams(r.credit, 3) : ''}</td>
                  <td className="num"><b>{fmtGrams(r.balance, 3)}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Sheet>
      <Sheet flush title="Labour account" action={<span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>newest first · balance = labour still to pay</span>}>
        {cash.length === 0 ? <div style={{ padding: 'var(--s3) var(--s4)', color: 'var(--text-mute)', fontSize: 'var(--t-sm)' }}>No labour has been charged or paid yet.</div> : (
          <table className="table">
            <thead><tr>
              <th style={{ width: 140 }}>When</th><th>Entry</th>
              <th className="num" style={{ width: 120 }}>Charged</th><th className="num" style={{ width: 120 }}>Paid</th><th className="num" style={{ width: 120 }}>Still to pay</th>
            </tr></thead>
            <tbody>
              {cash.map((r) => (
                <tr key={r.id}>
                  <td style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--t-sm)' }}>{when(r.ts)}</td>
                  <td>{short(r.note)}</td>
                  <td className="num">{r.credit ? <Rupee paise={r.credit} /> : ''}</td>
                  <td className="num">{r.debit ? <Rupee paise={r.debit} /> : ''}</td>
                  {/* the ledger balance is debit − credit: negative means the shop still owes */}
                  <td className="num"><b>{r.balance <= 0 ? <Rupee paise={Math.abs(r.balance)} /> : <>paid ahead <Rupee paise={r.balance} /></>}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Sheet>
    </div>
  );
}
