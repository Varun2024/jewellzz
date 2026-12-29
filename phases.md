# Phases

> Purpose: MVP is Phases 0–2. Everything else is post-launch. Each phase has an explicit trigger to advance.

## Phase 0 — Scaffold & masters

- [x] Vite + React + TS + Electron shell boots (build green; launch pending on-machine verify)
- [x] better-sqlite3 wired, WAL mode, FK on
- [x] Schema for: `companies`, `settings`, `parties`, `items`, `audit_log` (metals + item_categories dropped — category+stamp on `items` covers it, per client)
- [x] SQL-file migrator + seed script (no drizzle-kit; sql files + `_migrations` table)
- [x] Backup harness: manual "Backup now" IPC + daily cron 02:00 + shutdown copy + retention 14
- [x] Restore script (`scripts/restore.ts`)
- [x] Tailwind + base layout with sidebar (shadcn deferred; not needed for scaffold)
- [ ] Masters CRUD screens — pushed to Phase 1 (only list IPCs exist so far; forms come with inventory UI)

**Trigger to advance:** app launches, IPC ping returns, seed data visible via master list IPCs. Restore drill runs on Node 22 / VS-equipped machine (or defer until CLI need arises).

## Phase 1 — Inventory + stock

- [x] Items list, add, edit (SKU, category, unit, stamp, HSN, GST %, labour, wastage, opening stock)
- [x] Parties CRUD (opening cash + opening metal)
- [x] Stock register view + click-through adjustment form
- [x] FTS5 search across items and parties, wired to top bar with `/` shortcut
- [x] Stock adjustment (loss/gain) with reason + history + audit
- [ ] Hand-test on dev machine (add 20+ items, verify search + adjust)

**Trigger to advance:** hand-test passes, no crashes on rapid entry.

## Phase 2 — Sale + purchase + ledgers (MVP finish line)

- [x] Cash + metal + party ledger tables (append-only, contra-reversal ready)
- [x] Sale screen: keyboard-first, multi-item, GST split (CGST+SGST / IGST auto), old-gold, cash/bank/old-gold payment split, F9 post+print
- [x] Sale post = one SQLite txn (line math + stock decrement + ledger writes + bill number + audit)
- [x] Purchase screen (supplier + lines + cash/bank payment)
- [x] A5 GST invoice PDF via pdfkit, opens in default viewer to print
- [x] Sales + purchase register CSV export (Excel opens directly)
- [x] Hand-test end-to-end on dev machine — automated via `electron/smoke-cli.ts` (headless Electron runner invokes `runSmokeTest`). 60/60 steps green: parties, items, stock, FTS5, purchase, intra+interstate sales incl. old-gold, karigar issue/receive/pay, approvals/repairs/orders pipelines, refining send/receive/cancel/guards, A5 invoice PDF, CSV exports (sales/purchases/GSTR-1/3B/HSN), backup. **Visual QA of migrated v2 screens still needs eyes.**

**Trigger to advance:** hand-test passes. Shop can open.

**→ Ship to production here. Everything below is post-launch.**

## Phase 3+ (post-launch, priority order)

