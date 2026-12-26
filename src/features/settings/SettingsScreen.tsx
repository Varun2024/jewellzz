/* Settings — Company / Metal rates / Users. Ported to v2 primitives. */

import { useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation } from '@/lib/useAsync';
import { rupeesToPaise } from '@/lib/format';
import { CategoryBadge } from '@/components/CategoryBadge';
import { Buildings, Coins, Plus, Trash, Users, SpeakerHigh, Key, Prohibit, Stamp, Printer } from '@phosphor-icons/react';
import type { MetalRate } from '@shared/ipc';
import { getPurityTable, setPurityTable, stampsFor, type PurityTable } from '@shared/purity';
import {
  Sheet, Button, Field, Pill, Progress, Empty, toast,
} from '@/components/ui';
import { isSoundEnabled, setSoundEnabled, bell as previewBell } from '@/lib/sound';

export function SettingsScreen() {
  return (
    <div className="ds-v2 mood-book set-page" style={{ padding: 'var(--container-pad)', height: '100%', overflow: 'auto', boxSizing: 'border-box' }}>
      <div style={{ maxWidth: 1000, margin: '0 auto', display: 'grid', gridTemplateColumns: '184px 1fr', gap: 'var(--s6)', alignItems: 'start' }}>

        {/* Index rail — calm anchors into each group */}
        <nav style={{ position: 'sticky', top: 0, display: 'flex', flexDirection: 'column', gap: 2, paddingTop: 'var(--s2)' }}>
          <div style={{
            fontFamily: 'var(--font-display)', fontStyle: 'italic', fontWeight: 500,
            fontSize: 26, letterSpacing: '-0.01em', color: 'var(--text)', marginBottom: 'var(--s3)',
          }}>
            Settings
          </div>
          <a href="#set-company" className="set-nav">Company</a>
          <a href="#set-rates" className="set-nav">Metal rates</a>
          <a href="#set-stamps" className="set-nav">Stamps &amp; purity</a>
          <a href="#set-sound" className="set-nav">Sound</a>
          <a href="#set-users" className="set-nav">Users &amp; PINs</a>
          <a href="#set-danger" className="set-nav">Danger zone</a>
          <div style={{ marginTop: 'var(--s4)', fontSize: 'var(--t-xs)', color: 'var(--text-faint)', lineHeight: 1.5 }}>
            how the shop runs — details on every invoice, the day's rates, and who can sign in.
          </div>
        </nav>

        {/* Sections */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s5)' }}>
          <div id="set-company"><CompanyCard /></div>
          <div id="set-rates"><RatesCard /></div>
          <div id="set-stamps"><StampsCard /></div>
          <div id="set-print"><PrintCard /></div>
          <div id="set-sound"><SoundCard /></div>
          <div id="set-users"><UsersCard /></div>
          <div id="set-danger"><DangerCard /></div>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------- Company ---------------------------- */

function CompanyCard() {
  const c = useAsync<any>(() => invoke(CH.companyGet));
  const [form, setForm] = useState<any>(null);
  const save = useMutation<any, any>((p) => invoke(CH.companyUpdate, p));

  if (form === null && c.data) {
    setForm({
      name: c.data.name ?? '',
      gstin: c.data.gstin ?? '',
      stateCode: c.data.state_code ?? '',
      address: c.data.address ?? '',
      phone: c.data.phone ?? '',
    });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    try {
      await save.run(form);
      toast.success('Company details saved');
      await c.reload();
    } catch { /* surfaced */ }
  }

  if (c.loading || !form) {
    return (
      <Sheet title={<HeaderLabel icon={<Buildings size={18} color="var(--accent-press)" />} title="Company details" hint="appears on every invoice" />}>
        <Progress />
      </Sheet>
    );
  }

  return (
    <Sheet title={<HeaderLabel icon={<Buildings size={18} color="var(--accent-press)" />} title="Company details" hint="appears on every invoice" />}>
      <form onSubmit={submit} style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 'var(--s3)' }}>
        <div style={{ gridColumn: 'span 3' }}>
          <Field label="Name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </div>
        <div style={{ gridColumn: 'span 2' }}>
          <Field label="GSTIN" required placeholder="15 chars" value={form.gstin}
                 onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })} />
        </div>
        <div style={{ gridColumn: 'span 1' }}>
          <Field label="State code" required placeholder="27" value={form.stateCode}
                 onChange={(e) => setForm({ ...form, stateCode: e.target.value })} />
        </div>

        <div style={{ gridColumn: 'span 4' }}>
          <Field label="Address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
        </div>
        <div style={{ gridColumn: 'span 2' }}>
          <Field label="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
        </div>

        <div style={{ gridColumn: 'span 6', display: 'flex', alignItems: 'center', gap: 'var(--s3)' }}>
          <Button variant="primary" type="submit" disabled={save.loading}>
            {save.loading ? 'Saving…' : 'Save company'}
          </Button>
          {save.error && <InlineAlert message={save.error} onDismiss={save.clearError} />}
        </div>
      </form>
    </Sheet>
  );
}

