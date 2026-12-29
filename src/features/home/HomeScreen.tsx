/* Today (Home) screen — ported to v2 primitives.
 *
 * The ambient Weighing of v1 was replaced with a one-shot on-mount play. Same
 * identity, less visual noise while reading.
 */

import { CH, invoke } from '@/lib/ipc';
import { useAsync } from '@/lib/useAsync';
import type { Item, MetalRate } from '@shared/ipc';
import { Sheet, Button, Rupee, Weight, Num, Pill, Progress } from '@/components/ui';
import { BalancedMark, SilentCounterMark } from '@/components/illustrations';
import { GuillocheRose } from '@/components/BrandGraphics';
import { useAnimatedNumber } from '@/lib/useAnimatedNumber';

type MyUser = { id: number; name: string; role: 'owner' | 'counter' };

export function HomeScreen({ me, onOpenCounter }: { me: MyUser; onOpenCounter: () => void }) {
  const rates = useAsync<MetalRate[]>(() => invoke(CH.ratesList));
  const items = useAsync<Item[]>(() => invoke(CH.itemsList));

  const y = yesterdayBounds();
  const salesYesterday = useAsync<Array<{ totalPaise: number }>>(
    () => invoke<Array<{ totalPaise: number; cancelledAt: number | null }>>(CH.salesList, { fromTs: y.from, toTs: y.to })
      .then((rows) => rows.filter((s) => !s.cancelledAt)),
    [y.from, y.to],
  );
  const openApprovals = useAsync<any[]>(() => invoke(CH.approvalsList, { status: 'open' }));
  const allOrders = useAsync<any[]>(() => invoke(CH.ordersList, {}));
  const karigarBalances = useAsync<Array<{ metalBalanceUg: number }>>(() => invoke(CH.karigarBalances));

  const au22k = rates.data?.find((r) => r.category === 'gold'   && r.stamp === '22k');
  const ag925 = rates.data?.find((r) => r.category === 'silver' && r.stamp === '925');
  const caseSummary = summarizeCase(items.data ?? []);
  const yesterdayCount = salesYesterday.data?.length ?? 0;
  const yesterdayTotalRaw = (salesYesterday.data ?? []).reduce((s, r) => s + r.totalPaise, 0);
  const yesterdayTotal = useAnimatedNumber(yesterdayTotalRaw, 520);
  const activeOrders = (allOrders.data ?? []).filter(
    (o) => o.status === 'open' || o.status === 'in_progress' || o.status === 'ready',
  ).length;
  const karigarsWithMetal = (karigarBalances.data ?? []).filter((k) => k.metalBalanceUg > 0).length;

  return (
    <div className="ds-v2 mood-book" style={{ padding: 'var(--container-pad)', height: '100%', overflow: 'auto', boxSizing: 'border-box' }}>
      <div style={{ maxWidth: 940, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 'var(--s6)', padding: 'var(--s6) 0' }}>

        {/* Hero band — greeting + the day's action on the left, guilloché rose alongside */}
        <header style={{
          display: 'grid', gridTemplateColumns: '1fr auto', gap: 'var(--s5)', alignItems: 'center',
          paddingBottom: 'var(--s5)', borderBottom: '1px solid var(--border)',
        }}>
          <div>
            <h1 style={{
              margin: 0,
              fontFamily: 'var(--font-display)', fontStyle: 'italic', fontWeight: 500,
              fontSize: 38, lineHeight: 1.04, letterSpacing: '-0.02em', color: 'var(--text)',
            }}>
              {greeting()}, {me.name.toLowerCase()}
            </h1>
            <div style={{ marginTop: 'var(--s2)', fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>
              {formatToday()}
              {yesterdayCount > 0 && (
                <> · you weighed <b style={{ color: 'var(--text)' }}>{yesterdayCount} {yesterdayCount === 1 ? 'bill' : 'bills'}</b> yesterday</>
              )}
            </div>
            <div style={{ marginTop: 'var(--s4)', display: 'flex', alignItems: 'center', gap: 'var(--s3)' }}>
              <Button variant="primary" kbd="F2" onClick={onOpenCounter} style={{ height: 44, padding: '0 22px', fontSize: 'var(--t-md)' }}>
                Open the counter
              </Button>
              <span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-faint)' }}>F2 any morning skips straight here</span>
            </div>
          </div>
          <div style={{ color: 'var(--ink-600)', justifySelf: 'end' }}>
            <GuillocheRose size={132} />
          </div>
        </header>

        {/* Rates — the day's anchor, given real weight */}
        <section>
          <SectionLabel>today's rates</SectionLabel>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--s4)', marginTop: 'var(--s3)' }}>
            <RateBig label="Au 22k" rate={au22k} loading={rates.loading} />
            <RateBig label="Ag 925" rate={ag925} loading={rates.loading} />
          </div>
        </section>

        {/* Bento — the case wide on the left, waiting + yesterday stacked on the right */}
        <section style={{ display: 'grid', gridTemplateColumns: '1.25fr 1fr', gap: 'var(--s4)', alignItems: 'start' }}>
          <Sheet title="Sitting in your case">
            {items.loading ? <Progress />
              : items.error ? <InlineAlert message={items.error} onDismiss={() => items.reload()} />
              : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s2)' }}>
                  <CaseLine label="Gold"       value={caseSummary.gold       ? <Weight ug={caseSummary.gold} />                   : '—'} />
                  <CaseLine label="Silver"     value={caseSummary.silver     ? <Weight ug={caseSummary.silver} />                 : '—'} />
                  <CaseLine label="Stones"     value={caseSummary.stoneCarat ? <Weight ug={caseSummary.stoneCarat} unit="ct" />   : '—'} />
                  <CaseLine
                    label="Artificial"
                    value={caseSummary.artificialPcs
                      ? <><Num value={caseSummary.artificialPcs} /><span style={{ marginLeft: 4, color: 'var(--text-mute)', fontSize: 'var(--t-sm)' }}>pcs</span></>
                      : '—'}
                  />
                </div>
              )}
          </Sheet>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s4)' }}>
          <Sheet title="Waiting on you">
            {(openApprovals.loading || allOrders.loading || karigarBalances.loading) ? <Progress /> : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s2)' }}>
                <WaitingLine count={openApprovals.data?.length ?? 0} label="approval slip open" plural="approval slips open" />
                <WaitingLine count={activeOrders}                      label="order in progress" plural="orders in progress" />
                <WaitingLine count={karigarsWithMetal}                 label="karigar holds metal" plural="karigars hold metal" />
                {(openApprovals.data?.length ?? 0) === 0 && activeOrders === 0 && karigarsWithMetal === 0 && (
                  <div style={{
                    display: 'flex', alignItems: 'center', gap: 'var(--s3)',
                    padding: 'var(--s2) 0',
                  }}>
                    <BalancedMark size={48} />
                    <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>
                      The ledger is clear.
                    </div>
                  </div>
                )}
              </div>
            )}
          </Sheet>

          <Sheet title="Yesterday">
            {salesYesterday.loading ? <Progress />
              : yesterdayCount === 0 ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s3)' }}>
                  <SilentCounterMark size={48} />
                  <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>No bills recorded yesterday.</div>
                </div>
              )
              : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s2)' }}>
                  <CaseLine label="Bills weighed" value={<Num value={yesterdayCount} />} />
                  <CaseLine label="Total counter" value={<Rupee paise={yesterdayTotal} />} />
                </div>
                /* yesterdayTotal is already count-up smoothed via useAnimatedNumber */
              )}
          </Sheet>
          </div>
        </section>
      </div>
    </div>
  );
}

