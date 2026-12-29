// Barrel: existing renderer + electron files import types from '@shared/ipc'.
// Splitting by domain kept import paths stable.

export * from './enums';
export * from './party';
export * from './item';
export * from './search';
export * from './sale';
export * from './purchase';
export * from './karigar';
export * from './pipelines';
export * from './refining';
export * from './rates';
export * from './ledger';
export * from './oldmetal';
export * from './lotadjust';
export * from './bunch';
export * from './inventory';
export * from './dayclose';
export * from './salefix';
export * from './invoice-design';

// ────────────────────────────────────────────────────────────
// Channel names — single source of truth for both processes
// ────────────────────────────────────────────────────────────
export const CH = {
  ping: 'app.ping',
  backupNow: 'backup.now',
  partiesList: 'parties.list',
  partiesCreate: 'parties.create',
  partiesUpdate: 'parties.update',
  partiesDelete: 'parties.delete',
  partyPots: 'parties.pots',
  partyConvert: 'parties.convert',
  partyPay: 'parties.pay',
  partyDeposit: 'parties.deposit',
  receivePost: 'receive.post',
  itemsList: 'items.list',
  itemsCreate: 'items.create',
  itemsUpdate: 'items.update',
  itemsDelete: 'items.delete',
  stockAdjust: 'stock.adjust',
  stockAdjustments: 'stock.adjustments',
  search: 'search',
  // phase 2
  salePost: 'sale.post',
  saleGet: 'sale.get',
  salesList: 'sales.list',
  salePrint: 'sale.print',
  saleShare: 'sale.share',
  saleEstimate: 'sale.estimate',
  saleCancel: 'sale.cancel',
  saleReturn: 'sale.return',
  purchasePost: 'purchase.post',
  purchasesList: 'purchases.list',
  ledgerCash: 'ledger.cash',
  ledgerBank: 'ledger.bank',
  oldMetalList: 'oldmetal.list',
  oldMetalOut: 'oldmetal.out',
  ledgerMetal: 'ledger.metal',
  ledgerParty: 'ledger.party',
  metalBuckets: 'ledger.metal.buckets',
  exportSalesCsv: 'export.sales.csv',
  exportPurchasesCsv: 'export.purchases.csv',
  companyGet: 'company.get',
  companyUpdate: 'company.update',
  devSmoke: 'dev.smoke',
  // phase 3 — karigar
  karigarsList: 'karigars.list',
  karigarsCreate: 'karigars.create',
  karigarsUpdate: 'karigars.update',
  karigarsDelete: 'karigars.delete',
  karigarIssuePost: 'karigar.issue.post',
  karigarReceiptPost: 'karigar.receipt.post',
  karigarPay: 'karigar.pay',
  karigarIssuesList: 'karigar.issues.list',
  karigarReceiptsList: 'karigar.receipts.list',
  karigarLedger: 'karigar.ledger',
  karigarBalances: 'karigar.balances',
  // settings — metal rates
  ratesList: 'rates.list',
  ratesUpsert: 'rates.upsert',
  ratesDelete: 'rates.delete',
  // pipelines — approval / repair / order
  approvalCreate: 'approval.create',
  approvalReturn: 'approval.return',
  approvalsList: 'approvals.list',
  repairCreate: 'repair.create',
  repairStatus: 'repair.status',
  repairDeliver: 'repair.deliver',
  repairsList: 'repairs.list',
  orderCreate: 'order.create',
  orderAdvance: 'order.advance',
  orderStatus: 'order.status',
  ordersList: 'orders.list',
  orderUpdate: 'order.update',
  orderPhotosPick: 'order.photos.pick',
  orderPhotoDelete: 'order.photo.delete',
  // refining
  refiningSend: 'refining.send',
  refiningReceive: 'refining.receive',
  refiningCancel: 'refining.cancel',
  refiningList: 'refining.list',
  // catalog / tagging
  photosList: 'photos.list',
  photosAdd: 'photos.add',
  photosDelete: 'photos.delete',
  photosSetPrimary: 'photos.setPrimary',
  catalogGrid: 'catalog.grid',
  collectionsList: 'collections.list',
  collectionsCreate: 'collections.create',
  collectionsDelete: 'collections.delete',
  itemCollectionsGet: 'item.collections.get',
  itemCollectionsSet: 'item.collections.set',
  itemTagsSet: 'item.tags.set',
  labelsPrint: 'labels.print',
  // phase 3 — GST reports
  gstGstr1View: 'gst.gstr1.view',
  gstGstr1Csv: 'gst.gstr1.csv',
  gstGstr3bView: 'gst.gstr3b.view',
  gstGstr3bCsv: 'gst.gstr3b.csv',
  gstHsnView: 'gst.hsn.view',
  gstHsnCsv: 'gst.hsn.csv',
  // auth + users
  authListUsers: 'auth.list',
  authWhoami: 'auth.whoami',
  authLogin: 'auth.login',
  authLogout: 'auth.logout',
  usersCreate: 'users.create',
  usersSetPin: 'users.setPin',
  usersDeactivate: 'users.deactivate',
  // inventory redesign
  billsCreate: 'bills.create',
  lotsList: 'lots.list',
  convertLot: 'lots.convert',
  reverseConvert: 'lots.reverseConvert',
  piecesList: 'pieces.list',
  pieceByTag: 'pieces.byTag',
  moveStatus: 'pieces.moveStatus',
  auditRun: 'audit.run',
  auditReconcile: 'audit.reconcile',
  auditConfirm: 'audit.confirm',
  auditUndo: 'audit.undo',
  piecesMissing: 'pieces.missing',
  piecesDamaged: 'pieces.damaged',
  bunchCreate: 'bunch.create',
  bunchOpen: 'bunch.open',
  bunchByTag: 'bunch.byTag',
  bunchList: 'bunch.list',
  lotCountAccept: 'lot.count.accept',
  lotDamage: 'lot.damage',
  lotAdjustRestore: 'lot.adjust.restore',
  lotAdjustList: 'lot.adjust.list',
  settingsWipeDb: 'settings.wipeDb',
  purityGet: 'settings.purity.get',
  puritySet: 'settings.purity.set',
  receiveNextNo: 'receive.nextNo',
  receiveBills: 'receive.bills',
  receiveGet: 'receive.get',
  receiveCancel: 'receive.cancel',
  receiveReturn: 'receive.return',
  receiveAddGst: 'receive.addGst',
  stockBalance: 'stock.balance',
  ageingReport: 'report.ageing',
  ageingCsv: 'report.ageing.csv',
  invoiceDesignGet: 'invoice.design.get',
  invoiceDesignSet: 'invoice.design.set',
  invoicePreview: 'invoice.preview',
  invoiceTemplatesGet: 'invoice.templates.get',
  invoiceTemplatesSet: 'invoice.templates.set',
  printPrefsGet: 'print.prefs.get',
  printPrefsSet: 'print.prefs.set',
  printersList: 'print.printers',
  printTest: 'print.test',
  invoiceLogoPick: 'invoice.logo.pick',
  auditList: 'audit.list',
  daySummary: 'day.summary',
  dayClose: 'day.close',
  dayClosesList: 'day.closes.list',
} as const;
