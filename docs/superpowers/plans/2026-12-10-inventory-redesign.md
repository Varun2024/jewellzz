# Inventory Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the fungible SKU+counter inventory with a design-master → untagged-bulk-lot → tagged-piece model (convertible both ways) on an append-only stock ledger, at 5-decimal-gram (microgram) precision.

**Architecture:** `items` becomes a design master. `stock_lots` hold untagged bulk by weight; `pieces` hold tagged individuals/pairs; both convert via `stock_ledger` (append-only) inside single SQLite transactions, matching the existing cash/metal/party ledger discipline. Weights move from milligrams to **micrograms** everywhere.

**Tech Stack:** Electron (CommonJS main) + better-sqlite3 (WAL) + zod + React/Vite renderer + pdfkit/bwip-js labels. Tests: `node:test` for pure logic, `electron/smoke.ts` for DB flows.

**Spec:** `docs/superpowers/specs/2026-12-10-inventory-redesign-design.md`

## Global Constraints

- **Weight unit: integer micrograms (µg).** 1 g = 1,000,000 µg; 1 carat = 200,000 µg. Never float. Display 5 dp of a gram.
- **Money: integer paise. GST: basis points.** Unchanged.
- **Append-only ledgers.** `stock_ledger` never UPDATE/DELETE; reversals are new rows. Every multi-row mutation runs in one `db.transaction()`.
- **Two test rails.** Pure functions → `pnpm test` (`node:test`, runs under Node 24). DB-touching handlers/migrations → steps added to `electron/smoke.ts`, run via `pnpm build:electron` then the headless runner (`node dist-electron/electron/smoke-cli.js`); better-sqlite3 will NOT load under `tsx`/Node 24, so never try to unit-test DB code.
- **No new runtime dependencies.** Use what's installed.
- **Migrations are append-only numbered SQL files** in `db/migrations/`; the migrator applies missing ones at Electron boot. Do not edit shipped migrations.
- **Identity UI rules apply** (rules.md): no shadows/gradients, radius ≤6px, Fraunces italic section labels, mono tabular numbers, ledger-metaphor copy, no emoji. New screens use existing `@/components/ui` primitives.
- **Pair = one `pieces` row, `kind='pair'`, `qty=2`.**

## Review Focus

- **Over-carve:** converting more weight from a lot than `remaining_wt_ug` must be rejected, lot unchanged. → Task 9.
- **Double-spend:** selling / reverse-converting / re-moving a piece not currently `in_stock` must be rejected. → Tasks 11, 10, 12.
- **Weight invariant:** `net_wt_ug = gross_wt_ug − less_wt_ug`; `less > gross` or negatives rejected by SQL CHECK (Task 4) and zod (Task 6).
- **Unit-conversion rounding:** carat↔gram and fine-weight math stay integer µg with no drift across a full carve-then-reverse cycle. → Tasks 2, 8.
- **Audit scope:** physical audit may only flag `in_stock` pieces missing; pieces in `sold/repair/damaged` are never auto-missing. → Task 13.

---

## Phase 1 — Microgram precision foundation

### Task 1: Pure weight + purity modules

**Files:**
- Create: `shared/weight.ts`, `shared/purity.ts`
- Test: `shared/weight.test.ts`, `shared/purity.test.ts`

**Interfaces:**
- Produces: `UG_PER_GRAM=1_000_000`, `UG_PER_CARAT=200_000`, `ugPerUnit(unit:string):number` (gms→1e6, carat→2e5, pcs→0), `gramsToUg(g:number):number`, `caratToUg(ct:number):number`, `ugToGrams(ug:number):string` (5 dp). In purity: `purityFactorBp(category:string, stamp:string):number` (basis points: 22k→9166, 24k→9999, 92.5→9250, '50'→5000, 'custom'/unknown→0 with a documented fallback), `fineWeightUg(netUg:number, category:string, stamp:string):number` = `Math.round(netUg * purityFactorBp / 10000)`.

