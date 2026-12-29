/* Workshop — the karigars and what each one holds. Pick a karigar, then issue metal out of stock,
 * take finished work back as a new untagged lot, pay labour, or read the account.
 * All stock and ledger work is in electron/karigar.ts. */

import { useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation } from '@/lib/useAsync';
import { fmtFineGrams } from '@/lib/format';
import type { KarigarBalance, KarigarInput } from '@shared/ipc';
import { Sheet, Button, Field, Rupee, Pill, Tabs, Progress, Empty, Modal, InlineAlert, toast } from '@/components/ui';
import { IssueForm, ReceiveForm, PayForm, KarigarLedger } from './WorkshopForms';

type Panel = 'issue' | 'receive' | 'pay' | 'ledger';

export function KarigarScreen() {
  const [rev, setRev] = useState(0);
  const [id, setId] = useState<number | null>(null);
  const [panel, setPanel] = useState<Panel>('issue');
  const [adding, setAdding] = useState(false);
  const balances = useAsync<KarigarBalance[]>(() => invoke(CH.karigarBalances), [rev]);
  const list = balances.data ?? [];
  const k = list.find((x) => x.id === id) ?? null;
  const changed = () => setRev((n) => n + 1);

  return (
    <div className="ds-v2" style={{ padding: 'var(--container-pad)', height: '100%', overflow: 'auto', boxSizing: 'border-box' }}>
      {adding && <KarigarModal onClose={() => setAdding(false)} onSaved={(newId) => { setAdding(false); setId(newId); changed(); }} />}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(260px, 320px) 1fr', gap: 'var(--s4)', alignItems: 'start', maxWidth: 1400 }}>
        <Sheet flush title="Karigars" action={<Button className="btn--sm" onClick={() => setAdding(true)}>＋ New karigar</Button>}>
          {balances.error && <div style={{ padding: 12 }}><InlineAlert message={balances.error} onDismiss={() => void balances.reload()} /></div>}
          {balances.loading && !balances.data ? <div style={{ padding: 12 }}><Progress /></div>
            : list.length === 0 ? <Empty mark="shop" title="No karigars yet" />
            : list.map((x) => (
              <button key={x.id} className={`ws-row${x.id === id ? ' on' : ''}`} aria-pressed={x.id === id} onClick={() => setId(x.id)}>
                <span className="ws-row__name">{x.name}</span>
                <span className="ws-row__chips"><HoldChips k={x} /></span>
              </button>
            ))}
        </Sheet>

        {!k ? <Sheet><Empty mark="scale" title="Pick a karigar" /></Sheet> : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
            <Sheet title={k.name} action={<span style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>{k.phone ?? ''}</span>}>
              <div style={{ display: 'flex', gap: 'var(--s5)', flexWrap: 'wrap' }}>
                <Stat label="Gold with the karigar (fine)" value={`${fmtFineGrams(k.goldFineUg)} g`} />
                <Stat label="Silver with the karigar (fine)" value={`${fmtFineGrams(k.silverFineUg)} g`} />
                <Stat label={k.cashBalance < 0 ? 'Labour the shop owes' : k.cashBalance > 0 ? 'Paid ahead to the karigar' : 'Labour'}
                  value={<Rupee paise={Math.abs(k.cashBalance)} />} />
              </div>
              {k.buckets.length > 0 && (
                <div style={{ marginTop: 'var(--s2)', fontSize: 'var(--t-xs)', color: 'var(--text-mute)', fontFamily: 'var(--font-mono)' }}>
                  {k.buckets.map((b) => `${b.category} ${b.stamp}: ${fmtFineGrams(b.grossUg)} g`).join('  ·  ')}
                </div>
              )}
            </Sheet>
            <Tabs<Panel> value={panel} onChange={setPanel}
              tabs={[{ value: 'issue', label: 'Issue metal' }, { value: 'receive', label: 'Receive work' }, { value: 'pay', label: 'Pay labour' }, { value: 'ledger', label: 'Account' }]} />
            {/* key: switching karigar starts each form clean */}
            {panel === 'issue' && <IssueForm key={k.id} karigarId={k.id} onPosted={changed} />}
            {panel === 'receive' && <ReceiveForm key={k.id} karigarId={k.id} onPosted={changed} />}
            {panel === 'pay' && <PayForm key={k.id} karigar={k} onPosted={changed} />}
            {panel === 'ledger' && <KarigarLedger key={`${k.id}-${rev}`} karigarId={k.id} karigarName={k.name} />}
          </div>
        )}
      </div>
    </div>
  );
}

function HoldChips({ k }: { k: KarigarBalance }) {
  const chips: React.ReactNode[] = [];
  if (k.goldFineUg !== 0) chips.push(<Pill key="g">Au {fmtFineGrams(k.goldFineUg)} g</Pill>);
  if (k.silverFineUg !== 0) chips.push(<Pill key="s">Ag {fmtFineGrams(k.silverFineUg)} g</Pill>);
  if (k.cashBalance < 0) chips.push(<Pill key="c" tone="neg">labour due <Rupee paise={-k.cashBalance} /></Pill>);
  return <>{chips.length ? chips : <span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>nothing out</span>}</>;
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>{label}</div>
      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--t-lg)' }}>{value}</div>
    </div>
  );
}

function KarigarModal({ onClose, onSaved }: { onClose: () => void; onSaved: (id: number) => void }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const create = useMutation<KarigarInput, { id: number }>((p) => invoke(CH.karigarsCreate, p));
  const valid = name.trim().length > 0;
  async function submit(e: React.FormEvent) {
    e.preventDefault(); e.stopPropagation();
    if (!valid) return;
    try {
      const r = await create.run({ name: name.trim(), phone: phone.trim() || null, address: address.trim(), defaultLabourMode: 'per_gram', defaultLabourValue: 0, notes: '' });
      toast.success(`${name.trim()} added`);
      onSaved(r.id);
    } catch { /* surfaced via create.error */ }
  }
  return (
    <Modal title="New karigar" onClose={onClose}>
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
        <Field label="Name" required autoFocus maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        <Field label="Phone" maxLength={20} value={phone} onChange={(e) => setPhone(e.target.value)} />
        <Field label="Address" maxLength={500} value={address} onChange={(e) => setAddress(e.target.value)} />
        {create.error && <InlineAlert message={create.error} onDismiss={create.clearError} />}
        <div style={{ display: 'flex', gap: 'var(--s2)' }}>
          <Button variant="primary" type="submit" disabled={!valid || create.loading}>{create.loading ? 'Saving…' : 'Add karigar'}</Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Modal>
  );
}
