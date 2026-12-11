# Stock-First UI Rebuild — Design

> **Purpose:** Rebuild the Jewelzz Stock interface from scratch into a scanner-first, tablet-friendly workspace, and lock stock functionality end-to-end — before any other surface is touched. Authoritative functional spec: the client's 7 handwritten WhatsApp images (repo root, untracked, business-confidential — read locally, never commit/push/share).

## Intent & why

Stock is the client's centre of gravity. Today the stock experience is spread across five overlapping screens (Items, Inflow, Purchase, Stock register, Catalog) that confuse more than they help, and the stock-in path is incomplete (Inflow writes only lots; the old Purchase writes full accounting into a legacy counter the new display ignores — neither path is whole). The client wants one coherent, genuinely good Stock surface that any of three generations can run on a tablet with a barcode scanner, and they want it correct and locked before we rebuild anything else from their reference images.

## Goals

- A **Register** home screen the operator lives in: scan/search, browse designs → untagged lots + tagged pieces, inline status moves.
- Four focused flows launched over it: **Receive** (stock-in bill), **Tag/Convert** (bulk↔pieces), **Count** (scan audit), **Parties/Ledger** (metal-as-currency).
- **Unified stock-in:** one Receive flow that posts goods **and** settlement in a single transaction — lots + party/metal/cash ledgers — **non-GST by default, classifiable as GST later**, paid by cash / metal exchange / bank-UPI / left owing.
- **Fine-metal model:** stamped weight → **fine (pure) grams** via the stamp's purity; a 24K/999 rate (auto-filled, inline-editable) applied to fine grams. Balances kept in fine grams.
- **Per-metal party balances:** gold (fine) / silver (fine) / cash — three pots that never net against each other. Append-only ledger; reversal = contra row. Conversions metal↔cash are **operator-triggered, auto-computed at today's rate, with an editable override**.
- **Count:** scoped scan audit, live found/not-found reconciliation, **mark-missing with a confirm step**, and flagging of unexpected scans (physically present but marked sold/repair).
- **Nav-parking:** remove non-stock surfaces from the nav only; their IPC handlers, schema, and components stay intact.
- Smoke suite stays green; new postings get smoke coverage.

## Non-goals (this project)

- **Elderly "simple mode"** (assistant role → draft capture → provisional EST-slip → Pending inbox → finalize via real Sale). Sequenced immediately **after** stock locks; designed separately.
- Rebuilding the parked surfaces' UIs (Ledgers-as-separate, Reports, Catalog, Karigar, Refining, Jobs) — later, from the client's images.
- Changing GST reporting engines.
- Dropping legacy `items.stock_qty` / `items.stock_wt_ug` (deferred "Task 5b" until old Sale/Purchase paths retire).
- Shelf / per-piece location tracking (Count scope stays metal/design-level; add later if wanted).

## Anti-goals (failure even if it "works")

- Blending gold + silver + cash into one number anywhere.
- Auto-posting a conversion without an explicit operator action.
- Any UPDATE/DELETE on an append-only ledger.
- Touching the backend/schema of parked surfaces.

## Constraints

- Offline Electron (main = CommonJS → dist-electron) + React/Vite + better-sqlite3 (WAL, FK on) + zod.
- Money = integer **paise**; weight = integer **micrograms (µg)**; 1 g = 1,000,000 µg. Purity/GST = basis points. **Never float.** Display 5 decimals on real metal weights only.
- Fine weight = `net_ug × purity_bp / 10000` (integer µg; rounding rule is a Review-Focus item below).
- One `db.transaction()` per posting; `audit_log` inside; bill/tag serials issued inside the txn.
- better-sqlite3 has no Node-24 prebuild → DB code verified via the Electron smoke suite, not CLI.
- Reuse the existing design system (parchment/gold, Fraunces/General Sans/JetBrains Mono) and `@phosphor-icons`. The already-built inventory model (`items`, `purchase_bills`, `stock_lots`, `pieces`, `stock_ledger`, migrations 0010–0012) is the foundation — this is mostly new UI + posting logic, not new storage.

## Approaches considered

- **A — one unified Stock workspace** (two-pane, everything inline). Fewest context switches, but dense and the hardest to fit a tablet.
- **B — task screens** (Receive/Tag/Register/Count as peers). Simple and big-button, but breaks the continuous receive→tag→shelve act across screens.
- **C — hybrid (chosen).** Register is the home; the heavy multi-step acts open as focused full-screen flows over it and return. One mental home, each heavy task gets room to breathe — the right fit for "central screen, all day, any generation, tablet, scanner," and it keeps the existing flow-over-register structure we already built.

Dropped: keeping today's five screens and restyling (contradicts "from scratch", leaves the stock-in gap).

## The decided design (what the five pieces do)

**Register (home).** Always-on scan box (point-and-shoot opens the piece); left = searchable design list; right = selected design detail showing untagged lot(s) + tagged pieces with status pills (in-stock / sold / repair / **damaged / missing**) and an inline **move** dropdown; ageing on the detail; running totals bar. 5-decimal weight on metal values; counts stay plain.

**Receive (stock-in).** Party (supplier) selector with the party's three-pot balance on screen; date, bill/challan no, **Non-GST default** toggle. Bill lines: item → stamp → gross → less → net → labour (%/gm/pcs) → wastage → **editable 24K bhav** → amount, with **net → fine** shown per line from the scanned stamp's purity. Settlement: Metal exchange / Cash / Bank-UPI / Leave owing, a conversion block (fine metal, auto rate, editable), a per-transaction **include-metal** checkbox, and a **balance-after** preview. Posts in one txn: `stock_lots` + `purchase_bills` + `party_ledger` + (metal/cash ledgers) + `audit_log`. A mixed-metal bill posts each line to its correct metal pot.