- [ ] **Step 1: Write failing tests** — `ugPerUnit` per unit; `gramsToUg(1.23456)===1_234_560`; `caratToUg(1)===200_000`; `ugToGrams(1_234_560)==='1.23456'`; `purityFactorBp('gold','22k')===9166`; `fineWeightUg(1_000_000,'gold','22k')===916_600`.
- [ ] **Step 2: Run `pnpm test` — expect FAIL (modules not found).**
- [ ] **Step 3: Implement both modules.** Purity table as a `Record<string,number>` keyed by stamp; gold stamps 9k/14k/18k/20k/22k/24k, silver 50/60/70/80/92.5/99.99, per design doc §Barcode/fine-metal.
- [ ] **Step 4: Run `pnpm test` — expect PASS.**
- [ ] **Step 5: Commit** `feat: microgram + purity pure modules`.

### Task 2: Retarget money math to micrograms

**Files:**
- Modify: `electron/txn.ts` (`computeLine`, `applyCharge`, delete local `mgPerUnit`)
- Modify: `shared/sale.ts`, `shared/purchase.ts` (`weightMg` → `weightUg`)
- Modify: `electron/txn.test.ts`

**Interfaces:**
- Consumes: `ugPerUnit`, `UG_PER_GRAM` from `shared/weight.ts`.
- Produces: `computeLine(l, interstate)` unchanged signature; `applyCharge` `per_gram` branch computes `Math.round(value * weightUg / UG_PER_GRAM)`.

- [ ] **Step 1: Update `electron/txn.test.ts`** — multiply every `weightMg` literal by 1000, rename to `weightUg`; expected paise outputs unchanged (metal = weightUg×rate/1e6 equals the old mg math). Add a `per_gram` making assertion at µg scale.
- [ ] **Step 2: Run `pnpm test` — expect FAIL.**
- [ ] **Step 3: Rename `weightMg`→`weightUg` in `shared/sale.ts`/`shared/purchase.ts`; replace `mgPerUnit` with `ugPerUnit`; fix `applyCharge` per_gram divisor.**
- [ ] **Step 4: Run `pnpm test` — expect PASS.** Then `pnpm typecheck` to surface renderer refs to `weightMg`.
- [ ] **Step 5: Commit** `refactor: money math in micrograms`.

### Task 3: Migration 0010 — convert existing weights mg→µg

**Files:**
- Create: `db/migrations/0010_micrograms.sql`
- Modify: `electron/smoke.ts` (assertion), `src/lib/format.ts` (mg→ug display helpers), renderer call sites flagged by typecheck.

**Interfaces:**
- Produces: all existing weight columns hold µg (×1000). `format.ts`: `ugToGrams`, `caratUgToCt`, remove/redirect `gramsToMg`/`caratToMg`.

- [ ] **Step 1: Add a smoke step** asserting that after boot a seeded item's weight column equals its known grams × 1,000,000 (idempotent, cleans its own row).
- [ ] **Step 2: Write `0010_micrograms.sql`** — `UPDATE … SET col = col*1000` for every `*_mg`/weight column in `items`, `metal_ledger`, `sale_items`, `purchase_items`, `karigar_ledger`, pipelines/refining tables that store weight; rename columns to `*_ug` where a name carries `_mg`. (Enumerate from `0001`–`0009`.)
- [ ] **Step 3: Point renderer weight helpers at µg; fix call sites until `pnpm typecheck` passes.**
- [ ] **Step 4: `pnpm build:electron && node dist-electron/electron/smoke-cli.js` — expect all green incl. new step.**
- [ ] **Step 5: Commit** `feat: migrate stored weights to micrograms`.

---

## Phase 2 — Schema: design master, bills, lots, pieces, stock ledger

### Task 4: Migration 0011 — design-master columns + new tables

**Files:**
- Create: `db/migrations/0011_inventory_tables.sql`
- Modify: `electron/smoke.ts`

