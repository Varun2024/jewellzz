/* Tag conversion — carve pieces from a bulk lot (convertLot), then print tag labels.
 * Weights in grams (5 dp), charge values in rupees/percent (2 dp, stored x100), as raw strings
 * until submit. Rendered as a Sheet panel in place of the lot list (no overlay primitive exists). */

import { useEffect, useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useMutation, errText } from '@/lib/useAsync';
import { gramsToUg } from '@shared/weight';
import type { Item } from '@shared/ipc';
import type { ConvertInput, OpenLot, PieceDraft } from '@shared/inventory';
import { Sheet, Button, Weight, InlineAlert, Progress, toast } from '@/components/ui';
import { STAMPS } from '@/features/items/ItemsScreen';

type ChargeMode = PieceDraft['labourMode'];
type Draft = {
  key: number;
  kind: 'single' | 'pair';
  stamp: string;
  grossG: string; lessG: string; panniG: string;
  labourMode: ChargeMode; labourPurchase: string; labourSale: string;
  wastageMode: ChargeMode; wastagePurchase: string; wastageSale: string;
};

const decInput = (v: string, dp: number, set: (v: string) => void) => {
  if (new RegExp(`^\\d*\\.?\\d{0,${dp}}$`).test(v)) set(v);
};
const num = (v: string) => Number(v) || 0;
const ug = (v: string) => gramsToUg(num(v));
const scaled100 = (v: string) => Math.round(num(v) * 100);
const fromScaled = (n: number) => (n / 100).toFixed(2);
const MODES: ChargeMode[] = ['pct', 'per_gram', 'per_pcs'];
const MODE_LABEL: Record<ChargeMode, string> = { pct: '%', per_gram: '₹/g', per_pcs: '₹/pc' };

export interface ConvertModalProps {
  lot: OpenLot;
  onClose: () => void;
  onDone: () => void;
}