/* ------------------------- Metal rates --------------------------- */

type RateForm = { category: 'gold' | 'silver'; stamp: string; ratePerG: string };
const EMPTY_RATE: RateForm = { category: 'gold', stamp: '', ratePerG: '' };
/** Rupees as typed → a positive number, or 0 when it is not one. */
const rupeeNum = (s: string): number => { const n = Number(s.trim()); return s.trim() !== '' && Number.isFinite(n) && n > 0 ? n : 0; };

function RatesCard() {
  const list = useAsync<MetalRate[]>(() => invoke(CH.ratesList));
  const [form, setForm] = useState<RateForm>(EMPTY_RATE);
  const [showAdd, setShowAdd] = useState(false);
  // rate text being typed per row; a row absent from the map shows its saved rate
  const [editing, setEditing] = useState<Record<number, string>>({});
  const upsert = useMutation<any, MetalRate>((p) => invoke(CH.ratesUpsert, p));
  const del = useMutation<number, { ok: boolean }>((id) => invoke(CH.ratesDelete, { id }));

  async function addNew(e: React.FormEvent) {
    e.preventDefault();
    if (!form.stamp || rupeeNum(form.ratePerG) <= 0) return;
    try {
      await upsert.run({
        category: form.category,
        stamp: form.stamp.trim(),
        ratePaisePerG: rupeesToPaise(rupeeNum(form.ratePerG)),
      });
      toast.success(`Rate added · ${form.category} ${form.stamp}`);
      setForm(EMPTY_RATE);
      setShowAdd(false);
      await list.reload();
    } catch { /* surfaced */ }
  }

  async function saveEdit(r: MetalRate) {
    if (editing[r.id] === undefined) return;
    const val = rupeeNum(editing[r.id]);
    if (val <= 0) { toast.error('Enter a rate above zero'); return; }
    if (rupeesToPaise(val) === r.ratePaisePerG) { const n = { ...editing }; delete n[r.id]; setEditing(n); return; }
    try {
      await upsert.run({ category: r.category, stamp: r.stamp, ratePaisePerG: rupeesToPaise(val) });
      toast.success(`Rate updated · ${r.category} ${r.stamp}`);
      const next = { ...editing };
      delete next[r.id];
      setEditing(next);
      await list.reload();
    } catch { /* surfaced */ }
  }

  async function onDelete(r: MetalRate) {
    if (!confirm(`Delete rate for ${r.category} ${r.stamp}?`)) return;
    try {
      await del.run(r.id);
      toast.success(`Rate removed · ${r.category} ${r.stamp}`);
      await list.reload();
    } catch { /* surfaced */ }
  }

  return (
    <Sheet
      title={<HeaderLabel icon={<Coins size={18} color="var(--accent-press)" />} title="Today's metal rates" hint="auto-fills sale + purchase lines" />}
      action={!showAdd && (
        <Button onClick={() => setShowAdd(true)} leading={<Plus size={12} weight="bold" />}>
          Add rate
        </Button>
      )}
    >
      {showAdd && (
        <form onSubmit={addNew} style={{
          display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 'var(--s3)',
          padding: 'var(--s3)', background: 'var(--surface-hi)', borderRadius: 'var(--radius-1)',
          marginBottom: 'var(--s3)',
        }}>
          <div style={{ gridColumn: 'span 2' }}>
            <div className="field">
              <label className="field__label">Category</label>
              <select
                className="input"
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value as 'gold' | 'silver', stamp: '' })}
              >
                <option value="gold">gold</option>
                <option value="silver">silver</option>
              </select>
            </div>
          </div>
          <div style={{ gridColumn: 'span 2' }}>
            <div className="field">
              <label className="field__label" htmlFor="rate-stamp">Stamp</label>
              <select id="rate-stamp" className="input" value={form.stamp} onChange={(e) => setForm({ ...form, stamp: e.target.value })}>
                <option value="">pick…</option>
                {stampsFor(form.category).map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <div className="field__hint">add more under Stamps &amp; purity</div>
            </div>
          </div>
          <div style={{ gridColumn: 'span 2' }}>
            <Field label="Rate (₹ / g)" numeric inputMode="decimal" placeholder="0"
              value={form.ratePerG} onChange={(e) => setForm({ ...form, ratePerG: e.target.value })} />
          </div>
          <div style={{ gridColumn: 'span 6', display: 'flex', gap: 'var(--s2)' }}>
            <Button variant="primary" type="submit" disabled={upsert.loading}>
              {upsert.loading ? 'Saving…' : 'Add'}
            </Button>
            <Button type="button" onClick={() => { setShowAdd(false); setForm(EMPTY_RATE); }}>Cancel</Button>
          </div>
        </form>
      )}

      {upsert.error && <InlineAlert message={upsert.error} onDismiss={upsert.clearError} />}
      {del.error    && <InlineAlert message={del.error}    onDismiss={del.clearError} />}

      {list.loading ? <Progress /> : (
        (list.data?.length ?? 0) === 0 ? (
          <Empty mark="morning" title="No rates yet — set today's morning rate" />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Category</th>
                <th className="num">Rate (₹ / g)</th>
                <th className="num" style={{ width: 140 }}>Last updated</th>
                <th style={{ width: 40 }} />
              </tr>
            </thead>
            <tbody>
              {(list.data ?? []).map((r) => {
                const isEditing = editing[r.id] !== undefined;
                return (
                  <tr key={r.id}>
                    <td><CategoryBadge category={r.category} stamp={r.stamp} size="md" /></td>
                    <td className="num">
                      {/* a plain text box, always there: type the rate, Enter or Tab away to save */}
                      <input
                        className="input input--num"
                        style={{ width: 130, borderColor: isEditing ? 'var(--accent)' : undefined }}
                        inputMode="decimal" aria-label={`Rate for ${r.category} ${r.stamp}, rupees per gram`}
                        value={editing[r.id] ?? String(r.ratePaisePerG / 100)}
                        onChange={(e) => setEditing({ ...editing, [r.id]: e.target.value })}
                        onBlur={() => void saveEdit(r)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter')  { e.preventDefault(); void saveEdit(r); }
                          if (e.key === 'Escape') { const n = { ...editing }; delete n[r.id]; setEditing(n); }
                        }}
                      />
                    </td>
                    <td className="num" style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>
                      {formatWhen(r.updatedAt)}
                    </td>
                    <td className="num">
                      <button
                        onClick={() => onDelete(r)}
                        disabled={del.loading}
                        aria-label="delete"
                        style={{
                          background: 'none', border: 'none', cursor: 'pointer',
                          color: 'var(--text-faint)', padding: 4,
                        }}
                        onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--neg)')}
                        onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--text-faint)')}
                      >
                        <Trash size={12} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )
      )}

      <div style={{ marginTop: 'var(--s2)', fontSize: 'var(--t-xs)', color: 'var(--text-faint)' }}>
        Type straight into a rate · Enter or Tab saves · Esc undoes · rates auto-fill every sale + purchase line when the item's (category, stamp) matches.
      </div>
    </Sheet>
  );
}

