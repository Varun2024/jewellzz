/* Design master — form + list (dual labour/wastage rates, stamp). Stock is derived, not entered here. */

import { useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation } from '@/lib/useAsync';
import { fmtPaise } from '@/lib/format';
import { CategoryBadge } from '@/components/CategoryBadge';
import type { Item, ItemInput } from '@shared/ipc';
import {
  Sheet, Button, Field, Progress, Empty, toast,
} from '@/components/ui';

type Form = Omit<ItemInput, 'stamp' | 'stockQty' | 'stockWtUg'> & { stamp: string };

const EMPTY: Form = {
  sku: '', name: '',
  category: 'gold', unit: 'gms', stamp: '22k',
  hsn: '7113', gstBp: 300,
  labourMode: 'pct', labourValue: 1000,
  wastageMode: 'pct', wastageValue: 200,
  labourPurchaseValue: 1000, labourSaleValue: 1000, wastagePurchaseValue: 200, wastageSaleValue: 200,
};

const CATEGORIES = ['gold', 'silver', 'stone', 'artificial'] as const;
const UNITS = ['gms', 'carat', 'pcs'] as const;
const MODES = ['pct', 'per_gram', 'per_pcs'] as const;
export const STAMPS: Record<string, readonly string[]> = {
  gold: ['24k', '22k', '20k', '18k'],
  silver: ['925', '999'],
};
const CUSTOM = '__custom';
const DEFAULT_STAMP: Record<string, string> = { gold: '22k', silver: '925' };

function needsStamp(cat: string) { return cat === 'gold' || cat === 'silver'; }
const rateLabel = (mode: string) => (mode === 'pct' ? '%' : mode === 'per_gram' ? '₹/g' : '₹/pc');
// x100 scaled integer: paise for money modes, basis points for pct
const toScaled100 = (raw: string) => Math.max(0, Math.round(Number(raw) * 100) || 0);

