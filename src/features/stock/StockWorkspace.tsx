import { useState } from 'react';
import type { ReactNode } from 'react';
import type { StockMode } from './useScanner';
import { RegisterView } from './RegisterView';
import { ReceiveFlow } from './ReceiveFlow';
import { TagFlow } from './TagFlow';
import { CountFlow } from './CountFlow';

const MODE_TITLE: Record<Exclude<StockMode, 'register'>, string> = {
  receive: 'Receive',
  tag: 'Tag',
  count: 'Count',
  parties: 'Parties',
};

// STUB mount points — C2–C5 replace each mode placeholder.
function Stub({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div style={{ padding: 'var(--container-pad)' }}>
      <h2 style={{ fontSize: 'var(--t-lg)', fontWeight: 600, margin: 0 }}>{title}</h2>
      <p style={{ color: 'var(--text-mute)' }}>Placeholder — not built yet.</p>
      {children}
    </div>
  );
}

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
        : <Stub title={MODE_TITLE[mode]} />}
    </div>
  );
}
