# Jewelzz — How to use it (v0.1.2)

A short, practical guide for the shop counter. Everything works offline.

---

## 1. Getting started

**Install.** Run `Jewelzz-0.1.2-setup-x64.exe`. Windows may show "Windows protected your PC" — click **More info → Run anyway** (the app is not code-signed yet). Installing over an older version keeps all your data.

**Sign in.** Pick your name, type your PIN on the keypad (or the keyboard), then press the tick or Enter.
A fresh install has one user: **Owner**, PIN **1234**. Change it in Settings → Users & PINs.

**The screen.**

| Where | What it is |
|---|---|
| Left sidebar, top | The working screens: Today, Sale, Stock, Catalogue, Audit trail |
| Left sidebar, bottom | Invoice design, Settings, Backup, Dev |
| Top right | Search box for items and parties |
| Bottom bar | Counter status, today's gold and silver rate, who is signed in |

**Make room.** Click the logo, or any empty part of the sidebar, to fold it down to icons. Click again to open it. The app remembers your choice.

**Useful keys**

| Key | Does |
|---|---|
| F2 | Open Sale |
| F4 | Open Stock |
| F9 | Post the sale and print |
| F10 | Backup |
| / | Jump to search |
| Ctrl + Space | Quick jump box (also opens Reports, Designs and Parties) |
| ? | Show all shortcuts |

Owners see every screen. Counter staff see Sale, Stock and Catalogue.

---

## 2. First-time setup (owner)

Open **Settings** and work down the page.

1. **Company** — shop name, GSTIN, state code, address. These print on every bill.
2. **Metal rates** — today's rate per gram for each gold and silver stamp. Type straight into a rate; Enter or Tab saves it. Sale and stock screens pick these up automatically, so update them each morning.
3. **Stamps & purity** — the list of stamps (22k, 925, …) and the purity % of each. Every stamp dropdown in the app reads this list, and fine weight is net weight × purity %. A stamp already in use cannot be removed. Changing a purity changes the fine weight shown for existing party balances of that stamp.
4. **Sound** — optional. Soft tones for a posted bill, a save, an error.
5. **Users & PINs** — add staff, change a PIN, deactivate someone who has left.

Then open **Invoice design** (section 6) to set how your bills look.

---

## 3. Stock

Open **Stock** (F4). The home view is the register: every design with what is on hand. From here you start a flow: **Receive**, **Tag**, **Count**, or **Parties**.

Wherever you pick a design, supplier or lot, click the box to see the whole list, or type to narrow it. Use ↑ ↓ and Enter. The last row of the list adds a new one.

### 3.1 Receive — goods coming in from a supplier

1. Pick the **supplier**, or choose **＋ New supplier** at the foot of the list. Their current balance shows as chips (gold, silver, cash).
2. Enter the **date**. Leave **bill / challan no.** blank to use the shop's next running number (RCV-0001, …), or type the supplier's own number.
3. Choose **Non-GST** or **GST**. For a GST bill a strip appears:

    - **Supplier GSTIN** — must be on the party. Use **＋ add GSTIN** if it is missing.
    - **Taxable value** — filled from the lines; change it to match the supplier's bill.
    - **GST %** — the tax is worked out and added to what you owe in cash.

4. Fill one line per item:

| Column | What to enter |
|---|---|
| Item | Pick the design, or **＋ New design** to create one in a popup |
| Stamp | Purity, e.g. 22k or 925 |
| Gross / Less | Weight in grams. Net = gross − less |
| Wastage % | Wastage charged by the supplier. It is owed as **metal**, not cash |
| Labour | A rate and how it is charged: **₹/g**, **₹/pc** (then enter pieces) or **%** of metal value |
| Bhav | Rate per gram of fine metal. Pre-filled from today's rate; change it if needed |
| ＋ stone | Stones bought with the line: carats and ₹ per carat. Their value is owed as cash |

Press **Enter in the last box of the last line** to add another line. Enter anywhere else does not add one.

**How the numbers work**

- Fine metal owed = net weight × (purity + wastage).
  Example: 325.450 g of 925 silver with 10% wastage → 325.450 × 102.5% = **333.586 g fine** owed.
- Labour, stones and GST are always cash.
- The item's own wastage and labour (set on the design) are filled in for you when you pick it.

5. **Settlement** — fill in whatever applies; you can do both at once:

    - **Metal given to the party** — metal you hand back now.
    - **Cash paid** — and whether it was Cash or Bank / UPI.
    - **Leave owing** is ticked while nothing is entered. It unticks itself as soon as you enter metal or cash. Tick it again to clear what you entered.

    Paying cash never clears the metal. If you pay only the labour in cash, you still owe the metal.

