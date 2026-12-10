# Inventory Redesign — Design

> Intent: make inventory the clear, correct core of Jewelzz. Replace the single
> fungible "SKU + running qty/weight" model with the two-stage **untagged-bulk →
> tagged-piece** model the owner specified in the Dec-2026 handwritten workflows,
> and fix the operator-facing UI so adding, finding, converting, and selling
> stock is obvious to a non-technical user.

Source of requirements: owner's 7-page handwritten spec (Gold/Silver inventory
workflows, Gold inflow, tag generation/conversion, tag statuses, ledger notes),
Dec 10 2026. Transcribed in the conversation that produced this doc.

---

## Why now

The current `items` table conflates design, pricing template, and live stock
balance in one row, and forces one representation (qty + total weight) onto
inventory that is really two kinds of thing (unique pieces vs. bulk-by-weight).
A barcode sits on the SKU, not on a physical piece, so tags can't identify a
piece, carry its own weight, or track its status. The owner's workflows require
exactly the hybrid model, with an explicit conversion step, so UI polish alone
cannot deliver it.

## Goals

- Two kinds of stock that convert both ways: **untagged bulk lots** (by weight)
  and **tagged pieces** (individual or pair), both under a **design master**.
- Per-piece physical attributes: **gross / less / net** weight, **panni** (packing)
  weight, stamp, purchase date, purchase **bhav** (rate that day), fine-metal content.
- **Separate purchase-rate and sale-rate** for labour and wastage.
- Constrained **stamp lists** per metal (+ custom).
- **Barcode = acronym(item name) + stamp** (+ uniqueness suffix).
- Per-piece **status lifecycle** (in-stock / sold / repair / damaged) with a
  move-status action.
- **Stock-ageing** and **bhav-history** reporting off recorded purchase date + rate.
- **Physical audit by barcode scanner**: scan the case, unscanned in-stock pieces
  flagged missing with a confirm step.
- **5-decimal-gram** weight precision everywhere.
- Usable by a non-technical operator ("three generations" simplicity).

## Non-goals (this redesign)

- **Metal-as-currency ledger rework** (metal as primary source of truth, manual
  metal↔cash conversion, include/exclude-metal toggle) — **scoped as a follow-up
  project** per owner. Inventory lands first. The research into standard Indian-
  jeweller ledger formats belongs to that follow-up.
- Multi-company (already deferred).

## Anti-goals

- Forcing loose/bulk metal into fake "pieces."
- Breaking the existing append-only ledger discipline, integer-money rule, or
  single-transaction-per-posting rule.
- A migration that mutates or discards existing stock data.

---

## Approaches considered

- **A — UI-only cleanup.** Rejected: the two-stage untagged→tagged conversion is
  a schema requirement, not cosmetic. Owner's spec rules it out.
- **B — Every physical thing is a piece row.** Rejected: forces bulk silver/coins
  into fake pieces; largest blast radius; contradicts the owner's explicit
  "untagged bulk" buffer.
- **C — Hybrid: design master + bulk lots + tagged pieces, with conversion
  (CHOSEN).** Matches the owner's workflows one-to-one, migrates non-destructively
  (existing items become designs; existing stock becomes an opening bulk lot),
  and keeps bulk simple while giving pieces real identity, weight, and status.

---

## Decided design

### Precision — canonical unit becomes micrograms (µg)

5 decimals of a gram = 0.00001 g. Store all weights as **integer micrograms**
(1 g = 1,000,000 µg) — supersedes the current milligram unit. Clean SI integer,
covers 5 dp with headroom, no float. Conversions: `gms → 1,000,000 µg/unit`,
`carat → 200,000 µg/unit` (1 carat = 0.2 g). Money (paise), GST (basis points)
unchanged. **This touches every `*_mg` column, `lib/format.ts`, `txn.ts`, and the
money-math tests** — called out in the plan as a mechanical first step.

### Tables (summary — full DDL in the plan)

**`items` → design master** (template, one row per design, not per physical thing)
```
id, sku, name, category(gold|silver|stone|artificial),
default_unit(gms|carat|pcs), default_stamp(nullable),
hsn, gst_bp, tags,
labour_mode, labour_purchase_value, labour_sale_value,
wastage_mode, wastage_purchase_value, wastage_sale_value,
created_at, updated_at
```
(photos / collections already FK to items — unchanged. stock_qty / stock_wt_mg
columns removed; balance is now derived.)

**`purchase_bills`** — inflow header (the "bill format window")
```
id, party_id(supplier), bill_no, doc_type(gst|challan), bill_date,
created_at
```