**Interfaces:**
- Produces tables per design doc §Tables: `purchase_bills`, `stock_lots`, `pieces`, `stock_ledger`; adds to `items` the dual-rate columns (`labour_purchase_value`, `labour_sale_value`, `wastage_purchase_value`, `wastage_sale_value`) and backfills them from the existing single values; keeps `stock_qty`/`stock_wt_ug` for now.
- `pieces` constraints: `UNIQUE(tag_code)`, `CHECK(net_wt_ug = gross_wt_ug - less_wt_ug)`, `CHECK((kind='single' AND qty=1) OR (kind='pair' AND qty=2))`, status enum `in_stock|sold|repair|damaged|missing`, and `active INTEGER NOT NULL DEFAULT 1` (set 0 on reverse-conversion). `stock_lots` CHECK `remaining_wt_ug >= 0`. Indexes on `item_id`, `status`, `tag_code`, `stock_ledger(item_id)`.

- [ ] **Step 1: Add smoke step** inserting a bill→lot→piece and asserting the three CHECKs reject bad rows (negative remaining, net≠gross−less, pair with qty 1).
- [ ] **Step 2: Write `0011_inventory_tables.sql`.**
- [ ] **Step 3: Run smoke build+run — expect PASS.**
- [ ] **Step 4: Commit** `feat: inventory schema — bills, lots, pieces, stock ledger`.

### Task 5: Migration 0012 — opening-stock backfill + drop item counters

**Files:**
- Create: `db/migrations/0012_opening_stock.sql`
- Modify: `electron/smoke.ts`

**Interfaces:**
- Produces: one `stock_lots` opening row per item with `stock_wt_ug>0` (status `available`, `remaining_wt_ug = stock_wt_ug`, `purchase_bhav_paise=0`, no bill), plus one opening `stock_ledger` row each; then `ALTER TABLE items DROP COLUMN stock_qty; DROP COLUMN stock_wt_ug`.

- [ ] **Step 1: Smoke step** — seed an item with opening weight, boot, assert an opening lot + ledger row exist with matching µg, and that `items` no longer has the counter columns.
- [ ] **Step 2: Write `0012_opening_stock.sql`** (SQLite ≥3.35 DROP COLUMN; better-sqlite3 bundles it).
- [ ] **Step 3: Smoke build+run — expect PASS.**
- [ ] **Step 4: Commit** `feat: backfill opening stock, retire item counters`.

### Task 6: Shared schemas + IPC channels

**Files:**
- Create: `shared/inventory.ts`
- Modify: `shared/item.ts` (design master: dual rates; drop `stockQty`/`stockWtMg`), `shared/ipc.ts` (add `CH` channels + re-exports)

**Interfaces:**
- Produces zod + inferred types: `PurchaseBillInput`, `StockLotInput`, `ConvertInput` (`lotId`, `pieces: PieceDraft[]` where each has gross/less/net µg, kind, panni, labour/wastage snapshot), `PieceDraft`, `MoveStatusInput` (`pieceId`, `toStatus`, `refType?`, `refId?`), `AuditInput` (`seenTagCodes: string[]`). `ItemInput` refine keeps stamp rule and adds `labourSaleValue`/`labourPurchaseValue` etc. New `CH`: `billsCreate`, `lotsList`, `convertLot`, `reverseConvert`, `piecesList`, `pieceByTag`, `moveStatus`, `auditRun`, `stockBalance`.
- `ConvertInput` refine: `Σ pieces.gross_wt_ug ≤ lot.remaining` is enforced in the handler (needs DB), not zod; zod enforces `net=gross−less` and `less≥0`, `kind/qty` pairing.

- [ ] **Step 1: Write `shared/*.test.ts`** asserting `ConvertInput`/`PieceDraft` reject `less>gross`, `net≠gross−less`, and `kind='pair' with qty 1`; accept valid drafts.
- [ ] **Step 2: Run `pnpm test` — expect FAIL.**
- [ ] **Step 3: Implement schemas + channels.**
- [ ] **Step 4: `pnpm test` + `pnpm typecheck` — expect PASS.**
- [ ] **Step 5: Commit** `feat: inventory shared schemas + IPC channels`.

