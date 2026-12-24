# Jewelzz — How to use it (v0.1.1)

A short, practical guide for the shop counter. Everything works offline.

---

## 1. Getting started

**Install.** Run `Jewelzz-0.1.1-setup-x64.exe`. Windows may show "Windows protected your PC" — click **More info → Run anyway** (the app is not code-signed yet).

**Sign in.** Pick your name, then type your PIN on the keypad (or the keyboard) and press Enter.
A fresh install has one user: **Owner**, PIN **1234**. Change it in Settings → Users & PINs.

**The screen.**

| Where | What it is |
|---|---|
| Left sidebar | The main screens: Today, Sale, Stock, Settings, Backup |
| Top right | Search box for items and parties |
| Bottom bar | Counter status, today's gold and silver rate, who is signed in |

**Useful keys**

| Key | Does |
|---|---|
| F2 | Open Sale |
| F4 | Open Stock |
| F9 | Post the sale and print |
| F10 | Backup |
| / | Jump to search |
| Ctrl + Space | Quick jump box |
| ? | Show all shortcuts |

Owners see every screen. Counter staff see Sale and Stock only.

---

## 2. First-time setup (owner)

Open **Settings** and work down the page.

1. **Company** — shop name, GSTIN, state code, address. These print on every bill.
2. **Metal rates** — today's rate per gram for each gold and silver stamp. Click a rate to edit it, Enter to save. Sale and stock screens pick these up automatically, so update them each morning.
3. **Tagging** — the usual *panni* (packet) weight for gold and for silver. It is filled in for you on every tag, and you can still change it per piece.
4. **Sound** — optional. Soft tones for a posted bill, a save, an error.
5. **Users & PINs** — add staff, change a PIN, deactivate someone who has left.

---

## 3. Stock

Open **Stock** (F4). The home view is the register: every design with what is on hand. From here you start a flow: **Receive**, **Tag**, **Count**, or **Parties**.

### 3.1 Receive — goods coming in from a supplier

1. Pick the **supplier**. Their current balance shows as chips (gold, silver, cash).
2. Enter the **date** and the **bill / challan number**, and choose GST or Non-GST.
3. Fill one line per item:

| Column | What to enter |
|---|---|
| Item | Pick the design, or **+ New design…** to create one on the spot |
| Stamp | Purity, e.g. 22k or 925 |
| Gross / Less | Weight in grams. Net = gross − less |
| Wastage % | Wastage charged by the supplier. It is owed as **metal**, not cash |
| Labour | A rate and how it is charged: **₹/g**, **₹/pc** (then enter pieces) or **%** of metal value |
| Bhav | Rate per gram of fine metal. Pre-filled from today's rate; change it if needed |

Press **Enter** on the last line to add another line.

**How the numbers work**

- Fine metal owed = net weight × (purity + wastage).
  Example: 325.450 g of 925 silver with 10% wastage → 325.450 × 102.5% = **333.586 g fine** owed.
- Labour is always cash. The amount is shown under the labour box.
- The item's own wastage and labour (set on the design) are filled in for you when you pick it.

4. **Settlement** — fill in whatever applies; you can do both at once:

    - **Metal given to the party** — metal you hand back now.
    - **Cash paid** — and whether it was Cash or Bank / UPI.
    - **Leave owing** is ticked while nothing is entered. It unticks itself as soon as you enter metal or cash. Tick it again to clear what you entered.

    Paying cash never clears the metal. If you pay only the labour in cash, you still owe the metal.

5. Check **Balance after**, then **Post to stock + party ledger**.

### 3.2 Tag — turn received metal into tagged pieces

1. Pick the **lot** you are tagging from.
2. Choose **single** or **pair**.
3. For each piece enter the **metal weight**. Panni is already filled from Settings; change it if this packet is different.
4. If the piece carries a stone, click **＋ stone** and enter:

    - carats, rate ₹/ct (what you paid), sale rate ₹/ct
    - for diamonds and precious stones: shape, colour, clarity

