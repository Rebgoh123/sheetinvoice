import test from 'node:test';
import assert from 'node:assert/strict';
import { InvoiceSheets } from '../src/lib/invoice-sheets.mjs';
import { BUSINESS_TAB, businessEntry, expenseEntry, stockEntry, saleEntry, inventoryBalances, monthlyProfit } from '../src/lib/business.mjs';
import { newInvoice, singaporeDate } from '../src/lib/invoice.mjs';
import { loadBusinessBook, saveBusinessBook } from '../src/lib/business-storage.mjs';

// Google-shaped HTTP fixture. This exercises the real request/load/write/parser path;
// it deliberately does not claim to replace the separately documented live OAuth run.
function googleFixture(id = 'qa-workbook-0001') {
  let file = null, tabs = [], dropReply = false, permissions = [{ type: 'user', role: 'owner' }];
  const batches = [];
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  const readCells = cells => cells.map(cell => cell.userEnteredValue?.stringValue ?? cell.userEnteredValue?.numberValue ?? '');
  async function fetcher(address, options) {
    assert.equal(options.headers.Authorization, 'Bearer qa-only-token');
    assert.equal(options.credentials, 'omit'); assert.equal(options.redirect, 'error');
    const url = new URL(address), method = options.method || 'GET', body = options.body ? JSON.parse(options.body) : null;
    if (url.origin === 'https://openidconnect.googleapis.com') return json({ sub: 'qa-account', email: 'qa@example.test', email_verified: true });
    if (url.pathname === '/drive/v3/files' && method === 'POST') {
      file = { id, name: body.name, mimeType: body.mimeType, trashed: false, capabilities: { canEdit: true } };
      tabs = [{ properties: { sheetId: 0, title: 'Sheet1', gridProperties: { rowCount: 1000, columnCount: 26 } }, rows: [] }];
      return json({ id });
    }
    if (url.pathname === '/drive/v3/files' && method === 'GET') return json({ files: file ? [{ id, name: file.name }] : [] });
    if (url.pathname === `/drive/v3/files/${id}/permissions`) return json({ permissions });
    if (url.pathname === `/drive/v3/files/${id}`) {
      if (method === 'PATCH') Object.assign(file, body);
      return json(file);
    }
    if (url.pathname === `/v4/spreadsheets/${id}`) return json({ spreadsheetId: id, properties: { title: file.name }, sheets: tabs.map(tab => ({ properties: tab.properties })) });
    if (url.pathname === `/v4/spreadsheets/${id}/values:batchGet`) {
      const valueRanges = url.searchParams.getAll('ranges').map(range => {
        const match = /^'([^']+)'!A1:([A-Z])(\d+)$/.exec(range), tab = tabs.find(t => t.properties.title === match?.[1]);
        assert.ok(tab, `Unknown range ${range}`);
        assert.ok(match[2].charCodeAt(0) - 64 <= tab.properties.gridProperties.columnCount, `Range exceeds column count: ${range}`);
        return { range, values: tab.rows.slice(0, Number(match[3])).map(row => row.slice(0, match[2].charCodeAt(0) - 64)) };
      });
      return json({ valueRanges });
    }
    if (url.pathname === `/v4/spreadsheets/${id}:batchUpdate` && method === 'POST') {
      const next = structuredClone(tabs);
      for (const request of body.requests) {
        if (request.addSheet) {
          assert.ok(!next.some(t => t.properties.title === request.addSheet.properties.title));
          next.push({ properties: request.addSheet.properties, rows: [] });
        } else if (request.updateSheetProperties) {
          const props = request.updateSheetProperties.properties, tab = next.find(t => t.properties.sheetId === props.sheetId);
          tab.properties = { ...tab.properties, ...props, gridProperties: { ...tab.properties.gridProperties, ...props.gridProperties } };
        } else if (request.updateCells || request.appendCells) {
          const write = request.updateCells || request.appendCells, tab = next.find(t => t.properties.sheetId === (write.sheetId ?? write.start.sheetId));
          assert.ok(tab, 'Write targets an existing tab');
          if (request.appendCells) tab.rows.push(...write.rows.map(r => readCells(r.values)));
          else write.rows.forEach((row, i) => { const target = tab.rows[write.start.rowIndex + i] ||= []; readCells(row.values).forEach((value, col) => { target[(write.start.columnIndex || 0) + col] = value; }); });
        } else assert.ok(request.repeatCell || request.updateDimensionProperties, 'Recognised styling request');
      }
      tabs = next; batches.push(structuredClone(body.requests));
      if (dropReply) { dropReply = false; throw new TypeError('Simulated response lost after Google committed the batch'); }
      return json({ spreadsheetId: id });
    }
    throw new Error(`Unexpected Google request: ${method} ${url.origin}${url.pathname}`);
  }
  return {
    fetcher,
    client: () => new InvoiceSheets({ token: 'qa-only-token', expiresAt: Date.now() + 60000, fetcher }), batches,
    dropNextReply: () => { dropReply = true; },
    removeTab: title => { tabs = tabs.filter(tab => tab.properties.title !== title); },
    tab: title => tabs.find(tab => tab.properties.title === title),
    makePublic: () => { permissions = [...permissions, { type: 'anyone', role: 'reader' }]; },
  };
}

