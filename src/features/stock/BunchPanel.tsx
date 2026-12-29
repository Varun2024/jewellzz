/* Bunch — one tag over several tagged pieces of different designs (a chain with its locket).
 * Scan the pieces, make the bunch, and its BN- code then stands for all of them at sale and in a count. */

import { useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation, errText } from '@/lib/useAsync';
import { fmtGrams } from '@/lib/format';
import type { Bunch, BunchCreateInput, Item } from '@shared/ipc';
import type { Piece } from '@shared/inventory';

const mute = { color: 'var(--mut)', fontSize: 12 } as const;

export function BunchPanel({ items }: { items: Item[] }) {
  const [picked, setPicked] = useState<Piece[]>([]);
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [rev, setRev] = useState(0);
  const bunches = useAsync<Bunch[]>(() => invoke(CH.bunchList), [rev]);
  const create = useMutation<BunchCreateInput, Bunch>((p) => invoke(CH.bunchCreate, p));
  const open = useMutation<{ id: number }, { tagCode: string }>((p) => invoke(CH.bunchOpen, p));
  const nameOf = (p: Piece) => items.find((i) => i.id === p.itemId)?.name ?? 'piece';

  async function add() {
    // tag codes are generated uppercase
    const tag = text.trim().toUpperCase();
    if (!tag) return;
    setErr(''); setMsg(null);
    try {
      const p = await invoke<Piece | null>(CH.pieceByTag, { tagCode: tag });
      if (!p) setErr(`Tag ${tag} not found.`);
      else if (p.status !== 'in_stock' || p.active !== 1) setErr(`${p.tagCode} is not in stock.`);
      else if (picked.some((x) => x.id === p.id)) setErr(`${p.tagCode} is already in this bunch.`);
      else { setPicked((ps) => [...ps, p]); setText(''); }
    } catch (e) { setErr(errText(e)); }
  }

  async function make() {
    if (picked.length < 2) return;
    setErr('');
    try {
      const b = await create.run({ pieceIds: picked.map((p) => p.id), note: note.trim() });
      setMsg(`Bunch ${b.tagCode} made from ${b.pieces.length} pieces. Write ${b.tagCode} on the bunch tag.`);
      setPicked([]); setNote(''); setRev((n) => n + 1);
    } catch { /* surfaced via create.error */ }
  }

  async function openBunch(b: Bunch) {
    if (!window.confirm(`Open bunch ${b.tagCode}? Its ${b.pieces.length} piece(s) go back to being separate tags.`)) return;
    try { await open.run({ id: b.id }); setMsg(`Bunch ${b.tagCode} opened.`); setRev((n) => n + 1); } catch { /* surfaced via open.error */ }
  }

  const totalUg = picked.reduce((s, p) => s + p.grossWtUg, 0);

  return (
    <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 18 }}>
      {create.error && <div className="jz-alert">{create.error}</div>}
      {open.error && <div className="jz-alert">{open.error}</div>}
      {bunches.error && <div className="jz-alert">{bunches.error}</div>}

      <div>
        <div style={{ fontWeight: 600, marginBottom: 6 }}>Make a bunch</div>
        <div style={mute}>Scan or type the tag of each piece that goes under one tag — they can be different designs.</div>
        <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <input autoFocus aria-label="Piece tag to add to the bunch" placeholder="scan a piece tag…" value={text}
            onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void add(); } }}
            style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '8px 10px', minWidth: 240, fontFamily: 'var(--font-mono)', background: 'var(--parch)' }} />
          <button className="sec" onClick={() => void add()}>add</button>
          {err && <span style={{ color: '#b03a24', fontSize: 13 }}>{err}</span>}
        </div>
        {picked.map((p) => (
          <div className="cit" key={p.id}>
            <span>{p.tagCode} · {nameOf(p)}</span>
            <span style={{ display: 'inline-flex', gap: 10, alignItems: 'center' }}>
              {p.stamp ?? ''} · {fmtGrams(p.grossWtUg, 3)}
              <button className="icbtn" aria-label={`Remove ${p.tagCode}`} onClick={() => setPicked((ps) => ps.filter((x) => x.id !== p.id))}>×</button>
            </span>
          </div>
        ))}
        <div style={{ display: 'flex', gap: 10, marginTop: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <input aria-label="Bunch note" placeholder="note, e.g. chain + locket set" maxLength={120} value={note} onChange={(e) => setNote(e.target.value)}
            style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '8px 10px', minWidth: 260, fontFamily: 'inherit', background: 'var(--parch)' }} />
          <button className="go" disabled={picked.length < 2 || create.loading} onClick={() => void make()}>
            {create.loading ? 'Making…' : `Make bunch of ${picked.length}`}
          </button>
          <span style={mute}>{picked.length < 2 ? 'a bunch needs at least two pieces' : `${fmtGrams(totalUg, 3)} together`}</span>
        </div>
        {msg && <div style={{ marginTop: 10, fontSize: 13 }}>{msg}</div>}
      </div>

      <div>
        <div style={{ fontWeight: 600, marginBottom: 6 }}>Bunches in stock <span style={mute}>({bunches.data?.length ?? 0})</span></div>
        {bunches.data && bunches.data.length === 0 && <div style={mute}>No bunches yet.</div>}
        {(bunches.data ?? []).map((b) => (
          <div className="cit" key={b.id} style={{ alignItems: 'flex-start' }}>
            <span>
              <b style={{ fontFamily: 'var(--font-mono)' }}>{b.tagCode}</b>{b.note ? ` · ${b.note}` : ''}<br />
              <small style={mute}>{b.pieces.map((p) => `${p.tagCode} ${p.itemName} ${fmtGrams(p.grossWtUg, 3)}`).join('  ·  ')}</small>
            </span>
            <button className="pull" style={{ margin: 0 }} disabled={open.loading} onClick={() => void openBunch(b)}>open bunch</button>
          </div>
        ))}
      </div>
    </div>
  );
}
