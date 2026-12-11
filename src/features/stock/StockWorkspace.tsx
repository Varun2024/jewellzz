import { useState } from 'react';
import type { StockMode } from './useScanner';
import { RegisterView } from './RegisterView';
import { ReceiveFlow } from './ReceiveFlow';
import { TagFlow } from './TagFlow';
import { CountFlow } from './CountFlow';
import { PartiesLedger } from './PartiesLedger';
import './stock.css';

export function StockWorkspace() {
  const [mode, setMode] = useState<StockMode>('register');

  if (mode === 'register') {
    return <RegisterView onMode={setMode} />;
  }

  return (
    <div className="jz" style={{ padding: 'var(--container-pad)', display: 'flex', flexDirection: 'column' }}>
      <button className="jz-back" onClick={() => setMode('register')}>← Register</button>
      {mode === 'receive' ? <ReceiveFlow onDone={() => setMode('register')} />
        : mode === 'tag' ? <TagFlow onDone={() => setMode('register')} />
        : mode === 'count' ? <CountFlow onDone={() => setMode('register')} />
        : <PartiesLedger onNewBill={() => setMode('receive')} />}
    </div>
  );
}
