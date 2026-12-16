import test from 'node:test';
import assert from 'node:assert/strict';
import { newInvoice, normalizeInvoice } from '../src/lib/invoice.mjs';
import { BUSINESS_TAB, BUSINESS_HEADER, businessEntry, expenseEntry, stockEntry, saleEntry, applyBusinessEntry, inventoryBalances, monthlyProfit, parseBusinessRows, validateBusinessBook, legacyCatalogEntries } from '../src/lib/business.mjs';
import { loadBusinessBook, saveBusinessBook, commitDeviceEntry, clearBusinessBooks } from '../src/lib/business-storage.mjs';
import { TABLES, WORKBOOK_VERSION, parseWorkbook, planBusinessSave, planSave, InvoiceSheets } from '../src/lib/invoice-sheets.mjs';

const date = '2026-10-24';
const item = (overrides = {}) => businessEntry('catalog', { name: 'Servicing', kind: 'service', sku: '', unit: 'job', priceCents: 8500, unitCostCents: null, trackStock: false, reorderLevel: 0, active: true, ...overrides });
const product = (overrides = {}) => item({ name: 'Filter', kind: 'product', unit: 'unit', priceCents: 3000, trackStock: true, ...overrides });
const invoice = (items, overrides = {}) => ({ ...newInvoice({ name: 'Demo Services' }), date, number: 'DEMO-1', customer: { name: 'Sample Customer', phone: '', address: '' }, items, ...overrides });
const line = (entry, quantity = 1, price = '30') => ({ catalogId: entry.id, description: entry.data.name, quantity: String(quantity), price });
const confirm = (records, inv, id = crypto.randomUUID(), earned = date) => saleEntry(records, { id, invoice: inv, date: earned });
const receipt = (records, entry, quantity, unitCostCents, received = date) => stockEntry(records, { itemId: entry.id, date: received, quantity, unitCostCents, reason: 'Supplier receipt' });
const expense = (overrides = {}) => businessEntry('expense', { date, description: 'Labour', category: 'Labour', group: 'job', amountCents: 2000, supplier: '', invoiceId: null, jobLabel: '', active: true, ...overrides });
const add = (records, entry) => applyBusinessEntry(records, entry);
function book(records = [], ledger = true) {
  const titles = [...Object.keys(TABLES), ...(ledger ? [BUSINESS_TAB] : [])];
  const metadata = { spreadsheetId: 'demo-workbook-123', properties: { title: 'Demo workbook' }, sheets: titles.map((title, sheetId) => ({ properties: { title, sheetId } })) };
  const ranges = Object.entries(TABLES).map(([title, header]) => ({ values: [header, ...(title === 'Settings' ? [['schema', WORKBOOK_VERSION]] : [])] }));
  if (ledger) ranges.push({ values: [BUSINESS_HEADER, ...records.map(r => [r.id, r.revision, r.updatedAt, r.type, JSON.stringify(r.data)])] });
  return parseWorkbook(metadata, ranges);
}
function storage() {
  const data = new Map();
  return { get length() { return data.size; }, key: index => [...data.keys()][index], getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
}

test('service-only jobs earn revenue without consuming inventory, including unpaid jobs', () => {
  const service = item(), draft = invoice([line(service, 2, '85')]);
  let records = [service];
  assert.equal(monthlyProfit(records, '2026-10').revenue, 0);
  const sale = confirm(records, draft); records = add(records, sale);
  assert.equal(sale.data.lines[0].tracked, false);
  assert.equal(inventoryBalances(records).size, 0);
  assert.equal(monthlyProfit(records, '2026-10').operatingProfit, 17000);
  assert.equal(draft.status, 'unpaid');
  const paid = confirm(records, { ...draft, status: 'paid' }, sale.id);
  assert.equal(monthlyProfit(add(records, paid), '2026-10').revenue, 17000);
});

test('receiving unsold stock is not a P&L expense; sales use a weighted-average snapshot', () => {
  const p = product(); let records = [p];
  records = add(records, receipt(records, p, 10, 1000));
  records = add(records, receipt(records, p, 10, 2000));
  assert.equal(monthlyProfit(records, '2026-10').directCosts, 0);
  const sale = confirm(records, invoice([line(p, 3)])); records = add(records, sale);
  assert.equal(sale.data.lines[0].costCents, 4500);
  assert.deepEqual(inventoryBalances(records).get(p.id), { quantity: 17, costCents: 25500 });
  records = add(records, receipt(records, p, 10, 3000));
  assert.equal(monthlyProfit(records, '2026-10').itemCosts, 4500);
});

test('retries are idempotent and reconfirmation changes one sale and its quantity delta', () => {
  const p = product(); let records = add([p], receipt([p], p, 10, 1200));
  const sale = confirm(records, invoice([line(p, 2)])); records = add(records, sale);
  assert.equal(add(records, sale), records);
  assert.equal(inventoryBalances(records).get(p.id).quantity, 8);
  const updated = confirm(records, invoice([line(p, 3)]), sale.id); records = add(records, updated);
  assert.equal(inventoryBalances(records).get(p.id).quantity, 7);
  assert.equal(monthlyProfit(records, '2026-10').revenue, 9000);
  assert.equal(monthlyProfit(records, '2026-10').itemCosts, 3600);
  const reduced = confirm(records, invoice([line(p, 1)]), sale.id); records = add(records, reduced);
  assert.deepEqual(inventoryBalances(records).get(p.id), { quantity: 9, costCents: 10800 });
  assert.equal(records.filter(r => r.type === 'sale').length, 1);
});

test('duplicate product lines share a cost allocation without losing rounding cents', () => {
  const p = product(); let records = add([p], receipt([p], p, 3, 1));
  records = add(records, receipt(records, p, 1, 2));
  const sale = confirm(records, invoice([line(p, 1), line(p, 3)])); records = add(records, sale);
  assert.equal(sale.data.lines.reduce((sum, value) => sum + value.costCents, 0), 5);
  assert.deepEqual(inventoryBalances(records).get(p.id), { quantity: 0, costCents: 0 });
});

test('confirmation and stock usage reject negative balances, including combined duplicate lines', () => {
  const p = product(); const records = add([p], receipt([p], p, 2, 100));
  assert.throws(() => confirm(records, invoice([line(p, 2), line(p, 1)])), /Not enough/);
  assert.throws(() => stockEntry(records, { itemId: p.id, date, quantity: -3, reason: 'Used' }), /negative/);
  assert.equal(inventoryBalances(records).get(p.id).quantity, 2);
});

test('stock costing rejects backdated issues/receipts and future confirmations', () => {
  const p = product(), records = add([p], receipt([p], p, 2, 100));
  assert.throws(() => confirm(records, invoice([line(p)]), crypto.randomUUID(), '2026-10-23'), /date order/);
  assert.throws(() => receipt(records, p, 1, 200, '2026-10-23'), /date order/);
  assert.throws(() => confirm(records, invoice([line(p)]), crypto.randomUUID(), '2099-01-01'), /before today/);
  assert.throws(() => receipt([p], p, 1, null), /purchase cost/);
});

test('reversing confirmation restores its original stock cost and leaves incurred job costs', () => {
  const p = product(); let records = add([p], receipt([p], p, 5, 1000));
  const sale = confirm(records, invoice([line(p, 2)])); records = add(records, sale);
  records = add(records, expense({ invoiceId: sale.id, jobLabel: 'DEMO-1' }));
  records = add(records, businessEntry('sale', { ...sale.data, active: false }, sale));
  assert.deepEqual(inventoryBalances(records).get(p.id), { quantity: 5, costCents: 5000 });
  const report = monthlyProfit(records, '2026-10');
  assert.equal(report.revenue, 0); assert.equal(report.itemCosts, 0); assert.equal(report.jobCosts, 2000);
});

test('products without tracking have optional unit cost, no stock, and missing-cost warnings', () => {
  const p = product({ trackStock: false, unitCostCents: 1250 }), unknown = product({ name: 'Unknown cost', trackStock: false });
  let records = [p, unknown]; const sale = confirm(records, invoice([line(p, 2), line(unknown)])); records = add(records, sale);
  const report = monthlyProfit(records, '2026-10');
  assert.equal(inventoryBalances(records).size, 0); assert.equal(report.itemCosts, 2500); assert.equal(report.missingCostLines, 1);
  records = add(records, businessEntry('catalog', { ...p.data, unitCostCents: 9000 }, p));
  const updated = confirm(records, invoice([line(p, 2), line(unknown)]), sale.id);
  assert.equal(updated.data.lines[0].costCents, 2500);
});

test('cost editors retain their reviewed revision and require explicit restoration after removal', () => {
  const original = expenseEntry([], expense().data);
  let records = add([], original);
  const edited = expenseEntry(records, { ...original.data, amountCents: 5500 }, original);
  records = add(records, edited);
  assert.throws(() => expenseEntry(records, { ...original.data, amountCents: 9900 }, original), /changed.*Close.*reopen/);
  const removed = businessEntry('expense', { ...edited.data, active: false }, edited);
  records = add(records, removed);
  assert.throws(() => expenseEntry(records, edited.data, edited), /removed.*restore/);
  assert.equal(monthlyProfit(records, '2026-10').jobCosts, 0);
  const restored = businessEntry('expense', { ...removed.data, active: true }, removed);
  records = add(records, restored);
  const revised = expenseEntry(records, { ...restored.data, amountCents: 4000 }, restored);
  records = add(records, revised);
  assert.equal(records.length, 1);
  assert.equal(revised.id, original.id);
  assert.equal(monthlyProfit(records, '2026-10').jobCosts, 4000);
});

test('P&L follows earned dates and incurred cost dates independently, with editable expenses', () => {
  const s = item(); let records = [s];
  records = add(records, confirm(records, invoice([line(s, 1, '100')]), crypto.randomUUID(), '2026-09-30'));
  const job = expense(); records = add(records, job);
  records = add(records, expense({ description: 'Rent', category: 'Rent', group: 'operating', amountCents: 5000 }));
  assert.equal(monthlyProfit(records, '2026-09').revenue, 10000);
  assert.equal(monthlyProfit(records, '2026-10').operatingProfit, -7000);
  records = add(records, businessEntry('expense', { ...job.data, amountCents: 1000 }, job));
  assert.equal(monthlyProfit(records, '2026-10').directCosts, 1000);
  const current = records.find(r => r.id === job.id);
  records = add(records, businessEntry('expense', { ...current.data, active: false }, current));
  assert.equal(monthlyProfit(records, '2026-10').jobCosts, 0);
  assert.equal(monthlyProfit(records, '2026-11').operatingProfit, 0);
});

test('stock usage is expensed once at recorded cost and cannot be edited', () => {
  const p = product(); let records = add([p], receipt([p], p, 10, 750));
  const usage = stockEntry(records, { itemId: p.id, date, quantity: -3, reason: 'Used on repair' }); records = add(records, usage);
  assert.equal(monthlyProfit(records, '2026-10').stockUsageCosts, 2250);
  assert.equal(add(records, usage), records);
  assert.throws(() => add(records, businessEntry('stock', { ...usage.data, quantity: -1 }, usage)), /cannot be edited/);
});

test('stale revisions and changes to used stock type/unit are rejected', () => {
  const p = product({ sku: 'FLT' }); let records = add([p], receipt([p], p, 2, 100));
  assert.throws(() => add(records, businessEntry('catalog', { ...p.data, trackStock: false }, p)), /has been used/);
  assert.throws(() => add(records, businessEntry('catalog', { ...p.data, active: false }, p)), /stock on hand/);
  assert.throws(() => add(records, product({ sku: 'flt' })), /already in use/);
  records = add(records, businessEntry('catalog', { ...p.data, name: 'New filter name' }, p));
  assert.throws(() => add(records, businessEntry('catalog', { ...p.data, priceCents: 4000 }, p)), /changed in another/);
});

test('ledger parsing keeps latest revisions and hides malformed/inconsistent business reports', () => {
  const s = item(), next = businessEntry('catalog', { ...s.data, name: 'Updated service' }, s);
  const rows = [BUSINESS_HEADER, ...[s, next].map(r => [r.id, r.revision, r.updatedAt, r.type, JSON.stringify(r.data)])];
  assert.equal(parseBusinessRows(rows)[0].data.name, 'Updated service');
  assert.throws(() => parseBusinessRows([BUSINESS_HEADER, ['bad', 'row']]), /unreadable/);
  assert.throws(() => parseBusinessRows([['Wrong columns']]), /columns/);
  assert.throws(() => parseBusinessRows([]), /columns/);
  const sale = confirm([s], invoice([line(s)]));
  assert.throws(() => validateBusinessBook([sale]), /unknown item/);
});

test('old workbooks and plain invoice lines remain compatible; invalid ledger does not block invoicing', () => {
  assert.deepEqual(book([], false).businessRecords, []);
  const s = item(); const wb = book([s]);
  assert.equal(wb.businessRecords.length, 1);
  assert.equal(wb.savedItems.length, 0);
  const draft = invoice([{ description: 'Custom service', quantity: '1', price: '20' }]);
  assert.equal(normalizeInvoice(draft).items[0].catalogId, undefined);
  assert.equal(normalizeInvoice(invoice([line(s)])).items[0].catalogId, s.id);
  const corrupt = { ...s, data: { ...s.data, name: '' } };
  assert.match(book([corrupt]).businessWarning, /Invalid catalog/);
  assert.equal(planSave(wb, { id: crypto.randomUUID(), revision: crypto.randomUUID(), baseRevision: null, invoice: draft }).requests.length, 3);
});

test('business writes have optimistic revisions and idempotent retry plans', () => {
  const s = item(), wb = book();
  assert.equal(planBusinessSave(wb, s).length, 1);
  assert.equal(planBusinessSave(book([s]), s).length, 0);
  assert.equal(planBusinessSave({ ...book([s]), businessRows: Array(9999) }, s).length, 0);
  assert.throws(() => planBusinessSave(book([s]), { ...s, revision: crypto.randomUUID() }), /changed/);
});

test('cloud imports validate complete books and refuse to overwrite an existing business ledger', async () => {
  const s = item(), inv = invoice([line(s)]), sale = confirm([s], inv), entries = [s, sale, expense()];
  const sheets = new InvoiceSheets({ token: 'test-only', expiresAt: Date.now() + 60000, fetcher: async () => { throw new Error('Unexpected network'); } });
  let wb = book(), writes = 0;
  sheets.load = async () => wb;
  sheets.request = async (url, args) => { writes++; assert.equal(JSON.parse(args.body).requests.length, 3); };
  await sheets.importBusiness(wb.id, entries); assert.equal(writes, 1);
  wb = book(entries);
  await assert.rejects(() => sheets.importBusiness(wb.id, entries), /empty business ledger/);
  assert.equal(writes, 1);
});

test('cloud confirmation writes invoice, customer, item rows and sale in one batch', async () => {
  const s = item(), wb = book([s]), inv = invoice([line(s)]), sale = confirm([s], inv);
  const sheets = new InvoiceSheets({ token: 'test-only', expiresAt: Date.now() + 60000, fetcher: async () => { throw new Error('Unexpected network'); } });
  let request;
  sheets.load = async () => wb;
  sheets.request = async (url, args) => { request = { url, body: JSON.parse(args.body) }; };
  const result = await sheets.saveBusiness(wb.id, sale, { id: sale.id, revision: crypto.randomUUID(), baseRevision: null, invoice: inv });
  assert.equal(request.body.requests.length, 4);
  assert.match(request.url, /:batchUpdate$/);
  assert.ok(result.customerId);
  // A validation/conflict failure prepares no partial writes.
  request = null;
  await assert.rejects(() => sheets.saveBusiness(wb.id, sale, { id: sale.id, revision: crypto.randomUUID(), baseRevision: 'stale', invoice: inv }), /changed/);
  assert.equal(request, null);
});

test('device commits read fresh records, isolate books, and never claim success after storage failure', () => {
  const store = storage(), s = item();
  commitDeviceEntry('local', s, store);
  assert.equal(loadBusinessBook('local', store).length, 1);
  assert.equal(loadBusinessBook('account:workbook', store).length, 0);
  const next = businessEntry('catalog', { ...s.data, name: 'Updated' }, s); commitDeviceEntry('local', next, store);
  assert.throws(() => commitDeviceEntry('local', businessEntry('catalog', { ...s.data, name: 'Stale' }, s), store), /changed/);
  const blocked = { setItem() { throw new Error('Quota'); } };
  assert.throws(() => saveBusinessBook('local', [s], blocked), /No device save was completed/);
  store.setItem('unrelated', 'kept'); assert.equal(clearBusinessBooks(store), true);
  assert.equal(store.getItem('unrelated'), 'kept'); assert.deepEqual(loadBusinessBook('local', store), []);
});

test('corrupt local storage requires recovery instead of returning an empty profitable book', () => {
  const store = storage(); store.setItem('sheetinvoice-business-v1:local', '{broken');
  assert.throws(() => loadBusinessBook('local', store), /could not be read/);
  assert.throws(() => commitDeviceEntry('local', item(), store), /could not be read/);
});

test('legacy Saved items become catalog services once, skipping names already in the catalog', () => {
  const existing = item({ name: 'Servicing' });
  const saved = [{ description: 'servicing ', quantity: '1', price: '85' }, { description: 'Gas top-up', quantity: '2', price: '45.50' }, { description: 'Call-out', quantity: '1', price: '' }, { description: 'Gas Top-up', quantity: '1', price: '50' }];
  const entries = legacyCatalogEntries([existing], saved);
  assert.deepEqual(entries.map(e => [e.data.name, e.data.kind, e.data.priceCents]), [['Gas top-up', 'service', 4550], ['Call-out', 'service', null]]);
  assert.equal(legacyCatalogEntries([existing, ...entries], saved).length, 0);
  assert.equal(legacyCatalogEntries([], undefined).length, 0);
});

test('a batch of ledger entries is checked in order and retries skip rows already written', () => {
  const wb = book(), p = product(), r = receipt([p], p, 3, 1000);
  assert.equal(planBusinessSave(wb, [p, r]).length, 2);
  assert.equal(planBusinessSave(book([p]), [p, r]).length, 1);
  assert.throws(() => planBusinessSave(wb, [r]), /active product/);
  assert.throws(() => planBusinessSave({ ...wb, businessRows: Array(9998) }, [p, item()]), /full/);
});

test('discounted confirmations reduce revenue, retain stock costs and reopen with the discount', () => {
  const p = product(); let records = add([p], receipt([p], p, 5, 1000));
  const inv = invoice([{ ...line(p, 2), discount: '10.25' }]);
  const sale = confirm(records, inv); records = add(records, sale);
  assert.equal(sale.data.discountCents, 1025);
  assert.equal(normalizeInvoice({ ...newInvoice({ name: 'Demo Services' }), ...sale.data.draft }).items[0].discount, '10.25');
  assert.equal(monthlyProfit(records, '2026-10').revenue, 4975);
  assert.equal(monthlyProfit(records, '2026-10').itemCosts, 2000);
  const updated = confirm(records, { ...inv, items: [{ ...inv.items[0], discount: '60' }] }, sale.id); records = add(records, updated);
  assert.equal(monthlyProfit(records, '2026-10').revenue, 0);
  assert.deepEqual(inventoryBalances(records).get(p.id), { quantity: 3, costCents: 3000 });
  assert.throws(() => businessEntry('sale', { ...updated.data, discountCents: -1 }, updated), /Invalid sale/);
  assert.throws(() => businessEntry('sale', { ...updated.data, revenueCents: 1 }, updated), /Invalid sale/);
  const legacy = structuredClone(sale); delete legacy.data.discountCents;
  legacy.data.lines.forEach(line => { delete line.discountCents; });
  legacy.data.revenueCents = 6000;
  assert.doesNotThrow(() => validateBusinessBook([p, receipt([p], p, 5, 1000), legacy]));
});