3. [x] Karigar module (issue/receive/ledger + labour payment)
4. [x] GST reports (GSTR-1 per-(invoice,rate) B2B/B2C, GSTR-3B summary, HSN summary — inline views + CSV exports)
4b. [x] Settings + metal rates (Company details + daily gold/silver rates per stamp; auto-fill on sale + purchase; live status bar)
5. [x] Approval, repair, order — 3-tab Jobs screen (Kanban icon); stateful slips with status pipelines; approvals affect stock, repairs + orders touch ledgers on delivery/advance
6. [x] Refining — Recycle icon; send scrap → receive purified w/ loss + charges; contra-reversible cancel; refining loss absorbed by shop (visible in metal_ledger net)
7. [x] Tagging + cataloging — Catalog grid screen (Images icon); `photo://` custom protocol for local file loads; item detail modal with photos + collections + comma-tags editors; A4 label sheet with Code-128 barcodes via bwip-js + pdfkit (3×8 grid, 24 per page, bulk-select from catalog)
8a. [x] User roles + PIN auth — `users` table + scrypt-hashed PINs; owner seeded (PIN `1234`); PIN LoginScreen boot gate; role gate whitelist on 20+ owner-only channels (settings edits, deletes, exports, backup, karigar pay, refining, labels); audit_log actor = current user; Users card in Settings; current user + sign-out in status bar.
8b. [ ] Multi-company — deferred (single-shop MVP doesn't need it). Would require `company_id` FK on nearly every row + a company switcher. Revisit when a real second-shop customer asks.
9. [ ] E-way bill JSON export
10. [ ] Bill format editor
11. [x] Purchase register screen — tabbed under Purchase (New / Register). Date range + supplier filter, settled/due pills, running totals in header. Backend `purchasesList` IPC was already in place.

## Phase 6 — Inventory redesign (2026-12-10, branch `feat/inventory-redesign`)

- [x] Weights migrated mg→µg everywhere (migration 0010 ×1000; µg helpers in `shared/weight.ts`/`lib/format.ts`)
- [x] Design-master `items` with dual labour/wastage purchase+sale rates
- [x] New tables: `purchase_bills`, `stock_lots` (bulk by weight), `pieces` (tagged single/pair), `stock_ledger` (append-only) — migrations 0011/0012 (0012 backfills opening stock into lots)
- [x] Handlers (one txn, append-only, audit_log): postPurchaseBill, convertLot ↔ reverseConvert, moveStatus, auditRun/auditConfirmMissing, stockBalance, pieceByTag, piecesList, lotsList, ageing
- [x] Piece sale via `postSale` pieceId → releaseSoldStock atomic double-sell guard
- [x] Screens: design master, Inflow, ConvertModal (+Code-128 tag print), unified Stock register (lots+pieces+status+scan-audit), sale-by-scan, ageing Reports tab
- [x] On-hand display derived from lots+pieces (`ON_HAND_SQL`), not the legacy counter
- [x] 20-task SDD plan executed task-by-task + whole-branch review; `pnpm test` 32/0, smoke 73/0, typecheck + build green
- [ ] Deferred (Task 5b): drop legacy `items.stock_qty/stock_wt_ug` once old F2/F3 sale/purchase paths retire (metal-ledger rework = separate follow-up project)

**Trigger to advance / merge:** whole-branch review clean (done), gates green (done). Merge to `main` is a human decision (shared branch).

## Backlog — suggested surfaces (2026-12-25, order not decided)

- [x] **Invoice designer** — sidebar → Invoice design: four templates (ledger / classic / compact / letterhead), paper A5 / A4 / thermal 80 mm, accent colour, typeface, own logo, which columns and details show, footer and terms, live preview drawn by the real PDF renderer. Saved in `settings.invoice_design`; applies to bills and estimates printed afterwards. (2026-12-28)
- [x] Bill correction — Sale → bills: cancel (contra rows, stock back, bill keeps its number) and correct (cancel, then re-issue with the next number, `replaces_sale_id`). Any staff member. (2026-12-28)
- [x] Estimate slip — "Estimate only" on the sale screen prints the draft as an ESTIMATE PDF; posts nothing, uses no bill number (2026-12-25)
- [x] Day close — Reports → Day close: day summary, expected drawer vs counted, one sealed record per day, then backup (2026-12-25)
- [x] Tag label printing — already existed (`labels.print`, Catalog + Tag flow)
- [x] Sale return — Sale → bills → return…: whole lines at bill price, optional deduction, refund (cash / bank) and / or credit; credit note `CN-####` (2026-12-28). Not done: part-weight returns, credit notes listed in GSTR-1 / HSN (GSTR-3B is netted).
- [x] Customer orders — already existed (orders pipeline with advance and status)
- [ ] Opening stock import from a spreadsheet
- [x] Share a bill as PDF — "show PDF in folder" after posting (2026-12-25)

## v0.1.1 field feedback (2026-12-28) — built on `feat/suggested-surfaces`, not yet released

Source: two handwritten feedback pages plus the owner's follow-up message. Item 1 (payment / deposit / conversion logic) was withdrawn, then partly revived as item 16.

- [x] 2 · Tag code starts with the design's SKU (`electron/tagcode.ts`)
- [x] 3 · Panni is typed per tagging session; the global Settings default is removed
- [x] 4 · Stones on a receive line (carats × ₹/ct, owed as cash; stored on the lot — migration 0016)
- [x] 5 · Untagged weight on the Tag lot card drops live as pieces are entered
- [x] 6 · Count also checks untagged lots — weighed vs book, **display only** (posts nothing)
- [x] 7 · Metal rates are plain type-in boxes (Enter / Tab saves)
- [x] 8 · Receive: Enter adds a line only from the last input of the last line
- [x] 9 · Design / supplier / lot pickers are search lists (`components/ui/Picker.tsx`)
- [x] 10 · New design is a popup (`features/masters/DesignModal.tsx`)
- [x] 11 · Stamp formula is a setting — Settings → Stamps & purity (`settings.purity.get/set`)
- [x] 12 · Untagged lots show supplier + bill (Register, Tag, Count)
- [x] 13 · GST bill on receive needs supplier GSTIN + taxable value + GST %; tax is owed as cash
- [x] 14 · Changelog on the Dev screen (`features/dev/changelog.ts`)
- [x] 15 · Every stamp dropdown reads the Settings stamp list (Designs, rates, sale old-gold included)
- [x] 16 · Party balances cross zero; payments go both ways; conversions follow the source pot's sign
- [x] 17 · Amounts show as whole rupees; per-gram rates keep paise; 5 decimals for metal only
- [x] 18 · Party popup (`features/masters/PartyModal.tsx`) from Parties, the party ledger, Receive and Sale
- [x] 19 · Sale buyer and item boxes open their full list on focus
- [x] 20 · Catalogue is in the sidebar; design thumbnails show in pickers and on sale lines
- [x] 21 · Receive bill number auto-fills with a running `RCV-####` when left blank

Follow-ups the same day: one payment can carry cash and metal each in its own direction; the party movement history moved to its own "audit trail" page; the sidebar collapses to icons.

Not done / known limits:
- GST paid on received bills is recorded on the bill and the party ledger but is **not** fed into GSTR-3B input credit (that still reads the old `purchases` table).
- The count check on untagged lots does not post a correction.
- Smoke no longer writes invoice / estimate PDFs; `printSaleInvoice` and `printEstimate` are covered only by hand.

## Skipped forever (unless explicitly revived)

- LAN/multi-user
- Cloud sync
- Mobile app
- Direct GSP portal API integration
- Tally/Busy handoff (Jewelzz is book of record)