function formatWhen(ts: number): string {
  const d = new Date(ts * 1000);
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const min = Math.floor(diffMs / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

/* ------------------------------ Sound ---------------------------- */

function SoundCard() {
  const [on, setOn] = useState(isSoundEnabled);

  function toggle() {
    const next = !on;
    setSoundEnabled(next);
    setOn(next);
    // play a preview chime when turning on so the user hears what they chose
    if (next) {
      setTimeout(() => previewBell(), 60);
    }
    toast.success(next ? 'Sound on' : 'Sound off');
  }

  return (
    <Sheet
      title={
        <HeaderLabel
          icon={<SpeakerHigh size={18} color="var(--accent-press)" />}
          title="Sound"
          hint="opt-in cues for actions, alerts & navigation"
        />
      }
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s4)' }}>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 'var(--t-base)' }}>
            {on ? 'Sound is on' : 'Sound is off'}
          </div>
          <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 2 }}>
            Quiet cues as you work — a chime when a bill posts, the seal on backup,
            a soft click between screens, and distinct notes for a save versus an
            error. They stand in for pop-ups. Nothing plays unless this is on.
          </div>
        </div>
        <Button variant={on ? 'primary' : 'secondary'} onClick={toggle}>
          {on ? 'Turn off' : 'Turn on'}
        </Button>
      </div>
    </Sheet>
  );
}

