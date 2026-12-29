/* Approvals — tagged pieces sent out for a customer to see. Scan the pieces onto a slip; when they
 * come back, mark them returned. A piece the customer keeps is billed on the Sale screen, and
 * billing it closes that line here. */

import { useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation, errText } from '@/lib/useAsync';
import { fmtGrams } from '@/lib/format';
import type { ApprovalInput, ApprovalRow, Party } from '@shared/ipc';
import type { Piece } from '@shared/inventory';
import { Sheet, Button, Field, Pill, Picker, Progress, Empty, InlineAlert, toast } from '@/components/ui';
import { PartyModal } from '../masters/PartyModal';
import { StatusChip, Fact, dueText, fmtDate } from './shared';

export function ApprovalsTab() {
  const [rev, setRev] = useState(0);
  const [showClosed, setShowClosed] = useState(false);
  const list = useAsync<ApprovalRow[]>(() => invoke(CH.approvalsList, { openOnly: !showClosed }), [rev, showClosed]);
  const back = useMutation<{ id: number; pieceIds: number[] }, { status: string }>((p) => invoke(CH.approvalReturn, p));
  const [picked, setPicked] = useState<Record<number, Set<number>>>({});

  function toggle(slip: number, piece: number) {
    setPicked((m) => { const s = new Set(m[slip] ?? []); if (s.has(piece)) s.delete(piece); else s.add(piece); return { ...m, [slip]: s }; });
  }
  async function markReturned(a: ApprovalRow, ids: number[]) {
    if (ids.length === 0) return;
    try {
      const r = await back.run({ id: a.id, pieceIds: ids });
      toast.success(`${ids.length} piece${ids.length === 1 ? '' : 's'} back on the shelf${r.status !== 'open' ? ` · ${a.slipNo} closed` : ''}`);
      setPicked((m) => ({ ...m, [a.id]: new Set() })); setRev((n) => n + 1);
    } catch { /* surfaced via back.error */ }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s4)' }}>
      <NewApproval onPosted={() => setRev((n) => n + 1)} />
      {[list.error, back.error].filter(Boolean).map((m) => <InlineAlert key={m} message={m!} />)}
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s3)', flexWrap: 'wrap' }}>
        <div style={{ fontSize: 'var(--t-lg)', fontWeight: 600 }}>{showClosed ? 'All approval slips' : 'Out on approval'} <span style={{ color: 'var(--text-mute)', fontWeight: 400 }}>({(list.data ?? []).length})</span></div>
        <span style={{ flex: 1 }} />
        <Button className="btn--sm" onClick={() => setShowClosed((v) => !v)}>{showClosed ? 'Hide closed slips' : 'Show closed slips too'}</Button>
      </div>
      {list.loading && !list.data ? <Progress />
        : (list.data ?? []).length === 0 ? <Sheet><Empty mark="case" title="Nothing is out on approval" /></Sheet>
        : (
          <div className="job-list">
            {(list.data ?? []).map((a) => {
              const out = a.pieces.filter((p) => p.state === 'out');
              const sel = [...(picked[a.id] ?? [])].filter((id) => out.some((p) => p.pieceId === id));
              const open = a.status === 'open';
              const due = dueText(a.promisedReturnDate, open);
              const outUg = out.reduce((s, p) => s + p.grossWtUg, 0);
              return (
                <article key={a.id} className={`job-card${open ? '' : ' job-card--closed'}`} aria-label={`Approval ${a.slipNo}`}>
                  <header className="job-card__head">
                    <span className="job-card__slip">{a.slipNo}</span>
                    <span className="job-card__who">{a.partyName}</span>
                    <span className="job-card__sub">sent {fmtDate(a.ts)}</span>
                    <span style={{ marginLeft: 'auto' }}><StatusChip status={a.status} /></span>
                  </header>
                  <div className="job-card__body">
                    <div className="job-card__main">
                      <dl className="job-facts">
                        <Fact label="Still out" num>{out.length} of {a.pieces.length}</Fact>
                        <Fact label="Weight out" num>{fmtGrams(outUg, 3)}</Fact>
                        <Fact label="Back by" warn={!!due?.late}>{due ? due.text : 'no date'}</Fact>
                        {a.notes && <Fact label="Note">{a.notes}</Fact>}
                      </dl>
                      <table className="table">
                        <thead><tr><th style={{ width: 36 }} /><th style={{ width: 190 }}>Tag</th><th>Piece</th><th className="num" style={{ width: 120 }}>Weight</th><th style={{ width: 110 }}>Where it is</th></tr></thead>
                        <tbody>
                          {a.pieces.map((p) => (
                            <tr key={p.pieceId} style={p.state === 'out' ? undefined : { color: 'var(--text-mute)' }}>
                              <td><input type="checkbox" aria-label={`Select ${p.tagCode}`} disabled={p.state !== 'out'}
                                checked={p.state === 'out' && (picked[a.id]?.has(p.pieceId) ?? false)} onChange={() => toggle(a.id, p.pieceId)} /></td>
                              <td style={{ fontFamily: 'var(--font-mono)' }}>{p.tagCode}</td>
                              <td>{p.itemName}{p.stamp ? ` · ${p.stamp}` : ''}</td>
                              <td className="num">{fmtGrams(p.grossWtUg, 3)}</td>
                              <td><Pill tone={p.state === 'sold' ? 'pos' : p.state === 'out' ? 'accent' : 'default'}>{p.state === 'out' ? 'with customer' : p.state}</Pill></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                  {out.length > 0 && (
                    <footer className="job-card__foot">
                      <Button variant="primary" disabled={back.loading} onClick={() => void markReturned(a, out.map((p) => p.pieceId))}>All {out.length} came back</Button>
                      <Button disabled={sel.length === 0 || back.loading} onClick={() => void markReturned(a, sel)}>
                        {sel.length === 0 ? 'Tick pieces that came back' : `${sel.length} ticked came back`}
                      </Button>
                      <span className="spacer" />
                      <span className="job-card__sub">kept by the customer? bill it on the Sale screen</span>
                    </footer>
                  )}
                </article>
              );
            })}
          </div>
        )}
      <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>
        A piece out on approval is still the shop&apos;s stock, but a count does not expect it on the shelf. To sell one, scan its tag on the Sale screen as usual.
      </div>
    </div>
  );
}

function NewApproval({ onPosted }: { onPosted: () => void }) {
  const parties = useAsync<Party[]>(() => invoke(CH.partiesList), []);
  const [partyId, setPartyId] = useState<number | null>(null);
  const [newParty, setNewParty] = useState<string | null>(null);
  const [pieces, setPieces] = useState<Piece[]>([]);
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [date, setDate] = useState('');
  const [notes, setNotes] = useState('');
  const post = useMutation<ApprovalInput, { slipNo: string }>((p) => invoke(CH.approvalCreate, p));

  async function add() {
    // tag codes are generated uppercase
    const tag = text.trim().toUpperCase();
    if (!tag) return;
    setErr('');
    try {
      const p = await invoke<Piece | null>(CH.pieceByTag, { tagCode: tag });
      if (!p) setErr(`Tag ${tag} not found.`);
      else if (p.status !== 'in_stock' || p.active !== 1) setErr(`${p.tagCode} is not in stock.`);
      else if (p.approvalId) setErr(`${p.tagCode} is already out on approval.`);
      else if (pieces.some((x) => x.id === p.id)) setErr(`${p.tagCode} is already on this slip.`);
      else { setPieces((ps) => [...ps, p]); setText(''); }
    } catch (e) { setErr(errText(e)); }
  }
  async function submit() {
    if (!partyId || pieces.length === 0) return;
    try {
      const r = await post.run({ partyId, pieceIds: pieces.map((p) => p.id), promisedReturnDate: date, notes: notes.trim() });
      toast.success(`Approval ${r.slipNo} · ${pieces.length} piece${pieces.length === 1 ? '' : 's'} out`);
      setPieces([]); setNotes(''); setDate(''); setPartyId(null); onPosted();
    } catch { /* surfaced via post.error */ }
  }

  return (
    <Sheet title="Send pieces on approval">
      {newParty !== null && (
        <PartyModal initialName={newParty} defaultRole="customer" onClose={() => setNewParty(null)}
          onSaved={(p) => { setNewParty(null); setPartyId(p.id); void parties.reload(); }} />
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
        {parties.error && <InlineAlert message={parties.error} />}
        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 2fr', gap: 'var(--s3)', alignItems: 'end' }}>
          <div className="field">
            <span className="field__label">Customer</span>
            <Picker inputClassName="input" ariaLabel="Customer" placeholder="pick a customer…" value={partyId} onChange={setPartyId}
              options={(parties.data ?? []).map((p) => ({ id: p.id, label: p.name, sub: [p.role, p.phone].filter(Boolean).join(' · ') }))}
              onCreate={(typed) => setNewParty(typed)} createLabel="New customer" />
          </div>
          <Field label="Back by" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          <Field label="Note" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'end', flexWrap: 'wrap' }}>
          <div style={{ minWidth: 280 }}>
            <Field label="Scan each piece" placeholder="scan or type a tag, then Enter" value={text} onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void add(); } }} />
          </div>
          <Button onClick={() => void add()}>add</Button>
          {err && <span style={{ fontSize: 'var(--t-sm)', color: 'var(--neg)' }}>{err}</span>}
        </div>
        {pieces.length > 0 && (
          <table className="table">
            <tbody>
              {pieces.map((p) => (
                <tr key={p.id}>
                  <td style={{ fontFamily: 'var(--font-mono)' }}>{p.tagCode}</td>
                  <td>{p.stamp ?? ''}</td>
                  <td className="num">{fmtGrams(p.grossWtUg, 3)}</td>
                  <td style={{ width: 40 }}><Button variant="link" aria-label={`Remove ${p.tagCode}`} onClick={() => setPieces((ps) => ps.filter((x) => x.id !== p.id))}>×</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {post.error && <InlineAlert message={post.error} onDismiss={post.clearError} />}
        <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center' }}>
          <Button variant="primary" disabled={!partyId || pieces.length === 0 || post.loading} onClick={() => void submit()}>
            {post.loading ? 'Posting…' : `Send ${pieces.length} piece${pieces.length === 1 ? '' : 's'} out`}
          </Button>
          {(!partyId || pieces.length === 0) && <span style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>{!partyId ? 'pick the customer' : 'scan at least one piece'}</span>}
        </div>
      </div>
    </Sheet>
  );
}
