/* Inflow — purchase bill -> one bulk lot per line (billsCreate).
 * Weights entered in grams (5 dp), converted to µg via shared/weight. */

import { useEffect, useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useMutation, errText } from '@/lib/useAsync';
import { rupeesToPaise } from '@/lib/format';
import { gramsToUg } from '@shared/weight';
import type { Item, Party } from '@shared/ipc';
import type { PurchaseBillInput, OpenLot } from '@shared/inventory';
import { Sheet, Button, Field, Progress, Weight, InlineAlert, toast } from '@/components/ui';
import { CategoryBadge } from '@/components/CategoryBadge';
import { STAMPS } from '@/features/items/ItemsScreen';
import { ConvertModal } from './ConvertModal';

type Line = {
  key: string;
  item: Item;
  stamp: string;
  receivedG: string;
  panniG: string;
  bhavRupees: string;
};

const isMetal = (c: string) => c === 'gold' || c === 'silver';
const todayStr = () => new Date().toLocaleDateString('en-CA');
// Raw-string numeric entry: accept digits with at most `dp` decimals, so "0." / "0.5" survive typing.
const decInput = (v: string, dp: number, set: (v: string) => void) => {
  if (new RegExp(`^\\d*\\.?\\d{0,${dp}}$`).test(v)) set(v);
};
const num = (v: string) => Number(v) || 0;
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
  const [lots, setLots] = useState<OpenLot[]>([]);
  const [convertLot, setConvertLot] = useState<OpenLot | null>(null);
  const postMut = useMutation<PurchaseBillInput, { billId: number; lotIds: number[] }>(
    (p) => invoke(CH.billsCreate, p),
  );

  const loadLots = () => invoke<OpenLot[]>(CH.lotsList).then(setLots).catch((e) => setErr(errText(e)));
  useEffect(() => { loadLots(); }, []);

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
      receivedG: '', panniG: '', bhavRupees: '',
    }]);
    setPickItemId('');
  }

  const upd = (k: string, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...patch } : l)));

  async function post() {
    setErr(''); postMut.clearError();
    if (!partyId) return setErr('supplier required');
    if (!billNo.trim()) return setErr('bill no required');
    if (!billDate) return setErr('bill date required');
    if (lines.length === 0) return setErr('at least one line');
    for (const l of lines) {
      const n = `${l.item.sku} — ${l.item.name}`;
      if (isMetal(l.item.category) && !l.stamp.trim()) return setErr(`${n}: stamp required`);
      if (gramsToUg(num(l.receivedG)) < 1) return setErr(`${n}: received weight required`);
      if (gramsToUg(num(l.panniG)) >= gramsToUg(num(l.receivedG))) return setErr(`${n}: panni must be less than received`);
    }
    const purchaseDate = dateToSecs(billDate);
    const payload: PurchaseBillInput = {
      partyId, billNo: billNo.trim(), docType, billDate: purchaseDate,
      lines: lines.map((l) => ({
        itemId: l.item.id,
        stamp: isMetal(l.item.category) ? l.stamp.trim() : null,
        receivedWtUg: gramsToUg(num(l.receivedG)),
        panniWtUg: gramsToUg(num(l.panniG)),
        purchaseBhavPaise: rupeesToPaise(num(l.bhavRupees)),
        purchaseDate,
      })),
    };
    try {
      const res = await postMut.run(payload);
      toast.success(`Bill ${payload.billNo} posted — ${res.lotIds.length} lot${res.lotIds.length === 1 ? '' : 's'} created`);
      setLines([]); setBillNo(''); loadLots();
    } catch { /* surfaced via postMut.error */ }
  }

  if (bootLoading) return <Progress />;
  if (bootErr) return <InlineAlert message={bootErr} onDismiss={() => window.location.reload()} />;

  if (convertLot) {
    return (
      <ConvertModal lot={convertLot} onClose={() => setConvertLot(null)}
                    onDone={() => { setConvertLot(null); loadLots(); }} />
    );
  }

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
            <colgroup>
              <col /><col width="110" /><col width="130" /><col width="130" /><col width="130" /><col width="130" /><col width="48" />
            </colgroup>
            <thead>
              <tr>
                <th>Item</th>
                <th>Stamp</th>
                <th className="num">Received g</th>
                <th className="num">Panni g</th>
                <th className="num">Net g</th>
                <th className="num">Bhav ₹</th>
                <th />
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
                      <select className="input" value={l.stamp}
                              onChange={(e) => upd(l.key, { stamp: e.target.value })}>
                        {!(STAMPS[l.item.category] ?? []).includes(l.stamp) && <option value={l.stamp}>{l.stamp || '— stamp —'}</option>}
                        {(STAMPS[l.item.category] ?? []).map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    ) : <span style={{ color: 'var(--text-faint)' }}>—</span>}
                  </td>
                  <td className="num">
                    <input className="input input--num" inputMode="decimal"
                           value={l.receivedG} onChange={(e) => decInput(e.target.value, 5, (v) => upd(l.key, { receivedG: v }))} />
                  </td>
                  <td className="num">
                    <input className="input input--num" inputMode="decimal"
                           value={l.panniG} onChange={(e) => decInput(e.target.value, 5, (v) => upd(l.key, { panniG: v }))} />
                  </td>
                  <td className="num">
                    <Weight ug={Math.max(0, gramsToUg(num(l.receivedG)) - gramsToUg(num(l.panniG)))} fractionDigits={5} />
                  </td>
                  <td className="num">
                    <input className="input input--num" inputMode="decimal"
                           value={l.bhavRupees} onChange={(e) => decInput(e.target.value, 2, (v) => upd(l.key, { bhavRupees: v }))} />
                  </td>
                  <td className="num">
                    <Button variant="link" aria-label="remove line"
                            onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>×</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Sheet>

      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <Button variant="primary" onClick={post} disabled={postMut.loading}>
          {postMut.loading ? 'Posting…' : 'Post bill'}
        </Button>
      </div>

      <Sheet title="Open lots" flush>
        {lots.length === 0 ? (
          <div style={{ padding: 'var(--s6) var(--s4)', textAlign: 'center', color: 'var(--text-mute)', fontSize: 'var(--t-sm)' }}>
            No bulk lots with weight remaining.
          </div>
        ) : (
          <table className="table">
            <colgroup><col width="70" /><col /><col width="110" /><col width="150" /><col width="110" /></colgroup>
            <thead>
              <tr><th>Lot</th><th>Item</th><th>Stamp</th><th className="num">Remaining g</th><th /></tr>
            </thead>
            <tbody>
              {lots.map((l) => (
                <tr key={l.id}>
                  <td>#{l.id}</td>
                  <td>{l.itemName} <span style={{ color: 'var(--text-mute)' }}>{l.itemSku}</span></td>
                  <td>{l.stamp ?? '—'}</td>
                  <td className="num"><Weight ug={l.remainingWtUg} fractionDigits={5} /></td>
                  <td className="num"><Button onClick={() => setConvertLot(l)}>Convert</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Sheet>

      {err && <InlineAlert message={err} onDismiss={() => setErr('')} />}
      {postMut.error && <InlineAlert message={postMut.error} onDismiss={postMut.clearError} />}
    </div>
  );
}