/* ----------------------------- Users ---------------------------- */

type UserRow = { id: number; name: string; role: 'owner' | 'counter'; active: 0 | 1; createdAt: number };

function UsersCard() {
  const list = useAsync<UserRow[]>(() => invoke('users.list' as any));
  const [addForm, setAddForm] = useState<{ name: string; role: 'owner' | 'counter'; pin: string } | null>(null);
  const [pinForId, setPinForId] = useState<number | null>(null);
  const [newPin, setNewPin] = useState('');

  const create = useMutation<any, any>((p) => invoke(CH.usersCreate, p));
  const setPin = useMutation<any, any>((p) => invoke(CH.usersSetPin, p));
  const deact  = useMutation<number, any>((id) => invoke(CH.usersDeactivate, { id }));

  async function add() {
    if (!addForm) return;
    try {
      await create.run(addForm);
      toast.success(`Added ${addForm.name}`);
      setAddForm(null);
      await list.reload();
    } catch { /* surfaced */ }
  }
  async function changePin(id: number) {
    if (newPin.length < 4) return;
    try {
      await setPin.run({ id, pin: newPin });
      toast.success('PIN changed');
      setPinForId(null); setNewPin('');
    } catch { /* surfaced */ }
  }
  async function onDeactivate(u: UserRow) {
    if (!confirm(`Deactivate ${u.name}? They will not be able to sign in.`)) return;
    try {
      await deact.run(u.id);
      toast.success(`${u.name} deactivated`);
      await list.reload();
    } catch { /* surfaced */ }
  }

  return (
    <Sheet
      title={<HeaderLabel icon={<Users size={18} color="var(--accent-press)" />} title="Users & PINs" hint="who can sign in" />}
      action={!addForm && (
        <Button onClick={() => setAddForm({ name: '', role: 'counter', pin: '' })} leading={<Plus size={12} weight="bold" />}>
          Add user
        </Button>
      )}
    >
      {addForm && (
        <form onSubmit={(e) => { e.preventDefault(); add(); }} style={{
          display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 'var(--s3)',
          padding: 'var(--s3)', background: 'var(--surface-hi)', borderRadius: 'var(--radius-1)',
          marginBottom: 'var(--s3)',
        }}>
          <div style={{ gridColumn: 'span 2' }}>
            <Field label="Name" required value={addForm.name}
                   onChange={(e) => setAddForm({ ...addForm, name: e.target.value })} />
          </div>
          <div style={{ gridColumn: 'span 2' }}>
            <div className="field">
              <label className="field__label">Role</label>
              <select
                className="input"
                value={addForm.role}
                onChange={(e) => setAddForm({ ...addForm, role: e.target.value as 'owner' | 'counter' })}
              >
                <option value="counter">counter</option>
                <option value="owner">owner</option>
              </select>
            </div>
          </div>
          <div style={{ gridColumn: 'span 2' }}>
            <Field
              label="PIN (4–8 digits)"
              required
              inputMode="numeric"
              pattern="\d{4,8}"
              placeholder="1234"
              value={addForm.pin}
              onChange={(e) => setAddForm({ ...addForm, pin: e.target.value.replace(/\D/g, '').slice(0, 8) })}
            />
          </div>
          <div style={{ gridColumn: 'span 6', display: 'flex', gap: 'var(--s2)', alignItems: 'center' }}>
            <Button variant="primary" type="submit" disabled={create.loading}>
              {create.loading ? 'Saving…' : 'Add'}
            </Button>
            <Button type="button" onClick={() => setAddForm(null)}>Cancel</Button>
            {create.error && <InlineAlert message={create.error} onDismiss={create.clearError} />}
          </div>
        </form>
      )}

      {setPin.error && <InlineAlert message={setPin.error} onDismiss={setPin.clearError} />}
      {deact.error  && <InlineAlert message={deact.error}  onDismiss={deact.clearError} />}

      {list.loading ? <Progress /> : (
        (list.data?.length ?? 0) === 0 ? (
          <Empty title="No users yet">At least one owner is required.</Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th style={{ width: 100 }}>Role</th>
                <th style={{ width: 100 }}>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {(list.data ?? []).map((u) => (
                <tr key={u.id}>
                  <td style={{ fontWeight: 500 }}>{u.name}</td>
                  <td><Pill tone={u.role === 'owner' ? 'accent' : 'default'}>{u.role}</Pill></td>
                  <td>
                    {u.active
                      ? <Pill tone="pos">active</Pill>
                      : <span style={{ color: 'var(--text-faint)', fontSize: 'var(--t-sm)' }}>inactive</span>}
                  </td>
                  <td className="num">
                    {pinForId === u.id ? (
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, justifyContent: 'flex-end' }}>
                        <input
                          autoFocus type="password" inputMode="numeric"
                          className="input input--num" style={{ width: 110, height: 24 }}
                          value={newPin}
                          onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter')  { e.preventDefault(); changePin(u.id); }
                            if (e.key === 'Escape') { setPinForId(null); setNewPin(''); }
                          }}
                        />
                        <button
                          className="btn btn--primary"
                          style={{ height: 24, padding: '0 8px' }}
                          onClick={() => changePin(u.id)}
                        >save</button>
                      </div>
                    ) : u.active ? (
                      <div style={{ display: 'inline-flex', gap: 6, justifyContent: 'flex-end' }}>
                        <button
                          className="set-rowbtn"
                          onClick={() => { setPinForId(u.id); setNewPin(''); }}
                        >
                          <Key size={13} weight="regular" /> Change PIN
                        </button>
                        <button
                          className="set-rowbtn set-rowbtn--danger"
                          onClick={() => onDeactivate(u)}
                          disabled={deact.loading}
                        >
                          <Prohibit size={13} weight="regular" /> Deactivate
                        </button>
                      </div>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )
      )}

      <div style={{ marginTop: 'var(--s2)', fontSize: 'var(--t-xs)', color: 'var(--text-faint)' }}>
        Owner-only: Settings edits, deletes, exports, backup, karigar payments, refining, label printing.
      </div>
    </Sheet>
  );
}

/* ----------------------------- bits ----------------------------- */

/* ----------------------- Stamps & purity ------------------------- */

type StampRow = { key: number; stamp: string; pct: string };
type Metal = 'gold' | 'silver';
const toRows = (side: Record<string, number>, from: number): StampRow[] =>
  Object.entries(side).map(([stamp, bp], i) => ({ key: from + i, stamp, pct: String(bp / 100) }));

interface PrintPrefs { direct: boolean; printer: string }

/** Direct printing: bills go straight to a printer instead of opening as a PDF. */
function PrintCard() {
  const prefs = useAsync<PrintPrefs>(() => invoke(CH.printPrefsGet), []);
  const printers = useAsync<string[]>(() => invoke(CH.printersList), []);
  const save = useMutation<PrintPrefs, PrintPrefs>((p) => invoke(CH.printPrefsSet, p));
  const test = useMutation<PrintPrefs, { printed?: string; printError?: string }>((p) => invoke(CH.printTest, p));
  const [edit, setEdit] = useState<PrintPrefs | null>(null);
  const cur = edit ?? prefs.data ?? { direct: false, printer: '' };
  // a saved printer that is no longer installed still shows, so it is not silently swapped
  const names = [...new Set([...(printers.data ?? []), ...(cur.printer ? [cur.printer] : [])])];

  async function change(p: PrintPrefs) {
    setEdit(p);
    try { await save.run(p); toast.success(p.direct ? 'Bills now print directly' : 'Bills open as a PDF'); } catch { /* surfaced via save.error */ }
  }
  async function runTest() {
    try {
      const r = await test.run(cur);
      if (r.printError) toast.error(`The printer did not take it: ${r.printError}`); else toast.success(`Test bill sent to ${r.printed}`);
    } catch { /* surfaced via test.error */ }
  }

  return (
    <Sheet title={<HeaderLabel icon={<Printer size={18} color="var(--accent-press)" />} title="Printing" hint="send bills straight to the printer, without the preview window" />}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
        {[prefs.error, printers.error, save.error, test.error].filter(Boolean).map((m) => <InlineAlert key={m} message={m!} />)}
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <input type="checkbox" checked={cur.direct} disabled={save.loading} onChange={(e) => void change({ ...cur, direct: e.target.checked })} />
          Print bills and estimates directly
        </label>
        <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'end', flexWrap: 'wrap' }}>
          <div className="field" style={{ minWidth: 320 }}>
            <label className="field__label" htmlFor="print-printer">Printer</label>
            <select id="print-printer" className="input" value={cur.printer} disabled={save.loading} onChange={(e) => void change({ ...cur, printer: e.target.value })}>
              <option value="">Windows default printer</option>
              {names.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <Button onClick={() => void runTest()} disabled={test.loading}>{test.loading ? 'Printing…' : 'Print a test bill'}</Button>
        </div>
        <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>
          When this is off, a bill opens as a PDF as before. If the printer refuses a bill, the PDF opens instead so it can still be printed by hand.
          Tag labels are not affected.
        </div>
      </div>
    </Sheet>
  );
}