6. Check **Balance after**, then **Post to stock + party ledger**.

### 3.2 Tag — turn received metal into tagged pieces

1. Pick the **lot** you are tagging from. The list shows the supplier and bill each lot came from.
2. Choose **single** or **pair**.
3. Type the packet weight once in **panni this session** (top right). It fills in on every piece and is not remembered after you leave the screen.
4. Enter the **metal weight** for each piece. The big weight on the lot card drops as you type, so you can see what will be left untagged.
5. If the piece carries a stone, click **＋ stone** and enter:

    - carats, rate ₹/ct (what you paid), sale rate ₹/ct
    - for diamonds and precious stones: shape, colour, clarity

6. **＋ add piece** for more, then post. Print the labels when asked.

The tag code starts with the design's **SKU**, then the stamp and a running number, for example `CHN-22K-0007`. The total you tag cannot be more than what is left in the lot.

### 3.3 Count — physical stock check

1. Pick what you are counting: all gold, all silver, or one design.
2. Scan (or type) every tag on the shelf. The ring shows found / expected.
3. Anything not scanned is listed as **not yet found**.
4. **Untagged lots** in the same scope are listed too. Put each on the scale and type the weighed grams; the difference from the book shows beside it. This is a check only and changes nothing in stock.
5. **Mark … as missing** removes the unscanned pieces from stock. It asks you to confirm first.

**Made a mistake?** Straight after marking, press **Undo**.

**Found a piece later?** Open **Missing pieces (n)** at the top of the Count screen. Press **Found** on the row and it goes back into stock.

Scanned tags that are already sold or out for repair are only flagged for you to look at. Nothing is changed.

### 3.4 Parties — who owes whom

Pick a party to see three separate balances: **gold**, **silver** and **cash**. They are never mixed together. Use **＋ New party** to add one, and **edit** beside the name to change details such as the GSTIN.

- **we owe** (red) means the shop owes the party.
- **they owe** (green) means the party owes the shop.
- A balance can go either side of zero.

Actions:

| Button | Use it when |
|---|---|
| **Record deposit** | The party hands you metal or cash up front, credited in the other form at today's rate |
| **Record payment** | Cash, metal, or both change hands |
| **Record conversion** | You agree to turn an existing metal balance into cash, or cash into metal |
| **＋ New bill (receive)** | Jump to Receive for this party |

**Payments.** There is a cash row and a metal row, and each has its own direction:

- cash: **we pay** or **they pay**
- metal: **we give** or **they give**

Fill one row or both and post once. So "they pay ₹10,000 and we hand back 5 g" is a single entry.

