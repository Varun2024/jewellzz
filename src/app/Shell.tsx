/* Shell — the app frame. Ported to v2 primitives.
 *
 * Layout: sidebar + main (header, optional first-launch hint, screen area,
 * status bar). Keyboard: shortcuts route to NAV keys; `/` focuses the Bell.
 * Rate ticker + idle-gem + Bell overlay all preserved.
 */

import { useEffect, useRef, useState } from 'react';
import {
  HomeIcon,
  SaleIcon, StockIcon, CatalogIcon, LedgersIcon, PartiesIcon, ReportsIcon, JobsIcon, KarigarIcon,
  SettingsIcon, BackupIcon, DevIcon,
} from '@/components/icons/nav';
import { CH, invoke } from '@/lib/ipc';
import type { MetalRate } from '@shared/ipc';
import { PartiesLedger } from '@/features/stock/PartiesLedger';
import { STOCK_OPEN_KEY, SALE_OPEN_KEY } from '@/features/stock/useScanner';
import '@/features/stock/stock.css';
import { ItemsScreen } from '@/features/items/ItemsScreen';
import { StockWorkspace } from '@/features/stock/StockWorkspace';
import { SaleScreen } from '@/features/sale/SaleScreen';
import { PurchaseScreen } from '@/features/purchase/PurchaseScreen';
import { LedgersScreen } from '@/features/ledgers/LedgersScreen';
import { KarigarScreen } from '@/features/karigar/KarigarScreen';
import { ReportsScreen } from '@/features/reports/ReportsScreen';
import { BackupScreen } from '@/features/backup/BackupScreen';
import { DevScreen } from '@/features/dev/DevScreen';
import { SearchBar } from '@/features/search/SearchBar';
import { SettingsScreen } from '@/features/settings/SettingsScreen';
import { JobsScreen } from '@/features/jobs/JobsScreen';
import { RefiningScreen } from '@/features/refining/RefiningScreen';
import { CatalogScreen } from '@/features/catalog/CatalogScreen';
import { HomeScreen } from '@/features/home/HomeScreen';
import { AuditScreen } from '@/features/audit/AuditScreen';
import { InvoiceDesigner } from '@/features/invoice/InvoiceDesigner';
import { Bell } from '@/features/bell/Bell';
import { ShortcutSheet } from '@/features/shortcuts/ShortcutSheet';
import { LogoMark } from '@/components/Logo';
import { Kbd, Rupee } from '@/components/ui';
import { nav as playNav } from '@/lib/sound';
import { setPurityTable } from '@shared/purity';

type NavEntry = {
  key: string;
  label: string;
  shortcut: string;
  icon: (typeof HomeIcon);
  ownerOnly?: boolean;
  /** 'foot' entries (settings and upkeep) sit pinned at the bottom of the sidebar. */
  foot?: boolean;
};

const NAV = [
  { key: 'home',     label: 'Today',       shortcut: '',    icon: HomeIcon, ownerOnly: true },
  { key: 'sale',     label: 'Sale',        shortcut: 'F2',  icon: SaleIcon },
  { key: 'stock',    label: 'Stock',       shortcut: 'F4',  icon: StockIcon },
  { key: 'catalog',  label: 'Catalogue',   shortcut: '',    icon: CatalogIcon },
  { key: 'parties',  label: 'Parties',     shortcut: '',    icon: PartiesIcon },
  { key: 'jobs',     label: 'Jobs',        shortcut: '',    icon: JobsIcon },
  { key: 'karigar',  label: 'Workshop',    shortcut: 'F8',  icon: KarigarIcon },
  { key: 'ledgers',  label: 'Ledgers',     shortcut: 'F5',  icon: LedgersIcon, ownerOnly: true },
  { key: 'audit',    label: 'Audit trail', shortcut: '',    icon: LedgersIcon, ownerOnly: true },
  { key: 'invoice',  label: 'Invoice design', shortcut: '', icon: ReportsIcon, ownerOnly: true, foot: true },
  { key: 'settings', label: 'Settings',    shortcut: '',    icon: SettingsIcon, ownerOnly: true, foot: true },
  { key: 'backup',   label: 'Backup',      shortcut: 'F10', icon: BackupIcon, ownerOnly: true, foot: true },
  { key: 'dev',      label: 'Dev',         shortcut: 'F11', icon: DevIcon, ownerOnly: true, foot: true },
] satisfies readonly NavEntry[];

