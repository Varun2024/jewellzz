/* Stock register — designs -> open lots + pieces, status moves, and scan audit.
 * Replaces the old per-item Stock screen; photos carried over from Catalog. */

import { Fragment, useState } from 'react';
import { ImageSquare } from '@phosphor-icons/react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation, errText } from '@/lib/useAsync';
import { CategoryBadge } from '@/components/CategoryBadge';
import type { Piece, OpenLot } from '@shared/inventory';
import { Sheet, Button, Field, Num, Weight, Progress, Empty, Pill, Tabs, InlineAlert, toast } from '@/components/ui';

type Design = {
  id: number; sku: string; name: string;
  category: 'gold' | 'silver' | 'stone' | 'artificial';
  stamp: string | null; primaryPhoto: string | null;
  onHandQty: number; onHandWtUg: number;
};
type Status = Piece['status'];

const STATUS_TONE: Record<Status, 'default' | 'accent' | 'pos' | 'neg'> = {
  in_stock: 'pos', sold: 'default', repair: 'accent', damaged: 'neg', missing: 'neg',
};
// Mirrors the moves electron/inventory.ts allows; the handler stays authoritative.
const MOVES: Record<Status, Status[]> = {
  in_stock: ['repair', 'damaged'], repair: ['in_stock'], sold: [], damaged: [], missing: [],
};
const label = (s: string) => s.replace('_', ' ');
// Scans arrive padded / lowercase; stored tag codes are uppercase (tagCode()).
const normTags = (raw: string) => raw.split(/[\s,;]+/).map((t) => t.trim().toUpperCase()).filter(Boolean);

export function StockScreen() {
  const [tab, setTab] = useState<'register' | 'audit'>('register');
  return (
    <div className="ds-v2" style={{ padding: 'var(--container-pad)', height: '100%', overflow: 'auto', boxSizing: 'border-box' }}>
      <div style={{ maxWidth: 1200, display: 'flex', flexDirection: 'column', gap: 'var(--s4)' }}>
        <Tabs value={tab} onChange={setTab} tabs={[
          { value: 'register', label: 'Register' },
          { value: 'audit', label: 'Audit (scan)' },
        ]} />
        {tab === 'register' ? <Register /> : <Audit />}
      </div>
    </div>
  );
}

