/* Register — the Stock home. Scan box + design list (left), selected design's lots/pieces (right). */

import { useMemo, useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation, errText } from '@/lib/useAsync';
import { fmtGrams, fmtFineGrams } from '@/lib/format';
import { CategoryBadge } from '@/components/CategoryBadge';
import { Sheet, Row, Pill, Empty, Progress, InlineAlert } from '@/components/ui';
import type { Item } from '@shared/ipc';
import type { OpenLot, Piece } from '@shared/inventory';

type Status = Piece['status'];
type Balance = { bulkUg: number; pieceCount: number; pieceUg: number };

// Mirrors ALLOWED_MOVES in electron/inventory.ts. sold/missing are owned by sale/audit flows,
// damaged is terminal — so those statuses offer no move at all.
const MOVES: Partial<Record<Status, readonly Status[]>> = {
  in_stock: ['repair', 'damaged'],
  repair: ['in_stock'],
};

const STATUS_LABEL: Record<Status, string> = {
  in_stock: 'in stock', sold: 'sold', repair: 'repair', damaged: 'damaged', missing: 'missing',
};
const STATUS_TONE: Record<Status, 'default' | 'accent' | 'pos' | 'neg'> = {
  in_stock: 'pos', sold: 'default', repair: 'accent', damaged: 'neg', missing: 'neg',
};
const MOVE_LABEL: Record<Status, string> = {
  in_stock: 'Back to stock', repair: 'Send to repair', damaged: 'Mark damaged', sold: '', missing: '',
};

