/* Inflow — purchase bill -> one bulk lot per line (billsCreate).
 * Weights entered in grams (5 dp), converted to µg via shared/weight. */

import { useEffect, useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useMutation, errText } from '@/lib/useAsync';
import { rupeesToPaise, fmtPaise } from '@/lib/format';
import { gramsToUg, ugToGrams } from '@shared/weight';
import type { Item, Party } from '@shared/ipc';
import type { PurchaseBillInput } from '@shared/inventory';
import { Sheet, Button, Field, Progress, toast } from '@/components/ui';
import { CategoryBadge } from '@/components/CategoryBadge';
import { STAMPS } from '@/features/items/ItemsScreen';

type Line = {
  key: string;
  item: Item;
  stamp: string;
  receivedG: number;
  panniG: number;
  bhavRupees: number;
};

const isMetal = (c: string) => c === 'gold' || c === 'silver';
const todayStr = () => new Date().toLocaleDateString('en-CA');
const dateToSecs = (d: string) => Math.floor(new Date(`${d}T00:00:00`).getTime() / 1000);

export function InflowScreen() {
  const [items, setItems] = useState<Item[]>([]);
  const [parties, setParties] = useState<Party[]>([]);
  const [bootLoading, setBootLoading] = useState(true);
  const [bootErr, setBootErr] = useState<string | null>(null);
  const [partyId, setPartyId] = useState<number | null>(null);
  const [billNo, setBillNo] = useState('');
  const [docType, setDocType] = useState<'gst' | 'challan'>('gst');
  const [billDate, setBillDate] = useState(todayStr());
  const [lines, setLines] = useState<Line[]>([]);
  const [pickItemId, setPickItemId] = useState<number | ''>('');
  const [err, setErr] = useState('');
  const postMut = useMutation<PurchaseBillInput, { billId: number; lotIds: number[] }>(
    (p) => invoke(CH.billsCreate, p),
  );

  useEffect(() => {
    (async () => {
      try {
        const [its, ps] = await Promise.all([
          invoke<Item[]>(CH.itemsList),
          invoke<Party[]>(CH.partiesList),
        ]);
        setItems(its);
        setParties(ps.filter((p) => p.role === 'supplier' || p.role === 'both'));
      } catch (e) {
        setBootErr(errText(e));
      } finally {
        setBootLoading(false);
      }
    })();
  }, []);

  function addLine() {
    const it = items.find((i) => i.id === Number(pickItemId));
    if (!it) return;
    setLines((ls) => [...ls, {
      key: `${it.id}-${Date.now()}`, item: it,
      stamp: isMetal(it.category) ? (it.stamp ?? STAMPS[it.category]?.[0] ?? '') : '',
      receivedG: 0, panniG: 0, bhavRupees: 0,
    }]);
    setPickItemId('');
  }

  const upd = (k: string, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...patch } : l)));

  async function post() {
    setErr(''); postMut.clearError();
    if (!partyId) return setErr('supplier required');
    if (!billNo.trim()) return setErr('bill no required');
    if (lines.length === 0) return setErr('at least one line');
    for (const l of lines) {
      const n = `${l.item.sku} — ${l.item.name}`;
      if (isMetal(l.item.category) && !l.stamp.trim()) return setErr(`${n}: stamp required`);
      if (gramsToUg(l.receivedG) < 1) return setErr(`${n}: received weight required`);
      if (gramsToUg(l.panniG) >= gramsToUg(l.receivedG)) return setErr(`${n}: panni must be less than received`);
    }
    const purchaseDate = dateToSecs(billDate);
    const payload: PurchaseBillInput = {
      partyId, billNo: billNo.trim(), docType, billDate: purchaseDate,
      lines: lines.map((l) => ({
        itemId: l.item.id,
        stamp: isMetal(l.item.category) ? l.stamp.trim() : null,
        receivedWtUg: gramsToUg(l.receivedG),
        panniWtUg: gramsToUg(l.panniG),
        purchaseBhavPaise: rupeesToPaise(l.bhavRupees),
        purchaseDate,
      })),
    };
    try {
      const res = await postMut.run(payload);
      toast.success(`Bill ${payload.billNo} posted — ${res.lotIds.length} lot${res.lotIds.length === 1 ? '' : 's'} created`);
      setLines([]); setBillNo('');
    } catch { /* surfaced via postMut.error */ }
  }

  if (bootLoading) return <Progress />;
  if (bootErr) return <InlineAlert message={bootErr} onDismiss={() => window.location.reload()} />;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s4)' }}>
      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr', gap: 'var(--s3)', alignItems: 'end' }}>
        <div className="field">
          <label className="field__label">Supplier</label>
          <select className="input" value={partyId ?? ''} onChange={(e) => setPartyId(Number(e.target.value) || null)}>
            <option value="">— pick supplier —</option>
            {parties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <Field label="Bill no" value={billNo} onChange={(e) => setBillNo(e.target.value)} maxLength={40} placeholder="e.g. INV-884/26" />
        <Field label="Bill date" type="date" value={billDate} onChange={(e) => setBillDate(e.target.value)} />
        <div className="field">
          <label className="field__label">Doc type</label>
          <select className="input" value={docType} onChange={(e) => setDocType(e.target.value as 'gst' | 'challan')}>
            <option value="gst">gst</option>
            <option value="challan">challan</option>
          </select>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'flex-end' }}>
        <div style={{ flex: 1 }} className="field">
          <label className="field__label">Add item</label>
          <select className="input" value={pickItemId}
                  onChange={(e) => setPickItemId(e.target.value === '' ? '' : Number(e.target.value))}>
            <option value="">— pick item —</option>
            {items.map((i) => <option key={i.id} value={i.id}>{i.sku} — {i.name}</option>)}
          </select>
        </div>
        <Button variant="primary" onClick={addLine} disabled={!pickItemId}>Add line</Button>
      </div>

      <Sheet flush>
        {lines.length === 0 ? (
          <div style={{ padding: 'var(--s8) var(--s4)', textAlign: 'center', color: 'var(--text-mute)', fontSize: 'var(--t-sm)' }}>
            No lines yet — pick an item above.
          </div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Item</th>
                <th style={{ width: 110 }}>Stamp</th>
                <th className="num" style={{ width: 120 }}>Received g</th>
                <th className="num" style={{ width: 110 }}>Panni g</th>
                <th className="num" style={{ width: 110 }}>Net g</th>
                <th className="num" style={{ width: 110 }}>Bhav ₹</th>
                <th style={{ width: 28 }} />
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.key} className="row-enter">
                  <td>
                    <div>{l.item.name}</div>
                    <CategoryBadge category={l.item.category} />
                  </td>
                  <td>
                    {isMetal(l.item.category) ? (
                      <select className="input" style={{ height: 24 }} value={l.stamp}
                              onChange={(e) => upd(l.key, { stamp: e.target.value })}>
                        {!(STAMPS[l.item.category] ?? []).includes(l.stamp) && <option value={l.stamp}>{l.stamp || '— stamp —'}</option>}
                        {(STAMPS[l.item.category] ?? []).map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    ) : <span style={{ color: 'var(--text-faint)' }}>—</span>}
                  </td>
                  <td className="num">
                    <input className="input input--num" style={{ width: 96, height: 24 }} type="number" step="0.00001" min="0"
                           value={l.receivedG} onChange={(e) => upd(l.key, { receivedG: Number(e.target.value) || 0 })} />
                  </td>
                  <td className="num">
                    <input className="input input--num" style={{ width: 88, height: 24 }} type="number" step="0.00001" min="0"
                           value={l.panniG} onChange={(e) => upd(l.key, { panniG: Number(e.target.value) || 0 })} />
                  </td>
                  <td className="num" style={{ fontFamily: 'var(--font-mono)' }}>
                    {ugToGrams(Math.max(0, gramsToUg(l.receivedG) - gramsToUg(l.panniG)))}
                  </td>
                  <td className="num">
                    <input className="input input--num" style={{ width: 88, height: 24 }} type="number" step="0.01" min="0"
                           title={fmtPaise(rupeesToPaise(l.bhavRupees))}
                           value={l.bhavRupees} onChange={(e) => upd(l.key, { bhavRupees: Number(e.target.value) || 0 })} />
                  </td>
                  <td className="num">
                    <button onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} aria-label="remove line"
                            style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-faint)', fontSize: 16, lineHeight: 1 }}>×</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Sheet>

      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <Button variant="primary" onClick={post} disabled={postMut.loading} style={{ height: 40, fontSize: 'var(--t-md)' }}>
          {postMut.loading ? 'Posting…' : 'Post bill'}
        </Button>
      </div>

      {err && <InlineAlert message={err} onDismiss={() => setErr('')} />}
      {postMut.error && <InlineAlert message={postMut.error} onDismiss={postMut.clearError} />}
    </div>
  );
}

function InlineAlert({ message, onDismiss }: { message: string; onDismiss?: () => void }) {
  return (
    <div className="alert">
      <span style={{ whiteSpace: 'pre-wrap' }}>{message}</span>
      {onDismiss && <button className="alert__dismiss" onClick={onDismiss} aria-label="dismiss">×</button>}
    </div>
  );
}