type NavKey = (typeof NAV)[number]['key'];

interface CurrentUser { id: number; name: string; role: 'owner' | 'counter' }

export function Shell({
  status, me, onLogout, initialActive = 'sale',
}: {
  status: string;
  me: CurrentUser;
  onLogout: () => void;
  initialActive?: NavKey;
}) {
  const [active, setActive] = useState<NavKey>(initialActive);
  const [purityReady, setPurityReady] = useState(false);
  // sidebar folds down to icons to give the screen more room; remembered between sessions
  const [navCollapsed, setNavCollapsed] = useState(() => localStorage.getItem('jewelzz.nav.collapsed') === '1');
  function toggleNav() {
    setNavCollapsed((c) => {
      try { localStorage.setItem('jewelzz.nav.collapsed', c ? '0' : '1'); } catch { /* ignore */ }
      return !c;
    });
  }
  useEffect(() => {
    // a failed load keeps the built-in table rather than blocking the app
    invoke(CH.purityGet).then(setPurityTable).catch(() => undefined).finally(() => setPurityReady(true));
  }, []);
  // Nav changes play a faint click (the same feedback layer as the login
  // keypad). A ref keeps `go` correct inside long-lived listeners without a
  // stale closure, and silences the cue when the target is already active.
  const activeRef = useRef<NavKey>(initialActive);
  const go = (key: NavKey) => {
    if (key !== activeRef.current) playNav();
    activeRef.current = key;
    setActive(key);
  };
  const visibleNav = NAV.filter((n) => !n.ownerOnly || me.role === 'owner');
  const [hintOpen, setHintOpen] = useState(() => localStorage.getItem('jewelzz.hint.dismissed') !== '1');
  const [rates, setRates] = useState<Record<string, number>>({});
  const prevRatesRef = useRef<Record<string, number>>({});
  const [rateDelta, setRateDelta] = useState<Record<string, 'up' | 'down'>>({});

  // Rate ticker — poll every 30s; flash the cell when a rate changes.
  useEffect(() => {
    let alive = true;
    async function load() {
      try {
        const r = await invoke<MetalRate[]>(CH.ratesList);
        if (!alive) return;
        const m: Record<string, number> = {};
        for (const x of r) m[`${x.category}|${x.stamp}`] = x.ratePaisePerG;
        const prev = prevRatesRef.current;
        if (Object.keys(prev).length > 0) {
          const delta: Record<string, 'up' | 'down'> = {};
          for (const k of Object.keys(m)) {
            if (prev[k] !== undefined && prev[k] !== m[k]) {
              delta[k] = m[k] > prev[k] ? 'up' : 'down';
            }
          }
          if (Object.keys(delta).length) {
            setRateDelta(delta);
            setTimeout(() => setRateDelta({}), 1000);
          }
        }
        prevRatesRef.current = m;
        setRates(m);
      } catch { /* status bar can stay dashed */ }
    }
    load();
    const t = setInterval(load, 30_000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  // Idle detection → gem pulse.
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const reset = () => {
      setIdle(false);
      clearTimeout(t);
      t = setTimeout(() => setIdle(true), 60_000);
    };
    reset();
    const events = ['keydown', 'mousemove', 'mousedown', 'wheel', 'touchstart'] as const;
    events.forEach((ev) => window.addEventListener(ev, reset, { passive: true }));
    return () => {
      clearTimeout(t);
      events.forEach((ev) => window.removeEventListener(ev, reset));
    };
  }, []);

  // Live clock — ticks every 15s so the header stays present without burning
  // renders. 15s is enough to look alive; a per-second clock would be noise.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);
  const today = now.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  const time  = now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

  function dismissHint() {
    setHintOpen(false);
    try { localStorage.setItem('jewelzz.hint.dismissed', '1'); } catch { /* ignore */ }
  }

  // Keyboard router — F2…F12 jump between screens; `/` focuses the search bar.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const m = NAV.find((n) => n.shortcut === e.key && (!n.ownerOnly || me.role === 'owner'));
      if (m) { e.preventDefault(); go(m.key); }
      if (e.key === '/' && document.activeElement?.tagName !== 'INPUT') {
        e.preventDefault();
        document.querySelector<HTMLInputElement>('input[placeholder^="search"]')?.focus();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [me.role]);

  const activeItem = NAV.find((n) => n.key === active);

  return (
    <div className="ds-v2" style={{ display: 'flex', height: '100%', background: 'var(--bg)' }}>
      <Bell
        onJumpItems={() => go('items')}
        onJumpParties={() => go('parties')}
        onJumpTo={(a) => go(a as NavKey)}
      />
      <ShortcutSheet />

      {/* ---------- sidebar ---------- */}
      {/* a click on the logo, or on any empty part of the sidebar, folds it to icons and back */}
      <aside className={`app-side${navCollapsed ? ' is-collapsed' : ''}`}
        onClick={(e) => { if (!(e.target as Element).closest('.app-nav-item')) toggleNav(); }}>
        <button className="app-brand" aria-expanded={!navCollapsed}
          aria-label={navCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={navCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
          <div className="app-brand__crest"><LogoMark size={26} idle={idle} boot /></div>
          <div style={{ minWidth: 0 }}>
            <div className="wm">jewelzz</div>
            <div className="sub">Demo Jewellers</div>
          </div>
        </button>

        {[false, true].map((foot) => (
          <nav key={String(foot)} className={`app-nav${foot ? ' app-nav--foot' : ''}`} aria-label={foot ? 'Settings and upkeep' : 'Main'}>
            {visibleNav.filter((n) => !!(n as NavEntry).foot === foot).map((n) => {
              const Icon = n.icon;
              const isActive = active === n.key;
              return (
                <button
                  key={n.key}
                  className={`app-nav-item${isActive ? ' on' : ''}`}
                  onClick={() => go(n.key)}
                  aria-current={isActive ? 'page' : undefined}
                  title={navCollapsed ? `${n.label}${n.shortcut ? ` (${n.shortcut})` : ''}` : undefined}
                  aria-label={n.label}
                >
                  <span className="ic"><Icon size={17} active={isActive} /></span>
                  <span className="lbl">{n.label}</span>
                  {n.shortcut && <span className="kb">{n.shortcut}</span>}
                </button>
              );
            })}
          </nav>
        ))}

        <div className="app-side-foot">
          <div className="estd">Est. 2026</div>
          <div className="ver">v0.1.3 · offline</div>
        </div>
      </aside>

      {/* ---------- main pane ---------- */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        {/* Header */}
        <header className="app-head">
          <span className="app-head__title">{activeItem?.label}</span>
          <span className="app-head__clock">
            <span className="d">{today.toUpperCase()}</span>
            <span className="t">{time}</span>
          </span>
          <div style={{ marginLeft: 'auto' }}>
            <SearchBar
              onPick={(hit) => {
                if (hit.kind === 'item')  go('items');
                if (hit.kind === 'party') go('parties');
              }}
            />
          </div>
        </header>

        {/* First-launch hint bar — low-key, gold-tinted stripe */}
        {hintOpen && (
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--s3)',
            padding: 'var(--s2) var(--container-pad)',
            borderBottom: '1px solid var(--border)',
            background: 'color-mix(in oklab, var(--gold-500) 8%, var(--surface))',
            fontSize: 'var(--t-sm)',
            color: 'var(--text-mute)',
          }}>
            <span style={{ color: 'var(--accent-press)', fontWeight: 500 }}>Quick keys</span>
            <HintKey keys={['Ctrl', 'Space']} label="ring the Bell" />
            <HintKey keys={['F2']} label="new sale" />
            <HintKey keys={['F9']} label="weigh &amp; print" />
            <HintKey keys={['/']} label="search" />
            {me.role === 'owner' && <HintKey keys={['F10']} label="seal the day" />}
            <HintKey keys={['?']} label="all shortcuts" />
            <button
              onClick={dismissHint}
              aria-label="dismiss"
              style={{
                marginLeft: 'auto',
                background: 'none', border: 'none', cursor: 'pointer',
                color: 'var(--text-mute)', fontSize: 16, lineHeight: 1,
                padding: 4,
              }}
            >×</button>
          </div>
        )}

        {/* Screen area — keyed wrapper triggers the screen-enter animation on every nav change */}
        <main style={{ flex: 1, overflow: 'auto', minHeight: 0 }}>
          <div key={active} className="ds-v2 screen-enter" style={{ height: '100%' }}>
            {/* screens wait for the shop's stamp/purity table, so no dropdown or fine weight is built on defaults */}
            {purityReady && <Screen area={active} me={me} onOpenCounter={() => go('sale')} go={go} />}
          </div>
        </main>

        {/* Status bar */}
        <footer className="app-status">
          <span className="seg">
            <span className={`dot${status.startsWith('ok') ? '' : ' off'}`} aria-hidden />
            counter {status.startsWith('ok') ? 'open' : status}
          </span>
          <span className="sep" aria-hidden />
          <RateCell label="Au22k" value={rates['gold|22k']}   delta={rateDelta['gold|22k']} />
          <RateCell label="Ag925" value={rates['silver|925']} delta={rateDelta['silver|925']} />

          <span className="spacer" />
          <span className="user">
            <span className="nm">{me.name}</span>
            <span className="role">· {me.role}</span>
          </span>
          <button className="logout" onClick={onLogout} title="close the counter">
            close counter
          </button>
        </footer>
      </div>
    </div>
  );
}

/* -------- status-bar bits -------- */

function RateCell({ label, value, delta }: {
  label: string;
  value: number | undefined;
  delta: 'up' | 'down' | undefined;
}) {
  const arrow = delta === 'up' ? '▲' : delta === 'down' ? '▼' : '';
  const arrowColor = delta === 'up' ? 'var(--pos)' : 'var(--neg)';
  // The chip gets a brief gold-wash flash whenever a delta ticks in — a quiet
  // "something changed" signal in the periphery.
  return (
    <span key={value ?? 'empty'} className={`rate${delta ? ' rate-cell-flash' : ''}`}>
      <span className="k">{label}</span>
      {value ? (
        <span className="v">
          {arrow && <span className="arrow" style={{ color: arrowColor }}>{arrow} </span>}
          <Rupee exact paise={value} />/g
        </span>
      ) : <span className="v" style={{ color: 'var(--text-faint)' }}>—</span>}
    </span>
  );
}

function HintKey({ keys, label }: { keys: string[]; label: string }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      {keys.map((k, i) => (
        <span key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
          <Kbd>{k}</Kbd>
          {i < keys.length - 1 && <span style={{ color: 'var(--text-faint)' }}>+</span>}
        </span>
      ))}
      <span dangerouslySetInnerHTML={{ __html: label }} />
    </span>
  );
}