const date = singaporeDate(), month = date.slice(0, 7);
const catalogue = overrides => businessEntry('catalog', { name: 'QA servicing', kind: 'service', sku: '', unit: 'job', priceCents: 8500, unitCostCents: null, trackStock: false, reorderLevel: 0, active: true, ...overrides });
const cost = overrides => businessEntry('expense', { date, description: 'QA labour', category: 'Labour', group: 'job', amountCents: 4000, supplier: '', invoiceId: null, jobLabel: '', active: true, ...overrides });
const draft = items => ({ ...newInvoice({ name: 'QA Services' }), number: 'QA-001', date, customer: { name: 'QA Customer', phone: '', address: '' }, items });
const line = (item, quantity, price) => ({ description: item.data.name, catalogId: item.id, quantity: String(quantity), price });

test('full Sheets HTTP workflow: catalogue, costs, draft, confirmation, reload, payment, edit and reversal', async () => {
  const google = googleFixture(), client = google.client();
  assert.equal((await client.user()).id, 'qa-account');
  let wb = await client.create('QA workflow - test records', { name: 'QA Services' });
  assert.equal((await client.list())[0].id, wb.id);
  const service = catalogue(), product = catalogue({ name: 'QA filter', kind: 'product', unit: 'unit', priceCents: 3000, trackStock: true });
  const untracked = catalogue({ name: 'QA kit', kind: 'product', unit: 'kit', priceCents: 2000, unitCostCents: 800 });
  for (const entry of [service, product, untracked]) wb = (await client.saveBusiness(wb.id, entry)).workbook;
  wb = (await client.saveBusiness(wb.id, stockEntry(wb.businessRecords, { itemId: product.id, date, quantity: 10, unitCostCents: 1200, reason: 'QA opening stock' }))).workbook;
  assert.equal(monthlyProfit(wb.businessRecords, month).directCosts, 0);
  const id = crypto.randomUUID(), invoice = draft([line(service, 2, '85'), line(product, 2, '30'), line(untracked, 1, '20')]);
  for (const entry of [cost({ invoiceId: id, jobLabel: invoice.number }), cost({ description: 'QA software', category: 'Software', group: 'operating', amountCents: 1800 })]) wb = (await client.saveBusiness(wb.id, entry)).workbook;
  const firstRevision = crypto.randomUUID();
  wb = (await client.save(wb.id, { id, revision: firstRevision, baseRevision: null, invoice })).workbook;
  assert.equal(monthlyProfit(wb.businessRecords, month).revenue, 0);
  assert.equal(inventoryBalances(wb.businessRecords).get(product.id).quantity, 10);
  invoice.notes = 'QA confirmed completion';
  const entry = saleEntry(wb.businessRecords, { id, invoice, date }), revision = crypto.randomUUID();
  const record = { id, revision, baseRevision: firstRevision, invoice };
  const confirmed = await client.saveBusiness(wb.id, entry, record); wb = confirmed.workbook;
  assert.equal(google.batches.at(-1).length, 4, 'sale and complete invoice saved in one atomic batch');
  const batchCount = google.batches.length;
  await client.saveBusiness(wb.id, entry, record); assert.equal(google.batches.length, batchCount, 'retry makes no duplicate writes');
  wb = await google.client().load(wb.id);
  assert.equal(wb.invoices.length, 1); assert.equal(wb.businessRecords.filter(r => r.type === 'sale').length, 1);
  assert.deepEqual(inventoryBalances(wb.businessRecords).get(product.id), { quantity: 8, costCents: 9600 });
  let report = monthlyProfit(wb.businessRecords, month);
  assert.deepEqual([report.revenue, report.directCosts, report.grossProfit, report.operatingExpenses, report.operatingProfit], [25000, 7200, 17800, 1800, 16000]);
  const paidRevision = crypto.randomUUID(); invoice.status = 'paid';
  wb = (await client.save(wb.id, { id, revision: paidRevision, baseRevision: revision, customerId: confirmed.customerId, invoice }, { updateCustomer: false })).workbook;
  assert.equal(wb.invoices[0].invoice.status, 'paid'); assert.equal(monthlyProfit(wb.businessRecords, month).operatingProfit, 16000);
  invoice.items[1].quantity = '3';
  const updated = saleEntry(wb.businessRecords, { id, invoice, date });
  wb = (await client.saveBusiness(wb.id, updated, { id, revision: crypto.randomUUID(), baseRevision: paidRevision, customerId: confirmed.customerId, invoice })).workbook;
  assert.deepEqual(inventoryBalances(wb.businessRecords).get(product.id), { quantity: 7, costCents: 8400 });
  assert.equal(monthlyProfit(wb.businessRecords, month).operatingProfit, 17800);
  const saved = wb.invoices[0];
  wb = await client.deleteInvoice(wb.id, { id, revision: crypto.randomUUID(), baseRevision: saved.revision });
  assert.equal(wb.invoices.length, 0); assert.equal(monthlyProfit(wb.businessRecords, month).revenue, 28000, 'invoice deletion does not reverse revenue');
  wb = (await client.saveBusiness(wb.id, businessEntry('sale', { ...updated.data, active: false }, updated))).workbook;
  assert.deepEqual(inventoryBalances(wb.businessRecords).get(product.id), { quantity: 10, costCents: 12000 });
  report = monthlyProfit(wb.businessRecords, month);
  assert.deepEqual([report.revenue, report.itemCosts, report.jobCosts, report.operatingExpenses, report.operatingProfit], [0, 0, 4000, 1800, -5800]);
});

