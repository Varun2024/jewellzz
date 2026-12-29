# Jewelzz — How to use it (v0.1.3)

A short, practical guide for the shop counter. Everything works offline.

---

## 1. Getting started

**Install.** Run `Jewelzz-0.1.3-setup-x64.exe`. Windows may show "Windows protected your PC" — click **More info → Run anyway** (the app is not code-signed yet). Installing over an older version keeps all your data. **Take a backup first** (section 12): this version updates the database when it first starts.

**Sign in.** Pick your name, type your PIN on the keypad (or the keyboard), then press the tick or Enter.
A fresh install has one user: **Owner**, PIN **1234**. Change it in Settings → Users & PINs.

**The screen.**

| Where | What it is |
|---|---|
| Left sidebar, top | The working screens: Today, Sale, Stock, Catalogue, Parties, Jobs, Workshop, Ledgers, Audit trail |
| Left sidebar, bottom | Invoice design, Settings, Backup, Dev |
| Top right | Search box for items and parties |
| Bottom bar | Counter status, today's gold and silver rate, who is signed in |

**Make room.** Click the logo, or any empty part of the sidebar, to fold it down to icons. Click again to open it.

**Useful keys**

| Key | Does |
|---|---|
| F2 | Open Sale |
| F4 | Open Stock |
| F5 | Open Ledgers |
| F8 | Open Workshop |
| F9 | Post the sale and print |
| F10 | Backup |
| / | Jump to search |
| Ctrl + Space | Quick jump box (also opens Reports) |
| ? | Show all shortcuts |

Owners see every screen. Counter staff do not see Today, Ledgers, Audit trail, Invoice design, Settings, Backup or Dev.

**Lists and buttons.** Every list in the app follows the same rules: figures, dates and codes stay on one line, only the description wraps, and the buttons for a row sit at its right end. The main action is the gold button; **Cancel** is always red.

---

## 2. First-time setup (owner)

Open **Settings** and work down the page.

1. **Company** — shop name, GSTIN, state code, address. These print on every bill.
2. **Metal rates** — today's rate per gram for each gold and silver stamp. Type straight into a rate; Enter or Tab saves it. Update them each morning.
3. **Stamps & purity** — the list of stamps (22k, 925, …) and the purity % of each. Every stamp dropdown in the app reads this list. A stamp already in use cannot be removed.
4. **Printing** — tick **Print bills and estimates directly** to send bills straight to a printer with no preview window. Pick the printer and press **Print a test bill**. If the printer refuses a bill, the PDF opens instead so you can still print it by hand. Tag labels always open as a PDF.
5. **Sound** — optional. Soft tones for a posted bill, a save, an error.
6. **Users & PINs** — add staff, change a PIN, deactivate someone who has left.

Then open **Invoice design** (section 10) to set how your bills look.

---

## 3. Stock

Open **Stock** (F4). The home view is the register: every design with what is on hand. From here you open **Receive**, **Tag**, **Count**, **Old gold**, **Damaged**, or **How it flows**.

**New to the app? Open Stock → How it flows first.** It is a one-page picture of the three places stock sits (untagged lots, tagged pieces, old gold and silver), everything that comes in and goes out, and which screen records each move.

Wherever you pick a design, supplier or lot, click the box to see the whole list, or type to narrow it.

### 3.1 Receive — goods coming in from a supplier

1. Pick the **supplier**, or choose **＋ New supplier** at the foot of the list.
2. Enter the **date**. Leave **bill / challan no.** blank to use the shop's next running number (RCV-0001, …), or type the supplier's own number.
3. Choose **Non-GST** or **GST**. For a GST bill a strip appears:

    - **Supplier GSTIN** — must be on the party. Use **＋ add GSTIN** if it is missing.
    - **The value** — choose **excludes GST** (you type the taxable value) or **includes GST** (you type the bill total and the app works the tax back out).
    - **GST %** — the tax is added to what you owe in cash.

4. Fill one line per item:

