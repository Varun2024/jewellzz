import { useState } from 'react';
import type { StockMode } from './useScanner';
import { RegisterView } from './RegisterView';
import { ReceiveArea } from './ReceiveBills';
import { TagFlow } from './TagFlow';
import { CountFlow } from './CountFlow';
import { PartiesLedger } from './PartiesLedger';
import { OldMetalView } from './OldMetalView';
import { DamagedView } from './DamagedView';
import { nav as playNav } from '@/lib/sound';
import './stock.css';

export function StockWorkspace() {
  const [mode, setMode] = useState<StockMode>('register');
  // Same faint click as the sidebar nav when switching verb tabs.
  const switchMode = (m: StockMode) => { if (m !== mode) playNav(); setMode(m); };

  if (mode === 'register') {
    return <RegisterView onMode={switchMode} />;
  }

  return (
    <div className="jz" style={{ padding: 'var(--container-pad)', display: 'flex', flexDirection: 'column' }}>
      <button className="jz-back" onClick={() => switchMode('register')}>← Register</button>
      {mode === 'receive' ? <ReceiveArea onDone={() => switchMode('register')} />
        : mode === 'tag' ? <TagFlow onDone={() => switchMode('register')} />
        : mode === 'count' ? <CountFlow onDone={() => switchMode('register')} />
        : mode === 'old' ? <OldMetalView />
        : mode === 'damaged' ? <DamagedView />
        : <PartiesLedger onNewBill={() => switchMode('receive')} />}
    </div>
  );
}
