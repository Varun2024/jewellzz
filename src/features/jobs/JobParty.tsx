/* Customer + karigar pickers shared by the repair and order forms. */

import { useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync } from '@/lib/useAsync';
import type { Karigar, Party } from '@shared/ipc';
import { Picker } from '@/components/ui';
import { PartyModal } from '../masters/PartyModal';

export function CustomerPick({ value, onChange }: { value: number | null; onChange: (id: number | null) => void }) {
  const parties = useAsync<Party[]>(() => invoke(CH.partiesList), []);
  const [creating, setCreating] = useState<string | null>(null);
  return (
    <div className="field">
      <span className="field__label">Customer</span>
      {creating !== null && (
        <PartyModal initialName={creating} defaultRole="customer" onClose={() => setCreating(null)}
          onSaved={(p) => { setCreating(null); onChange(p.id); void parties.reload(); }} />
      )}
      <Picker inputClassName="input" ariaLabel="Customer" placeholder="pick a customer…" value={value} onChange={onChange}
        options={(parties.data ?? []).map((p) => ({ id: p.id, label: p.name, sub: [p.role, p.phone].filter(Boolean).join(' · ') }))}
        onCreate={(typed) => setCreating(typed)} createLabel="New customer" />
    </div>
  );
}

export function KarigarPick({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const karigars = useAsync<Karigar[]>(() => invoke(CH.karigarsList), []);
  return (
    <div className="field">
      <label className="field__label" htmlFor="job-karigar">Karigar</label>
      <select id="job-karigar" className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">not given out yet</option>
        {(karigars.data ?? []).map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
      </select>
    </div>
  );
}