**`stock_lots`** — untagged bulk, by weight (the "buffer / untagged inventory")
```
id, item_id, purchase_bill_id, stamp,
received_wt_ug, remaining_wt_ug, panni_wt_ug,
fine_wt_ug,                         -- pure-metal content (net × purity)
purchase_date, purchase_bhav_paise, -- rate per gram that day, for ageing/bhav history
status(available|exhausted), created_at
```

**`pieces`** — tagged individual or pair
```
id, item_id, source_lot_id(nullable), tag_code(unique), kind(single|pair), qty(1|2),
stamp, gross_wt_ug, less_wt_ug, net_wt_ug, panni_wt_ug, fine_wt_ug,
labour_mode, labour_purchase_value, labour_sale_value,
wastage_mode, wastage_purchase_value, wastage_sale_value,
purchase_date, purchase_bhav_paise,
status(in_stock|sold|repair|damaged),  status_ref_type, status_ref_id,
created_at, updated_at
CHECK: net_wt_ug = gross_wt_ug - less_wt_ug ; qty = 1 for single, 2 for pair
```

**`stock_ledger`** — append-only, every movement for lots AND pieces
```
id, ts, actor, item_id, lot_id(nullable), piece_id(nullable),
ref_type(purchase|convert|convert_reverse|sale|adjust|audit_missing|repair|damage),
ref_id, delta_wt_ug(signed), delta_qty(signed), note
```
Stock balance is reconstructable from this log — restoring the append-only
discipline inventory currently lacks. No mutable counter.

### Core flows

1. **Inflow** → `purchase_bills` + one `stock_lots` row per line (untagged bulk),
   with purchase date + bhav + fine-metal content computed. Appends `stock_ledger`
   `purchase` rows. Inside one transaction.
2. **Conversion (tag generation)** → from a lot, carve **some or all** weight into
   N `pieces` (single or pair); remainder stays on the lot (`remaining_wt_ug`
   decremented). Generate `tag_code`, print barcode label. Reverse
   (`convert_reverse`) melts a piece back into a lot. One transaction; appends
   `stock_ledger`.
3. **Sale** → scan `tag_code` → piece's weights/labour/wastage/rate fill the line;
   piece flips to `sold`; its weight/qty leaves stock via `stock_ledger`. Bulk
   sale: pick design + lot, enter weight. Keeps existing single-txn + bill-number
   + cash/metal/party ledger writes; stock movement now also writes `stock_ledger`.
4. **Status move** → dropdown on a piece: in_stock → sold / repair / damaged (and
   back where valid). Append-only `stock_ledger` + piece status update in one txn.
5. **Physical audit** → barcode-scan session marks pieces seen; unscanned
   `in_stock` pieces are listed as **missing**, operator confirms, writes
   `audit_missing` adjustments.

### Barcode / tag code

`acronym(name) + stamp + running-suffix`, unique. e.g. `RING-22K-0042`. Acronym
rule and suffix width settled by the builder; must be scanner-friendly (Code-128,
already used).

### Labels / unit display

Labels and all weight displays show grams to 5 dp (µg → g). Carat items show
carat. `lib/format.ts` gains µg helpers; mg helpers removed or redirected.

---

## Migration / rollout (non-destructive)

Migration `0010`:
- Add new tables; convert `*_mg` columns to `*_ug` (×1000 backfill) across items,
  ledgers, sale/purchase lines.
- Each existing `items` row → a design master; its current `stock_qty`/`stock_wt_mg`
  → one **opening `stock_lots`** row (untagged bulk) + an opening `stock_ledger`
  row. Nothing is unique-ized automatically; tagging is opt-in per design.
- Existing sales/purchases keep working against the µg columns.
Smoke suite gains lot/piece/convert/status/audit steps and µg assertions.

## What's left to the builder

- Exact DDL, indexes, and the `on()`/zod schema additions in `shared/`.
- Acronym algorithm + tag-code uniqueness suffix.
- Fine-metal purity factors per stamp (22k=0.916, 92.5=0.925, etc.) — table or constants.
- Whether "pair" is one piece row (`qty 2`) or two linked rows — **decided: one row,
  `kind=pair`, `qty=2`** (per owner).
- UI: merge Items/Stock/Catalog into one Inventory area (design list → expand to
  lots + pieces; add-stock, convert, adjust, audit, sell-by-scan).

## Open confirmations (non-blocking)

1. **"Less weight"** = non-metal deduction so `Net = Gross − Less` (stones/beads/
   thread). Working assumption; owner to confirm against the Gold workflow image.
2. Silver workflow omits an explicit "net weight" step — assume Net = Gross − Less
   still applies (less may be 0 for plain silver).
