/* Add / edit a party — a popup, usable from the Parties screen and from any party picker. */

import { useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useMutation } from '@/lib/useAsync';
import { rupeesToPaise } from '@/lib/format';
import type { Party, PartyInput } from '@shared/ipc';
import { Modal, Field, Button, InlineAlert } from '@/components/ui';

type Role = Party['role'];
const GSTIN_RE = /^[0-9]{2}[A-Z0-9]{13}$/;

export function PartyModal({ party, initialName = '', defaultRole = 'customer', onSaved, onClose }: {
  /** Present = edit this party; absent = add a new one. */
  party?: Party; initialName?: string; defaultRole?: Role;
  onSaved: (p: Party) => void; onClose: () => void;
}) {
  const [name, setName] = useState(party?.name ?? initialName);
  const [role, setRole] = useState<Role>(party?.role ?? defaultRole);
  const [phone, setPhone] = useState(party?.phone ?? '');
  const [gstin, setGstin] = useState(party?.gstin ?? '');
  const [stateCode, setStateCode] = useState(party?.stateCode ?? '');
  const [address, setAddress] = useState(party?.address ?? '');
  // signed rupees as typed: negative = the shop owes the party
  const [opening, setOpening] = useState(party && party.openingCash !== 0 ? String(party.openingCash / 100) : '');
  const save = useMutation<PartyInput & { id?: number }, Party>((p) => invoke(p.id ? CH.partiesUpdate : CH.partiesCreate, p));

  const gst = gstin.trim().toUpperCase();
  const gstinErr = gst !== '' && !GSTIN_RE.test(gst) ? '15 characters, starting with the 2-digit state code' : undefined;
  const openingOk = opening.trim() === '' || Number.isFinite(Number(opening));
  const valid = !!name.trim() && !gstinErr && openingOk;

  function onGstin(v: string) {
    const up = v.toUpperCase();
    setGstin(up);
    // the first two digits of a GSTIN are the state code
    if (GSTIN_RE.test(up.trim()) && !stateCode.trim()) setStateCode(up.trim().slice(0, 2));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault(); e.stopPropagation();
    if (!valid) return;
    try {
      onSaved(await save.run({
        id: party?.id, name: name.trim(), role, phone: phone.trim() || null, gstin: gst || null,
        stateCode: stateCode.trim(), address: address.trim(),
        openingCash: opening.trim() === '' ? 0 : rupeesToPaise(Number(opening)),
        openingMetalUg: party?.openingMetalUg ?? 0,
      }));
    } catch { /* surfaced via save.error */ }
  }

  return (
    <Modal title={party ? `Edit ${party.name}` : 'New party'} onClose={onClose}>
      <form onSubmit={submit} style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 'var(--s3)' }}>
        <div style={{ gridColumn: 'span 4' }}>
          <Field label="Name" required autoFocus maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field" style={{ gridColumn: 'span 2' }}>
          <label className="field__label" htmlFor="pm-role">Role</label>
          <select id="pm-role" className="input" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            <option value="customer">customer</option><option value="supplier">supplier</option><option value="both">both</option>
          </select>
        </div>
        <div style={{ gridColumn: 'span 2' }}>
          <Field label="Phone" maxLength={20} inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </div>
        <div style={{ gridColumn: 'span 3' }}>
          <Field label="GSTIN" maxLength={15} value={gstin} onChange={(e) => onGstin(e.target.value)}
            error={gstinErr} hint="needed for GST bills" />
        </div>
        <div style={{ gridColumn: 'span 1' }}>
          <Field label="State" maxLength={4} placeholder="27" value={stateCode} onChange={(e) => setStateCode(e.target.value)} />
        </div>
        <div style={{ gridColumn: 'span 4' }}>
          <Field label="Address" maxLength={500} value={address} onChange={(e) => setAddress(e.target.value)} />
        </div>
        <div style={{ gridColumn: 'span 2' }}>
          <Field label="Opening cash (₹)" numeric inputMode="decimal" placeholder="0" value={opening}
            onChange={(e) => setOpening(e.target.value)} error={openingOk ? undefined : 'enter a number'}
            hint="minus = shop owes them" />
        </div>
        {save.error && <div style={{ gridColumn: 'span 6' }}><InlineAlert message={save.error} onDismiss={save.clearError} /></div>}
        <div style={{ gridColumn: 'span 6', display: 'flex', gap: 'var(--s2)' }}>
          <Button variant="primary" type="submit" disabled={!valid || save.loading}>
            {save.loading ? 'Saving…' : party ? 'Save changes' : 'Add party'}
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Modal>
  );
}