test('a legacy workbook adds a five-column ledger and loads it through the normal API path', async () => {
  const google = googleFixture(), client = google.client();
  let wb = await client.create('Legacy QA', {}); google.removeTab(BUSINESS_TAB);
  wb = await client.load(wb.id); assert.equal(wb.tabs[BUSINESS_TAB], undefined);
  wb = (await client.saveBusiness(wb.id, catalogue())).workbook;
  assert.equal(google.tab(BUSINESS_TAB).properties.gridProperties.columnCount, 5);
  assert.equal(wb.businessRecords.length, 1); assert.equal(wb.businessWarning, '');
});

test('a lost response after a committed stock write can be retried without duplication', async () => {
  const google = googleFixture(), client = google.client(); let wb = await client.create('Retry QA', {});
  const product = catalogue({ kind: 'product', unit: 'unit', trackStock: true }); wb = (await client.saveBusiness(wb.id, product)).workbook;
  const receipt = stockEntry(wb.businessRecords, { itemId: product.id, date, quantity: 10, unitCostCents: 1200, reason: 'QA receipt' });
  google.dropNextReply(); await assert.rejects(() => client.saveBusiness(wb.id, receipt), error => error.code === 'network');
  const batchCount = google.batches.length;
  wb = (await client.saveBusiness(wb.id, receipt)).workbook;
  assert.equal(google.batches.length, batchCount);
  assert.equal(wb.businessRecords.filter(r => r.type === 'stock').length, 1);
  assert.deepEqual(inventoryBalances(wb.businessRecords).get(product.id), { quantity: 10, costCents: 12000 });
});

