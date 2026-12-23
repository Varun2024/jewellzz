# v0.1.0 Feedback & Next-Flows — Prioritized Design

**Purpose (read in 5s):** The field-note backlog from v0.1.0 (two handwritten pages, 2026-12-16), grounded against the real codebase, ordered by value × risk. Each item says *what*, *why*, *where it touches*, and *the decision*. Build phase by phase; each phase ships on its own.

**Intent:** Close the gap between the shipped v0.1.0 and how the shop actually runs metal + cash with parties, plus a batch of entry-ergonomics and one data-model extension.

**Locked decisions (from the user):**
- Auto metal↔cash conversion on deposit uses the **live metal rate at deposit time, editable** before posting.
- Panni-weight autofill pulls a **saved default per category/type** (set in Settings), still editable per tag.

**What already exists (reuse, don't rebuild):**
- Party pots + conversion + payment: `electron/party-ledger.ts` (`partyPots`, `postConversion`, `recordPayment`), `shared/party-ledger.ts` (`ConversionInput` metal↔cash with `ratePaisePerG`, `PaymentInput`), channels `partyPots`/`partyConvert`/`partyPay`, UI `src/features/stock/{PartiesLedger,PartyActions}.tsx`. Smoke-covered.
- Receive: `shared/receive.ts` already has `panniWtUg`, `makingPaise`, settlement `method: metal|cash|bank|owing` + `includeMetal`. UI `ReceiveFlow.tsx`.
- Items: `shared/item.ts` already has `labourMode`/`wastageMode` (`ChargeMode = pct|per_gram|per_pcs`) and purchase/sale labour+wastage values.
- Fine metal: `shared/purity.ts` `fineWeightUg(net, cat, stamp) = net × purityFactor`.
- Piece status enum already includes `missing` (`shared/enums.ts`).

**Non-goals:** No new reporting; no multi-currency; no change to GST engine; no rewrite of the append-only ledger model (extend via contra rows only).

## Global Constraints (from `rules.md` / CLAUDE.md)
- Money = integer **paise**; weight = integer **µg** (1g = 1,000,000µg; 1ct = 200,000µg). No floats.
- `cash_ledger`/`metal_ledger`/`party_ledger`/`karigar_ledger` are **append-only**. Reversals = new contra row with `reverses_id`. Never UPDATE/DELETE a ledger row.
- Every mutation writes `audit_log` and, for ledger-affecting ones, adds/updates smoke assertions in `electron/smoke.ts`.
- New IPC follows the `shared/ipc.ts` → `on()` wrapper → renderer `invoke(CH.x)` pattern.

---

## P0 — Quick wins / low-risk ergonomics (ship first, no ledger risk)

1. **Enter adds the next line** *(page1-5)*. In sale + receive line entry, Enter on the last field commits the row and focuses a fresh line. Where: `SaleScreen.tsx`, `ReceiveFlow.tsx`/`ReceiveLineRow.tsx`. Pure UI. Accept: typing a line + Enter yields a new empty line with focus.

2. **Missing-tag undo** *(page1-3)*. Undo a piece marked `missing` during a count. Where: `CountFlow.tsx` + `TagReverse.tsx` pattern; append a contra piece-status event back to `in_stock` (no destructive edit). Accept: mark missing → undo → piece back in stock, audit row for both.

3. **Gated database wipe in Settings** *(page1-8)*. Owner-only destructive "Delete all data" behind: owner role + re-enter PIN + type a confirm phrase. New IPC `settings.wipeDb`. Where: `SettingsScreen.tsx`, new handler. **Claude never runs this** — build + leave for the user. Accept: non-owner can't see it; wrong PIN/phrase aborts; success re-seeds empty DB.

4. **Disabled-fields diagnostic** *(page2-1, the intermittent "form fields disabled, fine after restart")*. Not reproducible in code (all overlays unmount, IPC works). Add lightweight instrumentation: on mount of the main input screens, log to audit/console when an input's `disabled` flips true without a loading state, plus a one-shot state snapshot. Goal: capture the trigger next time, not a blind fix. Accept: a disabled-field event logs enough state to diagnose.

## P1 — Party metal-as-currency flows (high value; builds on existing pots/convert/pay)

5. **Upfront metal/cash deposit workflow + auto conversion** *(page1-1, #10)*. New "Deposit" action in `PartyActions.tsx`: operator enters metal (category/stamp/grossUg) **or** cash; the equivalent other side settles automatically via `postConversion` using the **live metal rate (editable)**. Both directions. Where: thin UI + reuse `postConversion`; prefill `ratePaisePerG` from `metal_rates`. Accept: deposit 11.4g → cash pot moves by fine×rate; deposit cash → metal pot moves by cash/rate; rate override respected; smoke asserts both.

6. **"Leave owing" default + simultaneous settlement** *(page1-6)*. In receive/sale settlement: "Leave owing" checkbox is **checked by default**; the metal-given / cash-paid fields work simultaneously; "Leave owing" **auto-unchecks** the moment any other settlement field is non-empty (and re-checks if cleared). Where: `ReceiveFlow.tsx` settlement block (`method: 'owing'` already exists). Accept: default owing; entering cash flips owing off; clearing it back on.

7. **Cash settled but metal still owed** *(page2-4)*. On a cash purchase where the operator settles the cash leg, record cash as sent **but keep the metal leg open** as a liability. Where: receive settlement logic — `includeMetal: false` path must still leave the metal pot owed, only moving cash. Accept: pay cash, metal pot unchanged (still owed), cash pot reduced; smoke asserts the split.

8. **Separate ledger display: gold / silver / cash** *(page1-7)*. Split the party ledger view into three columns/sections (gold fine, silver fine, cash) instead of one blended list. Where: `PartiesLedger.tsx` — `partyPots` already returns `goldFineUg`, `silverFineUg`, `cashPaise`, `byStamp`. Pure display. Accept: three distinct running balances visible.

## P2 — Fine-metal math on receive (riskiest — changes metal liability)

9. **Wastage into purity → fine; labour separate as cash per gram** *(page2-2)*. Model change: wastage increases **fine metal owed**, not cash. `fine = gross × (purityFactor + wastageFactor)` (e.g. 925 + 10% wastage → ×1.025). Labour stays **cash, per gram on receive**, separate line. Where: new `fineWeightWithWastageUg()` in `shared/purity.ts`, wired into `electron/receive.ts`; reclassify receive's wastage from `makingPaise` (cash) to the metal leg. **Update smoke assertions** — this shifts numbers. Accept: silver 925 / 325.450g / 10% → 333.586g fine owed; labour unaffected by purity; smoke re-pinned.

10. **Labour formula selector (/gm, /pc, %)** *(page2-tip, page1-4)*. Surface `ChargeMode` (already `pct|per_gram|per_pcs`) as an explicit picker in the item form and at receive, plus ensure sale labour+wastage values (`labourSaleValue`/`wastageSaleValue`) are applied at sale. Where: `ItemsScreen.tsx` form, `ReceiveLineRow.tsx`, `SaleScreen.tsx`. Mostly UI exposure of existing fields. Accept: switching mode recomputes; per-gram vs per-pc vs % all post correctly.

11. **Panni-weight autofill on tagging** *(page1-2)*. New Settings default `panniDefaultUg` per category; autofill the panni field (`panniWtUg` already in `receive.ts`) in `TagFlow.tsx` / receive, editable per tag. Accept: tagging a gold piece prefills the gold panni default; override sticks for that tag.

## P3 — Data-model extension (additive, lower urgency)

12. **Stone / diamond item fields** *(page1-9)*. Stone-valued pieces: add `weightRate`, `saleRate`. Diamonds/precious: add `shape`, `colour`, `clarity`. New nullable columns (migration `0013_stone_fields.sql`), `shared/item.ts` extension gated to `category='stone'` (diamond sub-flag), UI fields, zod refine. Accept: stone item saves shape/colour/clarity; gold/silver unaffected.

13. **Retrieve missing stock if found later** *(page2-3)*. When a `missing` piece turns up, recover it — route into a separate inventory bucket/item that holds recovered tags rather than silently re-stocking. Where: pieces/inventory model + `CountFlow`/recovery action. Depends on P0-2. Accept: recovered tag lands in the recovery bucket with provenance.

---

## Sequencing & approach
- **Build order: P0 → P1 → P2 → P3.** Each phase is independently shippable and testable.
- P0 is safe and fast (no ledger math). P1 reuses the proven pots/convert/pay core. **P2 is the one that changes metal liability** — it gets its own careful pass with smoke re-pinning, done after P1 so the deposit/settlement UI is already stable. P3 is additive.
- Every ledger-touching item (P1, P2) extends the append-only model via contra rows and updates `electron/smoke.ts`.
- `verify`/`typecheck`/`build` after each item; smoke suite (Dev screen / CLI runner) green before a phase is called done.

## Open defaults (my calls unless you object)
- Diamond vs plain-stone distinguished by a `stone` item sub-flag (not a new category) — keeps the 4-category model and its CHECK constraints intact.
- DB-wipe confirm phrase: type the shop name. Owner PIN re-entry required.
- Wastage factor stored per item in basis points, same units as purity, so `fine` stays integer-µg.
