# Memory

> Purpose: session resumption cheatsheet. Read first on any new session.

## Project identity

Jewelzz — offline single-PC Electron app for a jewellery shop. Regular GST, A5 bill, old-gold in.

## Locked decisions

- Stack: Electron + React + TS + Vite + better-sqlite3 + Drizzle + Tailwind + shadcn/ui
- Money = integer paise. Weight = integer micrograms (µg; 1 g = 1,000,000). Never float.
- Ledgers are append-only. Reversals via contra rows.
- Sale hot path uses raw prepared SQL, not Drizzle.
- One SQLite transaction per sale, WAL mode, FK on.
- MVP = Phases 0–2. Ship after Phase 2, iterate post-launch.
- Single company hardcoded in MVP. Multi-company post-launch.
- No auth in MVP. Single user.
- Bill format: one fixed A5 GST invoice template.
- Item shape (no separate `metals` master — category + stamp on item is the full spec):
  - `category` enum: `gold | silver | stone | artificial`
  - `unit` enum: `gms | carat | pcs`
  - `stamp` text, nullable — required when `category in (gold, silver)`, null otherwise. Examples: `22k`, `20k`, `18k`, `925`.
  - `labour_mode` enum: `pct | per_gram | per_pcs` + `labour_value` (int; pct in basis points, per_gram/per_pcs in paise)
  - `wastage_mode` enum: `pct | per_gram | per_pcs` + `wastage_value` (same units as labour)
  - Sale line inherits item defaults but every field is overridable at bill time.
- Carat/gram conversion: canonical weight is micrograms (rules.md). Stones may be *entered* in carat and *billed* in grams — UI toggles the display and does the conversion at input/output. `1 carat = 200,000 µg` fixed constant. Store µg, show whichever unit the operator picked. No separate stored "carat" value.

## What's built