test('invoice revision conflicts prevent a partial confirmation; unsuitable sharing prevents writes', async () => {
  const google = googleFixture(), client = google.client(); let wb = await client.create('Conflict QA', {});
  const service = catalogue(); wb = (await client.saveBusiness(wb.id, service)).workbook;
  const id = crypto.randomUUID(), invoice = draft([line(service, 1, '85')]), firstRevision = crypto.randomUUID();
  wb = (await client.save(wb.id, { id, revision: firstRevision, baseRevision: null, invoice })).workbook;
  const pending = saleEntry(wb.businessRecords, { id, invoice, date });
  await client.save(wb.id, { id, revision: crypto.randomUUID(), baseRevision: firstRevision, invoice: { ...invoice, notes: 'Changed on another device' } });
  const batchCount = google.batches.length;
  await assert.rejects(() => client.saveBusiness(wb.id, pending, { id, revision: crypto.randomUUID(), baseRevision: firstRevision, invoice }), error => error.code === 'conflict');
  wb = await client.load(wb.id); assert.equal(wb.businessRecords.filter(r => r.type === 'sale').length, 0);
  assert.equal(google.batches.length, batchCount);
  google.makePublic();
  await assert.rejects(() => client.saveBusiness(wb.id, catalogue({ name: 'Never saved' })), error => error.code === 'privacy');
  assert.equal(google.batches.length, batchCount);
});

test('switching and reconnecting keeps catalogue, stock, job costs and P&L scoped to the workbook', async () => {
  const a = googleFixture('qa-workbook-A'), b = googleFixture('qa-workbook-B');
  const wa = await a.client().create('QA A', { name: 'QA Services' });
  const wb = await b.client().create('QA B', { name: 'QA B Services' });
  const fetcher = (url, options) => (new URL(url).pathname.includes(wb.id) ? b : a).fetcher(url, options);
  const reconnect = () => new InvoiceSheets({ token: 'qa-only-token', expiresAt: Date.now() + 60000, fetcher });
  let client = reconnect();
  // Deliberately reuse IDs: a workbook, not a record ID alone, owns each book.
  const productId = crypto.randomUUID(), serviceId = crypto.randomUUID(), jobId = crypto.randomUUID();
  const expenseId = crypto.randomUUID(), operatingId = crypto.randomUUID();
  async function seed(id, isB) {
    let book = await client.load(id);
    const service = businessEntry('catalog', { ...catalogue().data, name: isB ? 'QA B inspection' : 'QA servicing', priceCents: isB ? 12000 : 8500 }, null, serviceId);
    const product = businessEntry('catalog', { ...catalogue().data, name: isB ? 'QA B valve' : 'QA filter', kind: 'product', unit: 'unit', priceCents: isB ? 4000 : 3000, trackStock: true }, null, productId);
    for (const entry of [service, product]) book = (await client.saveBusiness(id, entry)).workbook;
    book = (await client.saveBusiness(id, stockEntry(book.businessRecords, { itemId: productId, date, quantity: isB ? 5 : 10, unitCostCents: isB ? 1500 : 1200, reason: 'QA receipt' }))).workbook;
    const invoice = { ...draft([line(service, isB ? 1 : 2, isB ? '120' : '85'), line(product, isB ? 1 : 2, isB ? '40' : '30')]), number: isB ? 'QA-B-001' : 'QA-A-001' };
    for (const entry of [
      businessEntry('expense', { ...cost().data, description: isB ? 'QA B labour' : 'QA labour', invoiceId: jobId, jobLabel: invoice.number, amountCents: isB ? 2500 : 4000 }, null, expenseId),
      businessEntry('expense', { ...cost().data, description: isB ? 'QA B software' : 'QA software', group: 'operating', amountCents: isB ? 500 : 1800 }, null, operatingId),
    ]) book = (await client.saveBusiness(id, entry)).workbook;
    return (await client.saveBusiness(id, saleEntry(book.businessRecords, { id: jobId, invoice, date }), { id: jobId, revision: crypto.randomUUID(), baseRevision: null, invoice })).workbook;
  }
  await seed(wa.id, false); await seed(wb.id, true);
  const cache = new Map(), storage = { getItem: key => cache.get(key) ?? null, setItem: (key, value) => cache.set(key, value) };
  for (const id of [wa.id, wb.id, wa.id, wb.id]) {
    const book = await client.load(id), isB = id === wb.id;
    saveBusinessBook(`qa-account:${id}`, book.businessRecords, storage);
    assert.equal(book.seller.name, isB ? 'QA B Services' : 'QA Services');
    assert.equal(book.businessRecords.find(r => r.id === productId).data.name, isB ? 'QA B valve' : 'QA filter');
    assert.equal(book.businessRecords.find(r => r.id === expenseId).data.invoiceId, jobId);
    assert.equal(book.invoices[0].invoice.number, isB ? 'QA-B-001' : 'QA-A-001');
    assert.deepEqual(inventoryBalances(book.businessRecords).get(productId), isB ? { quantity: 4, costCents: 6000 } : { quantity: 8, costCents: 9600 });
    const report = monthlyProfit(book.businessRecords, month);
    assert.deepEqual([report.revenue, report.jobCosts, report.operatingExpenses, report.operatingProfit], isB ? [16000, 2500, 500, 11500] : [23000, 4000, 1800, 14800]);
    client.disconnect();
    await assert.rejects(() => client.load(id), error => error.code === 'expired');
    client = reconnect();
  }
  assert.equal(monthlyProfit(loadBusinessBook(`qa-account:${wa.id}`, storage), month).operatingProfit, 14800);
  assert.equal(monthlyProfit(loadBusinessBook(`qa-account:${wb.id}`, storage), month).operatingProfit, 11500);
  assert.deepEqual(loadBusinessBook('qa-account:another-workbook', storage), []);
  assert.deepEqual(loadBusinessBook(`another-account:${wb.id}`, storage), []);
});

