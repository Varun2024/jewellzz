/* Register — the Stock home. Exact image of register.html: scan/search box +
 * action buttons up top, framed design list (left) and the selected design's
 * lots/pieces (right), stats strip along the foot. */

import { useMemo, useState } from 'react';
import { Plus, Tag, Check, UsersThree, Recycle, Warning } from '@phosphor-icons/react';
import { CH, invoke } from '@/lib/ipc';
import { useAsync, useMutation, errText } from '@/lib/useAsync';
import { fmtGrams, fmtFineGrams } from '@/lib/format';
import type { Item } from '@shared/ipc';
import type { OpenLot, Piece } from '@shared/inventory';
import type { StockMode } from './useScanner';

type Status = Piece['status'];
type Balance = { bulkUg: number; pieceCount: number; pieceUg: number };

// Mirrors ALLOWED_MOVES in electron/inventory.ts. sold/missing are owned by
// sale/audit flows, damaged is terminal — so those offer no move.
const MOVES: Partial<Record<Status, readonly Status[]>> = {
  in_stock: ['repair', 'damaged'],
  repair: ['in_stock'],
};
const STATUS_LABEL: Record<Status, string> = {
  in_stock: 'in stock', sold: 'sold', repair: 'repair', damaged: 'damaged', missing: 'missing',
};
const STATUS_PILL: Record<Status, string> = {
  in_stock: 'in', sold: 'sold', repair: 'rep', damaged: 'dam', missing: 'miss',
};
const MOVE_LABEL: Record<Status, string> = {
  in_stock: 'Back to stock', repair: 'Send to repair', damaged: 'Mark damaged', sold: '', missing: '',
};

const SECONDS_PER_DAY = 86_400;

function ageDays(purchaseDate: number): number {
  return Math.max(0, Math.floor((Date.now() / 1000 - purchaseDate) / SECONDS_PER_DAY));
}
function fmtDate(sec: number): string {
  return new Date(sec * 1000).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}
function onHandLabel(it: Item): string {
  return it.unit === 'gms' ? fmtGrams(it.onHandWtUg) : `${it.onHandQty} pc`;
}

function PieceRow({ p, busy, onMove }: { p: Piece; busy: boolean; onMove: (to: Status) => void }) {
  const moves = MOVES[p.status] ?? [];
  return (
    <div className="jz-piece">
      <span>
        {p.tagCode} · {fmtGrams(p.grossWtUg)}
        <span style={{ color: 'var(--mut)' }}> · fine {fmtFineGrams(p.fineWtUg)} g{p.kind === 'pair' ? ' · pair' : ''}</span>
      </span>
      <span className="pc-right">
        <span className={`pill ${STATUS_PILL[p.status]}`}>{STATUS_LABEL[p.status]}</span>
        {moves.length > 0 && (
          <select
            className="jz-move"
            aria-label={`Move ${p.tagCode}`}
            value=""
            disabled={busy}
            onChange={(e) => { if (e.target.value) onMove(e.target.value as Status); }}
          >
            <option value="">Move…</option>
            {moves.map((m) => <option key={m} value={m}>{MOVE_LABEL[m]}</option>)}
          </select>
        )}
      </span>
    </div>
  );
}