5. **＋ add piece** for more, then post. Print the labels when asked.

The total you tag cannot be more than what is left in the lot.

### 3.3 Count — physical stock check

1. Pick what you are counting: all gold, all silver, or one design.
2. Scan (or type) every tag on the shelf. The ring shows found / expected.
3. Anything not scanned is listed as **not yet found**.
4. **Mark … as missing** removes those pieces from stock. It asks you to confirm first.

**Made a mistake?** Straight after marking, press **Undo**.

**Found a piece later?** Open **Missing pieces (n)** at the top of the Count screen. Every piece ever marked missing is listed there. Press **Found** on the row and it goes back into stock.

Scanned tags that are already sold or out for repair are only flagged for you to look at. Nothing is changed.

### 3.4 Parties — who owes whom

Pick a party to see three separate balances: **gold**, **silver** and **cash**. They are never mixed together.

- **owed** (red) means the shop owes the party.
- Use the **All / Gold / Silver / Cash** buttons to see one ledger at a time.

Actions:

| Button | Use it when |
|---|---|
| **Record deposit** | The party hands you metal or cash up front |
| **Record payment** | The shop pays the party, in cash and/or metal |
| **Record conversion** | You agree to turn an existing metal balance into cash, or cash into metal |
| **＋ New bill (receive)** | Jump to Receive for this party |

**Deposits explained.** Choose **gave metal** or **gave cash**, enter the amount, and check the rate (today's rate, editable).

- Gave metal → the party is credited the **cash** value of that metal.
- Gave cash → the party is credited the **metal** that cash buys.

The same deposit does the right thing whoever it is:

| Party's balance before | After a ₹91,660 deposit |
|---|---|
| Owes the shop ₹1,00,000 | Owes ₹8,340 |
| Settled (₹0) | Shop owes them ₹91,660 |
| Shop already owes them ₹50,000 | Shop owes them ₹1,41,660 |

Nothing in a ledger is ever edited or deleted. A correction is always a new opposite entry.

---

## 4. Sale

Open **Sale** (F2).

1. Type the **customer** name and press Enter to pick the first match.
2. Add items, either way:

    - **Scan tag** — scan the piece's tag. Weight, labour, wastage and any stone come in automatically.
    - **Search item** — type the name or SKU, Enter to add, then fill the weight.

3. Adjust the line if needed: quantity, weight, rate, labour, wastage.
    If the piece has a stone, a **stone ₹** box appears under the item name. It is carats × sale rate, and you can change it. Stone value is taxed with the rest of the line.
4. Press **Enter** inside a line to jump back to the item box for the next item.
5. Enter payment: cash, bank, old gold. Anything unpaid stays on the customer's balance.
6. **F9** posts the bill and prints it.

A tagged piece can only be sold once. Scanning it again is refused.

---

## 5. Backup (owner)

Open **Backup** (F10) and press the backup button at the end of the day. The app also backs up by itself at 2 am and when you close it. Keep a copy on a pen drive now and then.

---

## 6. Danger zone (owner)

**Settings → Danger zone → Erase all data** wipes everything: sales, parties, items, ledgers and users. The app goes back to the blank demo with Owner PIN 1234.

It needs your owner PIN and the shop name typed exactly. **There is no undo.** Take a backup first.

---

## 7. If something looks wrong

| Problem | What to do |
|---|---|
| Boxes on a form are greyed out and will not take typing | Close and reopen the app. If it happens again, press **Ctrl + Shift + I**, open **Console**, and send a photo of any yellow line starting with `[jewelzz]` — it names what got stuck |
| No rate filled in on a line | Set today's rate in Settings → Metal rates, or type the rate on the line |
| "This party owes the shop" on payment or conversion | Those two only work on a balance the shop owes. Use **Record deposit** instead |
| A wrong entry or bill was posted | Posted entries and bills cannot be edited in this version. Post the opposite entry, or tell us and we will help correct it |
| Forgot the owner PIN | Another owner can change it in Settings → Users & PINs |
