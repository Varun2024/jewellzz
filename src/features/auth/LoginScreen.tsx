/* Login — elevated split "vault" screen.
 *
 * Left: a burnished forest-ink showcase panel (brand, the HallmarkDial hero,
 *   a cursor-following spotlight, a slow gold shimmer).
 * Right: parchment sign-in — hover-lift user cards, a segmented PIN display,
 *   and a tactile numeric keypad. Physical keyboard still drives everything.
 *
 * The auth flow (list users → pick → PIN → login) is unchanged; only the
 * presentation and the keypad affordance are new.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation } from '@/lib/useAsync';
import { LogoMark } from '@/components/Logo';
import { HallmarkDial } from '@/components/BrandGraphics';
import { tick, stamp } from '@/lib/sound';
import { UserCircle, CaretRight, ArrowLeft, Backspace, Check } from '@phosphor-icons/react';
import { Progress } from '@/components/ui';
import './login.css';

type UserRow = { id: number; name: string; role: 'owner' | 'counter' };
type CurrentUser = { id: number; name: string; role: 'owner' | 'counter' };

const MIN_PIN = 4;
const MAX_PIN = 8;

const QUOTES = [
  'Weighed true, noted once.',
  'Every gram accounted, every bill sealed.',
  'The ledger keeps what memory forgets.',
] as const;

function greeting(h: number): string {
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  if (h < 21) return 'Good evening';
  return 'Working late';
}

export function LoginScreen({ onLoggedIn }: { onLoggedIn: (u: CurrentUser) => void }) {
  const users = useAsync<UserRow[]>(() => invoke(CH.authListUsers));
  const [pickedId, setPickedId] = useState<number | null>(null);
  const [pin, setPin] = useState('');
  const login = useMutation<{ userId: number; pin: string }, CurrentUser>(
    (p) => invoke(CH.authLogin, p),
  );

  const artRef = useRef<HTMLDivElement>(null);
  const quote = useMemo(() => QUOTES[Math.floor(Math.random() * QUOTES.length)], []);
  const hello = useMemo(() => greeting(new Date().getHours()), []);
  const picked = (users.data ?? []).find((u) => u.id === pickedId) ?? null;

  const back = useCallback(() => { setPickedId(null); setPin(''); login.clearError(); }, [login]);

  const submit = useCallback(async () => {
    if (!pickedId || pin.length < MIN_PIN || login.loading) return;
    try {
      const u = await login.run({ userId: pickedId, pin });
      stamp();
      onLoggedIn(u);
    } catch { /* surfaced via login.error */ }
  }, [pickedId, pin, login, onLoggedIn]);

  const pressDigit = useCallback((d: string) => {
    setPin((p) => (p.length >= MAX_PIN ? p : p + d));
    tick();
  }, []);
  const pressBack = useCallback(() => setPin((p) => p.slice(0, -1)), []);

  // Physical keyboard drives the PIN step too — digits, backspace, enter, escape.
  useEffect(() => {
    if (!pickedId) return;
    function onKey(e: KeyboardEvent) {
      if (e.key >= '0' && e.key <= '9') { e.preventDefault(); pressDigit(e.key); }
      else if (e.key === 'Backspace') { e.preventDefault(); pressBack(); }
      else if (e.key === 'Enter') { e.preventDefault(); void submit(); }
      else if (e.key === 'Escape') { e.preventDefault(); back(); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pickedId, pressDigit, pressBack, submit, back]);

  function onArtMove(e: React.MouseEvent<HTMLDivElement>) {
    const el = artRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${((e.clientX - r.left) / r.width) * 100}%`);
    el.style.setProperty('--my', `${((e.clientY - r.top) / r.height) * 100}%`);
  }

  const boxCount = Math.min(MAX_PIN, Math.max(MIN_PIN, pin.length + 1));
  const canSubmit = pin.length >= MIN_PIN && !login.loading;

  return (
    <div className="ds-v2 lg-root">
      {/* ───────── Showcase panel ───────── */}
      <div className="lg-art" ref={artRef} onMouseMove={onArtMove}>
        <div className="lg-spot" aria-hidden />
        <div className="lg-grain" aria-hidden />

        <div className="lg-brand">
          <div className="lg-lockup">
            <LogoMark size={40} variant="reverse" boot />
            <span className="lg-wordmark">jewelzz</span>
          </div>
          <div className="lg-rule" aria-hidden />
          <div className="lg-kicker">Demo Jewellers</div>
        </div>

        <HallmarkDial size={260} className="lg-hero" />

        <div className="lg-tagline">
          <div className="lg-quote">{quote}</div>
          <div className="lg-stamp">Est. 2026 · Offline ledger</div>
        </div>
      </div>

      {/* ───────── Sign-in panel ───────── */}
      <div className="lg-form">
        <div className="lg-card">
          {users.loading && <Progress />}
          {users.error && (
            <div className="lg-alert">
              <span>{users.error}</span>
              <button onClick={() => users.reload()} aria-label="retry">↻</button>
            </div>
          )}

          {!pickedId ? (
            <>
              <div className="lg-greet">
                <h1>{hello}</h1>
                <p>Pick your name to open the counter.</p>
              </div>
              <div>
                <div className="lg-section">Counter staff</div>
                <div className="lg-users">
                  {(users.data ?? []).map((u) => (
                    <button
                      key={u.id}
                      className={`lg-user${u.role === 'owner' ? ' owner' : ''}`}
                      onClick={() => { setPickedId(u.id); tick(); }}
                    >
                      <span className="av">
                        <UserCircle size={24} weight={u.role === 'owner' ? 'fill' : 'regular'} />
                      </span>
                      <span className="nm">{u.name}</span>
                      <span className="pill" style={{ textTransform: 'capitalize' }}>{u.role}</span>
                      <CaretRight className="chev" size={18} />
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <div className="lg-pin">
              <button className="lg-back" onClick={back}><ArrowLeft size={15} /> All staff</button>

              <div className="lg-who">
                <UserCircle size={34} weight={picked?.role === 'owner' ? 'fill' : 'regular'} color="var(--accent-press)" />
                <span className="nm">{picked?.name}</span>
                <span className="pill" style={{ textTransform: 'capitalize' }}>{picked?.role}</span>
              </div>

              <div className="lg-dots" role="img" aria-label={`${pin.length} of up to ${MAX_PIN} digits entered`}>
                {Array.from({ length: boxCount }).map((_, i) => (
                  <span key={i} className={`lg-box${i < pin.length ? ' on' : ''}`}>
                    {i < pin.length && <span className="bead" />}
                  </span>
                ))}
              </div>

              {login.error && (
                <div className="lg-alert">
                  <span>{login.error}</span>
                  <button onClick={login.clearError} aria-label="dismiss">×</button>
                </div>
              )}

              <div className="lg-pad">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                  <button key={d} className="lg-key" onClick={() => pressDigit(d)}>{d}</button>
                ))}
                <button className="lg-key util" onClick={pressBack} disabled={pin.length === 0} aria-label="backspace">
                  <Backspace size={20} />
                </button>
                <button className="lg-key" onClick={() => pressDigit('0')}>0</button>
                <button className="lg-key go" onClick={() => void submit()} disabled={!canSubmit} aria-label="sign in">
                  {login.loading ? '…' : <Check size={22} weight="bold" />}
                </button>
              </div>

              <div className="lg-hint">
                Owner default PIN is <b>1234</b> — change it in Settings.
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