test('editing, removing and restoring a linked job cost updates monthly P&L without touching stock or another Sheet', async () => {
  const a = googleFixture('qa-cost-edit-A'), b = googleFixture('qa-cost-edit-B');
  const wa = await a.client().create('Cost QA A', { name: 'QA Services' });
  const wb = await b.client().create('Cost QA B', { name: 'QA B Services' });
  const fetcher = (url, options) => (new URL(url).pathname.includes(wb.id) ? b : a).fetcher(url, options);
  const connect = () => new InvoiceSheets({ token: 'qa-only-token', expiresAt: Date.now() + 60000, fetcher });
  let client = connect();
  const labourId = crypto.randomUUID();
  async function seed(id, isB) {
    let book = await client.load(id);
    const service = catalogue({ name: isB ? 'QA B inspection' : 'QA servicing', priceCents: isB ? 12000 : 8500 });
    const product = catalogue({ name: isB ? 'QA B valve' : 'QA filter', kind: 'product', unit: 'unit', priceCents: isB ? 4000 : 3000, trackStock: true });
    const kit = catalogue({ name: 'QA kit', kind: 'product', priceCents: 2000, unitCostCents: 800 });
    for (const entry of [service, product, ...(!isB ? [kit] : [])]) book = (await client.saveBusiness(id, entry)).workbook;
    book = (await client.saveBusiness(id, stockEntry(book.businessRecords, { itemId: product.id, date, quantity: isB ? 5 : 10, unitCostCents: isB ? 1500 : 1200, reason: 'QA receipt' }))).workbook;
    const jobId = crypto.randomUUID(), invoice = { ...draft([line(service, isB ? 1 : 2, isB ? '120' : '85'), line(product, isB ? 1 : 2, isB ? '40' : '30'), ...(!isB ? [line(kit, 1, '20')] : [])]), number: isB ? 'QA-B-001' : 'QA-001' };
    // The same cost ID in both Sheets must still identify separate costs.
    const labour = businessEntry('expense', { ...cost().data, description: isB ? 'QA B labour' : 'QA labour', invoiceId: jobId, jobLabel: invoice.number, amountCents: isB ? 2500 : 4000 }, null, labourId);
    const operating = cost({ description: 'QA software', group: 'operating', amountCents: isB ? 500 : 1800 });
    for (const entry of [labour, operating]) book = (await client.saveBusiness(id, entry)).workbook;
    book = (await client.saveBusiness(id, saleEntry(book.businessRecords, { id: jobId, invoice, date }), { id: jobId, revision: crypto.randomUUID(), baseRevision: null, invoice })).workbook;
    return { book, product, labour };
  }
  const baselineA = await seed(wa.id, false), baselineB = await seed(wb.id, true);
  let book = baselineA.book, labour = baselineA.labour;
  const unchangedA = book.businessRecords.filter(r => r.id !== labourId);
  const previousDate = new Date(`${date}T12:00:00Z`); previousDate.setUTCDate(0);
  const previousMonthDate = previousDate.toISOString().slice(0, 10), previousMonth = previousMonthDate.slice(0, 7);
  async function check(jobCosts, profit, active = true) {
    book = await client.load(wa.id);
    const report = monthlyProfit(book.businessRecords, month);
    assert.deepEqual([report.revenue, report.itemCosts, report.jobCosts, report.operatingExpenses, report.operatingProfit], [25000, 3200, jobCosts, 1800, profit]);
    assert.deepEqual(inventoryBalances(book.businessRecords).get(baselineA.product.id), { quantity: 8, costCents: 9600 });
    assert.deepEqual(book.businessRecords.filter(r => r.id !== labourId), unchangedA);
    assert.deepEqual(book.tables, baselineA.book.tables, 'expense revisions never change customer invoices or settings');
    assert.equal(book.businessRecords.filter(r => r.id === labourId).length, 1);
    assert.equal(book.businessRecords.find(r => r.id === labourId).data.active, active);
    const other = await client.load(wb.id);
    assert.deepEqual(other.businessRecords, baselineB.book.businessRecords);
    assert.deepEqual(other.tables, baselineB.book.tables);
    assert.deepEqual(inventoryBalances(other.businessRecords).get(baselineB.product.id), { quantity: 4, costCents: 6000 });
    assert.equal(monthlyProfit(other.businessRecords, month).operatingProfit, 11500);
  }
  async function revise(changes) {
    const entry = changes.active === undefined
      ? expenseEntry(book.businessRecords, { ...labour.data, ...changes }, labour)
      : businessEntry('expense', { ...labour.data, ...changes }, labour);
    book = (await client.saveBusiness(wa.id, entry)).workbook;
    labour = book.businessRecords.find(r => r.id === labourId);
    assert.equal(labour.data.invoiceId, baselineA.labour.data.invoiceId);
    return entry;
  }
  await check(4000, 16000);
  assert.throws(() => businessEntry('expense', { ...labour.data, amountCents: 0 }, labour), /Invalid expense/);
  await revise({ amountCents: 5500 }); await check(5500, 14500);
  await assert.rejects(() => client.saveBusiness(wa.id, businessEntry('expense', { ...baselineA.labour.data, amountCents: 9900 }, baselineA.labour)), /changed/);
  await check(5500, 14500);
  await revise({ date: previousMonthDate }); await check(0, 20000);
  assert.equal(monthlyProfit(book.businessRecords, previousMonth).operatingProfit, -5500);
  await revise({ date }); await check(5500, 14500);
  const removed = await revise({ active: false }); await check(0, 20000, false);
  client.disconnect(); client = connect(); await check(0, 20000, false);
  const batchesBeforeRetry = a.batches.length;
  await client.saveBusiness(wa.id, removed);
  assert.equal(a.batches.length, batchesBeforeRetry, 'retrying removal does not add another revision');
  await revise({ active: true }); await check(5500, 14500);
  await revise({ amountCents: 4000 }); await check(4000, 16000);
});

