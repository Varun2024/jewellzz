/* Audit trail — every recorded change, newest first: who did what, to which record, and when.
 * Read-only. The rows come straight from audit_log, which every mutation in the app writes. */

import { useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync } from '@/lib/useAsync';
import { Sheet, Field, Pill, Progress, Empty, InlineAlert, Button } from '@/components/ui';

interface AuditRow { id: number; ts: number; actor: string; entity: string; entityId: number | null; action: string; before: string | null; after: string | null }

const when = (ts: number) => new Date(ts * 1000).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' });
const isoDay = (d: Date) => d.toLocaleDateString('en-CA');
const dayStart = (iso: string) => Math.floor(new Date(`${iso}T00:00:00`).getTime() / 1000);
const TONE: Record<string, 'neg' | 'accent' | 'pos' | 'default'> = { delete: 'neg', cancel: 'neg', cash_back_out: 'neg', cash_refund: 'neg', bank_refund: 'neg', cash_in: 'pos', bank_in: 'pos', old_gold_in: 'pos', audit_missing: 'neg', post: 'pos', insert: 'pos' };

// billNo → bill no, owedBefore → owed before
const words = (k: string): string => k.replace(/([A-Z])/g, ' $1').toLowerCase();

/** One line of plain "key: value" pairs out of a stored JSON blob. */
function brief(json: string | null): string {
  if (!json) return '';
  try {
    const v = JSON.parse(json) as unknown;
    if (v === null || typeof v !== 'object') return String(v);
    return Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== null && x !== '' && typeof x !== 'object')
      .slice(0, 6).map(([k, x]) => (k.endsWith('Paise') && typeof x === 'number'
        ? `${words(k.slice(0, -5))}: ₹${(x / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
        : `${words(k)}: ${String(x)}`)).join(' · ');
  } catch { return json.slice(0, 120); }
}
const pretty = (json: string | null): string => {
  if (!json) return '—';
  try { return JSON.stringify(JSON.parse(json), null, 2); } catch { return json; }
};

export function AuditScreen() {
  const [from, setFrom] = useState(() => { const d = new Date(); d.setDate(d.getDate() - 7); return isoDay(d); });
  const [to, setTo] = useState(() => isoDay(new Date()));
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const rows = useAsync<AuditRow[]>(
    () => invoke(CH.auditList, { fromTs: dayStart(from), toTs: dayStart(to) + 86399, q: q.trim() || undefined }), [from, to, q]);

  return (
    <div className="ds-v2" style={{ padding: 'var(--container-pad)', height: '100%', overflow: 'auto', boxSizing: 'border-box' }}>
      <div style={{ maxWidth: 1200, display: 'flex', flexDirection: 'column', gap: 'var(--s4)' }}>
        <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <Field label="From" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
          <Field label="To" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
          <div style={{ flex: 1, minWidth: 240 }}>
            <Field label="Find" placeholder="person, record type (sale, party, piece…) or action" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>
        {rows.error && <InlineAlert message={rows.error} onDismiss={() => void rows.reload()} />}
        <Sheet title="Audit trail" flush
          action={<span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>{rows.data ? `${rows.data.length}${rows.data.length === 500 ? '+' : ''} entries` : ''}</span>}>
          {rows.loading && !rows.data ? <div style={{ padding: 12 }}><Progress /></div>
            : (rows.data?.length ?? 0) === 0 ? <Empty mark="case" title="Nothing recorded in this range" />
            : (
              <table className="table">
                <thead><tr>
                  <th style={{ width: 150 }}>When</th><th style={{ width: 110 }}>Who</th><th style={{ width: 170 }}>Record</th>
                  <th style={{ width: 130 }}>Action</th><th>What changed</th><th style={{ width: 70 }} />
                </tr></thead>
                <tbody>
                  {(rows.data ?? []).flatMap((r) => [
                    <tr key={r.id}>
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--t-sm)' }}>{when(r.ts)}</td>
                      <td>{r.actor}</td>
                      <td>{r.entity.replace(/_/g, ' ')}{r.entityId !== null ? <span style={{ color: 'var(--text-mute)', fontFamily: 'var(--font-mono)' }}> #{r.entityId}</span> : null}</td>
                      <td><Pill tone={TONE[r.action] ?? 'default'}>{r.action.replace(/_/g, ' ')}</Pill></td>
                      <td style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', maxWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {brief(r.after) || brief(r.before)}
                      </td>
                      <td className="num"><Button variant="link" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? 'hide' : 'detail'}</Button></td>
                    </tr>,
                    open === r.id ? (
                      <tr key={`${r.id}-d`}>
                        <td colSpan={6} style={{ background: 'var(--surface-hi)' }}>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--s4)' }}>
                            {(['before', 'after'] as const).map((k) => (
                              <div key={k}>
                                <div style={{ fontSize: 'var(--t-xs)', textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--text-mute)' }}>{k}</div>
                                <pre style={{ margin: '4px 0 0', fontFamily: 'var(--font-mono)', fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{pretty(r[k])}</pre>
                              </div>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ) : null,
                  ])}
                </tbody>
              </table>
            )}
        </Sheet>
        <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>
          Shows up to 500 entries for the range. A party's own metal and cash movements are on its page under Stock → Parties → audit trail.
        </div>
      </div>
    </div>
  );
}
