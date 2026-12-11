# Stock-First UI Rebuild — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the Stock interface from scratch (Register home + Receive / Tag / Count / Parties-Ledger flows) and lock stock functionality end-to-end, reusing the existing inventory data model and extending the stock-in path into a full party/metal/cash posting.

**Architecture:** Part A adds the money-critical backend (party fine-pot reads, unified Receive posting, party conversion/payment writes, audit reconcile), each provable by the Electron smoke suite. Part B parks non-stock nav. Part C builds the five React screens under `src/features/stock/`, consuming Part A's IPC. The already-built model (`items`, `stock_lots`, `pieces`, `stock_ledger`, `party_ledger`, `metal_ledger`, `cash_ledger`) is the foundation — this is new UI + posting logic, not new storage.

**Tech Stack:** Electron (main = CommonJS → dist-electron) · React/Vite · better-sqlite3 (WAL, FK on) · zod · node:test (pure logic) · Electron smoke suite (DB logic).

**Spec:** `docs/superpowers/specs/2026-12-12-stock-rebuild-design.md` (read it alongside this plan; images in repo root are the functional source, business-confidential — never commit/push/share).

## Global Constraints

- Money = integer **paise**; weight = integer **micrograms (µg)**; 1 g = 1,000,000 µg; purity = basis points. **Never float.** Display 5 decimals only on real metal weights.
- Fine weight is **always derived** via `fineWeightUg(netUg, category, stamp)` (`shared/purity.ts`; 24k = 9999 bp, silver 999 = 9990 bp). **Gross µg is the conserved quantity**; never store or sum a running fine balance.
- Party balances live in the existing `party_ledger` (kind `cash` in paise / kind `metal` in µg keyed by `category|stamp`); the gold/silver/cash **pots are derived read-time aggregations**, never a new table.
- Every posting = one `db.transaction()`; append-only ledgers (reversal = contra row, never UPDATE/DELETE); emit `audit_log` inside; serials issued in-txn.
- IPC: add channel to `CH` in `shared/ipc.ts`, register with the `on(ipc, CH.x, Schema, fn)` wrapper, return camelCase (use `camelize`), call from renderer via `invoke(CH.x, payload)`.
- DB logic is verified by the smoke suite, not CLI: `pnpm build:electron && npx electron dist-electron/electron/smoke-cli.js` → pass signal is `N passed, 0 failed` (Electron may segfault at exit AFTER printing — benign). Pure logic: `pnpm test`. Keep `pnpm typecheck` and `pnpm build` green.
- Do not touch the backend/schema of parked surfaces. Do not blend gold+silver+cash. Do not auto-post a conversion. Non-GST is the default `doc_type`.

## Review Focus

1. **Scanner vs typing** — a keyboard-wedge scanner emits fast keystrokes + Enter; a human types slowly. Disambiguate by inter-keystroke timing so manual typing in the scan box still works. → **Task C0** (`useScanner` node:test).
2. **µg conservation** — gross µg is conserved across received-lot → tag → reverse; fine is re-derived each time, never carried. → **Task A2** smoke (receive → convert → reverse, Σ delta_wt_ug = 0).
3. **Mixed-metal bill** — gold and silver lines on one Receive bill post to their own `category|stamp` pots, never summed. → **Task A2** smoke.
4. **Editable conversion rate** — a hand-edited rate posts the operator's number, not a market re-snap. → **Task A3** smoke.
5. **Mark-missing vs real status** — a `sold`/`repair` piece scanned during Count lands in "unexpected", never becomes `missing`; `auditConfirmMissing` rejects it. → **Task A4** smoke.

---

## PART A — Backend & posting (provable by smoke)

### Task A1: Party balance pots (derived read)

**Files:**
- Create: `electron/party-ledger.ts`
- Create: `shared/party-ledger.ts`
- Modify: `shared/ipc.ts` (add `partyPots: 'parties.pots'` to `CH`)
- Modify: `electron/ipc/parties.ts` (register channel)
- Modify: `electron/smoke.ts` (assertions)

**Interfaces:**
- Produces: `partyPots(db, partyId: number): PartyPots` where `type PartyPots = { goldFineUg: number; silverFineUg: number; cashPaise: number; byStamp: { category: 'gold' | 'silver'; stamp: string; grossUg: number; fineUg: number }[] }`. Gold/silver fine = Σ over that party's `party_ledger` metal rows (unit = µg; confirmed by migration 0010 line 13) of `fineWeightUg(debit−credit, category, stamp)` grouped by category. Cash = Σ(debit−credit) of `party_ledger` cash rows **plus** `parties.opening_cash`. **Do NOT fold `parties.opening_metal_ug`** into the metal pots — it is a stamp-less scalar and cannot be assigned a purity; opening metal, if any, must be entered as a proper `party_ledger` metal row (note this for the builder).