export function ItemsScreen() {
  const list = useAsync<Item[]>(() => invoke(CH.itemsList));
  const [form, setForm] = useState<Form>(EMPTY);
  const [editingId, setEditingId] = useState<number | null>(null);
  const save = useMutation<ItemInput & { id?: number }, Item>(async (p) => {
    if (p.id) return invoke(CH.itemsUpdate, p);
    return invoke(CH.itemsCreate, p);
  });
  const del = useMutation<number, { ok: boolean }>((id) => invoke(CH.itemsDelete, { id }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    try {
      const payload: ItemInput & { id?: number } = {
        ...form,
        // legacy columns mirror the sale rate so existing sale/pricing paths keep working
        labourValue: form.labourSaleValue,
        wastageValue: form.wastageSaleValue,
        stamp: needsStamp(form.category) ? form.stamp.trim() : null,
        // stock is derived now; ItemInput still carries zeros and the update handler ignores them
        stockQty: 0, stockWtUg: 0,
        id: editingId ?? undefined,
      };
      const res = await save.run(payload);
      if (editingId) {
        toast.success(`Updated ${res.name}`);
      } else {
        toast.success(`Added ${res.name}`, {
          action: { label: 'edit', onClick: () => edit(res) },
        });
      }
      setForm(EMPTY); setEditingId(null);
      await list.reload();
    } catch { /* surfaced */ }
  }

  function edit(it: Item) {
    setEditingId(it.id);
    setForm({
      sku: it.sku, name: it.name, category: it.category, unit: it.unit,
      stamp: it.stamp ?? '', hsn: it.hsn, gstBp: it.gstBp,
      labourMode: it.labourMode, labourValue: it.labourValue,
      wastageMode: it.wastageMode, wastageValue: it.wastageValue,
      labourPurchaseValue: it.labourPurchaseValue, labourSaleValue: it.labourSaleValue,
      wastagePurchaseValue: it.wastagePurchaseValue, wastageSaleValue: it.wastageSaleValue,
    });
    save.clearError();
  }

  async function onDel(it: Item) {
    if (!confirm(`Delete ${it.name}?`)) return;
    try {
      await del.run(it.id);
      toast.success(`Deleted ${it.name}`);
      await list.reload();
    } catch { /* surfaced */ }
  }

  return (
    <div className="ds-v2" style={{ padding: 'var(--container-pad)', height: '100%', overflow: 'auto', boxSizing: 'border-box' }}>
      <div style={{ maxWidth: 1200, display: 'flex', flexDirection: 'column', gap: 'var(--s4)' }}>

        <Sheet title={editingId ? 'Edit design' : 'New design'}>
          <form onSubmit={submit} style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 'var(--s3)' }}>
            <Field label="SKU" required value={form.sku}
                   onChange={(e) => setForm({ ...form, sku: e.target.value })} />
            <div style={{ gridColumn: 'span 2' }}>
              <Field label="Name" required value={form.name}
                     onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <SelectField label="Category" value={form.category}
                         options={CATEGORIES}
                         onChange={(v) => setForm({
                           ...form, category: v as Item['category'],
                           stamp: STAMPS[v]?.includes(form.stamp) ? form.stamp : (DEFAULT_STAMP[v] ?? ''),
                         })} />
            <SelectField label="Unit" value={form.unit}
                         options={UNITS}
                         onChange={(v) => setForm({ ...form, unit: v as Item['unit'] })} />
            <StampField key={`${form.category}-${editingId ?? 'new'}`} category={form.category} value={form.stamp}
                        onChange={(stamp) => setForm({ ...form, stamp })} />

            <Field label="HSN" value={form.hsn}
                   onChange={(e) => setForm({ ...form, hsn: e.target.value })} />
            <Field
              label="GST %"
              numeric
              type="number" step="0.01"
              value={form.gstBp / 100}
              onChange={(e) => setForm({ ...form, gstBp: Math.round(Number(e.target.value) * 100) })}
            />
            <SelectField label="Labour mode" value={form.labourMode}
                         options={MODES}
                         onChange={(v) => setForm({ ...form, labourMode: v as Item['labourMode'] })} />
            <Field label={`Labour purchase (${rateLabel(form.labourMode)})`} numeric type="number" step="0.01" min="0"
                   value={form.labourPurchaseValue / 100}
                   onChange={(e) => setForm({ ...form, labourPurchaseValue: toScaled100(e.target.value) })} />
            <Field label={`Labour sale (${rateLabel(form.labourMode)})`} numeric type="number" step="0.01" min="0"
                   value={form.labourSaleValue / 100}
                   onChange={(e) => setForm({ ...form, labourSaleValue: toScaled100(e.target.value) })} />
            <div />
            <SelectField label="Wastage mode" value={form.wastageMode}
                         options={MODES}
                         onChange={(v) => setForm({ ...form, wastageMode: v as Item['wastageMode'] })} />
            <Field label={`Wastage purchase (${rateLabel(form.wastageMode)})`} numeric type="number" step="0.01" min="0"
                   value={form.wastagePurchaseValue / 100}
                   onChange={(e) => setForm({ ...form, wastagePurchaseValue: toScaled100(e.target.value) })} />
            <Field label={`Wastage sale (${rateLabel(form.wastageMode)})`} numeric type="number" step="0.01" min="0"
                   value={form.wastageSaleValue / 100}
                   onChange={(e) => setForm({ ...form, wastageSaleValue: toScaled100(e.target.value) })} />
            <div />

            <div style={{ gridColumn: 'span 6', display: 'flex', gap: 'var(--s2)', alignItems: 'center' }}>
              <Button variant="primary" type="submit" disabled={save.loading}>
                {save.loading ? (editingId ? 'Updating…' : 'Adding…') : (editingId ? 'Update' : 'Add design')}
              </Button>
              {editingId && (
                <Button type="button" onClick={() => { setEditingId(null); setForm(EMPTY); save.clearError(); }}>
                  Cancel
                </Button>
              )}
              {save.error && <InlineAlert message={save.error} onDismiss={save.clearError} />}
            </div>
          </form>
        </Sheet>

        {del.error  && <InlineAlert message={del.error}  onDismiss={del.clearError} />}
        {list.error && <InlineAlert message={list.error} onDismiss={() => list.reload()} />}

        <Sheet title="Designs" flush>
          {list.loading ? <div style={{ padding: 12 }}><Progress /></div>
            : (list.data?.length ?? 0) === 0 ? <Empty mark="case" title="Nothing in the case yet" />
            : (
              <table className="table">
                <thead>
                  <tr>
                    <th style={{ width: 110 }}>SKU</th>
                    <th>Name</th>
                    <th style={{ width: 140 }}>Category</th>
                    <th style={{ width: 70 }}>Unit</th>
                    <th className="num" style={{ width: 130 }}>Labour buy / sell</th>
                    <th className="num" style={{ width: 130 }}>Wastage buy / sell</th>
                    <th style={{ width: 110 }} />
                  </tr>
                </thead>
                <tbody>
                  {(list.data ?? []).map((it) => (
                    <tr key={it.id}>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--t-sm)' }}>{it.sku}</td>
                      <td>{it.name}</td>
                      <td><CategoryBadge category={it.category} stamp={it.stamp} /></td>
                      <td style={{
                        fontSize: 'var(--t-sm)', color: 'var(--text-mute)',
                        textTransform: 'uppercase', letterSpacing: '0.04em',
                      }}>{it.unit}</td>
                      <td className="num">{fmtRate(it.labourMode, it.labourPurchaseValue)} / {fmtRate(it.labourMode, it.labourSaleValue)}</td>
                      <td className="num">{fmtRate(it.wastageMode, it.wastagePurchaseValue)} / {fmtRate(it.wastageMode, it.wastageSaleValue)}</td>
                      <td className="num">
                        <div style={{ display: 'inline-flex', gap: 'var(--s2)' }}>
                          <Button variant="link" onClick={() => edit(it)}>edit</Button>
                          <Button variant="link" onClick={() => onDel(it)} disabled={del.loading} style={{ color: 'var(--neg)' }}>
                            del
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        </Sheet>
      </div>
    </div>
  );
}

function fmtRate(mode: string, v: number) {
  if (!v) return '—';
  // pct values are stored as basis points
  return mode === 'pct' ? `${v / 100}%` : `${fmtPaise(v)}${mode === 'per_gram' ? '/g' : '/pc'}`;
}

/** Stamp dropdown per category (gold/silver lists + custom entry); disabled for stone/artificial. */
function StampField({ category, value, onChange }: {
  category: string; value: string; onChange: (v: string) => void;
}) {
  const list = STAMPS[category] ?? [];
  const [customMode, setCustomMode] = useState(value !== '' && !list.includes(value));
  if (!STAMPS[category]) {
    return <Field label="Stamp" disabled placeholder="n/a for stone / artificial" value="" onChange={() => {}} />;
  }
  // explicit mode: a custom entry equal to a preset must stay in the text input
  return (
    <div className="field">
      <label className="field__label">Stamp *</label>
      <select className="input" value={customMode ? CUSTOM : value}
              onChange={(e) => {
                const custom = e.target.value === CUSTOM;
                setCustomMode(custom);
                onChange(custom ? '' : e.target.value);
              }}>
        {list.map((o) => <option key={o} value={o}>{o}</option>)}
        <option value={CUSTOM}>custom…</option>
      </select>
      {customMode && (
        <input className="input" style={{ marginTop: 'var(--s1)' }} placeholder="e.g. 14k" maxLength={20}
               aria-label="Custom stamp" value={value} onChange={(e) => onChange(e.target.value)} />
      )}
    </div>
  );
}

function SelectField<T extends string>({
  label, value, options, onChange,
}: {
  label: string;
  value: T;
  options: readonly T[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="field">
      <label className="field__label">{label}</label>
      <select className="input" value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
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
