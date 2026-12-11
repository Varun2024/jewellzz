/* Brand graphics — larger, reusable showcase marks that extend the Jewelzz
 * line-art vocabulary (see illustrations.tsx: ink stroke + a single gold
 * accent, J-scale family). Unlike the 72px empty-state marks these are hero
 * pieces meant to anchor a surface (login art panel, boot, splash). Stroke is
 * `currentColor` so the host sets the ink; gold details use `--accent` /
 * `--gold-500` so they read on both parchment and dark panels.
 */

type GraphicProps = {
  size?: number;
  className?: string;
  /** Gold colour for the accent details. Defaults to the gold token. */
  accent?: string;
};

/* ───────── Hallmark dial — an assay-office stamp crossed with a jeweller's
 * balance. Concentric rings + a tick ring (rotates slowly), with the J-scale
 * at the hub and four gold hallmark gems at the cardinals. The brand's
 * signature hero graphic. */
export function HallmarkDial({ size = 240, className, accent = 'var(--gold-500)' }: GraphicProps) {
  const ticks = Array.from({ length: 48 });
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 240 240"
      fill="none"
      className={className}
      aria-hidden
    >
      {/* concentric rings — static */}
      <circle cx="120" cy="120" r="112" stroke="currentColor" strokeWidth="1" opacity="0.28" />
      <circle cx="120" cy="120" r="88" stroke="currentColor" strokeWidth="1" opacity="0.4" />
      <circle cx="120" cy="120" r="60" stroke="currentColor" strokeWidth="1.25" opacity="0.55" />

      {/* tick ring — rotates */}
      <g className="dial-spin" style={{ transformOrigin: '120px 120px' }}>
        {ticks.map((_, i) => {
          const major = i % 4 === 0;
          const a = (i / ticks.length) * Math.PI * 2;
          const r1 = major ? 96 : 100;
          const r2 = 104;
          return (
            <line
              key={i}
              x1={120 + Math.cos(a) * r1}
              y1={120 + Math.sin(a) * r1}
              x2={120 + Math.cos(a) * r2}
              y2={120 + Math.sin(a) * r2}
              stroke={major ? accent : 'currentColor'}
              strokeWidth={major ? 1.6 : 1}
              strokeLinecap="round"
              opacity={major ? 0.9 : 0.4}
            />
          );
        })}
        {/* four cardinal hallmark gems riding the inner ring */}
        {[0, 90, 180, 270].map((deg) => {
          const a = (deg / 180) * Math.PI;
          return (
            <circle
              key={deg}
              cx={120 + Math.cos(a) * 88}
              cy={120 + Math.sin(a) * 88}
              r="2.6"
              fill={accent}
            />
          );
        })}
      </g>

      {/* the J-scale at the hub — larger echo of the LogoMark */}
      <g transform="translate(120 120) scale(2.2) translate(-16 -16)">
        <path d="M 10 5 Q 10 10 16 10 Q 22 10 22 5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        <line x1="16" y1="10" x2="16" y2="17.5" stroke="currentColor" strokeWidth="0.9" strokeLinecap="round" />
        <line x1="7" y1="18.5" x2="25" y2="18.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        <path d="M 7 18.5 Q 16 26.5 25 18.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        <circle cx="16" cy="20.5" r="1.9" fill={accent} className="gem-pulse" style={{ transformOrigin: '16px 20.5px' }} />
      </g>
    </svg>
  );
}

/* ───────── Guilloché rose — engine-turned line-work after the guilloché dials
 * of fine watchmaking. Two delicate lattices (ink + gold) turn against each
 * other, so the interference shimmers like light crossing a real engraved dial.
 * Live, precise, precious; the hero for the daily greeting on the Today screen. */
export function GuillocheRose({ size = 220, className, accent = 'var(--gold-500)' }: GraphicProps) {
  const TAU = Math.PI * 2;
  const ring = (count: number, centerR: number) =>
    Array.from({ length: count }, (_, i) => {
      const a = (i / count) * TAU;
      return { cx: 120 + Math.cos(a) * centerR, cy: 120 + Math.sin(a) * centerR };
    });
  const outer = ring(18, 58);
  const inner = ring(12, 34);
  return (
    <svg width={size} height={size} viewBox="0 0 240 240" fill="none" className={className} aria-hidden>
      {/* frame rings — the dial family */}
      <circle cx="120" cy="120" r="112" stroke="currentColor" strokeWidth="1" opacity="0.4" />
      <circle cx="120" cy="120" r="100" stroke="currentColor" strokeWidth="1.1" opacity="0.6" />

      {/* outer ink lattice — turns one way */}
      <g className="rosette-a" style={{ transformOrigin: '120px 120px' }} stroke="currentColor" strokeWidth="0.9" opacity="0.72">
        {outer.map((c, i) => <circle key={i} cx={c.cx} cy={c.cy} r={46} />)}
      </g>

      {/* inner gold lattice — turns the other, shimmering against the first */}
      <g className="rosette-b" style={{ transformOrigin: '120px 120px' }} stroke={accent} strokeWidth="0.95" opacity="0.88">
        {inner.map((c, i) => <circle key={i} cx={c.cx} cy={c.cy} r={30} />)}
      </g>

      {/* hub */}
      <circle cx="120" cy="120" r="6" stroke={accent} strokeWidth="1.2" />
      <circle cx="120" cy="120" r="2.4" fill={accent} />
    </svg>
  );
}

/* ───────── Assay sweep — concentric rings with a gold radar hand that circles,
 * trailing a faint wedge. Live, purposeful; for scan/count/seal/loading. */
export function AssaySweep({ size = 200, className, accent = 'var(--gold-500)' }: GraphicProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 200 200" fill="none" className={className} aria-hidden>
      <circle cx="100" cy="100" r="84" stroke="currentColor" strokeWidth="1" opacity="0.28" />
      <circle cx="100" cy="100" r="58" stroke="currentColor" strokeWidth="1" opacity="0.42" />
      <circle cx="100" cy="100" r="32" stroke="currentColor" strokeWidth="1.2" opacity="0.55" />

      <g className="arc-sweep" style={{ transformOrigin: '100px 100px' }}>
        <path d="M 100 100 L 186 100 A 86 86 0 0 0 159 39 Z" fill={accent} opacity="0.1" />
        <line x1="100" y1="100" x2="186" y2="100" stroke={accent} strokeWidth="1.5" strokeLinecap="round" />
        <circle cx="186" cy="100" r="2.4" fill={accent} />
      </g>

      <circle cx="100" cy="100" r="2.4" fill={accent} />
    </svg>
  );
}