function StampsCard() {
  const [rows, setRows] = useState<Record<Metal, StampRow[]>>(() => {
    const t = getPurityTable();
    return { gold: toRows(t.gold, 1), silver: toRows(t.silver, 1000) };
  });
  const [seq, setSeq] = useState(5000);
  const save = useMutation<PurityTable, PurityTable>((p) => invoke(CH.puritySet, p));

  const pctOk = (s: string) => { const n = Number(s); return s.trim() !== '' && Number.isFinite(n) && n > 0 && n <= 100; };
  function problem(): string | null {
    for (const m of ['gold', 'silver'] as const) {
      if (rows[m].length === 0) return `Keep at least one ${m} stamp.`;
      const seen = new Set<string>();
      for (const r of rows[m]) {
        const k = r.stamp.trim();
        if (!k) return `A ${m} stamp has no name.`;
        if (seen.has(k)) return `${m} ${k} is listed twice.`;
        seen.add(k);
        if (!pctOk(r.pct)) return `${m} ${k}: purity must be above 0 and at most 100.`;
      }
    }
    return null;
  }
  const err = problem();
  const patch = (m: Metal, key: number, p: Partial<StampRow>) =>
    setRows((rs) => ({ ...rs, [m]: rs[m].map((r) => (r.key === key ? { ...r, ...p } : r)) }));

  async function submit() {
    if (err) return;
    const side = (m: Metal) => Object.fromEntries(rows[m].map((r) => [r.stamp.trim(), Math.round(Number(r.pct) * 100)]));
    try {
      setPurityTable(await save.run({ gold: side('gold'), silver: side('silver') }));
      toast.success('Stamps and purity saved');
    } catch { /* surfaced via save.error */ }
  }

  return (
    <Sheet title={<HeaderLabel icon={<Stamp size={18} color="var(--accent-press)" />} title="Stamps & purity" hint="the stamp list and fine-metal formula used across the app" />}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--s5)' }}>
        {(['gold', 'silver'] as const).map((m) => (
          <div key={m}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s2)', marginBottom: 'var(--s2)' }}>
              <CategoryBadge category={m} size="md" />
              <span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>fine = net weight × purity %</span>
            </div>
            <table className="table">
              <thead><tr><th>Stamp</th><th className="num">Purity %</th><th style={{ width: 32 }} /></tr></thead>
              <tbody>
                {rows[m].map((r) => (
                  <tr key={r.key}>
                    <td><input className="input" style={{ width: 110 }} maxLength={20} aria-label={`${m} stamp name`} value={r.stamp}
                      onChange={(e) => patch(m, r.key, { stamp: e.target.value })} /></td>
                    <td className="num"><input className="input input--num" style={{ width: 100 }} inputMode="decimal"
                      aria-label={`Purity percent for ${m} ${r.stamp}`} value={r.pct}
                      onChange={(e) => patch(m, r.key, { pct: e.target.value })} /></td>
                    <td className="num">
                      <button aria-label={`Remove ${m} ${r.stamp}`} onClick={() => setRows((rs) => ({ ...rs, [m]: rs[m].filter((x) => x.key !== r.key) }))}
                        style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-faint)', padding: 4 }}>
                        <Trash size={12} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Button variant="link" leading={<Plus size={12} weight="bold" />}
              onClick={() => { setRows((rs) => ({ ...rs, [m]: [...rs[m], { key: seq, stamp: '', pct: '' }] })); setSeq((n) => n + 1); }}>
              Add {m} stamp
            </Button>
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s3)', marginTop: 'var(--s3)' }}>
        <Button variant="primary" disabled={!!err || save.loading} onClick={() => void submit()}>{save.loading ? 'Saving…' : 'Save stamps'}</Button>
        {err && <span style={{ fontSize: 'var(--t-sm)', color: 'var(--neg)' }}>{err}</span>}
      </div>
      {save.error && <InlineAlert message={save.error} onDismiss={save.clearError} />}
      <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 'var(--s2)', lineHeight: 1.5 }}>
        Every stamp dropdown reads this list. Changing a purity changes the fine weight shown for existing party balances of that stamp;
        fine weights already stored on lots and tagged pieces keep the purity they were received at. A stamp in use cannot be removed.
      </div>
    </Sheet>
  );
}