/* -------------------------- small bits -------------------------- */

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <div style={{
      fontFamily: 'var(--font-display)', fontStyle: 'italic',
      fontSize: 'var(--t-sm)', letterSpacing: '0.02em', color: 'var(--text-mute)',
    }}>
      — {children}
    </div>
  );
}

function RateBig({ label, rate, loading }: { label: string; rate: MetalRate | undefined; loading: boolean }) {
  return (
    <div style={{
      padding: 'var(--s4)',
      borderRadius: 'var(--radius-lg, 14px)',
      background: 'var(--surface)',
      border: '1px solid var(--border)',
      boxShadow: 'var(--shadow-card)',
    }}>
      <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>{label}</div>
      {loading ? (
        <div style={{ marginTop: 'var(--s2)' }}><Progress /></div>
      ) : (
        <div style={{
          marginTop: 6, fontFamily: 'var(--font-mono)', fontSize: 30,
          color: 'var(--text)', fontVariantNumeric: 'tabular-nums', lineHeight: 1,
        }}>
          {rate
            ? <><Rupee exact paise={rate.ratePaisePerG} /><span style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}> /g</span></>
            : <span style={{ color: 'var(--text-faint)' }}>—</span>}
        </div>
      )}
      {rate && (
        <div style={{ marginTop: 'var(--s2)', fontSize: 'var(--t-xs)', color: 'var(--text-faint)' }}>
          set {relTime(rate.updatedAt)} · {rate.updatedBy}
        </div>
      )}
    </div>
  );
}

function CaseLine({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
      <span style={{ color: 'var(--text-mute)', fontSize: 'var(--t-sm)' }}>{label}</span>
      <span>{value}</span>
    </div>
  );
}

function WaitingLine({ count, label, plural }: { count: number; label: string; plural: string }) {
  if (count === 0) return null;
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: 'var(--s2)' }}>
      <Pill tone="accent"><Num value={count} /></Pill>
      <span style={{ fontSize: 'var(--t-sm)' }}>{count === 1 ? label : plural}</span>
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

/* ---------------------------- helpers --------------------------- */

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return 'good morning';
  if (h < 17) return 'good afternoon';
  return 'good evening';
}
function formatToday(): string {
  return new Date().toLocaleDateString('en-IN', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
}
function yesterdayBounds(): { from: number; to: number } {
  const now = new Date();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 0, 0, 0);
  const from = Math.floor(yesterday.getTime() / 1000);
  const to = Math.floor(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0).getTime() / 1000) - 1;
  return { from, to };
}
function relTime(ts: number): string {
  const s = Math.floor(Date.now() / 1000) - ts;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
type CaseSummary = { gold: number; silver: number; stoneCarat: number; artificialPcs: number };
function summarizeCase(items: Item[]): CaseSummary {
  const acc: CaseSummary = { gold: 0, silver: 0, stoneCarat: 0, artificialPcs: 0 };
  for (const it of items) {
    if (it.category === 'gold')            acc.gold         += it.onHandWtUg;
    else if (it.category === 'silver')     acc.silver       += it.onHandWtUg;
    else if (it.category === 'stone')      acc.stoneCarat   += it.onHandWtUg;
    else if (it.category === 'artificial') acc.artificialPcs += it.onHandQty;
  }
  return acc;
}