**Deposits explained.** Choose **gave metal** or **gave cash**, enter the amount, and check the rate (today's rate, editable).

- Gave metal → the party is credited the **cash** value of that metal.
- Gave cash → the party is credited the **metal** that cash buys.

| Party's balance before | After a ₹91,660 deposit |
|---|---|
| Owes the shop ₹1,00,000 | Owes ₹8,340 |
| Settled (₹0) | Shop owes them ₹91,660 |
| Shop already owes them ₹50,000 | Shop owes them ₹1,41,660 |

**History.** Click **audit trail →** under the action buttons to see every movement for that party on its own page, with **All / Gold / Silver / Cash** filters.

Nothing in a ledger is ever edited or deleted. A correction is always a new opposite entry.

---

## 4. Sale

Open **Sale** (F2).

1. Click **Buyer** to see the customer list, or type to search. **＋ New customer** at the foot of the list adds one in a popup.
2. Add items, either way:

    - **Scan tag** — scan the piece's tag. Weight, labour, wastage and any stone come in automatically.
    - **Add item** — click to see the designs, or type the name or SKU, and click one. Then fill the weight.

3. Adjust the line if needed: quantity, weight, rate, labour, wastage.
    If the piece has a stone, a **stone ₹** box appears under the item name. It is carats × sale rate, and you can change it.
4. Press **Enter** inside a line to jump back to the item box for the next item.
5. On the counter bill, enter any **discount**. The discount comes off **before GST**, so tax is charged on the discounted value. The bill shows Value, Discount, Taxable, then the tax.
6. Enter payment: cash, bank, old gold. Anything unpaid stays on the customer's balance.
7. **F9** posts the bill and prints it.

Other buttons:

- **Estimate only** prints the current draft as an estimate. Nothing is posted and no bill number is used.
- After posting, **show PDF in folder** opens the folder holding the bill, ready to send.

A tagged piece can only be sold once. Scanning it again is refused. Amounts show as whole rupees on screen; the printed bill keeps the paise.

### 4.1 Fixing a bill after it is posted

On the Sale screen click **bills · cancel, correct, return →**. Pick a date range to list the bills.

| Action | What it does |
|---|---|
| **print** | Prints the bill again |
| **cancel…** | Asks for a reason, puts the stock back and reverses the bill's cash, metal and balance entries. The bill keeps its number and shows as cancelled |
| **correct…** | Cancels the bill, then opens its buyer, lines and payments as a new sale. Fix what was wrong and post. The corrected bill takes the **next** number and is marked as replacing the old one |
| **return…** | Takes back whole lines of the bill |

**Correcting.** The replacement bill only exists once you post it. If you leave the screen without posting, the old bill stays cancelled and there is no new one.

**Returns.**

1. Tick the lines that came back.
2. **Deduction** — an amount the shop keeps back, if any.
3. **Refund now** — how much you hand back, by cash or bank. Use **refund it all** or **all as credit** to fill it quickly.
4. Whatever is not refunded stays as **credit** on the customer, to use on their next bill.

A return is at the price on the original bill and gets a credit note number (CN-0001, …). A bill with a return against it can no longer be cancelled.

---

## 5. Catalogue

Open **Catalogue** to see every design as a card with its photo and stock on hand. A design with no photo shows a small drawing in its metal's colour instead; the same picture appears beside the design in search lists and on sale lines.

Click a card to:

- add, delete or choose the main **photo**
- edit **tags** and **collections**
- **Delete design…** (owner only) — removes the design with its photos. It is refused if the design has stock or appears on any bill.

Tick cards and use the print button to print labels.

---

## 6. Invoice design (owner)

Open **Invoice design** at the bottom of the sidebar. Options are on the left; the right side shows a sample bill that redraws as you change things.

| Option | Choices |
|---|---|
| Template | **Ledger** (dark band, gold lines), **Classic** (centred shop name), **Compact** (tight rows), **Letterhead** (top left blank for pre-printed paper) |
| Paper | A5, A4, or 80 mm thermal roll. A roll prints one column in black |
| Typeface | Sans, serif or typewriter |
| Accent colour | Six presets or any colour |
| Logo | The built-in mark, your own PNG or JPG, or none |
| What the bill shows | HSN, making column, taxable and tax columns, buyer GSTIN, buyer address, old-gold details, watermark, signature line |
| Footer and terms | One footer line and a short block of terms |

Press **Save design**. Every bill and estimate printed afterwards uses it. Bills already printed are not changed. **open as PDF** opens the sample in your PDF viewer so you can print a test page.

---

## 7. Audit trail and day close (owner)

**Audit trail** (sidebar) lists every recorded change: when, who, which record and what was done. Pick a date range, type to filter, and click **detail** to see the before and after.

**Day close** is under Reports: press **Ctrl + Space**, open Reports, then the **Day close** tab. It shows the day's sales, cash in and out and what should be in the drawer. Type the counted cash, check the difference, and press **Close the day and back up**. Each day can be closed once.

---

## 8. Backup (owner)

Open **Backup** (F10) and press the backup button at the end of the day. The app also backs up by itself at 2 am and when you close it. Keep a copy on a pen drive now and then.

---

## 9. Danger zone (owner)

**Settings → Danger zone → Erase all data** wipes everything: sales, parties, items, ledgers and users. The app goes back to the blank demo with Owner PIN 1234.

It needs your owner PIN and the shop name typed exactly. **There is no undo.** Take a backup first.

---

## 10. If something looks wrong

| Problem | What to do |
|---|---|
| Boxes on a form are greyed out and will not take typing | Close and reopen the app. If it happens again, press **Ctrl + Shift + I**, open **Console**, and send a photo of any yellow line starting with `[jewelzz]` — it names what got stuck |
| A screen says "No handler registered" | The app was updated while it was open. Close it completely and start it again |
| No rate filled in on a line | Set today's rate in Settings → Metal rates, or type the rate on the line |
| A stamp is missing from a dropdown | Add it in Settings → Stamps & purity |
| "A GST bill needs the supplier's GSTIN" | Add the GSTIN to the party (＋ add GSTIN on the receive screen), then post again |
| A wrong bill was posted | Sale → bills → **correct…** (section 4.1) |
| A wrong party entry was posted | Ledger entries cannot be edited. Post the opposite entry with Record payment |
| A design will not delete | It has stock or is on a bill, so it has to stay |
| Forgot the owner PIN | Another owner can change it in Settings → Users & PINs |