| Column | What to enter |
|---|---|
| Item | Pick the design, or **＋ New design** to create one in a popup |
| Stamp | Purity, e.g. 22k or 925 |
| Gross / Less | Weight in grams. Net = gross − less |
| Wastage % | Wastage charged by the supplier. It is owed as **metal**, not cash |
| Labour | A rate and how it is charged: **₹/g**, **₹/pc** or **%** of metal value |
| Bhav | Rate per gram of fine metal. Pre-filled from today's rate |
| ＋ stone | Stones bought with the line: **by carat, by gram or by piece**, the rate, and shape, colour and clarity. Their value is owed as cash |

5. **Settlement** — fill in whatever applies:

    - **Metal given to the party** — metal you hand back now.
    - **Money paid now** — a **Cash** box and a **Bank / UPI** box. Fill one or both.
    - **Leave owing** stays ticked while nothing is entered.

6. Check **Balance after**, then **Post to stock + party ledger**.

**How the numbers work.** Fine metal owed = net weight × (purity + wastage). Labour, stones and GST are always cash. Paying cash never clears the metal.

### 3.2 Fixing a received bill

On the Receive screen click **received bills · cancel, correct, return →**.

| Button | What it does |
|---|---|
| **Make GST** | Turns a non-GST bill into a GST bill later. Enter the value and rate; the tax is added to what you owe |
| **Return** | Sends weight back to the supplier out of the bill's lots. The metal comes off what you owe; a box is filled with the matching share of labour, stones and GST, which you can change |
| **Correct** | Cancels the bill and reopens its lines in the receive form. Check them, enter the settlement again and post |
| **Cancel** | Takes the stock out again and reverses every entry of the bill |

**Correct** and **Cancel** are only offered while all the stock of the bill is still untouched in its lots. Once some has been tagged, sold or adjusted, send back what is left with **Return**.

### 3.3 Tag — turn received metal into tagged pieces

1. Pick the **lot** you are tagging from.
2. Choose **Individuals** or **Pairs**.
3. Type the packet weight once in **panni this session**.
4. Enter the **metal weight** for each piece. The lot card shows what will be left untagged.
5. If the piece carries a stone, click **＋ stone**.
6. **＋ add piece** for more, then post. Print the labels when asked.

The tag code is the design's **SKU**, the stamp and a running number, for example `CHN-22K-0007`.

**Reverse** (second tab) untags a piece back into its lot.

**Bunch** (third tab) puts several tagged pieces under one tag, for example a chain with its locket. Scan each piece, add a note and press **Make bunch**; write the code it gives (BN-0001, …) on the bunch tag. Scanning that code on a sale adds every piece in it, and scanning it in a count finds them all. **open bunch** turns them back into separate tags.

### 3.4 Count — physical stock check

Pick what you are counting, then choose the session.

**Tagged pieces.** Scan every tag on the shelf. Anything not scanned is listed as not yet found; **Mark … as missing** removes those from stock after asking you to confirm. **Undo** is offered straight after.

**Untagged lots.** Put each lot on the scale and type the weight. If it differs from the book, press **accept** on that line: the lot is set to the weighed figure. A shortage goes to missing stock; a small surplus is added to the lot. A difference above 1% of the lot asks you once more.

**Missing stock** (top right) lists missing pieces and missing weight. Press **Found** to put one back.

Pieces out on approval are not expected on the shelf, so a count does not chase them.

### 3.5 Old gold and silver

Every piece of old gold or silver taken on a bill appears here with its bill, customer, purity, weight, fine weight and value. Tick pieces and press **Take out…** when they go to the refinery or are melted, with a note of where they went (owner only). They can also be issued to a karigar from Workshop.

### 3.6 Damaged

- **Damage from an untagged lot** — pick the lot, enter the grams and a note. That weight leaves the lot. **put back** undoes a wrong entry.
- **Damaged tagged pieces** — a piece is marked damaged from its row on the stock register. This cannot be undone.

Damaged stock is not counted as on hand and cannot be sold.

---

## 4. Sale

Open **Sale** (F2).

1. Click **Buyer** to see the customer list, or type to search.
2. Add items, either way:

    - **Scan tag** — scan a piece's tag, or a bunch tag. Weight, labour, wastage and any stone come in automatically.
    - **Add item** — pick a design and fill the weight. For gold or silver sold by weight, the line shows **from lot …**: the untagged lot the weight will come off. Change the lot if needed. **not from stock** leaves stock untouched and is flagged in red.