export function RegisterView({ onMode }: { onMode: (m: Exclude<StockMode, 'register'>) => void }) {
  const [rev, setRev] = useState(0);
  const [query, setQuery] = useState('');
  const [selId, setSelId] = useState<number | null>(null);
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
    const q = query.trim().toLowerCase();
    return q ? stockItems.filter((i) => `${i.name} ${i.sku} ${i.stamp ?? ''}`.toLowerCase().includes(q)) : stockItems;
  }, [stockItems, query]);

  const sel = stockItems.find((i) => i.id === selId) ?? null;
  const itemLots = (lots.data ?? []).filter((l) => l.itemId === selId);
  const itemPieces = pieces.data ?? [];

  async function onScan() {
    const tagCode = query.trim();
    if (!tagCode) return;
    try {
      const p = await invoke<Piece | null>(CH.pieceByTag, { tagCode });
      if (!p) { setScanMsg(`No piece with tag "${tagCode}".`); return; }
      setScanMsg(null);
      setQuery('');
      setSelId(p.itemId);
    } catch (e) {
      setScanMsg(errText(e));
    }
  }
  async function onMove(pieceId: number, toStatus: Status) {
    try { await move.run({ pieceId, toStatus }); setRev((r) => r + 1); }
    catch { /* surfaced via move.error */ }
  }

  const ages = [
    ...itemLots.map((l) => l.purchaseDate),
    ...itemPieces.filter((p) => p.status === 'in_stock').map((p) => p.purchaseDate),
  ];
  const oldest = ages.length ? Math.min(...ages) : null;
  const flagged = itemPieces.filter((p) => p.status === 'repair' || p.status === 'damaged' || p.status === 'missing').length;
  const bulkLeft = itemLots.reduce((s, l) => s + l.remainingWtUg, 0);

  return (
    <div className="jz" style={{ padding: 'var(--container-pad)' }}>
      <div className="jz-frame">
        <div className="jz-top">
          <div className="jz-scan">
            <span className="jz-pulse" />
            <input
              autoFocus
              placeholder="Scan a tag  —  or type to search…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void onScan(); } }}
            />
          </div>
          <div className="jz-acts">
            <button className="jz-btn" onClick={() => onMode('receive')}><Plus /><small>Receive</small></button>
            <button className="jz-btn ghost" onClick={() => onMode('tag')}><Tag /><small>Tag</small></button>
            <button className="jz-btn ghost" onClick={() => onMode('count')}><Check /><small>Count</small></button>
            <button className="jz-btn ghost" onClick={() => onMode('parties')}><UsersThree /><small>Parties</small></button>
            <button className="jz-btn ghost" onClick={() => onMode('old')}><Recycle /><small>Old gold</small></button>
            <button className="jz-btn ghost" onClick={() => onMode('damaged')}><Warning /><small>Damaged</small></button>
          </div>
        </div>

        {scanMsg && <div className="jz-list-filter" style={{ color: '#b03a24' }}>{scanMsg}</div>}
        {items.error && <div className="jz-list-filter" style={{ color: '#b03a24' }}>{items.error}</div>}

        <div className="jz-body">
          <div className="jz-list">
            {items.loading ? <div className="jz-state">Loading designs…</div>
              : visible.length === 0 ? <div className="jz-state">{query ? 'No design matches.' : 'No stock designs yet.'}</div>
              : visible.map((it) => (
                <button
                  key={it.id}
                  className={`jz-row${it.id === selId ? ' sel' : ''}`}
                  onClick={() => setSelId(it.id)}
                >
                  <span>
                    <span className="n">{it.name}</span>
                    <span className="m">{it.sku} · {it.stamp ?? it.category} · {it.category}</span>
                  </span>
                  <span className="jz-qty">{onHandLabel(it)}</span>
                </button>
              ))}
          </div>

          <div className="jz-det">
            {!sel ? (
              <div className="jz-state">Pick a design on the left, or scan a tag.</div>
            ) : (
              <>
                <h3>{sel.name}</h3>
                <div className="sub">
                  {sel.stamp ? `Stamp ${sel.stamp}` : sel.category}
                  {oldest !== null && ` · oldest stock bought ${fmtDate(oldest)} · ${ageDays(oldest)} days in stock`}
                </div>

                {(lots.loading || pieces.loading) && <div className="jz-state">Loading…</div>}
                {pieces.error && <div className="jz-state" style={{ color: '#b03a24' }}>{pieces.error}</div>}

                {!lots.loading && !pieces.loading && itemLots.length === 0 && itemPieces.length === 0 && (
                  <div className="jz-state">No stock for this design.</div>
                )}

                {itemLots.length > 0 && (
                  <div className="jz-lot">
                    <div className="t">
                      <span>Untagged lot{itemLots.length === 1 ? '' : 's'}</span>
                      <small>{fmtGrams(bulkLeft)} remaining</small>
                    </div>
                    {itemLots.map((l) => (
                      <div className="jz-piece" key={l.id}>
                        <span>Lot #{l.id} · from <b>{l.supplierName ?? 'opening stock'}</b>{l.billNo ? ` · bill ${l.billNo}` : ''} · bought {fmtDate(l.purchaseDate)} · {ageDays(l.purchaseDate)}d · {fmtGrams(l.remainingWtUg)}</span>
                        <span className="pc-right"><span className="pill in">bulk, ready to tag</span></span>
                      </div>
                    ))}
                  </div>
                )}

                {itemPieces.length > 0 && (
                  <div className="jz-lot">
                    <div className="t">
                      <span>Tagged pieces ({itemPieces.length})</span>
                      <small>{balance.data?.pieceCount ?? itemPieces.length} pc</small>
                    </div>
                    {itemPieces.map((p) => (
                      <PieceRow key={p.id} p={p} busy={move.loading} onMove={(to) => void onMove(p.id, to)} />
                    ))}
                  </div>
                )}

                {move.error && <div className="jz-state" style={{ color: '#b03a24' }}>{move.error}</div>}
              </>
            )}
          </div>
        </div>

        <div className="jz-foot">
          <span>On hand: <b>{sel ? fmtGrams(sel.onHandWtUg) : '—'}</b></span>
          <span>Tagged: <b>{sel ? `${balance.data?.pieceCount ?? 0} pc` : '—'}</b></span>
          <span>Untagged: <b>{sel ? `${itemLots.length} lot${itemLots.length === 1 ? '' : 's'}` : '—'}</b></span>
          <span>Flagged: <b>{sel ? flagged : '—'}</b></span>
        </div>
      </div>
    </div>
  );
}