/* --------------------------- Danger zone -------------------------- */

function DangerCard() {
  const c = useAsync<any>(() => invoke(CH.companyGet));
  const shopName: string = c.data?.name ?? '';
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const wipe = useMutation<{ pin: string; confirm: string }, { ok: boolean }>((p) => invoke(CH.settingsWipeDb, p));

  const phraseOk = shopName.length > 0 && confirm.trim().toLowerCase() === shopName.trim().toLowerCase();
  const ready = /^\d{4,8}$/.test(pin) && phraseOk;

  async function run() {
    if (!ready) return;
    if (!window.confirm(
      `This permanently deletes ALL data for "${shopName}" — every sale, party, item, ledger and user — and resets the app to a blank demo.\n\nThis cannot be undone. Continue?`,
    )) return;
    try {
      await wipe.run({ pin, confirm });
      // Server wiped the DB and logged out; reload to land back on the login screen.
      window.location.reload();
    } catch { /* surfaced via wipe.error */ }
  }

  return (
    <Sheet title={<HeaderLabel icon={<Trash size={18} color="var(--neg)" />} title="Danger zone" hint="permanently erase all shop data" />}>
      <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginBottom: 'var(--s3)', lineHeight: 1.5 }}>
        Erasing the database removes every sale, party, item, rate, ledger entry and user, and resets the app to
        the blank demo (owner PIN <b>1234</b>). Use this only to hand a clean copy to a new shop. There is no undo —
        take a backup first if you might need the data.
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--s3)', maxWidth: 520 }}>
        <Field
          label="Your owner PIN"
          type="password"
          inputMode="numeric"
          placeholder="4–8 digits"
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
        />
        <Field
          label={shopName ? `Type "${shopName}" to confirm` : 'Type the shop name to confirm'}
          placeholder={shopName || 'shop name'}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
      </div>
      {wipe.error && (
        <div style={{ color: 'var(--neg)', fontSize: 'var(--t-xs)', marginTop: 'var(--s2)' }}>{wipe.error}</div>
      )}
      <div style={{ marginTop: 'var(--s3)' }}>
        <button className="set-rowbtn set-rowbtn--danger" disabled={!ready || wipe.loading} onClick={() => void run()}>
          <Trash size={13} /> {wipe.loading ? 'Erasing…' : 'Erase all data'}
        </button>
      </div>
    </Sheet>
  );
}

function HeaderLabel({ icon, title, hint }: { icon: React.ReactNode; title: string; hint: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s2)', minWidth: 0 }}>
      <span style={{ flex: 'none', display: 'inline-flex' }}>{icon}</span>
      <span style={{ flex: 'none', whiteSpace: 'nowrap' }}>{title}</span>
      <span style={{
        flex: '0 1 auto', minWidth: 0,
        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
        fontSize: 'var(--t-xs)', color: 'var(--text-faint)',
        textTransform: 'uppercase', letterSpacing: '0.08em',
        fontWeight: 400,
      }}>
        · {hint}
      </span>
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