3. Adjust the line if needed. A bill cannot take more weight from a lot than it holds.
4. On the counter bill:

| Row | Meaning |
|---|---|
| Bill value | The lines added up |
| Discount | Comes off **before GST** |
| GST in the rates | Tick it when your rates already include GST; the tax is worked back out |
| Subtotal (taxable) | Bill value − discount |
| Round-off | Fills itself to the nearest rupee (shows **auto**). Type a figure to override; clear the box to go back to auto |
| Grand total | Subtotal + GST + round-off |

5. Enter payment: **Cash**, **Bank / UPI**, and **old gold / silver**. Press **＋ add old gold / silver** for each piece taken in, with its metal, stamp or tested purity %, weight and rate. The value is weight × purity × rate, where the rate is per gram of pure metal.
6. **F9** posts the bill and prints it.

**Estimate only** prints the draft as an estimate; nothing is posted. Amounts show as whole rupees on screen; the printed bill keeps the paise.

### 4.1 Fixing a bill after it is posted

On the Sale screen click **bills · cancel, correct, return →**.

| Button | What it does |
|---|---|
| **Print** | Prints the bill again |
| **Return** | Takes back whole lines of the bill |
| **Correct** | Cancels the bill, then opens it as a new sale to fix and post. The corrected bill takes the next number |
| **Cancel** | Puts the stock back and reverses the bill's cash, bank, metal and balance entries. The bill keeps its number and shows as cancelled |

**Returns.**

1. Tick the lines that came back. Returning every line brings the bill's round-off back too, so the return equals the bill total.
2. **Deduction** — an amount the shop keeps back, if any.
3. **Refund now** — the unpaid part of **that bill** is cleared first, so you can refund at most what was paid on it. **refund all that was paid** fills it in.
4. Whatever is not refunded goes to the customer's account as credit.

A return gets a credit note number (CN-0001, …). A bill with a return against it can no longer be cancelled, and a bill whose old gold has already left stock cannot be cancelled either.

---

## 5. Parties

Open **Parties** in the sidebar. Pick a party to see three separate balances: **gold**, **silver** and **cash**. They are never mixed.

- **we owe** (red) means the shop owes the party. **they owe** (green) means the party owes the shop.

| Button | Use it when |
|---|---|
| **＋ New sale bill** | A customer: opens Sale with them as the buyer |
| **＋ New received bill** | A supplier: opens Stock → Receive with them filled in |
| **Record deposit** | The party hands you metal or cash up front |
| **Record payment** | Cash, bank, metal, or any mix changes hands |
| **Record conversion** | You agree to turn a metal balance into cash, or cash into metal |

**Payments.** The money row has a direction (**we pay** / **they pay**) and two boxes, cash and bank / UPI. The metal row has its own direction. Fill what applies and post once.

**audit trail** shows every movement for that party, with All / Gold / Silver / Cash filters. Nothing in a ledger is ever edited or deleted; a correction is always a new opposite entry.

---

## 6. Jobs

Open **Jobs**. Each job is a card: who, what, where it stands, the facts, the money, and the buttons. A promised date that has passed shows in red.

### 6.1 Approvals — pieces a customer takes to see

1. Pick the customer, scan each piece, set **Back by** if you like, and press **Send … pieces out**.
2. When pieces come back, press **All … came back**, or tick some and press the second button.
3. A piece the customer keeps is billed on the **Sale** screen as usual. Billing it closes its line on the slip.

### 6.2 Repairs — a customer's own piece

**＋ Take in a repair**: the customer, what needs doing, the weight of their piece, the charge and a karigar. Move it with **Start work** and **Mark ready**. **Hand back and take payment** takes cash and bank; anything unpaid goes on the customer's account.

### 6.3 Orders — made to order

**＋ Book an order** records:

- what is to be made and the details
- the **metal**, purity and about how heavy (or "no metal" for stones only)
- the **stones** and total carats
- **whose** metal and stones they are: the shop's, the customer's own, or part each
- size, estimate, promised date, karigar
- **pictures** of what the customer wants (up to 12)