const SECONDS_PER_DAY = 86_400;
const mono = { fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' } as const;
const mute = { color: 'var(--text-mute)', fontSize: 'var(--t-sm)' } as const;

function ageDays(purchaseDate: number): number {
  return Math.max(0, Math.floor((Date.now() / 1000 - purchaseDate) / SECONDS_PER_DAY));
}
function fmtDate(sec: number): string {
  return new Date(sec * 1000).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function onHandLabel(it: Item): string {
  if (it.unit === 'gms') return fmtGrams(it.onHandWtUg);
  return `${it.onHandQty} pc`;
}

function PieceRow({ p, focused, busy, onMove }: {
  p: Piece; focused: boolean; busy: boolean; onMove: (to: Status) => void;
}) {
  const moves = MOVES[p.status] ?? [];
  return (
    <Row active={focused} style={{ ...mono, fontSize: 'var(--t-sm)', justifyContent: 'space-between', gap: 'var(--s3)' }}>
      <span>
        {p.tagCode} · {fmtGrams(p.grossWtUg)}
        <span style={{ color: 'var(--text-mute)' }}> · fine {fmtFineGrams(p.fineWtUg)} g{p.kind === 'pair' ? ' · pair' : ''}</span>
      </span>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--s2)' }}>
        <Pill tone={STATUS_TONE[p.status]}>{STATUS_LABEL[p.status]}</Pill>
        {moves.length > 0 && (
          <select
            className="input"
            aria-label={`Move ${p.tagCode}`}
            value=""
            disabled={busy}
            onChange={(e) => { if (e.target.value) onMove(e.target.value as Status); }}
            style={{ width: 'auto', fontSize: 'var(--t-sm)' }}
          >
            <option value="">Move…</option>
            {moves.map((m) => <option key={m} value={m}>{MOVE_LABEL[m]}</option>)}
          </select>
        )}
      </span>
    </Row>
  );
}

export function RegisterView() {
  const [rev, setRev] = useState(0);
  const [filter, setFilter] = useState('');
  const [selId, setSelId] = useState<number | null>(null);
  const [focusTag, setFocusTag] = useState<string | null>(null);
  const [scan, setScan] = useState('');
  const [scanMsg, setScanMsg] = useState<string | null>(null);

  const items = useAsync<Item[]>(() => invoke(CH.itemsList), [rev]);
  const lots = useAsync<OpenLot[]>(() => invoke(CH.lotsList), [rev]);
  const pieces = useAsync<Piece[]>(
    () => (selId ? invoke(CH.piecesList, { itemId: selId }) : Promise.resolve([])), [selId, rev]);
  const balance = useAsync<Balance | null>(
    () => (selId ? invoke(CH.stockBalance, { itemId: selId }) : Promise.resolve(null)), [selId, rev]);
  const move = useMutation<{ pieceId: number; toStatus: Status }, Piece>((p) => invoke(CH.moveStatus, p));

  const stockItems = useMemo(
    () => (items.data ?? []).filter((i) => i.category === 'gold' || i.category === 'silver'),
    [items.data]);
  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? stockItems.filter((i) => `${i.name} ${i.sku} ${i.stamp ?? ''}`.toLowerCase().includes(q)) : stockItems;
  }, [stockItems, filter]);
  const sel = stockItems.find((i) => i.id === selId) ?? null;
  const itemLots = (lots.data ?? []).filter((l) => l.itemId === selId);
  const itemPieces = pieces.data ?? [];

  async function onScan() {
    const tagCode = scan.trim();
    if (!tagCode) return;
    setScan('');
    try {
      const p = await invoke<Piece | null>(CH.pieceByTag, { tagCode });
      if (!p) { setScanMsg(`No piece with tag "${tagCode}".`); return; }
      setScanMsg(null);
      setFilter('');
      setSelId(p.itemId);
      setFocusTag(p.tagCode);
    } catch (e) {
      setScanMsg(errText(e));
    }
  }

  async function onMove(pieceId: number, toStatus: Status) {
    try {
      await move.run({ pieceId, toStatus });
      setRev((r) => r + 1);
    } catch { /* surfaced via move.error */ }
  }

  const ages = [...itemLots.map((l) => l.purchaseDate), ...itemPieces.filter((p) => p.status === 'in_stock').map((p) => p.purchaseDate)];
  const oldest = ages.length ? Math.min(...ages) : null;
  const flagged = itemPieces.filter((p) => p.status === 'repair' || p.status === 'damaged' || p.status === 'missing').length;
  const bulkLeft = itemLots.reduce((s, l) => s + l.remainingWtUg, 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s3)', padding: 'var(--container-pad)' }}>
      <div style={{ display: 'flex', gap: 'var(--s2)' }}>
        <input
          className="input"
          autoFocus
          placeholder="Scan a tag"
          value={scan}
          onChange={(e) => setScan(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void onScan(); } }}
          style={{ flex: 1, borderColor: 'var(--accent)', fontSize: 'var(--t-md)', ...mono }}
        />
      </div>
      {scanMsg && <InlineAlert message={scanMsg} onDismiss={() => setScanMsg(null)} />}
      {move.error && <InlineAlert message={move.error} onDismiss={move.clearError} />}
      {items.error && <InlineAlert message={items.error} onDismiss={() => items.reload()} />}

      <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'flex-start' }}>
        <div style={{ width: '44%' }}>
          <Sheet title="Designs" flush>
            <div style={{ padding: 'var(--s2) var(--s3)' }}>
              <input className="input" placeholder="Filter designs…" value={filter}
                onChange={(e) => setFilter(e.target.value)} />
            </div>
            {items.loading ? <div style={{ padding: 12 }}><Progress /></div>
              : visible.length === 0 ? <Empty mark="case" title={filter ? 'No design matches' : 'No stock designs yet'} />
              : visible.map((it) => (
                <Row key={it.id} active={it.id === selId} onClick={() => { setSelId(it.id); setFocusTag(null); }}
                  style={{ cursor: 'pointer', justifyContent: 'space-between', gap: 'var(--s3)' }}>
                  <span>
                    <div style={{ fontWeight: 600 }}>{it.name}</div>
                    <div style={{ display: 'flex', gap: 'var(--s2)', alignItems: 'center', ...mute }}>
                      <span style={mono}>{it.sku}</span>
                      <CategoryBadge category={it.category} stamp={it.stamp} />
                    </div>
                  </span>
                  <span style={mono}>{onHandLabel(it)}</span>
                </Row>
              ))}
          </Sheet>
        </div>

        <div style={{ flex: 1 }}>
          {!sel ? (
            <Sheet><Empty mark="case" title="Pick a design">Select one on the left, or scan a tag.</Empty></Sheet>
          ) : (
            <Sheet
              title={sel.name}
              footer={
                <div style={{ display: 'flex', gap: 'var(--s4)', ...mute }}>
                  <span>On hand: <b style={{ color: 'var(--text)', ...mono }}>{fmtGrams(sel.onHandWtUg)}</b></span>
                  <span>Tagged: <b style={{ color: 'var(--text)', ...mono }}>{balance.data?.pieceCount ?? 0} pc</b></span>
                  <span>Untagged: <b style={{ color: 'var(--text)', ...mono }}>{itemLots.length} lot{itemLots.length === 1 ? '' : 's'}</b></span>
                  <span>Flagged: <b style={{ color: 'var(--text)', ...mono }}>{flagged}</b></span>
                </div>
              }
            >
              <div style={{ ...mute, marginBottom: 'var(--s3)' }}>
                {sel.stamp ? `Stamp ${sel.stamp}` : sel.category}
                {oldest !== null && ` · oldest stock bought ${fmtDate(oldest)} · ${ageDays(oldest)} days in stock`}
              </div>

              {(lots.loading || pieces.loading) && <Progress />}
              {pieces.error && <InlineAlert message={pieces.error} onDismiss={() => pieces.reload()} />}
              {lots.error && <InlineAlert message={lots.error} onDismiss={() => lots.reload()} />}

              {!lots.loading && !pieces.loading && itemLots.length === 0 && itemPieces.length === 0 && (
                <Empty mark="case" title="No stock for this design" />
              )}

              {itemLots.length > 0 && (
                <div style={{ marginBottom: 'var(--s3)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600 }}>
                    <span>Untagged lot{itemLots.length === 1 ? '' : 's'}</span>
                    <span style={{ ...mute, ...mono }}>{fmtGrams(bulkLeft)} remaining</span>
                  </div>
                  {itemLots.map((l) => (
                    <Row key={l.id} style={{ ...mono, fontSize: 'var(--t-sm)', justifyContent: 'space-between' }}>
                      <span>Lot #{l.id} · bought {fmtDate(l.purchaseDate)} · {ageDays(l.purchaseDate)}d · bulk, ready to tag</span>
                      <span>{fmtGrams(l.remainingWtUg)}</span>
                    </Row>
                  ))}
                </div>
              )}

              {itemPieces.length > 0 && (
                <div>
                  <div style={{ fontWeight: 600 }}>Tagged pieces ({itemPieces.length})</div>
                  {itemPieces.map((p) => (
                    <PieceRow key={p.id} p={p} focused={p.tagCode === focusTag} busy={move.loading}
                      onMove={(to) => void onMove(p.id, to)} />
                  ))}
                </div>
              )}
            </Sheet>
          )}
        </div>
      </div>
    </div>
  );
}