**Tag/Convert.** Source = an untagged lot (shows remaining + fine); create tagged pieces (Individuals / Pairs) each with **metal wt + panni → scale wt**; auto tag code (acronym + stamp + serial) + printed barcode; remaining weight stays untagged (live math); "pull from older stock" merges an older lot first; **Reverse mode** melts pieces back to bulk. Weight is conserved on every convert.

**Count (scan audit).** Scope (full gold/silver / one design — no per-piece location tracking); scanner-first with a live `found/expected` count and last-scan confirm; "Not yet found" fills live and becomes the **mark-missing** set (**confirm required**); "Unexpected" flags pieces scanned but not in-stock. Writes an audit record (who/when/scope/result); no money moves.

**Parties/Ledger.** Suppliers + customers in one list; selected party shows three big pots (gold fine / silver fine / cash); **append-only** movement history (metal Δ / cash Δ / running balance; reversal = contra); actions: New bill, Record payment (cash/bank-UPI, include-metal toggle), **Record conversion** (direction toggle, amount, auto-but-editable rate, computed result, post). Receiving stock posts here automatically.

**Nav-parking.** `src/app/Shell.tsx` `NAV` keeps **Stock** + **Sale** (Login unchanged); Settings/Backup/Dev stay owner-only plumbing; Home/Ledgers/Parties/Items/Catalog/Karigar/Refining/Jobs/Reports/Inflow/Purchase are removed from `NAV` only — handlers/schema/components untouched (one-line revert each). The new Parties/Ledger is reached *inside* Stock, not via the old parked Parties nav entry.

## Ledger & fine-metal posting (resolved after builder check)

- **One ledger, shared with Sale.** Party metal balances are stored as **gross µg keyed by (category, stamp)** in the existing `party_ledger` / `metal_ledger` — the same rows Sale/Purchase already write. The **three "fine pots" are a read-time aggregation**, not stored: per metal, sum `gross_ug × purity_bp / 10000` across that party's stamps. This keeps Receive and the still-active Sale path coherent in one source of truth and needs no new balance table.
- **Gross µg is the conserved quantity; fine is always derived.** `shared/purity.ts` rounds (`fineWeightUg`; 24k = 9999 bp, silver 999 = 9990 bp), so fine µg cannot survive repeated tag→bulk→tag; `convertLot` / `reverseConvert` already conserve **gross** and recompute fine fresh. Never store or sum a running fine balance.
- **What a Receive line posts.** The line's metal content → the party's **metal pot** (gross µg by stamp, fine derived); labour + wastage + making → the **cash pot** (paise). The two never double-count the same value — metal is not also monetized into cash. Settlement reduces the chosen pot: *metal exchange* credits the metal pot by the fine given (as gross-equivalent at that stamp), *cash / bank-UPI* credits the cash pot, *leave owing* leaves both net balances standing. A mixed-metal bill posts each line to its own metal pot.
- **Conversion** (Parties): operator-triggered; moves value between a metal pot and the cash pot at a rate auto-filled from today's 24K/999 bhav but **editable** — posted rows use the operator's number, not a market re-snap. Append-only; a correction is a contra row.
- **Non-GST default → GST later.** Receive persists full line data at creation; a non-GST bill stores no tax rows. "Classify as GST later" is an **additive** action that computes CGST/SGST/IGST from the stored line data and posts them as new rows for GST reporting — it never mutates the original append-only bill and **does not change the party's metal/cash pots** (what you owe the supplier is unchanged; only input-tax reporting is added).
- **Count is flag-only on conflicts.** A piece scanned during Count that is `sold` / `repair` goes to the **Unexpected** list for review; Count never changes its status, so it never reaches into the parked Sale path. Only `in_stock` + active pieces left un-scanned become `missing`, after confirm.
- **Inline design create.** Receive and Tag can create a new design (`items` row) on the fly — the client's Gold/Silver "inventory workflow" *is* item definition — rather than requiring the item to pre-exist.

## Left to the builder

- Component decomposition of each screen (keep files focused, <800 lines); reuse existing primitives and CSS tokens rather than inventing.
- IPC channel names + zod schemas for the new postings, following the existing `shared/ipc.ts` + `on()` pattern; emit `audit_log` inside each handler.
- Exact posting SQL, modelled on `electron/txn.ts` / `electron/inventory.ts` (`billsCreate`, `convertLot`, `moveStatus`) — extend `billsCreate` into the unified Receive posting.
- Scanner input capture (timing heuristic value) — see Review Focus.
- Whether Register and the flows are one screen component with modes or separate routed screens (either is fine under C).

## Review Focus (inputs the spec implies but no happy-path test exercises)

1. **Scanner vs typing** — a keyboard-wedge scanner emits fast keystrokes + Enter; a human types slowly. Disambiguate by inter-keystroke timing (and/or prefix) so manual typing in the scan box still works.
2. **µg conservation** — **gross** µg is the conserved quantity across tag→bulk→tag (fine is always re-derived, never carried or summed); verify `convertLot` / `reverseConvert` keep gross exact and that derived fine pots don't drift.
3. **Mixed-metal bill** — gold and silver lines on one bill must post to their own pots; never summed.
4. **Partial tagging / reverse** — tagging N of a lot leaves `lot − Σpieces` exactly untagged; reverse adds back exactly.
5. **Mark-missing vs real status** — marking a not-found piece missing when it is actually `sold`/`repair` must reconcile against the Unexpected list, not silently overwrite status.
6. **Editable rate override** — a hand-edited conversion rate must post the operator's number, not re-snap to the market rate.

---

**Status:** brainstorming complete, awaiting approval. On approval → `superpowers:writing-plans`. HARD-GATE: no building (code, scaffolding, deps, project creation) until this doc is approved.