On the card: **Start making → Mark ready → Mark delivered**, **Take advance** (cash and bank), **Edit details**, **Add pictures**, **Cancel order**. An advance is credit on the customer's account, so it comes off the bill when the piece is sold on the Sale screen.

---

## 7. Workshop

Open **Workshop** (F8). Pick a karigar on the left, or **＋ New karigar**. The top of the page shows the gold and silver they are holding and the labour owed.

| Tab | What it does |
|---|---|
| **Issue metal** | Metal goes out of stock to the karigar: part of an untagged lot, or a whole piece of old gold / silver |
| **Receive work** | Finished work comes back as a **new untagged lot** of a design, ready for Stock → Tag. Enter wastage and the labour charged |
| **Pay labour** | Pay in cash, by bank, or both |
| **Account** | Two lists: metal (given out, came back, holding) and labour (charged, paid, still to pay) |

Received weight plus wastage comes off what the karigar is holding.

---

## 8. Ledgers (owner)

Open **Ledgers** (F5).

- **Cash** — money in and out of the drawer.
- **Bank / UPI** — money in and out through the bank.
- **Metal** — metal in and out, by stamp.
- **Party** — any party's ledger.

---

## 9. Catalogue

Open **Catalogue** to see every design as a card with its photo and stock on hand. Click a card to add or change photos, edit tags, or **Delete design…** (owner; refused if the design has stock or is on a bill).

---

## 10. Invoice design (owner)

Open **Invoice design**. Options are on the left; the right side shows a sample bill that redraws as you change things.

| Option | Choices |
|---|---|
| Template | Ledger, Classic, Compact, Letterhead |
| Your templates | Set the bill up, type a name and press **Save template**. Keep up to 12 and click one to load it |
| Paper | A5, A4, or 80 mm thermal roll |
| Typeface, colour, logo | Sans, serif or typewriter; any accent colour; the built-in mark, your own image, or none |
| What the bill shows | HSN, making column, taxable and tax columns, buyer GSTIN and address, old gold / silver details, watermark, signature line |
| Footer and terms | One footer line and a short block of terms |

Press **Save design** to make what is on screen the design bills print with.

---

## 11. Audit trail and day close (owner)

**Audit trail** lists every recorded change, one row per step. A sale shows as the bill, then the cash in, the bank in and the old gold in. A cancel shows what was reversed. Amounts read as rupees. Click **detail** for the full record.

**Day close** is under Reports: press **Ctrl + Space**, open Reports, then the **Day close** tab. Type the counted cash, check the difference, and press **Close the day and back up**.

---

## 12. Backup (owner)

Open **Backup** (F10) and press the backup button at the end of the day. The app also backs up at 2 am and when you close it. Keep a copy on a pen drive now and then.

---

## 13. Danger zone (owner)

**Settings → Danger zone → Erase all data** wipes everything. It needs your owner PIN and the shop name typed exactly. **There is no undo.** Take a backup first.

---

## 14. If something looks wrong

| Problem | What to do |
|---|---|
| Boxes on a form will not take typing | Close and reopen the app |
| A screen says "No handler registered" | The app was updated while it was open. Close it completely and start it again |
| No rate filled in on a line | Set today's rate in Settings → Metal rates, or type the rate on the line |
| "Lot … holds … but this bill takes …" | The bill is selling more loose weight than that lot has. Lower the weight or pick another lot on the line |
| A sale line says "stock will not go down" | The line is set to **not from stock**. Pick a lot on the line |
| A refund is refused on a return | Part of that bill was never paid. The return clears the unpaid part first |
| A bill will not cancel | It has a return against it, or its old gold has already been taken out |
| A received bill has no Correct or Cancel | Some of its stock is already tagged, sold or adjusted. Use **Return** for what is left |
| "A GST bill needs the supplier's GSTIN" | Add the GSTIN to the party, then try again |
| The bill did not print | The PDF opens instead. Check the printer in Settings → Printing and press **Print a test bill** |
| A wrong bill was posted | Sale → bills → **Correct** |
| A wrong party entry was posted | Ledger entries cannot be edited. Post the opposite entry with Record payment |
| Forgot the owner PIN | Another owner can change it in Settings → Users & PINs |