---

## Phase 3 — Inflow

### Task 7: Fine-metal weight on a lot + inflow handler

**Files:**
- Create: `electron/inventory.ts` (start here)
- Modify: `electron/ipc/inventory.ts` (new), `electron/ipc.ts` (register), `electron/smoke.ts`

**Interfaces:**
- Consumes: `fineWeightUg` (Task 1), `PurchaseBillInput`/`StockLotInput` (Task 6).
- Produces: `postPurchaseBill(db, input): { billId:number; lotIds:number[] }` — one transaction: insert `purchase_bills`; per line insert `stock_lots` with `received_wt_ug`, `remaining_wt_ug=received`, `fine_wt_ug=fineWeightUg(net,…)`, `purchase_date`, `purchase_bhav_paise`, `panni_wt_ug`; append `stock_ledger` `purchase` rows (+delta_wt_ug); write `audit_log`.

- [ ] **Step 1: Smoke step** — post a 2-line gold bill (22k, known net µg + bhav); assert two lots created, `fine_wt_ug` = net×0.9166 rounded, ledger shows two `purchase` rows summing to total received, cleans up.
- [ ] **Step 2: Build+run smoke — expect FAIL (handler missing).**
- [ ] **Step 3: Implement `postPurchaseBill` + register handler via `on(CH.billsCreate, PurchaseBillInput, …)`.**
- [ ] **Step 4: Build+run smoke — expect PASS.**
- [ ] **Step 5: Commit** `feat: inflow — purchase bill to untagged lots`.

---

## Phase 4 — Tag conversion

### Task 8: Tag-code generator (pure)

**Files:** Create `electron/tagcode.ts`, `electron/tagcode.test.ts`

**Interfaces:**
- Produces: `acronym(name:string):string` (first letters / consonant-squeeze to ≤4 chars, uppercase, A–Z only), `tagCode(name:string, stamp:string, seq:number):string` → `` `${acronym(name)}-${stamp.toUpperCase()}-${String(seq).padStart(4,'0')}` ``.

- [ ] **Step 1: Failing tests** — `acronym('Gold Ring')==='GR'` (or documented rule), `tagCode('Ring','22k',42)==='RING-22K-0042'` (pick and assert the exact acronym rule you implement).
- [ ] **Step 2: `pnpm test` — FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: `pnpm test` — PASS.**
- [ ] **Step 5: Commit** `feat: tag-code generator`.

### Task 9: Convert lot → pieces

**Files:** Modify `electron/inventory.ts`, `electron/ipc/inventory.ts`, `electron/smoke.ts`

**Interfaces:**
- Consumes: `tagCode` (Task 8), `ConvertInput` (Task 6).
- Produces: `convertLot(db, input): { pieceIds:number[] }` — one txn: reject if `Σ gross_wt_ug > lot.remaining_wt_ug` (throw); else insert N `pieces` (unique `tag_code` from a per-design sequence in `settings` or MAX+1), decrement `lot.remaining_wt_ug`, set lot `exhausted` if 0, append `stock_ledger` `convert` rows (−from lot / +to pieces). Returns piece ids for label print.

- [ ] **Step 1: Smoke steps** — carve 2 pieces from a lot: assert pieces exist with correct tag codes, `remaining_wt_ug` reduced by Σgross, ledger balanced; and a **second** step asserting over-carve (gross > remaining) throws and leaves the lot unchanged. (Review Focus: over-carve.)
- [ ] **Step 2: Build+run — FAIL.**
- [ ] **Step 3: Implement `convertLot`.**
- [ ] **Step 4: Build+run — PASS.**
- [ ] **Step 5: Commit** `feat: convert bulk lot to tagged pieces`.

### Task 10: Reverse conversion (piece → bulk)

**Files:** Modify `electron/inventory.ts`, `electron/ipc/inventory.ts`, `electron/smoke.ts`

