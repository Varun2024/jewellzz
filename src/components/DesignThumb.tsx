/* DesignThumb — a design's photo, or a drawn placeholder in the metal's colour when it has none.
 * Used wherever a design is named inline (search lists, sale lines, the catalogue grid). */

type Category = 'gold' | 'silver' | 'stone' | 'artificial' | string;

const TONE: Record<string, { bg: string; ink: string }> = {
  gold:       { bg: '#F6ECD2', ink: '#B8892E' },
  silver:     { bg: '#ECEEF0', ink: '#7C8791' },
  stone:      { bg: '#E6F0F2', ink: '#4F8A99' },
  artificial: { bg: '#F3E8EE', ink: '#A0657F' },
};

/** A small line drawing per category: ring, chain links, cut stone, bangle. */
function Glyph({ category }: { category: Category }) {
  if (category === 'silver') {
    return (<><ellipse cx="9.5" cy="12" rx="4.5" ry="3" /><ellipse cx="14.5" cy="12" rx="4.5" ry="3" /></>);
  }
  if (category === 'stone') {
    return (<><path d="M7 9.5 9.5 6h5L17 9.5 12 18z" /><path d="M7 9.5h10M9.5 6l2.5 3.5L14.5 6" /></>);
  }
  if (category === 'artificial') {
    return (<><circle cx="12" cy="12" r="6.5" /><circle cx="12" cy="12" r="4" /></>);
  }
  return (<><circle cx="12" cy="14" r="5" /><path d="M10 8.4 12 5.5l2 2.9-2 1.6z" /></>);
}

export function DesignThumb({ photo, category, size = 28, alt = '' }: {
  photo?: string | null; category?: Category; size?: number | string; alt?: string;
}) {
  const box = { width: size, height: size, flex: 'none', borderRadius: typeof size === 'number' && size <= 40 ? 6 : 0 } as const;
  if (photo) {
    return <img src={`photo://${photo}`} alt={alt} style={{ ...box, objectFit: 'cover', border: '1px solid #E3DBCB', display: 'block' }} />;
  }
  const tone = TONE[category ?? 'gold'] ?? TONE.gold;
  return (
    <span role="img" aria-label={alt ? `${alt} — no photo yet` : 'no photo yet'}
      style={{ ...box, display: 'grid', placeItems: 'center', background: tone.bg, border: '1px solid #E3DBCB' }}>
      <svg viewBox="0 0 24 24" width="62%" height="62%" fill="none" stroke={tone.ink} strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <Glyph category={category ?? 'gold'} />
      </svg>
    </span>
  );
}
