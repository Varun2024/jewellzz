/* Sale screen — ported to the v2 design system (see design-system.md).
 *
 * The useSaleDraft hook is unchanged; only presentation moved. Keyboard flow
 * is preserved: type party, Enter picks first hit, cursor jumps to item,
 * Enter adds, F9 posts + prints.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { CH, invoke } from '@/lib/ipc';
import { useMutation, errText } from '@/lib/useAsync';
import type { Item, Party, SearchHit, SalePosted, MetalRate, Bunch } from '@shared/ipc';
type Printed = { path: string; printed?: string; printError?: string };
import type { Piece, OpenLot } from '@shared/inventory';
import { UG_PER_GRAM, UG_PER_CARAT } from '@shared/weight';
import { useSaleDraft, makeDraftLine, type RateMap, type DraftLine } from './useSaleDraft';
import { OldGoldRows } from './OldGoldRows';
import { SALE_OPEN_KEY } from '../stock/useScanner';
import { useAnimatedNumber } from '@/lib/useAnimatedNumber';
import { Weighing } from '@/components/Weighing';
import { bell as playBell } from '@/lib/sound';
import {
  Sheet, Button, Field, Rupee, Weight, Pill, Empty, InlineAlert, toast,
} from '@/components/ui';
import { AssaySweep } from '@/components/BrandGraphics';
import { PartyModal } from '../masters/PartyModal';
import { stampsFor } from '@shared/purity';
import { BillsView, type BillRow } from './BillsView';
import { DesignThumb } from '@/components/DesignThumb';

// how many rows a picker lists before anything is typed
const LIST_PREVIEW = 60;

export function SaleScreen() {
  const [companyStateCode, setCompanyStateCode] = useState('');
  const [items, setItems] = useState<Item[]>([]);
  const [parties, setParties] = useState<Party[]>([]);
  // untagged stock, so a line typed in without a tag can still come off a lot
  const [lots, setLots] = useState<OpenLot[]>([]);
  const reloadLots = () => invoke<OpenLot[]>(CH.lotsList).then(setLots).catch(() => undefined);
  const [rates, setRates] = useState<RateMap>({});
  const [partyQ, setPartyQ] = useState('');
  const [partyHits, setPartyHits] = useState<Party[]>([]);
  const [itemQ, setItemQ] = useState('');
  const [itemHits, setItemHits] = useState<Item[]>([]);
  // which picker's list is open: opens on focus with the whole list, typing narrows it
  const [openList, setOpenList] = useState<'party' | 'item' | null>(null);
  const [newParty, setNewParty] = useState<string | null>(null);
  const [view, setView] = useState<'new' | 'bills'>('new');
  // set while a cancelled bill is being re-issued: the next post carries it as replacesSaleId
  const [replaces, setReplaces] = useState<{ id: number; billNo: string } | null>(null);
  const [bootLoading, setBootLoading] = useState(true);
  const [bootErr, setBootErr] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [lastPosted, setLastPosted] = useState<SalePosted | null>(null);
  // Reserved emphasize moment on the TOTAL row — fires once per successful post.
  const [emphasizePost, setEmphasizePost] = useState(false);
  // Short accent wash whenever the running total actually ticks. Distinct
  // animation from the reserved post-success emphasize moment. The ref starts
  // at `-1` so the first legitimate change seeds `prev` without firing a
  // cosmetic flash on initial mount.
  const prevTotalRef = useRef<number>(-1);
  const [totalTickKey, setTotalTickKey] = useState(0);
  // The Weighing — signature identity animation. Shown ~1.4s on sale-post success.
  const [weighingBill, setWeighingBill] = useState<string | null>(null);

  const postMut = useMutation<any, SalePosted>((p) => invoke(CH.salePost, p));
  const printMut = useMutation<{ id: number }, Printed>((p) => invoke(CH.salePrint, p));
  const shareMut = useMutation<{ id: number }, unknown>((p) => invoke(CH.saleShare, p));
  const estimateMut = useMutation<any, Printed>((p) => invoke(CH.saleEstimate, p));

  const scanMut = useMutation<string, Piece | null>((tagCode) => invoke(CH.pieceByTag, { tagCode }));
  const [scanQ, setScanQ] = useState('');
  const [scanErr, setScanErr] = useState('');

  const partyInputRef = useRef<HTMLInputElement>(null);
  const itemInputRef = useRef<HTMLInputElement>(null);

  const {
    draft, setDraft, addLine, updLine, delLine, reset, totals, interstate, toPayload,
  } = useSaleDraft(companyStateCode, rates);

  // Bump a key whenever `totals.total` changes value — React re-mounts the
  // flash wrapper, replaying the `.num-tick` keyframe exactly once per edit.
  // Skip the very first change (prev === -1) so the mount flash is suppressed.
  useMemo(() => {
    if (prevTotalRef.current === -1) {
      prevTotalRef.current = totals.total;
      return;
    }
    if (prevTotalRef.current !== totals.total) {
      prevTotalRef.current = totals.total;
      setTotalTickKey((k) => k + 1);
    }
  }, [totals.total]);

  // Smoothly roll the TOTAL from its previous value to the new one.
  const liveTotal = useAnimatedNumber(totals.total, 420);

  useEffect(() => {
    (async () => {
      try {
        const [co, its, ps, rs, ls] = await Promise.all([
          invoke<any>(CH.companyGet),
          invoke<Item[]>(CH.itemsList),
          invoke<Party[]>(CH.partiesList),
          invoke<MetalRate[]>(CH.ratesList),
          invoke<OpenLot[]>(CH.lotsList),
        ]);
        setLots(ls);
        if (co?.state_code) setCompanyStateCode(co.state_code);
        setItems(its); setParties(ps);
        // another screen can start the bill for a party (Parties → New sale bill); read once
        const asked = Number(sessionStorage.getItem(SALE_OPEN_KEY));
        sessionStorage.removeItem(SALE_OPEN_KEY);
        const start = ps.find((p) => p.id === asked);
        if (start) pickParty(start);
        const rateMap: RateMap = {};
        for (const r of rs) rateMap[`${r.category}|${r.stamp}`] = r.ratePaisePerG / 100;
        setRates(rateMap);
        setTimeout(() => partyInputRef.current?.focus(), 50);
      } catch (e) {
        setBootErr(errText(e));
      } finally {
        setBootLoading(false);
      }
    })();
  }, []);

  // debounced party search
  useEffect(() => {
    if (!partyQ.trim() || draft.partyId) { setPartyHits([]); return; }
    const t = setTimeout(async () => {
      const hits = await invoke<SearchHit[]>(CH.search, { q: partyQ, scope: 'parties', limit: 8 });
      const ids = new Set(hits.filter((h) => h.kind === 'party').map((h) => h.id));
      setPartyHits(parties.filter((p) => ids.has(p.id)));
    }, 100);
    return () => clearTimeout(t);
  }, [partyQ, draft.partyId, parties]);

  // debounced item search
  useEffect(() => {
    if (!itemQ.trim()) { setItemHits([]); return; }
    const t = setTimeout(async () => {
      const hits = await invoke<SearchHit[]>(CH.search, { q: itemQ, scope: 'items', limit: 8 });
      const ids = new Set(hits.filter((h) => h.kind === 'item').map((h) => h.id));
      setItemHits(items.filter((i) => ids.has(i.id)));
    }, 100);
    return () => clearTimeout(t);
  }, [itemQ, items]);

  // F9 = post + print
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'F9' && view === 'new') { e.preventDefault(); post(); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Empty box = the whole list (customers first); typing = the search hits.
  const partyList = partyQ.trim()
    ? partyHits
    : [...parties].sort((a, b) => Number(a.role === 'supplier') - Number(b.role === 'supplier')).slice(0, LIST_PREVIEW);
  const itemList = itemQ.trim() ? itemHits : items.slice(0, LIST_PREVIEW);
  const photoOf = (itemId: number) => items.find((i) => i.id === itemId)?.primaryPhoto ?? null;

  function pickParty(p: Party) {
    setDraft((d) => ({ ...d, partyId: p.id, partyStateCode: p.stateCode }));
    setPartyQ(p.name); setPartyHits([]); setOpenList(null);
    setTimeout(() => itemInputRef.current?.focus(), 20);
  }
  /** Untagged lots a loose line of this design can be sold from, oldest first. Only weighed metal is kept in lots. */
  const lotsOf = (itemId: number) => lots.filter((l) => l.itemId === itemId).sort((a, b) => a.id - b.id);
  const drawsFromLot = (l: { unit: string; category: string; pieceId?: number }) =>
    l.pieceId === undefined && l.unit === 'gms' && (l.category === 'gold' || l.category === 'silver');
  /** The stamp and rate a line takes on when it is pointed at a lot. */
  const lotPatch = (lot: OpenLot, category: string): Partial<DraftLine> => ({
    lotId: lot.id, stamp: lot.stamp, ...(lot.stamp && rates[`${category}|${lot.stamp}`] ? { ratePerUnit: rates[`${category}|${lot.stamp}`] } : {}),
  });

  function pickItem(it: Item) {
    const base = makeDraftLine(it, rates);
    // a loose line comes off the oldest lot of the design, the design's own stamp first
    const own = lotsOf(it.id);
    const lot = drawsFromLot(base) ? own.find((l) => l.stamp === it.stamp) ?? own[0] : undefined;
    if (lot) setDraft((d) => ({ ...d, lines: [...d.lines, { ...base, ...lotPatch(lot, it.category) }] }));
    else addLine(it);
    setItemQ(''); setItemHits([]);
    itemInputRef.current?.focus();
  }

  // Scan-to-fill: resolve a tag to an in_stock piece and add ONE pre-filled line carrying its pieceId.
  // Unavailable/unknown/duplicate tags show an inline error and add nothing.
  async function scanTag() {
    const tag = scanQ.trim().toUpperCase();
    if (!tag || scanMut.loading) return;
    setScanErr('');
    let piece: Piece | null;
    try { piece = await scanMut.run(tag); } catch (e) { setScanErr(errText(e)); return; }
    if (!piece) {
      // not a piece tag: a bunch tag adds every piece it holds
      let bunch: Bunch | null;
      try { bunch = await invoke<Bunch | null>(CH.bunchByTag, { tagCode: tag }); } catch (e) { setScanErr(errText(e)); return; }
      if (!bunch) { setScanErr(`Tag ${tag} not found`); return; }
      const fresh = bunch.pieces.filter((p) => !draft.lines.some((l) => l.pieceId === p.id));
      if (fresh.length === 0) { setScanErr(`Bunch ${bunch.tagCode} is already on this bill`); return; }
      const made: DraftLine[] = [];
      for (const p of fresh) {
        const line = lineForPiece(p, ` · bunch ${bunch.tagCode}`);
        if (!line) { setScanErr(`Item for ${p.tagCode} not found`); return; }
        made.push(line);
      }
      setDraft((d) => ({ ...d, lines: [...d.lines, ...made] }));
      setScanQ('');
      return;
    }
    if (piece.status !== 'in_stock' || piece.active !== 1) {
      setScanErr(`Piece ${piece.tagCode} not available (${piece.active !== 1 ? 'melted' : piece.status})`);
      return;
    }
    if (draft.lines.some((l) => l.pieceId === piece!.id)) { setScanErr(`Piece ${piece.tagCode} is already on this bill`); return; }
    const line = lineForPiece(piece, '');
    if (!line) { setScanErr(`Item for ${piece.tagCode} not found`); return; }
    setDraft((d) => ({ ...d, lines: [...d.lines, line] }));
    setScanQ('');
  }

  /** One pre-filled bill line carrying the piece's id; null when its design is not loaded. */
  function lineForPiece(piece: Piece, suffix: string): DraftLine | null {
    const it = items.find((i) => i.id === piece.itemId);
    if (!it) return null;
    const base = makeDraftLine(it, rates);
    // A stone carried by the piece: its value (carats × sale rate) is added to the line, still editable.
    const stoneCt = piece.stoneWtUg / UG_PER_CARAT;
    const stoneNote = piece.stoneWtUg > 0
      ? ` · stone ${stoneCt} ct${[piece.stoneShape, piece.stoneColour, piece.stoneClarity].filter(Boolean).map((x) => ` ${x}`).join('')}`
      : '';
    return {
      ...base,
      pieceId: piece.id,
      qty: piece.qty,
      weight: it.unit === 'carat' ? piece.netWtUg / UG_PER_CARAT : it.unit === 'gms' ? piece.netWtUg / UG_PER_GRAM : 0,
      makingMode: piece.labourMode as DraftLine['makingMode'],
      makingValue: piece.labourSaleValue / 100,
      wastageMode: piece.wastageMode as DraftLine['wastageMode'],
      wastageValue: piece.wastageSaleValue / 100,
      description: `${it.name} · ${piece.tagCode}${suffix}${stoneNote}`,
      hasStone: piece.stoneWtUg > 0,
      stoneValue: Math.round((piece.stoneWtUg * piece.stoneSaleRatePaise) / UG_PER_CARAT) / 100,
    };
  }

  // A quote for the customer: same figures as the bill would carry, nothing posted.
  async function estimate() {
    if (estimateMut.loading) return;
    setErr('');
    let payload;
    try { payload = toPayload(); } catch (e: any) { setErr(e.message ?? String(e)); return; }
    try {
      const r = await estimateMut.run(payload);
      if (r.printError) toast.error(`Could not print the estimate (${r.printError}) — it has been opened instead`);
      else toast.success(r.printed ? `Estimate sent to ${r.printed} — nothing was posted` : 'Estimate opened — nothing was posted');
    } catch { /* surfaced below */ }
  }

  // Re-issue: the cancelled bill's lines, payments and buyer open as a fresh draft to be fixed and posted.
  // an emptied draft is no longer a correction: the next bill must not claim to replace anything
  useEffect(() => { if (replaces && draft.lines.length === 0) setReplaces(null); }, [replaces, draft.lines.length]);

  async function loadCorrection(bill: BillRow) {
    setErr('');
    try {
      const d = await invoke<{ sale: any; lines: any[]; payments: any[] } | null>(CH.saleGet, { id: bill.id });
      if (!d) throw new Error(`bill ${bill.billNo} not found`);
      const party = parties.find((p) => p.id === d.sale.party_id);
      const lines: DraftLine[] = d.lines.map((l, i) => ({
        key: `fix-${l.id}-${i}`, itemId: l.item_id, description: l.description, category: l.category, unit: l.unit,
        stamp: l.stamp, hsn: l.hsn, qty: l.qty,
        weight: l.unit === 'carat' ? l.weight_ug / 200_000 : l.unit === 'gms' ? l.weight_ug / 1_000_000 : 0,
        ratePerUnit: l.rate_paise / 100,
        makingMode: l.making_mode, makingValue: l.making_value / 100,
        wastageMode: l.wastage_mode, wastageValue: l.wastage_value / 100,
        gstPct: l.gst_bp / 100, stoneValue: (l.stone_paise ?? 0) / 100, hasStone: (l.stone_paise ?? 0) > 0,
        ...(l.piece_id ? { pieceId: l.piece_id } : {}),
        ...(!l.piece_id && l.lot_id ? { lotId: l.lot_id } : {}),
      }));
      void reloadLots(); // the cancel just put this bill's loose weight back into its lots
      setDraft({
        partyId: d.sale.party_id, partyStateCode: party?.stateCode ?? d.sale.party_state ?? '', lines,
        discount: d.sale.discount_paise / 100, gstInclusive: !!d.sale.gst_inclusive, roundOff: null,
        cash: d.sale.paid_cash_paise / 100, bank: d.sale.paid_bank_paise / 100,
        // older bills carry no purity: there the rate was per gram as weighed, i.e. purity 100%
        oldGold: d.payments.filter((p) => p.kind === 'old_gold').map((og, i) => ({
          key: `fix-og-${i}`, category: og.metal_category, stamp: og.metal_purity_bp ? (stampsFor(og.metal_category).includes(og.metal_stamp) ? og.metal_stamp : '') : '',
          purity: (og.metal_purity_bp ?? 10_000) / 100, weight: og.metal_weight_ug / 1_000_000, rate: og.metal_rate_paise / 100,
        })),
        notes: d.sale.notes ?? '',
      });
      setPartyQ(party?.name ?? ''); setReplaces({ id: bill.id, billNo: bill.billNo }); setView('new');
    } catch (e: any) {
      setErr(`Bill ${bill.billNo} is cancelled, but its lines could not be opened: ${e.message ?? String(e)}`);
      setView('new');
    }
  }

  async function post() {
    if (postMut.loading || printMut.loading) return;
    setErr('');
    let payload;
    try { payload = toPayload(); } catch (e: any) { setErr(e.message ?? String(e)); return; }
    try {
      const res = await postMut.run(replaces ? { ...payload, replacesSaleId: replaces.id } : payload);
      setReplaces(null);
      void reloadLots();
      setLastPosted(res);
      setEmphasizePost(true);
      setTimeout(() => setEmphasizePost(false), 500);
      setWeighingBill(res.billNo);
      setTimeout(() => setWeighingBill(null), 1400);
      playBell();
      let where = '';
      try {
        const r = await printMut.run({ id: res.id });
        if (r.printError) toast.error(`Bill ${res.billNo} is posted but could not be printed (${r.printError}) — it has been opened instead`);
        else if (r.printed) where = ` · sent to ${r.printed}`;
      } catch { /* print is best-effort */ }
      toast.success(`Bill ${res.billNo} posted${where}`, {
        action: { label: 'print again', onClick: () => printMut.run({ id: res.id }) },
      });
      reset();
      setPartyQ(''); setItemQ('');
      partyInputRef.current?.focus();
    } catch { /* postMut.error surfaces below */ }
  }

  if (bootLoading) {
    return (
      <div className="ds-v2" style={{
        height: '100%', display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center', gap: 'var(--s4)',
      }}>
        <div style={{ color: 'var(--ink-400)' }}><AssaySweep size={116} /></div>
        <div style={{
          fontSize: 'var(--t-sm)',
          color: 'var(--text-mute)', textTransform: 'uppercase', letterSpacing: '0.08em',
        }}>opening the ledger…</div>
      </div>
    );
  }
  if (bootErr) {
    return (
      <div className="ds-v2" style={{ padding: 16 }}>
        <InlineAlert message={bootErr} onDismiss={() => window.location.reload()} />
      </div>
    );
  }

  // loose lines cannot take more out of a lot than it holds (several lines may share one lot)
  const lotProblem = (() => {
    const want = new Map<number, number>();
    for (const l of draft.lines) if (l.lotId !== undefined && l.pieceId === undefined) want.set(l.lotId, (want.get(l.lotId) ?? 0) + Math.round(l.weight * UG_PER_GRAM));
    for (const [lotId, ug] of want) {
      const lot = lots.find((x) => x.id === lotId);
      if (!lot) return `Lot #${lotId} is no longer in stock — pick another lot for that line.`;
      if (ug > lot.remainingWtUg) return `Lot #${lotId} (${lot.itemName}) holds ${(lot.remainingWtUg / UG_PER_GRAM).toFixed(3)} g, but this bill takes ${(ug / UG_PER_GRAM).toFixed(3)} g from it.`;
    }
    return null;
  })();
  const canPost = !!draft.partyId && draft.lines.length > 0 && !lotProblem && !postMut.loading && !printMut.loading;
  const saleDate = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }).toUpperCase();

  return (
    <div
      className="ds-v2"
      style={{
        padding: 'var(--container-pad)',
        height: '100%',
        boxSizing: 'border-box',
      }}
    >
      {newParty !== null && (
        <PartyModal initialName={newParty} defaultRole="customer" onClose={() => setNewParty(null)}
          onSaved={(p) => { setNewParty(null); setParties((ps) => [...ps, p]); pickParty(p); }} />
      )}
      <div className="ledger-frame" style={{ height: '100%' }}>
        <div className="ledger-head">
          <span className="ledger-title">— {view === 'bills' ? 'bills' : replaces ? `correcting ${replaces.billNo}` : 'new sale'}</span>
          <span className="meta" style={{ display: 'inline-flex', gap: 'var(--s3)', alignItems: 'center' }}>
            {view === 'new' && <span>{saleDate} · counter bill</span>}
            <Button variant="link" onClick={() => setView(view === 'new' ? 'bills' : 'new')}>
              {view === 'new' ? 'bills · cancel, correct, return →' : '← back to the sale'}
            </Button>
          </span>
        </div>
        {view === 'new' && replaces && (
          <div style={{ padding: 'var(--s2) var(--s4)', borderBottom: '1px solid var(--border)', fontSize: 'var(--t-sm)',
            background: 'color-mix(in oklab, var(--gold-500) 10%, var(--surface))' }}>
            Bill <b>{replaces.billNo}</b> is cancelled. Fix what was wrong below and post: the corrected bill takes the next number
            and is marked as replacing {replaces.billNo}. Until you post, no replacement exists.
          </div>
        )}
        {view === 'bills' && <div className="ledger-body" style={{ padding: 0 }}><BillsView onCorrect={(b) => void loadCorrection(b)} /></div>}
        <div className="ledger-body sale-shell" style={{ padding: 0, display: view === 'new' ? undefined : 'none' }}>
      <div className="sale-grid">
        {/* ---------- MAIN COLUMN — the entry desk, the worktop ---------- */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s4)', minWidth: 0 }}>

          <div className="sale-entry">
            <div className="sale-kicker">— customer &amp; items</div>

          {/* Party picker */}
          <div style={{ display: 'flex', gap: 'var(--s3)', alignItems: 'flex-end' }}>
            <div style={{ flex: 1, position: 'relative' }}>
              <Field
                label={
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    Buyer
                    {draft.partyId
                      ? <Pill tone="pos">selected</Pill>
                      : <span style={{ textTransform: 'none', letterSpacing: 0, color: 'var(--text-faint)' }}>
                          — type a name, then ↵
                        </span>}
                  </span>
                }
                inputRef={partyInputRef}
                value={partyQ}
                onChange={(e) => {
                  setPartyQ(e.target.value);
                  setDraft((d) => ({ ...d, partyId: null, partyStateCode: '' }));
                }}
                onFocus={() => setOpenList('party')}
                onBlur={() => setOpenList((o) => (o === 'party' ? null : o))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && partyList[0]) { e.preventDefault(); pickParty(partyList[0]); }
                  if (e.key === 'Escape') setOpenList(null);
                }}
                placeholder="customer name — pick from the list or type to search"
              />
              {openList === 'party' && !draft.partyId && (
                // mousedown is cancelled so the box keeps focus and the click lands before blur closes the list
                <div className="menu" style={{ maxHeight: 320 }} onMouseDown={(e) => e.preventDefault()}>
                  {partyList.map((p, i) => (
                    <button
                      key={p.id}
                      className="menu__item"
                      data-focused={i === 0 ? 'true' : undefined}
                      onClick={() => pickParty(p)}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                        <span>{p.name}</span>
                        <span style={{
                          fontSize: 'var(--t-xs)', color: 'var(--text-mute)',
                          textTransform: 'uppercase', letterSpacing: '0.08em',
                        }}>{p.role}</span>
                      </div>
                      <div className="menu__item__meta">
                        {p.phone ?? '—'} · {p.stateCode || 'no state'}
                      </div>
                    </button>
                  ))}
                  <button className="menu__item" style={{ color: 'var(--accent-press)', fontWeight: 600 }}
                    onClick={() => { setOpenList(null); setNewParty(partyQ.trim()); }}>
                    ＋ New customer{partyQ.trim() ? ` “${partyQ.trim()}”` : '…'}
                  </button>
                </div>
              )}
            </div>
            <div style={{ paddingBottom: 4 }}>
              {draft.partyId && (
                <Pill tone={interstate ? 'accent' : 'default'}>
                  {interstate ? 'IGST · interstate' : 'CGST + SGST'}
                </Pill>
              )}
            </div>
          </div>

          {/* Item picker */}
          <div style={{ position: 'relative' }}>
            <Field
              label="Add item"
              inputRef={itemInputRef}
              value={itemQ}
              onChange={(e) => setItemQ(e.target.value)}
              onFocus={() => setOpenList('item')}
              onBlur={() => setOpenList((o) => (o === 'item' ? null : o))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && itemQ.trim() && itemList[0]) { e.preventDefault(); pickItem(itemList[0]); }
                if (e.key === 'Escape') setOpenList(null);
              }}
              placeholder="pick a design from the list, scan a SKU, or type to search"
            />
            {openList === 'item' && itemList.length > 0 && (
              <div className="menu" style={{ maxHeight: 340 }} onMouseDown={(e) => e.preventDefault()}>
                {itemList.map((it, i) => (
                  <button
                    key={it.id}
                    className="menu__item"
                    data-focused={i === 0 && itemQ.trim() ? 'true' : undefined}
                    onClick={() => pickItem(it)}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <DesignThumb photo={it.primaryPhoto} category={it.category} size={32} />
                      <span style={{ flex: 1 }}>{it.name}</span>
                      <span style={{
                        fontFamily: 'var(--font-mono)',
                        color: 'var(--text-mute)',
                        fontSize: 'var(--t-sm)',
                      }}>{it.sku}</span>
                    </div>
                    <div className="menu__item__meta">
                      {it.category}{it.stamp ? ` · ${it.stamp}` : ''} · {it.unit}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Tag scan */}
          <div>
            <Field
              label="Scan tag"
              value={scanQ}
              onChange={(e) => setScanQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void scanTag(); } }}
              placeholder="scan a piece tag or a bunch tag (BN-0001)"
            />
            {scanErr && <InlineAlert message={scanErr} onDismiss={() => setScanErr('')} />}
          </div>
          </div>

          {/* Line items */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s2)', flex: 1, minHeight: 0 }}>
            <div className="sale-kicker">— line items</div>
            <Sheet flush className="sale-lines" style={{ flex: 1, minHeight: 160, overflow: 'auto' }}>
            {draft.lines.length === 0 ? (
              <Empty mark="case" title="No lines yet">
                Pick an item above — scan a SKU or search — and press ↵ to begin the bill.
              </Empty>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="num" style={{ width: 60 }}>Qty</th>
                    <th className="num" style={{ width: 84 }}>Weight</th>
                    <th className="num" style={{ width: 100 }}>Rate</th>
                    <th className="num" style={{ width: 128 }}>Making</th>
                    <th className="num" style={{ width: 128 }}>Wastage</th>
                    <th className="num sale-col-derived" style={{ width: 120 }}>Taxable</th>
                    <th className="num sale-col-derived" style={{ width: 100 }}>Tax</th>
                    <th className="num" style={{ width: 100 }}>Total</th>
                    <th style={{ width: 28 }} />
                  </tr>
                </thead>
                <tbody>
                  {draft.lines.map((l, i) => {
                    const t = totals.perLine[i];
                    return (
                      <tr
                        key={l.key}
                        className="row-enter"
                        onKeyDown={(e) => {
                          // Enter while editing a line = done with it; jump back
                          // to the item box to add the next line.
                          if (e.key === 'Enter') { e.preventDefault(); itemInputRef.current?.focus(); }
                        }}
                      >
                        <td>
                          <div className="sale-item">
                            <DesignThumb photo={photoOf(l.itemId)} category={l.category} size={32} />
                            <div className="sale-item__text">
                              <div className="sale-item__name" title={l.description}>{l.description}</div>
                              <div className="sale-item__meta" style={{
                                fontFamily: 'var(--font-mono)',
                                fontSize: 'var(--t-xs)',
                                color: 'var(--text-mute)',
                              }}>
                                {l.category}{l.stamp ? ` · ${l.stamp}` : ''} · {l.unit}
                              </div>
                            </div>
                          </div>
                          {drawsFromLot(l) && (
                            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 4, fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>
                              from
                              <select
                                className="input" style={{ height: 24, fontSize: 'var(--t-xs)', maxWidth: 230 }}
                                aria-label={`Stock lot for ${l.description}`}
                                value={l.lotId ?? ''}
                                onChange={(e) => {
                                  const lot = lots.find((x) => x.id === Number(e.target.value));
                                  // "not from stock" leaves the lot off: nothing is taken out of stock for this line
                                  updLine(l.key, lot ? lotPatch(lot, l.category) : { lotId: undefined });
                                }}
                              >
                                {lotsOf(l.itemId).map((lot) => (
                                  <option key={lot.id} value={lot.id}>lot #{lot.id} · {lot.stamp} · {(lot.remainingWtUg / UG_PER_GRAM).toFixed(3)} g left</option>
                                ))}
                                <option value="">not from stock</option>
                              </select>
                              {l.lotId === undefined && <span style={{ color: 'var(--neg)' }}>{lotsOf(l.itemId).length ? 'stock will not go down' : 'no untagged stock of this design'}</span>}
                            </label>
                          )}
                          {l.hasStone && (
                            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 4, fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>
                              stone ₹
                              <input
                                className="input input--num"
                                style={{ width: 92, height: 24 }}
                                type="number" step="0.01" min="0"
                                aria-label="Stone value rupees"
                                value={l.stoneValue}
                                onChange={(e) => updLine(l.key, { stoneValue: Number(e.target.value) || 0 })}
                              />
                            </label>
                          )}
                        </td>
                        <td className="num">
                          <input
                            className="input input--num"
                            style={{ width: 48, height: 24 }}
                            type="number" step="1"
                            value={l.qty}
                            onChange={(e) => updLine(l.key, { qty: Number(e.target.value) || 0 })}
                          />
                        </td>
                        <td className="num">
                          {l.unit === 'pcs'
                            ? <span style={{ color: 'var(--text-faint)' }}>—</span>
                            : <input
                                className="input input--num"
                                style={{ width: 76, height: 24 }}
                                type="number" step="0.001"
                                value={l.weight}
                                onChange={(e) => updLine(l.key, { weight: Number(e.target.value) || 0 })}
                              />}
                        </td>
                        <td className="num">
                          <input
                            className="input input--num"
                            style={{ width: 92, height: 24 }}
                            type="number" step="0.01"
                            value={l.ratePerUnit}
                            onChange={(e) => updLine(l.key, { ratePerUnit: Number(e.target.value) || 0 })}
                          />
                        </td>
                        <td className="num">
                          <ChargeCell
                            value={l.makingValue}
                            mode={l.makingMode}
                            onChange={(patch) => updLine(l.key, {
                              makingValue: patch.value ?? l.makingValue,
                              makingMode: patch.mode ?? l.makingMode,
                            })}
                          />
                        </td>
                        <td className="num">
                          <ChargeCell
                            value={l.wastageValue}
                            mode={l.wastageMode}
                            onChange={(patch) => updLine(l.key, {
                              wastageValue: patch.value ?? l.wastageValue,
                              wastageMode: patch.mode ?? l.wastageMode,
                            })}
                          />
                        </td>
                        <td className="num sale-col-derived"><Rupee paise={t.taxable} /></td>
                        <td className="num sale-col-derived"><Rupee paise={t.cgst + t.sgst + t.igst} /></td>
                        <td className="num"><Rupee paise={t.total} /></td>
                        <td className="num">
                          <button
                            onClick={() => delLine(l.key)}
                            aria-label="remove line"
                            style={{
                              background: 'none', border: 'none', cursor: 'pointer',
                              color: 'var(--text-faint)',
                              fontSize: 16, lineHeight: 1,
                            }}
                            onMouseEnter={(e) => (e.currentTarget.style.color = 'var(--neg)')}
                            onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--text-faint)')}
                          >×</button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            </Sheet>
          </div>
        </div>

        {/* ---------- RECEIPT RAIL — the bill as a torn counter slip ---------- */}
        <div className="sale-receipt">
          {weighingBill && (
            <div key={weighingBill} className="weighing-stage">
              <Weighing size={72} />
              <div className="weighing-caption">bill {weighingBill} · weighed</div>
            </div>
          )}

          <div className="sale-receipt__head">
            <span className="sale-receipt__kicker">counter bill · {saleDate}</span>
            {draft.partyId && (
              <span className="sale-receipt__kicker" style={{ color: 'var(--accent-press)' }}>
                {interstate ? 'IGST' : 'CGST + SGST'}
              </span>
            )}
          </div>

          {/* running total — the receipt's hero, gold-ruled */}
          <div className={`sale-receipt__total${emphasizePost ? ' rate-cell-flash' : ''}`}>
            <span className="lbl">Grand total</span>
            <span
              key={totalTickKey}
              className={totalTickKey > 0 && !emphasizePost ? 'amt num-tick' : 'amt'}
            >
              <Rupee paise={liveTotal} />
            </span>
          </div>

          {/* breakdown */}
          <dl className="kv">
            <dt>Bill value{draft.gstInclusive && <span style={{ color: 'var(--text-faint)' }}> incl. GST</span>}</dt>
            <dd><Rupee paise={totals.gross} /></dd>
            <dt>Discount <span style={{ color: 'var(--text-faint)' }}>₹</span></dt>
            <dd>
              <input
                className="input input--num"
                style={{ width: 100, height: 24 }}
                type="number" step="0.01"
                value={draft.discount}
                onChange={(e) => setDraft((d) => ({ ...d, discount: Number(e.target.value) || 0 }))}
              />
            </dd>
            <dt>GST in the rates</dt>
            <dd>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--t-sm)' }}>
                <input type="checkbox" checked={draft.gstInclusive} onChange={(e) => setDraft((d) => ({ ...d, gstInclusive: e.target.checked }))} />
                {draft.gstInclusive ? 'included' : 'added on top'}
              </label>
            </dd>
            {/* tax is charged on the value after discount */}
            <dt>Subtotal <span style={{ color: 'var(--text-faint)' }}>taxable</span></dt>
            <dd><Rupee paise={totals.subtotal} /></dd>
            {totals.cgst > 0 && (<><dt>CGST</dt><dd><Rupee paise={totals.cgst} /></dd></>)}
            {totals.sgst > 0 && (<><dt>SGST</dt><dd><Rupee paise={totals.sgst} /></dd></>)}
            {totals.igst > 0 && (<><dt>IGST</dt><dd><Rupee paise={totals.igst} /></dd></>)}
            <dt>Round-off <span style={{ color: 'var(--text-faint)' }}>{draft.roundOff === null ? 'auto' : '₹'}</span></dt>
            <dd>
              <input
                className="input input--num"
                style={{ width: 100, height: 24 }}
                type="number" step="0.01"
                value={draft.roundOff ?? totals.roundOffPaise / 100}
                title="Rounds to the nearest rupee. Type to override, clear to go back to auto."
                onChange={(e) => setDraft((d) => ({ ...d, roundOff: e.target.value === '' ? null : Number(e.target.value) || 0 }))}
              />
            </dd>
          </dl>

          {/* payment */}
          <div className="sale-receipt__sec">payment</div>
          <dl className="kv">
            <dt>Cash</dt>
            <dd>
              <input
                className="input input--num"
                style={{ width: 100, height: 24 }}
                type="number" step="0.01"
                value={draft.cash}
                onChange={(e) => setDraft((d) => ({ ...d, cash: Number(e.target.value) || 0 }))}
              />
            </dd>
            <dt>Bank / UPI</dt>
            <dd>
              <input
                className="input input--num"
                style={{ width: 100, height: 24 }}
                type="number" step="0.01"
                value={draft.bank}
                onChange={(e) => setDraft((d) => ({ ...d, bank: Number(e.target.value) || 0 }))}
              />
            </dd>
          </dl>

          {/* old gold — metal taken in part-exchange against this bill, any number of pieces */}
          <div className="sale-receipt__sec">old gold / silver</div>
          <OldGoldRows rows={draft.oldGold} rates={rates} onChange={(oldGold) => setDraft((d) => ({ ...d, oldGold }))} />

          {/* paid + balance — gold-ruled */}
          <div className="sale-receipt__paid">
            <dl className="kv">
              <dt>Paid</dt>
              <dd><Rupee paise={totals.paid} /></dd>
              <dt className="kv__grand-label">Balance</dt>
              <dd className={`kv__grand-value ${totals.balance > 0 ? 'kv__neg' : totals.balance < 0 ? 'kv__pos' : ''}`}>
                <Rupee paise={totals.balance} />
              </dd>
            </dl>
          </div>

          <Button
            variant="primary"
            kbd="F9"
            onClick={post}
            disabled={!canPost}
            style={{ height: 40, fontSize: 'var(--t-md)' }}
          >
            {postMut.loading ? 'Weighing…'
              : printMut.loading ? 'Printing…'
              : 'Weigh & print'}
          </Button>

          <Button onClick={estimate} disabled={!canPost || estimateMut.loading}>
            {estimateMut.loading ? 'Preparing…' : 'Estimate only'}
          </Button>

          {lotProblem && <InlineAlert message={lotProblem} />}
          {err && <InlineAlert message={err} onDismiss={() => setErr('')} />}
          {estimateMut.error && <InlineAlert message={estimateMut.error} onDismiss={estimateMut.clearError} />}
          {shareMut.error && <InlineAlert message={shareMut.error} onDismiss={shareMut.clearError} />}
          {postMut.error && <InlineAlert message={postMut.error} onDismiss={postMut.clearError} />}

          {lastPosted && !err && !postMut.error && (
            <div style={{
              fontSize: 'var(--t-sm)', color: 'var(--text-mute)',
              display: 'inline-flex', alignItems: 'center', gap: 8,
            }}>
              <Pill tone="pos">weighed</Pill>
              <span style={{ fontFamily: 'var(--font-mono)' }}>
                bill {lastPosted.billNo} · <Rupee paise={lastPosted.totalPaise} />
              </span>
              <Button variant="link" onClick={() => shareMut.run({ id: lastPosted.id })} disabled={shareMut.loading}>
                show PDF in folder
              </Button>
            </div>
          )}
        </div>
      </div>
        </div>
        <div className="ledger-foot">
          <span>Lines <b>{draft.lines.length}</b></span>
          <span>Grand total <b><Rupee paise={liveTotal} /></b></span>
          <span style={{ marginLeft: 'auto' }}>
            Balance <b className={totals.balance > 0 ? 'kv__neg' : totals.balance < 0 ? 'kv__pos' : ''}><Rupee paise={totals.balance} /></b>
          </span>
          <span style={{ color: 'var(--text-faint)' }}>F9 · weigh &amp; print</span>
        </div>
      </div>
    </div>
  );
}

function ChargeCell({
  value, mode, onChange,
}: {
  value: number;
  mode: 'pct' | 'per_gram' | 'per_pcs';
  onChange: (patch: { value?: number; mode?: 'pct' | 'per_gram' | 'per_pcs' }) => void;
}) {
  return (
    <div style={{ display: 'flex', gap: 2, justifyContent: 'flex-end' }}>
      <input
        className="input input--num"
        style={{ width: 60, height: 24 }}
        type="number" step="0.01"
        value={value}
        onChange={(e) => onChange({ value: Number(e.target.value) || 0 })}
      />
      <select
        className="input"
        style={{ height: 24, fontSize: 'var(--t-sm)', padding: '0 4px' }}
        value={mode}
        onChange={(e) => onChange({ mode: e.target.value as 'pct' | 'per_gram' | 'per_pcs' })}
      >
        <option value="pct">%</option>
        <option value="per_gram">/g</option>
        <option value="per_pcs">/pc</option>
      </select>
    </div>
  );
}

/* Keep the `Weight` import live even if unused inline — some column cells use
 * it in the printed register (see electron/print.ts). */
void Weight;