**Interfaces:**
- Produces: `reverseConvert(db, pieceId): { lotId:number }` — one txn: reject unless piece `in_stock` (throw); add piece `gross_wt_ug` back to its `source_lot_id` (or a new lot if null), delete-logically by status? No — append `stock_ledger` `convert_reverse` and set piece status… pieces have no "melted" status in the enum; **decision:** mark reversed pieces by a `stock_ledger` `convert_reverse` row and a `pieces.active=0` flag added in Task 4's table (add `active INTEGER NOT NULL DEFAULT 1`). Reversed piece: `active=0`.

- [ ] **Step 1: Smoke steps** — reverse an `in_stock` piece: lot remaining restored, piece `active=0`, ledger balanced; and reversing a `sold` piece throws. (Review Focus: double-spend.)
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: Commit** `feat: reverse conversion piece to bulk`.

---

## Phase 5 — Sale-by-scan, status, audit

### Task 11: Piece lookup by tag + sale integration

**Files:** Modify `electron/inventory.ts` (`pieceByTag`), `electron/txn.ts` (`postSale` stock path), `electron/ipc/inventory.ts`, `electron/smoke.ts`

**Interfaces:**
- Consumes: `pieceByTag(db, tagCode): Piece | null`.
- Produces: `postSale` extension — when a sale line carries `pieceId`, inside the existing sale transaction: assert piece `in_stock` & `active` (throw otherwise), set `status='sold'`, `status_ref_type='sale'`, `status_ref_id=saleId`, append `stock_ledger` `sale` (−weight/−qty). Bulk line (no pieceId) decrements a chosen lot's `remaining_wt_ug` + ledger. `SaleLineInput` gains optional `pieceId`, `lotId`.

- [ ] **Step 1: Smoke steps** — scan→sell a tagged piece: piece flips `sold`, stock ledger shows the exit, sale totals unchanged from existing math; and selling an already-`sold` piece throws. (Review Focus: double-spend.)
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: Commit** `feat: sell tagged piece by scan`.

### Task 12: Move piece status

**Files:** Modify `electron/inventory.ts` (`moveStatus`), `electron/ipc/inventory.ts`, `electron/smoke.ts`

**Interfaces:**
- Produces: `moveStatus(db, input: MoveStatusInput): Piece` — one txn: allowed transitions `in_stock↔repair`, `in_stock→damaged`, `in_stock→sold` (via sale only — reject direct), reject moves on `active=0`; append `stock_ledger` with the status ref; `audit_log`.

- [ ] **Step 1: Smoke steps** — move `in_stock→repair→in_stock` ok; `sold→in_stock` rejected; direct `in_stock→sold` rejected.
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: Commit** `feat: piece status moves`.

### Task 13: Physical audit by scan

**Files:** Modify `electron/inventory.ts` (`auditRun`), `electron/ipc/inventory.ts`, `electron/smoke.ts`

**Interfaces:**
- Produces: `auditRun(db, input: AuditInput): { missing: Piece[] }` — returns `in_stock & active` pieces whose `tag_code` is NOT in `seenTagCodes`. Marking them missing is a confirmed second call `auditConfirmMissing(db, pieceIds)` that moves each to `damaged`? **decision:** add status `missing` to the enum in Task 4; confirm moves `in_stock→missing` + `stock_ledger audit_missing`. Only `in_stock` eligible.

- [ ] **Step 1: Smoke steps** — with 3 in_stock + 1 sold piece, scanning 2 tags returns exactly the 1 unscanned in_stock piece as missing (never the sold one); confirm moves it to `missing` with a ledger row. (Review Focus: audit scope.)
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: Commit** `feat: barcode physical audit`.

### Task 14: Stock balance query

**Files:** Modify `electron/inventory.ts` (`stockBalance`), `electron/ipc/inventory.ts`, `electron/smoke.ts`

**Interfaces:**
- Produces: `stockBalance(db, itemId): { bulkUg:number; pieceCount:number; pieceUg:number }` derived from lots (`remaining_wt_ug`) + `in_stock active` pieces. Used by UI and reports in place of the dropped counters.