test('discount survives Sheet save, reload, payment update and confirmed ledger reload', async () => {
  const google = googleFixture(), client = google.client();
  let wb = await client.create('Discount test', { name: 'QA Services' });
  const invoice = draft([{ description: 'Service', quantity: '2', price: '50', discount: '12.35' }]);
  const id = crypto.randomUUID(), revision = crypto.randomUUID();
  wb = (await client.save(wb.id, { id, revision, baseRevision: null, invoice })).workbook;
  wb = await client.load(wb.id);
  assert.equal(wb.invoices[0].invoice.items[0].discount, '12.35');
  assert.equal(google.tab('Invoices').rows.at(-1)[7], 8765);
  const paidRevision = crypto.randomUUID(); invoice.status = 'paid';
  wb = (await client.save(wb.id, { id, revision: paidRevision, baseRevision: revision, invoice })).workbook;
  assert.equal(wb.invoices[0].invoice.items[0].discount, '12.35');
  const sale = saleEntry(wb.businessRecords, { id, invoice, date });
  await client.saveBusiness(wb.id, sale);
  wb = await client.load(wb.id);
  assert.equal(monthlyProfit(wb.businessRecords, month).revenue, 8765);
  assert.equal(wb.businessRecords.find(r => r.type === 'sale').data.draft.items[0].discount, '12.35');
});


