import { useEffect, useState } from 'react';
import { STOCK_OPEN_KEY, type StockMode } from './useScanner';
import { RegisterView } from './RegisterView';
import { ReceiveArea } from './ReceiveBills';
import { TagFlow } from './TagFlow';
import { CountFlow } from './CountFlow';
import { StockGuide } from './StockGuide';
import { OldMetalView } from './OldMetalView';
import { DamagedView } from './DamagedView';
import { nav as playNav } from '@/lib/sound';
import './stock.css';

export function StockWorkspace() {
  // another screen can ask Stock to open on a mode once (Parties → New bill opens Receive for that supplier)
  // The initialiser only reads: in development React runs it twice, and a read that also cleared the
  // request left the second run with nothing, so Stock opened on the register instead of Receive.
  const [asked] = useState<{ mode?: StockMode; partyId?: number }>(() => {
    try { return JSON.parse(sessionStorage.getItem(STOCK_OPEN_KEY) ?? '{}'); } catch { return {}; }
  });
  useEffect(() => { sessionStorage.removeItem(STOCK_OPEN_KEY); }, []);
  const [mode, setMode] = useState<StockMode>(asked.mode === 'receive' ? 'receive' : 'register');
  // Same faint click as the sidebar nav when switching verb tabs.
  const switchMode = (m: StockMode) => { if (m !== mode) playNav(); setMode(m); };

  if (mode === 'register') {
    return <RegisterView onMode={switchMode} />;
  }

  return (
    <div className="jz" style={{ padding: 'var(--container-pad)', display: 'flex', flexDirection: 'column' }}>
      <button className="jz-back" onClick={() => switchMode('register')}>← Register</button>
      {mode === 'receive' ? <ReceiveArea onDone={() => switchMode('register')} {...(typeof asked.partyId === 'number' ? { partyId: asked.partyId } : {})} />
        : mode === 'tag' ? <TagFlow onDone={() => switchMode('register')} />
        : mode === 'count' ? <CountFlow onDone={() => switchMode('register')} />
        : mode === 'old' ? <OldMetalView />
        : mode === 'damaged' ? <DamagedView />
        : <StockGuide onMode={switchMode} />}
    </div>
  );
}
