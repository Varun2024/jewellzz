/* BootScreen — the first few seconds between opening the app and either the
 * login card appearing or the Shell mounting. Parchment surface, centred
 * brand lockup, mono phrase, gold progress hairline — same visual family as
 * LoginScreen so the transition is a crossfade, not a mood switch.
 */

import { Wordmark } from '@/components/Logo';
import { HallmarkDial } from '@/components/BrandGraphics';
import { Progress } from '@/components/ui';
import { loading as pickPhrase } from '@/lib/phrases';
import { useMemo } from 'react';

export function BootScreen() {
  const phrase = useMemo(() => pickPhrase('bootup'), []);
  return (
    <div
      className="ds-v2"
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100vh',
        background: 'var(--bg)',
        backgroundImage:
          'radial-gradient(ellipse at 50% 40%, var(--paper-50) 0%, var(--bg) 70%)',
      }}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 'var(--s4)',
          width: 320,
          animation: 'ds-screen-enter 320ms var(--ease-out, cubic-bezier(0.20, 0, 0, 1))',
        }}
      >
        {/* brand lockup — the hallmark dial hero + wordmark + the gold rule */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 'var(--s3)' }}>
          <div style={{ color: 'var(--ink-400)' }}>
            <HallmarkDial size={140} />
          </div>
          <Wordmark size={28} />
          <div
            aria-hidden
            style={{
              width: 40,
              height: 1,
              background: 'var(--accent)',
              opacity: 0.9,
            }}
          />
        </div>

        <div
          style={{
            fontFamily: 'var(--font-mono)',
            fontSize: 'var(--t-sm)',
            color: 'var(--text-mute)',
            textTransform: 'uppercase',
            letterSpacing: '0.14em',
          }}
        >
          {phrase}
        </div>

        <div style={{ width: '100%' }}>
          <Progress />
        </div>
      </div>
    </div>
  );
}