function Screen({ area, me, onOpenCounter, go }: {
  area: NavKey; me: CurrentUser; onOpenCounter: () => void; go: (key: NavKey) => void;
}) {
  switch (area) {
    case 'home':     return <HomeScreen me={me} onOpenCounter={onOpenCounter} />;
    case 'sale':     return <SaleScreen />;
    case 'purchase': return <PurchaseScreen />;
    case 'stock':    return <StockWorkspace />;
    case 'ledgers':  return <LedgersScreen />;
    case 'parties':  return (
      <div className="jz" style={{ padding: 'var(--container-pad)' }}>
        {/* a supplier's bill is entered in Stock → Receive, a customer's on the Sale screen: hand the party over and go there */}
        <PartiesLedger
          onNewBill={(partyId) => { sessionStorage.setItem(STOCK_OPEN_KEY, JSON.stringify({ mode: 'receive', partyId })); go('stock'); }}
          onNewSale={(partyId) => { sessionStorage.setItem(SALE_OPEN_KEY, String(partyId)); go('sale'); }} />
      </div>
    );
    case 'items':    return <ItemsScreen />;
    case 'catalog':  return <CatalogScreen />;
    case 'audit':    return <AuditScreen />;
    case 'invoice':  return <InvoiceDesigner />;
    case 'karigar':  return <KarigarScreen />;
    case 'refining': return <RefiningScreen />;
    case 'jobs':     return <JobsScreen />;
    case 'reports':  return <ReportsScreen />;
    case 'settings': return <SettingsScreen />;
    case 'backup':   return <BackupScreen />;
    case 'dev':      return <DevScreen />;
    default:         return null;
  }
}
