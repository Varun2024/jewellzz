/* Day close — the day's takings, the drawer the ledger expects, and the count that seals it. */

import { useMemo, useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation } from '@/lib/useAsync';
import { rupeesToPaise } from '@/lib/format';
import type { DayClose, DayCloseInput, DaySummary } from '@shared/dayclose';
import { Sheet, Button, Field, Rupee, Weight, Pill, InlineAlert } from '@/components/ui';

function localDay(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Local midnight to the next local midnight, so a day is never cut by the UTC offset.
function dayRange(day: string): { day: string; fromTs: number; toTs: number } {
  const from = new Date(`${day}T00:00:00`);
  const to = new Date(from);
  to.setDate(to.getDate() + 1);
  return { day, fromTs: Math.floor(from.getTime() / 1000), toTs: Math.floor(to.getTime() / 1000) };
}

export function DayCloseTab() {
  const [day, setDay] = useState(localDay());
  const range = useMemo(() => dayRange(day), [day]);
  const summary = useAsync<DaySummary>(() => invoke(CH.daySummary, range), [day]);
  const history = useAsync<DayClose[]>(() => invoke(CH.dayClosesList), []);
  const closeMut = useMutation<DayCloseInput, DayClose>((p) => invoke(CH.dayClose, p));
  const backupMut = useMutation<void, { path: string }>(() => invoke(CH.backupNow));
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const [sealed, setSealed] = useState('');

  const s = summary.data;
  const countedNum = Number(counted);
  const countedOk = counted.trim() !== '' && Number.isFinite(countedNum) && countedNum >= 0;
  const diff = s && countedOk ? rupeesToPaise(countedNum) - s.cash.expectedPaise : null;

  async function close() {
    if (!countedOk || closeMut.loading) return;
    setSealed('');
    try {
      await closeMut.run({ ...range, countedCashPaise: rupeesToPaise(countedNum), note });
    } catch { return; /* surfaced below */ }
    setCounted(''); setNote('');
    summary.reload(); history.reload();
    // The close is saved either way; the backup is the seal on top of it.
    try { const b = await backupMut.run(); setSealed(b.path); } catch { /* surfaced below */ }
  }

  return (
    <>
      <div style={{ maxWidth: 200 }}>
        <Field label="Day" type="date" value={day} max={localDay()} onChange={(e) => setDay(e.target.value || localDay())} />
      </div>
      {summary.error && <InlineAlert message={summary.error} />}

      {s && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 'var(--s3)' }}>
          <Sheet title="Sales and purchases">
            <dl className="kv">
              <dt>Bills made</dt><dd>{s.sales.count}</dd>
              <dt>Sales total</dt><dd><Rupee paise={s.sales.totalPaise} /></dd>
              <dt>Taken in cash</dt><dd><Rupee paise={s.sales.cashPaise} /></dd>
              <dt>Taken by bank / UPI</dt><dd><Rupee paise={s.sales.bankPaise} /></dd>
              <dt>Old gold taken</dt><dd><Rupee paise={s.sales.oldGoldPaise} /></dd>
              <dt>Left on credit</dt><dd><Rupee paise={s.sales.balancePaise} /></dd>
              <dt>Purchases ({s.purchases.count})</dt><dd><Rupee paise={s.purchases.totalPaise} /></dd>
            </dl>
          </Sheet>

          <Sheet title="Cash drawer">
            <dl className="kv">
              <dt>Opening</dt><dd><Rupee paise={s.cash.openingPaise} /></dd>
              <dt>Cash in</dt><dd><Rupee paise={s.cash.inPaise} /></dd>
              <dt>Cash out</dt><dd><Rupee paise={s.cash.outPaise} /></dd>
              <dt className="kv__grand-label">Should be in drawer</dt>
              <dd className="kv__grand-value"><Rupee paise={s.cash.expectedPaise} /></dd>
            </dl>
          </Sheet>

          <Sheet title="Metal moved">
            {s.metal.length === 0
              ? <div style={{ color: 'var(--text-mute)', fontSize: 'var(--t-sm)' }}>No metal came in or went out.</div>
              : (
                <table className="ledger-table" style={{ width: '100%' }}>
                  <thead><tr><th style={{ textAlign: 'left' }}>Metal</th><th style={{ textAlign: 'right' }}>In</th><th style={{ textAlign: 'right' }}>Out</th></tr></thead>
                  <tbody>
                    {s.metal.map((m) => (
                      <tr key={`${m.category}|${m.stamp}`}>
                        <td>{m.category} {m.stamp}</td>
                        <td style={{ textAlign: 'right' }}><Weight ug={m.inUg} unit={m.category === 'stone' ? 'ct' : 'g'} /></td>
                        <td style={{ textAlign: 'right' }}><Weight ug={m.outUg} unit={m.category === 'stone' ? 'ct' : 'g'} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
          </Sheet>

          <Sheet title={s.closed ? 'Closed' : 'Count and close'}>
            {s.closed ? (
              <dl className="kv">
                <dt>Counted</dt><dd><Rupee paise={s.closed.countedCashPaise} /></dd>
                <dt>Expected then</dt><dd><Rupee paise={s.closed.expectedCashPaise} /></dd>
                <dt>Difference</dt><dd><DiffPill paise={s.closed.diffPaise} /></dd>
                <dt>Closed by</dt><dd>{s.closed.closedBy} · {new Date(s.closed.closedAt * 1000).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</dd>
                {s.closed.note && (<><dt>Note</dt><dd>{s.closed.note}</dd></>)}
              </dl>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)' }}>
                <Field label="Cash counted in drawer (₹)" numeric inputMode="decimal" value={counted}
                  onChange={(e) => setCounted(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') close(); }}
                  error={counted.trim() !== '' && !countedOk ? 'Enter the amount as a number' : undefined} />
                <Field label="Note (optional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)}
                  hint="Say why, if the count is short or over." />
                {diff !== null && <div>Difference: <DiffPill paise={diff} /></div>}
                <Button variant="primary" onClick={close} disabled={!countedOk || closeMut.loading}>
                  {closeMut.loading ? 'Closing…' : 'Close the day and back up'}
                </Button>
              </div>
            )}
            {closeMut.error && <InlineAlert message={closeMut.error} onDismiss={closeMut.clearError} />}
            {backupMut.error && <InlineAlert message={`Day closed, but the backup failed: ${backupMut.error}`} onDismiss={backupMut.clearError} />}
            {sealed && <div style={{ color: 'var(--text-mute)', fontSize: 'var(--t-sm)', marginTop: 'var(--s2)' }}>Backup saved: {sealed}</div>}
          </Sheet>
        </div>
      )}

      {history.data && history.data.length > 0 && (
        <Sheet title="Recent closes" flush>
          <table className="ledger-table" style={{ width: '100%' }}>
            <thead><tr>
              <th style={{ textAlign: 'left' }}>Day</th><th style={{ textAlign: 'right' }}>Expected</th>
              <th style={{ textAlign: 'right' }}>Counted</th><th style={{ textAlign: 'right' }}>Difference</th>
              <th style={{ textAlign: 'left' }}>By</th><th style={{ textAlign: 'left' }}>Note</th>
            </tr></thead>
            <tbody>
              {history.data.map((c) => (
                <tr key={c.id} onClick={() => setDay(c.day)} style={{ cursor: 'pointer' }}>
                  <td>{c.day}</td>
                  <td style={{ textAlign: 'right' }}><Rupee paise={c.expectedCashPaise} /></td>
                  <td style={{ textAlign: 'right' }}><Rupee paise={c.countedCashPaise} /></td>
                  <td style={{ textAlign: 'right' }}><DiffPill paise={c.diffPaise} /></td>
                  <td>{c.closedBy}</td>
                  <td>{c.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Sheet>
      )}
    </>
  );
}

function DiffPill({ paise }: { paise: number }) {
  if (paise === 0) return <Pill tone="pos">tallies</Pill>;
  return (
    <Pill tone="neg">
      {paise < 0 ? 'short ' : 'over '}<Rupee paise={Math.abs(paise)} />
    </Pill>
  );
}