- [ ] **Step 1: Write the failing smoke assertions** in `electron/smoke.ts`: seed a party; append `party_ledger` metal rows (22k debit 10.00000 g, credit 4.00000 g) and silver (999 debit 100.00000 g); append a cash row (debit ₹5,000). Assert `partyPots` returns `goldFineUg === fineWeightUg(6_000_000,'gold','22k')`, `silverFineUg === fineWeightUg(100_000_000,'silver','999')`, `cashPaise === 500000`, and gold ≠ silver (not summed). Clean up by run id.
- [ ] **Step 2: Run smoke, verify the new assertions FAIL** (function undefined).
- [ ] **Step 3: Implement `partyPots`** in `electron/party-ledger.ts`: one grouped SELECT over `party_ledger` by `kind,category,stamp`, derive fine per row via `fineWeightUg`, fold opening balances in. Export `PartyPots`/schema from `shared/party-ledger.ts`.
- [ ] **Step 4: Wire `CH.partyPots`** in `electron/ipc/parties.ts` (`z.object({ partyId: z.number().int().positive() })`).
- [ ] **Step 5: Run smoke → `N passed, 0 failed`.**
- [ ] **Step 6: Commit** (`feat: derive per-metal party balance pots`).

### Task A2: Unified Receive posting

**Files:**
- Create: `electron/receive.ts`
- Create: `shared/receive.ts`
- Modify: `shared/ipc.ts` (add `receivePost: 'receive.post'`)
- Create: `electron/ipc/receive.ts` (register; add to the ipc registration list where other `register(ipc)` are called)
- Modify: `electron/smoke.ts`

**Interfaces:**
- Consumes: `postPurchaseBill` pattern from `electron/inventory.ts` (lots + `stock_ledger`), `fineWeightUg`.
- Produces: `postReceive(db, input: ReceiveInput, actor): { billId: number; lotIds: number[] }`. `ReceiveInput` extends the bill with, per line, the goods (as today: `itemId, stamp, receivedWtUg, panniWtUg, purchaseDate, purchaseBhavPaise`) plus `makingPaise` (labour+wastage+making as cash); and a bill-level `settlement: { metalGiven: { category, stamp, grossUg }[]; cashPaidPaise: number; method: 'metal' | 'cash' | 'bank' | 'owing'; includeMetal: boolean }`. `docType` defaults `'challan'` (non-GST).

**Posting (one txn):** write the lots + `stock_ledger` **inline** (same columns as `postPurchaseBill` — do NOT call it, to avoid a nested transaction); then append — per line — a `party_ledger` **metal** row (kind `metal`, category, stamp, **debit = receivedWtUg − panniWtUg** gross µg) and a mirroring `metal_ledger` debit (`debit_ug`, with `party_id`); a `party_ledger` **cash** row + `cash_ledger` debit (`debit_paise`) for `makingPaise`; then settlement **credits**: each `metalGiven` → `party_ledger`+`metal_ledger` credit rows, `cashPaidPaise` → `party_ledger`+`cash_ledger` credit rows. `includeMetal=false` skips the metal legs. `audit_log` row. Gold and silver lines each key their own `category|stamp` (never summed). Keeping the shop `metal_ledger`/`cash_ledger` in step mirrors how `postPurchase` already posts, so the parked books stay coherent if re-enabled.