export function ConvertModal({ lot, onClose, onDone }: ConvertModalProps) {
  const [item, setItem] = useState<Item | null>(null);
  const [bootErr, setBootErr] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [nextKey, setNextKey] = useState(1);
  const [err, setErr] = useState('');
  const convertMut = useMutation<ConvertInput, { pieceIds: number[] }>((p) => invoke(CH.convertLot, p));

  useEffect(() => {
    (async () => {
      try {
        const its = await invoke<Item[]>(CH.itemsList);
        const it = its.find((i) => i.id === lot.itemId);
        if (!it) throw new Error('design not found for this lot');
        setItem(it);
      } catch (e) {
        setBootErr(errText(e));
      }
    })();
  }, [lot.itemId]);

  const blank = (it: Item, key: number): Draft => ({
    key, kind: 'single', stamp: lot.stamp ?? '',
    grossG: '', lessG: '', panniG: '',
    labourMode: it.labourMode, labourPurchase: fromScaled(it.labourPurchaseValue), labourSale: fromScaled(it.labourSaleValue),
    wastageMode: it.wastageMode, wastagePurchase: fromScaled(it.wastagePurchaseValue), wastageSale: fromScaled(it.wastageSaleValue),
  });

  function addDraft() {
    if (!item) return;
    setDrafts((ds) => [...ds, blank(item, nextKey)]);
    setNextKey((k) => k + 1);
  }
  const upd = (k: number, patch: Partial<Draft>) =>
    setDrafts((ds) => ds.map((d) => (d.key === k ? { ...d, ...patch } : d)));

  const isMetal = item?.category === 'gold' || item?.category === 'silver';
  const carvedUg = drafts.reduce((s, d) => s + ug(d.grossG), 0);
  const remainingAfter = lot.remainingWtUg - carvedUg;
  const over = remainingAfter < 0;

  async function submit() {
    setErr(''); convertMut.clearError();
    if (drafts.length === 0) return setErr('add at least one piece');
    if (over) return setErr('carved weight exceeds the lot remaining');
    for (const [i, d] of drafts.entries()) {
      const n = `Piece ${i + 1}`;
      if (isMetal && !d.stamp.trim()) return setErr(`${n}: stamp required for ${lot.itemName}`);
      if (ug(d.grossG) < 1) return setErr(`${n}: gross weight required`);
      if (ug(d.lessG) > ug(d.grossG)) return setErr(`${n}: less cannot exceed gross`);
    }
    const pieces: PieceDraft[] = drafts.map((d) => {
      const gross = ug(d.grossG); const less = ug(d.lessG);
      return {
        itemId: lot.itemId, kind: d.kind, qty: d.kind === 'pair' ? 2 : 1,
        stamp: d.stamp.trim() || null,
        grossWtUg: gross, lessWtUg: less, netWtUg: gross - less, panniWtUg: ug(d.panniG),
        labourMode: d.labourMode, labourPurchaseValue: scaled100(d.labourPurchase), labourSaleValue: scaled100(d.labourSale),
        wastageMode: d.wastageMode, wastagePurchaseValue: scaled100(d.wastagePurchase), wastageSaleValue: scaled100(d.wastageSale),
      };
    });
    let pieceIds: number[];
    try {
      ({ pieceIds } = await convertMut.run({ lotId: lot.id, pieces }));
    } catch { return; /* surfaced via convertMut.error */ }
    try {
      await invoke(CH.labelsPrint, { pieceIds });
      toast.success(`${pieceIds.length} tag${pieceIds.length === 1 ? '' : 's'} created — labels printing`);
    } catch (e) {
      toast.error(`${pieceIds.length} tags created, label print failed`, { body: errText(e) });
    }
    onDone();
  }

  if (bootErr) {
    return (
      <Sheet title="Convert" action={<Button variant="link" onClick={onClose}>Cancel</Button>}>
        <InlineAlert message={bootErr} />
      </Sheet>
    );
  }
  if (!item) return <Progress />;

  return (
    <Sheet
      title={<>Convert · {lot.itemName} <span style={{ color: 'var(--text-mute)' }}>({lot.itemSku}{lot.stamp ? ` · ${lot.stamp}` : ''})</span></>}
      action={<Button variant="link" onClick={onClose}>Cancel</Button>}
      flush
    >
      <div style={{ display: 'flex', gap: 'var(--s6)', padding: 'var(--s3) var(--s4)', alignItems: 'baseline' }}>
        <div><span className="section-label">Lot remaining</span> <Weight ug={lot.remainingWtUg} fractionDigits={5} /></div>
        <div><span className="section-label">Carving</span> <Weight ug={carvedUg} fractionDigits={5} /></div>
        <div style={{ color: over ? 'var(--neg)' : undefined }}>
          <span className="section-label">Remaining after carve</span>{' '}
          <strong><Weight ug={remainingAfter} fractionDigits={5} /></strong>
        </div>
      </div>

      {drafts.length > 0 && (
        <table className="table">
          <colgroup>
            <col width="48" /><col width="100" /><col width="100" /><col width="110" /><col width="110" /><col width="110" />
            <col width="110" /><col width="170" /><col width="170" /><col width="48" />
          </colgroup>
          <thead>
            <tr>
              <th>#</th><th>Kind</th><th>Stamp</th>
              <th className="num">Gross g</th><th className="num">Less g</th><th className="num">Net g</th><th className="num">Panni g</th>
              <th>Labour (buy / sell)</th><th>Wastage (buy / sell)</th><th />
            </tr>
          </thead>
          <tbody>
            {drafts.map((d, i) => (
              <tr key={d.key} className="row-enter">
                <td>{i + 1}</td>
                <td>
                  <select className="input" value={d.kind} onChange={(e) => upd(d.key, { kind: e.target.value as Draft['kind'] })}>
                    <option value="single">single</option>
                    <option value="pair">pair (2)</option>
                  </select>
                </td>
                <td>
                  {item.category === 'gold' || item.category === 'silver' ? (
                    <select className="input" value={d.stamp} onChange={(e) => upd(d.key, { stamp: e.target.value })}>
                      {!(STAMPS[item.category] ?? []).includes(d.stamp) && <option value={d.stamp}>{d.stamp || '— stamp —'}</option>}
                      {(STAMPS[item.category] ?? []).map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  ) : <span style={{ color: 'var(--text-faint)' }}>—</span>}
                </td>
                <td className="num">
                  <input className="input input--num" inputMode="decimal" value={d.grossG}
                         onChange={(e) => decInput(e.target.value, 5, (v) => upd(d.key, { grossG: v }))} />
                </td>
                <td className="num">
                  <input className="input input--num" inputMode="decimal" value={d.lessG}
                         onChange={(e) => decInput(e.target.value, 5, (v) => upd(d.key, { lessG: v }))} />
                </td>
                <td className="num"><Weight ug={Math.max(0, ug(d.grossG) - ug(d.lessG))} fractionDigits={5} /></td>
                <td className="num">
                  <input className="input input--num" inputMode="decimal" value={d.panniG}
                         onChange={(e) => decInput(e.target.value, 5, (v) => upd(d.key, { panniG: v }))} />
                </td>
                <td>
                  <ChargeCell mode={d.labourMode} buy={d.labourPurchase} sell={d.labourSale}
                              onMode={(m) => upd(d.key, { labourMode: m })}
                              onBuy={(v) => upd(d.key, { labourPurchase: v })} onSell={(v) => upd(d.key, { labourSale: v })} />
                </td>
                <td>
                  <ChargeCell mode={d.wastageMode} buy={d.wastagePurchase} sell={d.wastageSale}
                              onMode={(m) => upd(d.key, { wastageMode: m })}
                              onBuy={(v) => upd(d.key, { wastagePurchase: v })} onSell={(v) => upd(d.key, { wastageSale: v })} />
                </td>
                <td className="num">
                  <Button variant="link" aria-label="remove piece"
                          onClick={() => setDrafts((ds) => ds.filter((x) => x.key !== d.key))}>×</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', padding: 'var(--s3) var(--s4)' }}>
        <Button onClick={addDraft}>Add piece</Button>
        <Button variant="primary" onClick={submit} disabled={convertMut.loading || over || drafts.length === 0}>
          {convertMut.loading ? 'Converting…' : 'Convert & print tags'}
        </Button>
      </div>

      {over && <InlineAlert message={`Carved weight exceeds the lot by ${((-remainingAfter) / 1_000_000).toFixed(5)} g — reduce a piece.`} />}
      {err && <InlineAlert message={err} onDismiss={() => setErr('')} />}
      {convertMut.error && <InlineAlert message={convertMut.error} onDismiss={convertMut.clearError} />}
    </Sheet>
  );
}

interface ChargeCellProps {
  mode: ChargeMode; buy: string; sell: string;
  onMode: (m: ChargeMode) => void; onBuy: (v: string) => void; onSell: (v: string) => void;
}
function ChargeCell({ mode, buy, sell, onMode, onBuy, onSell }: ChargeCellProps) {
  return (
    <div style={{ display: 'flex', gap: 'var(--s1)' }}>
      <select className="input" value={mode} onChange={(e) => onMode(e.target.value as ChargeMode)}>
        {MODES.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
      </select>
      <input className="input input--num" inputMode="decimal" value={buy} onChange={(e) => decInput(e.target.value, 2, onBuy)} />
      <input className="input input--num" inputMode="decimal" value={sell} onChange={(e) => decInput(e.target.value, 2, onSell)} />
    </div>
  );
}
