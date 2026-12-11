import { useState } from 'react';
import type { StockMode } from './useScanner';
import { RegisterView } from './RegisterView';
import { ReceiveFlow } from './ReceiveFlow';
import { TagFlow } from './TagFlow';
import { CountFlow } from './CountFlow';
import { PartiesLedger } from './PartiesLedger';

const MODE_TITLE: Record<Exclude<StockMode, 'register'>, string> = {
  receive: 'Receive',
  tag: 'Tag',
  count: 'Count',
  parties: 'Parties',
};

export function StockWorkspace() {
  const [mode, setMode] = useState<StockMode>('register');

  if (mode === 'register') {
    return (
      <div>
        <div style={{ display: 'flex', gap: 'var(--s2)', padding: 'var(--s3) var(--container-pad) 0' }}>
          {(Object.keys(MODE_TITLE) as Array<keyof typeof MODE_TITLE>).map((m) => (
            <button key={m} className="btn" onClick={() => setMode(m)}>{MODE_TITLE[m]}</button>
          ))}
        </div>
        <RegisterView />
      </div>
    );
  }

  return (
    <div style={{ height: '100%', background: 'var(--bg)' }}>
      <div style={{ padding: 'var(--s3) var(--container-pad)', borderBottom: '1px solid var(--border)' }}>
        <button className="btn" onClick={() => setMode('register')}>← Back to Register</button>
      </div>
      {mode === 'receive' ? <ReceiveFlow onDone={() => setMode('register')} />
        : mode === 'tag' ? <TagFlow onDone={() => setMode('register')} />
        : mode === 'count' ? <CountFlow onDone={() => setMode('register')} />
        : <PartiesLedger onNewBill={() => setMode('receive')} />}
    </div>
  );
}