- [ ] **Step 1: Write failing smoke assertions:** (a) a mixed gold(22k)+silver(999) bill with making ₹43,788 and `method:'metal'` giving 150.00000 g 22k → assert two lots created, `partyPots` gold fine = fine(received−panni−given) and silver fine = fine(silver line), cash pot += 43,788; (b) **µg conservation** — take one received lot, `convertLot` 3 pieces, `reverseConvert` one, assert Σ `stock_ledger.delta_wt_ug` for that lot/pieces = 0 (Review Focus #2); (c) mixed-metal pots are separate, not summed (Review Focus #3).
- [ ] **Step 2: Run smoke, verify FAIL.**
- [ ] **Step 3: Implement `postReceive`** in `electron/receive.ts`; schema in `shared/receive.ts` (zod, µg/paise ints, `method` enum, `includeMetal` default true, `docType` default `'challan'`).
- [ ] **Step 4: Register `CH.receivePost`.**
- [ ] **Step 5: Run smoke → pass.**
- [ ] **Step 6: Commit** (`feat: unified non-GST Receive posting to lots + party ledgers`).

### Task A3: Party conversion + payment writes

**Files:**
- Modify: `electron/party-ledger.ts` (add `postConversion`, `recordPayment`)
- Modify: `shared/party-ledger.ts` (schemas)
- Modify: `shared/ipc.ts` (`partyConvert: 'parties.convert'`, `partyPay: 'parties.pay'`)
- Modify: `electron/ipc/parties.ts`
- Modify: `electron/smoke.ts`

**Interfaces:**
- Produces: `postConversion(db, input: ConversionInput, actor): void` — `ConversionInput = { partyId; direction: 'metalToCash' | 'cashToMetal'; category: 'gold'|'silver'; stamp: string; grossUg: number; ratePaisePerG: number }`. Cash amount = `fineWeightUg(grossUg, category, stamp) × ratePaisePerG / 1_000_000` (integer paise). `metalToCash`: metal **credit** grossUg + cash **debit** amount (reduces metal owed, raises cash owed). Append-only; `ratePaisePerG` is the caller's value, never re-fetched.
- Produces: `recordPayment(db, input: PaymentInput, actor): void` — `PaymentInput = { partyId; cashPaise?: number; metal?: { category; stamp; grossUg } }` crediting the party's cash/metal pots (+ `cash_ledger`/`metal_ledger`).

- [ ] **Step 1: Write failing smoke assertions:** seed party with gold pot 50.00000 g; `postConversion` 30.00000 g 22k metalToCash at **an explicit non-market rate** (e.g. 700000 paise/g); assert gold fine dropped by fine(30g,22k) and cash rose by `fine(30g,22k) × 700000 / 1e6` — i.e. the passed rate, not the seeded `metal_rates` rate (Review Focus #4). Then `recordPayment` cash ₹10,000 → cash pot drops ₹10,000.
- [ ] **Step 2: Run smoke, verify FAIL.**
- [ ] **Step 3: Implement** both functions (append-only contra rows; one txn each; `audit_log`).
- [ ] **Step 4: Register `CH.partyConvert`, `CH.partyPay`.**
- [ ] **Step 5: Run smoke → pass.**
- [ ] **Step 6: Commit** (`feat: party metal↔cash conversion and payment postings`).

### Task A4: Audit reconcile (expected / missing / unexpected, scoped)

**Files:**
- Modify: `electron/inventory.ts` (add `auditReconcile`; leave `auditRun` as-is)
- Modify: `shared/inventory.ts` (add `AuditReconcileInput`, `AuditReconcileResult`)
- Modify: `shared/ipc.ts` (`auditReconcile: 'audit.reconcile'`)
- Modify: `electron/ipc/inventory.ts`
- Modify: `electron/smoke.ts`

**Interfaces:**
- Produces: `auditReconcile(db, input): AuditReconcileResult`. `AuditReconcileInput = { seenTagCodes: string[]; scope: { kind: 'all' } | { kind: 'category'; category: 'gold'|'silver' } | { kind: 'item'; itemId: number } }`. `AuditReconcileResult = { expectedCount: number; scannedCount: number; missing: Piece[]; unexpected: { tagCode: string; status: string }[] }`. Expected = `in_stock`+active pieces in scope; `missing` = expected not scanned; `unexpected` = scanned tags whose piece is **not** `in_stock`+active (sold/repair/damaged/inactive/unknown). No status is changed.

- [ ] **Step 1: Write failing smoke assertions:** scope one design with 4 in-stock pieces; scan 3 of them + one `sold` piece's tag. Assert `expectedCount === 4`, `scannedCount === 4`, `missing` has the 1 un-scanned, `unexpected` has the sold tag with status `'sold'`. Then `auditConfirmMissing([soldPieceId])` **throws** (Review Focus #5).
- [ ] **Step 2: Run smoke, verify FAIL.**
- [ ] **Step 3: Implement `auditReconcile`** (scope → WHERE clause; set math; `pieceByTag` for unexpected lookups).
- [ ] **Step 4: Register `CH.auditReconcile`.**
- [ ] **Step 5: Run smoke → pass.**
- [ ] **Step 6: Commit** (`feat: scoped audit reconcile with unexpected-scan detection`).

---

## PART B — Nav parking

### Task B1: Park non-stock surfaces; route Parties/Ledger inside Stock

**Files:**
- Modify: `src/app/Shell.tsx:47-63` (`NAV`), `:434-435` (screen switch)

**Interfaces:**
- Consumes: new `StockWorkspace` (Task C0) — but B1 can land first by keeping the existing `StockScreen` import until C0 replaces it. Keep `sale`, `settings`/`backup`/`dev` (owner-only), and `stock`; `login` is unaffected.

- [ ] **Step 1: Write the change:** reduce `NAV` to `sale` + `stock` (plus `settings`,`backup`,`dev` kept `ownerOnly: true`, and `home` kept `ownerOnly`). Remove `purchase, inflow, ledgers, parties, items, catalog, karigar, refining, jobs, reports` **entries only** — leave their imports, `case` routes, IPC, and schema intact (so a one-line re-add restores each).
- [ ] **Step 2: Verify** `pnpm typecheck` + `pnpm build` green; app boots showing only Stock + Sale in nav (owner also sees Today/Settings/Backup/Dev).
- [ ] **Step 3: Commit** (`feat: park non-stock surfaces from nav (schema/handlers intact)`).

---

## PART C — UI screens (`src/features/stock/`)

> Verification for UI tasks: `pnpm typecheck` + `pnpm build` green, and the screen exercises only Part A/existing IPC (already smoke-proven). Pure helpers get node:test. Reuse the existing design system (`src/styles/index.css` tokens, `@phosphor-icons`, `CategoryBadge`, `useAsync`/`useMutation`, `lib/format.ts`). Mockups to match: `.superpowers/brainstorm/1722-1797011878/content/*.html`.

### Task C0: Stock workspace shell + shared helpers

**Files:**
- Create: `src/features/stock/StockWorkspace.tsx` (hosts Register; opens Receive/Tag/Count/Parties as full-screen modes; returns to Register)
- Create: `src/features/stock/useScanner.ts` (keystroke-timing hook)
- Create: `src/features/stock/PotChips.tsx` (gold/silver/cash pot display)
- Modify: `src/lib/format.ts` (add `fmtFineGrams` 5dp helper if absent)
- Create: `src/features/stock/useScanner.test.ts`
- Modify: `src/app/Shell.tsx` (route `case 'stock'` → `<StockWorkspace />`; remove old `StockScreen`/`InflowScreen` imports)
- Delete: `src/features/inventory/StockScreen.tsx`, `src/features/inventory/InflowScreen.tsx`, `src/features/inventory/ConvertModal.tsx` (replaced)

**Interfaces:**
- Produces: `useScanner(onScan: (code: string) => void, opts?: { maxGapMs?: number }): { onKeyDown }` — buffers keystrokes; a run of chars with inter-key gaps `≤ maxGapMs` (default 30) terminated by Enter fires `onScan`; slow typing does not. Mode enum `type StockMode = 'register' | 'receive' | 'tag' | 'count' | 'parties'`.

- [ ] **Step 1: Write failing `useScanner.test.ts`** (node:test): feed timestamped key events; assert a fast burst + Enter calls `onScan(code)` once; assert slow keystrokes (gap > 30ms) do **not** fire (Review Focus #1). Test the pure buffer function, not React.
- [ ] **Step 2: Run `pnpm test`, verify FAIL.**
- [ ] **Step 3: Implement** the pure timing reducer + thin hook wrapper; `PotChips`; `fmtFineGrams`; the `StockWorkspace` shell with mode state.
- [ ] **Step 4: `pnpm test` pass; `pnpm typecheck` + `pnpm build` green.**
- [ ] **Step 5: Commit** (`feat: stock workspace shell + scanner hook + shared helpers`).

### Task C1: Register view

**Files:** Create `src/features/stock/RegisterView.tsx`; mounted by `StockWorkspace`.
**Interfaces:** Consumes `CH.piecesList`, `CH.lotsList`, `CH.stockBalance`, `CH.pieceByTag`, `CH.moveStatus`; `useScanner`, `PotChips` not needed here.

- [ ] **Step 1:** Build the two-pane Register per `register.html`: scan box (opens scanned piece via `pieceByTag`), searchable design list, detail showing untagged lot(s) + tagged pieces with status pills (in_stock/sold/repair/**damaged/missing**) and an inline **move** dropdown calling `CH.moveStatus` (only `in_stock↔repair`, `in_stock→damaged` offered — the allowed matrix); ageing + totals bar. 5dp on metal weights only.
- [ ] **Step 2:** `pnpm typecheck` + `pnpm build` green; launch app, Register shows designs, scan opens a piece, a status move posts and refreshes.
- [ ] **Step 3: Commit** (`feat: stock Register view`).

### Task C2: Receive flow

**Files:** Create `src/features/stock/ReceiveFlow.tsx`.
**Interfaces:** Consumes `CH.receivePost` (A2), `CH.partiesList`, `CH.partyPots` (A1), `CH.ratesList` (auto-fill bhav), `CH.itemsList`/create (inline design create).

- [ ] **Step 1:** Build per `receive-v2.html`: party picker with live `PotChips`; date, bill no, **Non-GST default** toggle; bill lines (item→stamp→gross→less→net with derived **net→fine** shown, labour/wastage → `makingPaise`, editable 24K bhav auto-filled from `ratesList`); settlement (Metal exchange / Cash / Bank-UPI / Leave owing), per-transaction include-metal checkbox, balance-after preview; post via `CH.receivePost`. New design can be created inline.
- [ ] **Step 2:** typecheck + build green; launch, post a mixed-metal non-GST bill, confirm pots update on the party.
- [ ] **Step 3: Commit** (`feat: stock Receive flow`).

### Task C3: Tag / Convert flow

**Files:** Create `src/features/stock/TagFlow.tsx`.
**Interfaces:** Consumes `CH.lotsList`, `CH.convertLot`, `CH.reverseConvert`, label printing (reuse `electron/labels.ts` path if a print channel exists; else tag preview only).

- [ ] **Step 1:** Build per `tag.html`: source untagged lot (remaining + derived fine); create pieces (Individuals/Pairs → `kind`/`qty`), each metal wt + panni → scale wt; auto tag-code preview + barcode; live remaining-stays-untagged math; **Reverse mode** calling `reverseConvert`; "pull from older stock" merges lots of the same design (if no merge handler exists, scope this to selecting an alternate source lot — note for the builder). Post via `CH.convertLot`.
- [ ] **Step 2:** typecheck + build green; launch, tag part of a lot, confirm remaining stays untagged and pieces appear in Register; reverse one.
- [ ] **Step 3: Commit** (`feat: stock Tag/Convert flow`).

### Task C4: Count flow

**Files:** Create `src/features/stock/CountFlow.tsx`.
**Interfaces:** Consumes `CH.auditReconcile` (A4), `CH.auditConfirm`; `useScanner`.

- [ ] **Step 1:** Build per `count.html`: scope selector (full gold / full silver / one design — **no shelf**); scanner-first with live `scannedCount/expectedCount`, last-scan confirm; "Not yet found" (→ `missing`) and "Unexpected" (sold/repair) lists from `auditReconcile`; **Mark missing** calls `CH.auditConfirm` behind a confirm dialog; Unexpected items are flag-only (no status change).
- [ ] **Step 2:** typecheck + build green; launch, run a scoped count, confirm missing marks only in-stock pieces and a sold-but-scanned tag shows under Unexpected.
- [ ] **Step 3: Commit** (`feat: stock Count flow`).

### Task C5: Parties / Ledger

**Files:** Create `src/features/stock/PartiesLedger.tsx`.
**Interfaces:** Consumes `CH.partiesList`, `CH.partyPots` (A1), `CH.ledgerParty` (existing), `CH.partyConvert` + `CH.partyPay` (A3), `CH.ratesList`.

- [ ] **Step 1:** Build per `parties.html`: party list with mini pots; selected party's three big pots (`PotChips`); append-only movement history from `CH.ledgerParty` (metal Δ / cash Δ / running balance); actions — Record payment (`partyPay`, include-metal toggle), **Record conversion** (direction toggle, amount, rate auto-filled from `ratesList` but editable, computed result, post via `partyConvert`). New-bill button hands off to Receive.
- [ ] **Step 2:** typecheck + build green; launch, record a conversion with an edited rate, confirm pots and ledger reflect the operator's rate.
- [ ] **Step 3: Commit** (`feat: stock Parties/Ledger with metal-as-currency`).

---

**Done when:** all five screens reachable from the Stock nav entry, smoke `N passed, 0 failed`, `pnpm test` green, `pnpm build` green; non-stock surfaces hidden but their schema/handlers intact. Deferred (not this plan): GST reclassification *action* (data is persisted so it stays additive later), elderly simple mode (next project), dropping legacy `items.stock_qty`/`stock_wt_ug`, shelf-level count.