function Register() {
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);
  const designs = useAsync<Design[]>(() => invoke(CH.catalogGrid, { q: q || undefined }), [q]);

  return (
    <>
      <input className="input" placeholder="search name or SKU" value={q} onChange={(e) => setQ(e.target.value)} />
      {designs.error && <InlineAlert message={designs.error} onDismiss={() => designs.reload()} />}
      <Sheet title="Designs" flush>
        {designs.loading ? <div style={{ padding: 12 }}><Progress /></div>
          : (designs.data?.length ?? 0) === 0 ? <Empty mark="case" title="No designs match" />
          : (
            <table className="table">
              <colgroup><col width="64" /><col width="130" /><col /><col width="180" /><col width="80" /><col width="140" /></colgroup>
              <thead><tr><th></th><th>SKU</th><th>Name</th><th>Category</th><th className="num">Qty</th><th className="num">Weight</th></tr></thead>
              <tbody>
                {(designs.data ?? []).map((d) => (
                  <Fragment key={d.id}>
                    <tr>
                      <td>
                        {d.primaryPhoto
                          ? <img src={`photo://${d.primaryPhoto}`} alt={d.name} width={40} height={40} style={{ objectFit: 'cover', borderRadius: 'var(--radius-1)' }} />
                          : <ImageSquare size={28} weight="thin" color="var(--border-strong)" />}
                      </td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--t-sm)' }}>{d.sku}</td>
                      <td>
                        <button type="button" className="btn" aria-expanded={openId === d.id}
                          onClick={() => setOpenId(openId === d.id ? null : d.id)}>{d.name}</button>
                      </td>
                      <td><CategoryBadge category={d.category} stamp={d.stamp} size="md" /></td>
                      <td className="num"><Num value={d.onHandQty} /></td>
                      <td className="num"><Weight ug={d.onHandWtUg} fractionDigits={5} /></td>
                    </tr>
                    {openId === d.id && (
                      <tr><td colSpan={6}><DesignDetail itemId={d.id} /></td></tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          )}
      </Sheet>
    </>
  );
}

function DesignDetail({ itemId }: { itemId: number }) {
  const lots = useAsync<OpenLot[]>(async () => (await invoke<OpenLot[]>(CH.lotsList)).filter((l) => l.itemId === itemId), [itemId]);
  const pieces = useAsync<Piece[]>(() => invoke(CH.piecesList, { itemId }), [itemId]);
  const move = useMutation<{ pieceId: number; toStatus: Status }, Piece>((p) => invoke(CH.moveStatus, p));

  async function doMove(p: Piece, toStatus: Status) {
    try {
      await move.run({ pieceId: p.id, toStatus });
      toast.success(`${p.tagCode}: ${label(p.status)} -> ${label(toStatus)}`);
    } catch { /* surfaced via move.error */ }
    await pieces.reload();
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)', padding: 'var(--s2) 0' }}>
      {move.error && <InlineAlert message={move.error} onDismiss={move.clearError} />}
      {lots.error && <InlineAlert message={lots.error} onDismiss={() => lots.reload()} />}
      {pieces.error && <InlineAlert message={pieces.error} onDismiss={() => pieces.reload()} />}
      <div className="section-label">open lots</div>
      {lots.loading ? <Progress /> : (lots.data?.length ?? 0) === 0 ? <Empty title="No open lots" /> : (
        <table className="table">
          <colgroup><col width="90" /><col /><col width="160" /><col width="160" /></colgroup>
          <thead><tr><th>Lot</th><th>Stamp</th><th className="num">Remaining</th><th className="num">Received</th></tr></thead>
          <tbody>
            {(lots.data ?? []).map((l) => (
              <tr key={l.id}>
                <td style={{ fontFamily: 'var(--font-mono)' }}>#{l.id}</td>
                <td>{l.stamp ?? '—'}</td>
                <td className="num"><Weight ug={l.remainingWtUg} fractionDigits={5} /></td>
                <td className="num"><Weight ug={l.receivedWtUg} fractionDigits={5} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="section-label">pieces</div>
      {pieces.loading ? <Progress /> : (pieces.data?.length ?? 0) === 0 ? <Empty title="No tagged pieces" /> : (
        <table className="table">
          <colgroup><col /><col width="160" /><col width="120" /><col width="170" /></colgroup>
          <thead><tr><th>Tag</th><th className="num">Gross</th><th>Status</th><th>Move to</th></tr></thead>
          <tbody>
            {(pieces.data ?? []).map((p) => (
              <tr key={p.id}>
                <td style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--t-sm)' }}>{p.tagCode}</td>
                <td className="num"><Weight ug={p.grossWtUg} fractionDigits={5} /></td>
                <td><Pill tone={STATUS_TONE[p.status]}>{label(p.status)}</Pill></td>
                <td>
                  {MOVES[p.status].length === 0 ? <span style={{ color: 'var(--text-faint)' }}>—</span> : (
                    <select className="input" value="" disabled={move.loading}
                      aria-label={`move ${p.tagCode}`}
                      onChange={(e) => e.target.value && doMove(p, e.target.value as Status)}>
                      <option value="">move…</option>
                      {MOVES[p.status].map((s) => <option key={s} value={s}>{label(s)}</option>)}
                    </select>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function Audit() {
  const [input, setInput] = useState('');
  const [seen, setSeen] = useState<string[]>([]);
  const [missing, setMissing] = useState<Piece[] | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const run = useMutation<string[], { missing: Piece[] }>((t) => invoke(CH.auditRun, { seenTagCodes: t }));
  const confirm = useMutation<number[], { movedIds: number[] }>((ids) => invoke(CH.auditConfirm, { pieceIds: ids }));

  function addScan() {
    const tags = normTags(input);
    if (tags.length === 0) return;
    setSeen((s) => Array.from(new Set([...s, ...tags])));
    setInput('');
    setMissing(null); // result is stale once the scan set changes
  }

  async function runAudit() {
    try {
      const r = await run.run(seen);
      setMissing(r.missing);
      setPicked(new Set()); // missing is terminal: operator must tick each piece
    } catch { /* surfaced */ }
  }

  async function confirmMissing() {
    const ids = Array.from(picked);
    if (ids.length === 0) return;
    if (!window.confirm(`Mark ${ids.length} piece(s) missing? This cannot be undone.`)) return;
    try {
      const r = await confirm.run(ids);
      toast.success(`${r.movedIds.length} piece(s) marked missing`);
      await runAudit();
    } catch (e) {
      toast.error(errText(e));
    }
  }

  const toggle = (id: number) => setPicked((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  return (
    <>
      <Sheet title="Scan tags">
        <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <Field label="Tag code (scan or type, Enter to add)">
            <input className="input" autoFocus value={input} placeholder="ACR-STAMP-0042"
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addScan(); } }} />
          </Field>
          <Button onClick={addScan} disabled={!input.trim()}>Add</Button>
          <Button variant="primary" onClick={runAudit} disabled={run.loading || seen.length === 0}>
            {run.loading ? 'Running…' : `Run audit (${seen.length} scanned)`}
          </Button>
          <Button onClick={() => { setSeen([]); setMissing(null); }} disabled={seen.length === 0}>Clear</Button>
        </div>
        {seen.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--s1)', marginTop: 'var(--s2)' }}>
            {seen.map((t) => <Pill key={t}>{t}</Pill>)}
          </div>
        )}
      </Sheet>
      {run.error && <InlineAlert message={run.error} onDismiss={run.clearError} />}
      {confirm.error && <InlineAlert message={confirm.error} onDismiss={confirm.clearError} />}
      {missing && (
        <Sheet title={`Not scanned — ${missing.length} in-stock piece(s)`} flush>
          {missing.length === 0 ? <Empty title="Everything in stock was scanned" /> : (
            <>
              <table className="table">
                <colgroup><col width="50" /><col /><col width="170" /></colgroup>
                <thead><tr><th></th><th>Tag</th><th className="num">Gross</th></tr></thead>
                <tbody>
                  {missing.map((p) => (
                    <tr key={p.id}>
                      <td><input type="checkbox" checked={picked.has(p.id)} onChange={() => toggle(p.id)} aria-label={`select ${p.tagCode}`} /></td>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--t-sm)' }}>{p.tagCode}</td>
                      <td className="num"><Weight ug={p.grossWtUg} fractionDigits={5} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div style={{ padding: 'var(--s3)', display: 'flex', gap: 'var(--s2)' }}>
                <Button onClick={() => setPicked(new Set(missing.map((p) => p.id)))}>Select all</Button>
                <Button variant="primary" onClick={confirmMissing} disabled={confirm.loading || picked.size === 0}>
                  {confirm.loading ? 'Confirming…' : `Confirm ${picked.size} missing`}
                </Button>
              </div>
            </>
          )}
        </Sheet>
      )}
    </>
  );
}
