/* What changed in each version, newest first. Shown on the Dev screen.
 * Add an entry here whenever a change the shop will notice ships. */

export interface Release { version: string; date: string; note?: string; changes: string[] }

export const CHANGELOG: Release[] = [
  {
    version: '0.1.2', date: '2026-12-28',
    changes: [
      'Tag codes now start with the design\'s own SKU instead of an acronym of its name.',
      'Panni weight is typed once per tagging session; it is no longer a saved global setting.',
      'Receive: stones can be entered on a bill line; their value is owed as cash.',
      'Receive: a GST bill asks for the supplier\'s GSTIN, the taxable value and the GST rate, and the tax is added to what is owed.',
      'Receive: the bill / challan number fills itself with the next running number when left blank.',
      'Receive: Enter adds a new line only from the last box of the last line.',
      'Tag: the untagged weight on the lot card drops as pieces are entered.',
      'Untagged lots show the supplier and bill they came from.',
      'Count: untagged lots are weighed and compared with the book alongside the tag scan.',
      'Designs, suppliers and lots are picked from a search list, with a small photo beside each design.',
      'New design and new party open as a popup from wherever one is being picked.',
      'Parties: balances can go either side of zero; payments work both ways and conversions are never blocked.',
      'Settings: stamps and their purity are editable, and every stamp dropdown reads that list.',
      'Settings: metal rates are plain boxes you type straight into.',
      'Sale: the buyer and item boxes open their list as soon as you click in; lines show the design\'s photo.',
      'Amounts show as whole rupees; five decimals are kept for metal weights only.',
      'Bills list on the sale screen: cancel a bill, correct it into a new bill with the next number, or take lines back as a return (credit, refund or both, with an optional deduction).',
      'One party payment can carry cash and metal together, each in its own direction.',
      'Party movements have their own audit trail page; a shop-wide Audit trail is in the sidebar.',
      'Sidebar folds to icons when you click the logo or any empty part of it; Settings, Backup and Dev sit at the bottom.',
      'Designs without a photo show a drawn placeholder in the metal\'s colour.',
      'A bill discount now comes off before GST, so tax is charged on the discounted value.',
      'Invoice design: choose a template, paper size (A5, A4, 80 mm roll), colour, typeface, logo and what the bill shows, with a live preview.',
      'Catalogue: a design can be deleted from its popup, unless it has stock or appears on a bill.',
      'Sale line items no longer wrap the item name on a narrow window.',
      'Estimate slip, "show PDF in folder" for a posted bill, and Day close in Reports.',
    ],
  },
  {
    version: '0.1.1', date: '2026-12-25',
    changes: [
      'Stones on tagged pieces, carried through to the sale line.',
      'Missing pieces can be found again and returned to stock.',
      'User guide.',
    ],
  },
  {
    version: '0.1.0', date: '2026-12-24',
    changes: [
      'Party deposits with automatic metal ↔ cash conversion; leave-owing settlement on a receive.',
      'Wastage owed as metal; labour formula per gram, per piece or percent.',
      'Gold, silver and cash shown as separate party ledgers.',
      'Undo for pieces marked missing; gated database wipe; stuck-request watchdog.',
    ],
  },
];