- [x] PRD.md, README.md
- [x] Kickoff docs (PLAN, architecture, rules, phases, design, memory)
- [x] Phase 0 scaffold — Electron + Vite + React shell, better-sqlite3 wired (WAL, FK on), migrations runner, seed, backup (manual + daily cron 02:00 + shutdown copy), restore script, Tailwind + sidebar layout, `app.ping` IPC round-trip.
- [x] Phase 0 launch verified — window opens, IPC round-trip works.
- [x] Phase 1 — Parties CRUD, Items CRUD (category-aware stamp), Stock register + adjustments with history, FTS5 global search bar, F2–F10 shortcuts + `/` for search. All mutations audit-logged.
- [x] Phase 2 — Sale (F9 post+print), Purchase, three ledger tabs (cash/metal/party), CSV register exports, A5 GST invoice PDF via pdfkit → default viewer. Sale/purchase math in `electron/txn.ts` runs single SQLite txn.
- [x] Loading + error handling across every screen. `src/lib/useAsync.ts` + `src/components/Status.tsx`. Dev screen (F11) runs `electron/smoke.ts` for end-to-end verification with assertions on every derived total + ledger balance; deletes its own rows after.
- [x] Phase 3 karigar — dedicated `karigars` master + issue/receipt slips + `karigar_ledger` (metal + cash) + F8 Karigar screen with 4 tabs + inline pay-labour action. Smoke covers full cycle including wastage settlement.
- [x] Ledger-modern design system — Fraunces + General Sans + JetBrains Mono, parchment base + burnished gold accent, torn-ledger totals block, gold-dot sidebar, italic small-caps section labels, gold sweep loading bar. Applied to app + invoice PDF.
- [x] Brand identity — J-scale SVG mark (Fraunces J-hook + hanging pan + gold gem), `jewelzz` Fraunces italic wordmark, favicon = same SVG. `LogoMark` / `Wordmark` / `Logo` components in `src/components/Logo.tsx`. Same mark rendered with pdfkit primitives on invoice PDF.
- [x] Icon system — `@phosphor-icons/react` (regular weight; fill for active nav). Nav icons, category badges (gold/silver/stone/artificial), ledger direction arrows, first-launch hint lightbulb.
- [x] Idiot-proof pass — plain-English OwesIndicator cards on party + karigar ledgers, colored category badges everywhere, first-launch keyboard hint bar (localStorage-remembered).
- [x] Settings + rate management — `metal_rates` table (gold/silver × stamp), Settings screen with click-to-edit rates + Company details, auto-fill on Sale + Purchase, live Au22k/Ag925 in status bar footer (30s poll).
- [x] Approval / Repair / Order pipelines (Phase 3 #5). Migration 0006. `electron/pipelines.ts` — createApproval decrements stock; resolveApproval restores stock on returned/cancelled, keeps out on sold. createRepair (no stock impact — customer material); guarded status transitions; deliverRepair writes cash_ledger + party_ledger. createOrder + receiveOrderAdvance (cash_ledger debit + party_ledger credit) + updateOrderStatus. Jobs screen (Kanban icon, no F-key) with 3 tabs. Smoke covers full cycle for each + double-delivery rejection.
- [x] Refining (Phase 3 #6). Migration 0007 = `refining_lots` (sent/received/loss/charges/status enum). `electron/refining.ts` — sendRefiningLot writes metal_ledger credit + party_ledger metal debit; receiveRefiningLot writes metal_ledger debit for received-only (loss stays as shop cost visible in net) + party_ledger credit at SENT weight (settles debt — refining loss is expected and absorbed by shop) + optional cash & party_ledger for charges; cancelRefiningLot uses `reverses_id` contra rows. Refining screen (Recycle icon, no F-key) with Send form + inline Receive form showing live loss % + charges balance. Smoke = 9 new steps (loss invariant, double-receipt guard, cancel-restores-metal).
- [x] Tagging + Cataloging (Phase 3 #7). Migration 0008 = `item_photos`, `collections`, `item_collections`, `items.tags` TEXT column. Photos live at `%APPDATA%/jewelzz/photos/<uuid>.<ext>`; DB stores only the basename. `photo://` custom protocol registered as privileged/standard/secure via `protocol.registerSchemesAsPrivileged` at module init, then `protocol.handle` in `registerPhotoProtocol()` — `<img src="photo://{filename}">` loads the actual file via `net.fetch(pathToFileURL(...))`. Path-traversal guard: only `path.basename()` is honoured. Catalog screen (Images icon, no F-key) with search + collection filter + item card grid (auto-fill 180px), selection checkboxes for bulk label print. Detail modal for photos (add via native file dialog, delete, make-primary) + comma-tags + collection chip toggles. Labels via `bwip-js` Code-128 → pdfkit A4 sheet (3 cols × 8 rows = 24/page) with name + category + weight + barcode + SKU per label.
- [x] GST reports — `electron/gst.ts` (GSTR-1 per-rate B2B/B2C, GSTR-3B summary, HSN summary) + Reports screen tabs + CSVs.
- [x] User roles + PIN auth (Phase 3 #8a). Migration 0009 = `users` (id, name, role enum owner|counter, pin_hash+pin_salt hex, active). `electron/auth.ts` — scrypt (N=16384) via `node:crypto`; `ensureOwner()` seeds `Owner`/PIN `1234` on first boot; `OWNER_ONLY_CHANNELS` whitelist blocks counter role from settings edits, deletes, exports, backup, karigar pay, refining, label print, users mgmt. `on()` wrapper calls `assertRole()` on every IPC (except `OPEN_CHANNELS` = auth.list/whoami/login + app.ping). `audit_log.actor` now = `currentActor()` (current user's name, `'system'` before login). LoginScreen at App boot: user tile picker → 4-digit PIN pad → welcome. Users card in Settings (add / change PIN / deactivate, guard against deactivating last owner). Current user + sign-out in status bar.
- [x] **Inventory redesign (2026-12-10, branch `feat/inventory-redesign`).** Weights migrated **mg→µg** (migration 0010, ×1000; `1 g = 1,000,000 µg`, `1 carat = 200,000 µg`; `shared/weight.ts` + `lib/format.ts` helpers `gramsToUg`/`caratToUg`/`ugToGrams`/`UG_PER_GRAM`/`UG_PER_CARAT`/`ugPerUnit`). New model: `items` = **design master** (gains dual rates `labour_purchase_value`/`labour_sale_value`/`wastage_purchase_value`/`wastage_sale_value` + modes); `purchase_bills`; `stock_lots` (untagged bulk by weight, `remaining_wt_ug`); `pieces` (tagged single qty1 / pair qty2, `tag_code` ACR-STAMP-0042, status in_stock|sold|repair|damaged|missing, `active`); `stock_ledger` (append-only movements) — migrations 0011/0012 (0012 backfills opening stock → one lot per item with stock>0, `MAX(stock_wt_ug,0)` clamp). Handlers (all one txn, append-only, audit_log inside): `postPurchaseBill`, `convertLot` (lot→pieces, weight-conserving, over-carve guard), `reverseConvert` (double-reverse guard), `moveStatus`, `auditRun`/`auditConfirmMissing`, `stockBalance`, `pieceByTag`, `piecesList`, `lotsList`, ageing report. Piece sale: `postSale` line carries `pieceId` → `releaseSoldStock` atomic `UPDATE…WHERE status='in_stock' AND active=1` + `changes!==1` throw (double-sell guard). Purity: `fineWeightUg`/`purityFactorBp` (SILVER_BP has 925/999 + aliases). New screens: design master (ItemsScreen), Inflow, ConvertModal, unified StockScreen (lots+pieces+status+scan-audit, replaces old Stock+Catalog-stock), sale-by-scan, ageing Reports tab. **On-hand display is DERIVED** (SUM available-lot remaining + in_stock active piece gross; qty = SUM(qty)) via `ON_HAND_SQL` in catalogGrid/itemsList — NOT the legacy `items.stock_qty/stock_wt_ug` counter (which old F2/F3 sale/purchase still write in the interim; its DROP deferred to "Task 5b" once F2/F3 retire). Smoke suite: 73 steps. Gotcha: run smoke via `pnpm build:electron && npx electron dist-electron/electron/smoke-cli.js` (Electron segfaults at exit AFTER printing "N passed" — benign on Windows; the printed line is the signal).
- [ ] Deferred: multi-company (Phase 3 #8b) — YAGNI for single-shop MVP. Would need `company_id` FK on nearly every table + a company switcher. Revisit only when a real second-shop customer asks.
- [ ] Phase 3 continued = e-way bill JSON, bill format editor.

## What's not built yet

Everything after the docs. Next concrete step: Phase 0 scaffold (see phases.md).

## Non-obvious gotchas

- **better-sqlite3 native build on Windows.** Dev machine runs Node 24, but better-sqlite3 ships no Node 24 prebuild → falls back to node-gyp → needs Visual Studio Build Tools. Workaround used: manually ran `prebuild-install --runtime=electron --target=33.4.11 --arch=x64` inside `node_modules/.pnpm/better-sqlite3@*/node_modules/better-sqlite3` to fetch the electron-v130 prebuild. That binary works when loaded by Electron but NOT by system `node`/`tsx`. Consequence: **CLI scripts (`pnpm migrate:run`, `pnpm seed`, `pnpm backup`, `pnpm restore`) will not run under Node 24** — they need either Node 22 LTS installed or VS Build Tools. Migrations run automatically at Electron startup, so this isn't blocking. Revisit if we need CLI access to the DB.
- pnpm 11 quirks locked in: `pnpm-workspace.yaml` has `verifyDepsBeforeRun: false` (stops re-running install on every script) and `allowBuilds: {better-sqlite3, electron, esbuild}`. `.npmrc` has `block-exotic-subdeps=false`.
- **Electron binary must be manually installed** after `pnpm install` on this machine: `cd node_modules/.pnpm/electron@*/node_modules/electron && node install.js`. pnpm's approve-builds gate blocked the auto-postinstall on first run. Symptom: `Electron failed to install correctly` on launch.
- **`postinstall` runs `scripts/ensure-native.mjs`** which re-fetches the better-sqlite3 electron prebuild if the `.node` binary is missing. Any `pnpm install` that wipes `build/Release/better_sqlite3.node` will auto-recover on the next `pnpm install`. If Electron binary also missing after install, also re-run its `install.js` manually.
- `@electron/rebuild` was dropped from deps because a git-URL subdep tripped pnpm 11's exotic-subdep block. Not needed as long as we keep using the electron prebuild path above.
- FTS5 requires SQLite compiled with the extension — better-sqlite3 ships it.
- Thermal printer path is not MVP; A5 laser/inkjet via system print dialog is.
- Indian number grouping (`1,23,456`) — use `Intl.NumberFormat('en-IN')`, not the default `en-US`.
- GST invoice needs: seller GSTIN, buyer GSTIN (or "URP"), place of supply, HSN per line, tax split (CGST+SGST intra-state, IGST inter-state).

## Deferred / to-decide later

- E-way bill (post-launch, JSON export only)
- Barcode hardware model (post-launch, at tagging phase)
- Roles (post-launch)
- Tally/Busy handoff — decided NO, Jewelzz is book of record

## Session resumption checklist

1. Read `PLAN.md` progress log (bottom)
2. Read this file's "What's built" section
3. Check current phase in `phases.md`
4. Run `pnpm dev` and confirm app boots (once scaffolded)
