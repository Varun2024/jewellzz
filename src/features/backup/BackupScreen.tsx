/* Backup — one-button "seal the day". Ported to v2 primitives. */

import { useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useMutation } from '@/lib/useAsync';
import { Button, toast } from '@/components/ui';
import { AssaySweep } from '@/components/BrandGraphics';
import { stamp as playStamp } from '@/lib/sound';

export function BackupScreen() {
  const mut = useMutation<void, { path: string; bytes: number }>(() => invoke(CH.backupNow));
  const [sealedAt, setSealedAt] = useState<string | null>(null);

  async function run() {
    try {
      const r = await mut.run();
      playStamp();
      setSealedAt(new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }));
      toast.success('Ledger sealed', { body: `${(r.bytes / 1024).toFixed(1)} KiB · ${r.path}`, duration: 6000 });
    } catch { /* surfaced */ }
  }

  return (
    <div
      className="ds-v2 mood-book"
      style={{
        padding: 'var(--container-pad)', height: '100%', boxSizing: 'border-box',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}
    >
      <div style={{
        maxWidth: 440, textAlign: 'center',
        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 'var(--s4)',
      }}>
        {/* the seal */}
        <div style={{ color: 'var(--ink-400)' }}>
          <AssaySweep size={136} />
        </div>

        <div>
          <h1 style={{
            margin: 0,
            fontFamily: 'var(--font-display)', fontStyle: 'italic', fontWeight: 500,
            fontSize: 32, letterSpacing: '-0.01em', color: 'var(--text)',
          }}>
            Seal the day
          </h1>
          <p style={{ margin: 'var(--s3) 0 0', fontSize: 'var(--t-sm)', color: 'var(--text-mute)', lineHeight: 1.6 }}>
            A sealed copy of the whole ledger is written and kept safe. The books also
            seal themselves every night at 02:00 and when you close the counter.
          </p>
        </div>

        <Button
          variant="primary"
          kbd="F10"
          onClick={run}
          disabled={mut.loading}
          style={{ height: 44, padding: '0 28px', fontSize: 'var(--t-md)' }}
        >
          {mut.loading ? 'Sealing…' : 'Seal the day'}
        </Button>

        {sealedAt && !mut.loading && !mut.error && (
          <div style={{
            fontSize: 'var(--t-sm)', color: 'var(--pos)',
            display: 'inline-flex', alignItems: 'center', gap: 6,
          }}>
            <span aria-hidden>●</span> sealed at {sealedAt}
          </div>
        )}

        <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-faint)', lineHeight: 1.6 }}>
          kept in <span style={{ fontFamily: 'var(--font-mono)' }}>%APPDATA%/jewelzz/backups</span>
          {' '}· the last 14 are retained
        </div>

        {mut.error && (
          <div className="alert" style={{ textAlign: 'left' }}>
            <span style={{ whiteSpace: 'pre-wrap' }}>{mut.error}</span>
            <button className="alert__dismiss" onClick={mut.clearError} aria-label="dismiss">×</button>
          </div>
        )}
      </div>
    </div>
  );
}