test('Sheet item rows retain the original unit price when a line discount exceeds one unit price', async () => {
  for (const [discount, netCents] of [['12.35', 15765], ['100', 7000]]) {
    const google = googleFixture(), client = google.client();
    const wb = await client.create('Discount unit price test', { name: 'QA Services' });
    const invoice = draft([{ description: 'Service', quantity: '2', price: '85', discount }]);
    await client.save(wb.id, { id: crypto.randomUUID(), revision: crypto.randomUUID(), baseRevision: null, invoice });
    const row = google.tab('Invoice items').rows.at(-1);
    assert.deepEqual(row.slice(4, 7), [2, 8500, netCents]);
  }
});

test('per-customer numbering is off by default, saves to Settings and survives saves that do not mention it', async () => {
  const client = googleFixture().client(), seller = { ...newInvoice({ name: 'QA Services' }).seller };
  let wb = await client.create('QA numbering', seller, 'INV-0001');
  assert.equal(wb.numberPerCustomer, false);
  wb = await client.saveSeller(wb.id, seller, 'INV-0001', true);
  assert.equal(wb.numberPerCustomer, true); assert.equal(wb.numberStart, 'INV-0001');
  wb = await client.saveSeller(wb.id, seller);
  assert.equal(wb.numberPerCustomer, true);
  assert.equal(wb.tables.Settings.filter(row => row[0] === 'Invoice numbering').length, 1);
  wb = await client.saveSeller(wb.id, seller, '', false);
  assert.equal(wb.numberPerCustomer, false);
});

test('a workbook with more than 10,000 item rows still loads, without downloading those rows', async () => {
  const google = googleFixture(), requested = [];
  const client = new InvoiceSheets({ token: 'qa-only-token', expiresAt: Date.now() + 60000, fetcher: (url, options) => { requested.push(new URL(url)); return google.fetcher(url, options); } });
  let wb = await client.create('Large workbook test', { name: 'QA Services' });
  const invoice = draft([{ description: 'Service', quantity: '1', price: '85' }]);
  wb = (await client.save(wb.id, { id: crypto.randomUUID(), revision: crypto.randomUUID(), baseRevision: null, invoice })).workbook;
  const items = google.tab('Invoice items');
  for (let i = 0; i < 12000; i++) items.rows.push(['old', 'old', 1, 'Service', 1, 8500, 8500]);
  items.properties.gridProperties.rowCount = items.rows.length;
  requested.length = 0;
  wb = await client.load(wb.id);
  assert.equal(wb.invoices.length, 1);
  const ranges = requested.find(url => url.pathname.endsWith('values:batchGet')).searchParams.getAll('ranges');
  assert.ok(ranges.includes("'Invoice items'!A1:K1"));
});