- [ ] **Step 1: Smoke step** — after inflow+convert+sale, assert balance equals bulk remaining + in-stock piece weight/count.
- [ ] **Step 2–4: FAIL → implement → PASS.**
- [ ] **Step 5: Commit** `feat: derived stock balance`.

---

## Phase 6 — Renderer: unified Inventory area

> UI tasks have no component-test rail in this repo; each is verified by `pnpm typecheck` + `pnpm build` and a hand-test line, consistent with phases.md. Use existing `@/components/ui` primitives and obey identity rules.

### Task 15: Design master form + list (replace Items screen)

**Files:** Modify `src/features/items/ItemsScreen.tsx` (or new `src/features/inventory/DesignsScreen.tsx`), `src/app/Shell.tsx` nav.

- [ ] **Step 1:** Build design form with dual labour/sale + wastage rates, stamp dropdowns (gold/silver lists + custom), no stock fields.
- [ ] **Step 2:** `pnpm typecheck && pnpm build` — PASS. Hand-test: create a design.
- [ ] **Step 3: Commit** `feat: design master screen`.

### Task 16: Inflow (bill) screen

**Files:** Create `src/features/inventory/InflowScreen.tsx`.

- [ ] **Step 1:** Bill header (supplier/date/doc-type/bill-no) + lines (design pick, stamp, gross/less/net µg inputs at 5 dp, bhav, panni) → `invoke(CH.billsCreate)`.
- [ ] **Step 2:** typecheck+build PASS; hand-test a 2-line bill, confirm lots appear.
- [ ] **Step 3: Commit** `feat: inflow screen`.

### Task 17: Conversion window + label print

**Files:** Create `src/features/inventory/ConvertModal.tsx`; reuse existing label printer (`electron/labels.ts`).

- [ ] **Step 1:** From a lot, enter N piece drafts (gross/less/net/panni, single/pair), live "remaining after carve", submit → `convertLot` → print tags (existing Code-128 label path).
- [ ] **Step 2:** typecheck+build PASS; hand-test carve + remaining stays untagged.
- [ ] **Step 3: Commit** `feat: tag conversion window`.

### Task 18: Stock register — lots + pieces + status + audit

**Files:** Create `src/features/inventory/StockScreen.tsx` (replaces old Stock + Catalog merge); fold catalog photos in.

- [ ] **Step 1:** Design list → expand to lots (remaining) + pieces (tag/weight/status), status-move dropdown, and an "Audit (scan)" mode calling `auditRun`/confirm.
- [ ] **Step 2:** typecheck+build PASS; hand-test status move + audit-missing.
- [ ] **Step 3: Commit** `feat: unified stock register with audit`.

### Task 19: Sale screen scan-to-fill

**Files:** Modify `src/features/sale/SaleScreen.tsx`.

- [ ] **Step 1:** A tag-scan input resolves `pieceByTag` → fills a sale line (weights/labour-sale/wastage-sale/rate) with `pieceId`; bulk path unchanged.
- [ ] **Step 2:** typecheck+build PASS; hand-test scan→sell flips piece to sold.
- [ ] **Step 3: Commit** `feat: sell by tag scan`.

### Task 20: Ageing + bhav-history report

**Files:** Modify `electron/reports.ts` or new `electron/ageing.ts`, Reports screen tab, CSV via `electron/export.ts`.

- [ ] **Step 1: Smoke step** — assert a lot/piece bought N days ago reports correct age buckets + recorded bhav.
- [ ] **Step 2:** implement query + screen + CSV; smoke PASS; typecheck+build PASS.
- [ ] **Step 3: Commit** `feat: stock ageing + bhav history report`.

---

## Final

- [ ] Update `phases.md`, `memory.md` (new item/lot/piece shape, µg unit), `PLAN.md` progress log.
- [ ] Full `pnpm test` + full smoke run + `pnpm build` green.
- [ ] Whole-branch review.
