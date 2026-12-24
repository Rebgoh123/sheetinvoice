import test from 'node:test';
import assert from 'node:assert/strict';
import { paidTotals } from '../src/lib/invoice-totals.mjs';
import { TABLES, WORKBOOK_VERSION, parseWorkbook, planSave, planDelete } from '../src/lib/invoice-sheets.mjs';
import { newInvoice, normalizeInvoice, validateInvoice } from '../src/lib/invoice.mjs';
import { saleEntry } from '../src/lib/business.mjs';

const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const invoice = (number, date, price, status, name = 'Ann') => ({ ...newInvoice(), number, date, status,
  seller: { ...newInvoice().seller, name: 'Test Shop' }, customer: { name, phone: '', address: '' }, items: [{ description: 'Service', quantity: '1', price }] });

// Appends the real save/delete rows, then reloads them through the real parser.
function sheet() {
  const rows = Object.fromEntries(Object.entries(TABLES).map(([title, header]) => [title, [header]]));
  rows.Settings.push(['schema', WORKBOOK_VERSION]);
  const titles = Object.keys(TABLES);
  const load = () => parseWorkbook({ spreadsheetId: 'x', properties: { title: 'x' }, sheets: titles.map((title, sheetId) => ({ properties: { title, sheetId } })) }, titles.map(title => ({ values: rows[title] })));
  let next = 100;
  const apply = requests => { for (const { appendCells, updateCells } of requests) {
    const values = (appendCells || updateCells).rows.map(row => row.values.map(cell => cell.userEnteredValue.stringValue ?? cell.userEnteredValue.numberValue));
    if (appendCells) rows[titles[appendCells.sheetId]].push(...values); else rows[titles[updateCells.start.sheetId]][updateCells.start.rowIndex] = values[0];
  } };
  return { load,
    save: (id, value, at) => apply(planSave(load(), { id: uuid(id), revision: uuid(next++), invoice: value }, new Date(at)).requests),
    remove: (id, at) => apply(planDelete(load(), { id: uuid(id), revision: uuid(next++), baseRevision: load().invoices.find(record => record.id === uuid(id)).revision }, new Date(at))) };
}
const months = book => paidTotals(book.invoices, book.customers).months.map(({ month, total, count }) => [month, total, count]);

test('paid totals cover everything, each month and each customer, ignoring unpaid invoices', () => {
  const book = sheet();
  book.save(1, invoice('A-1', '2026-01-05', '100.10', 'paid'), '2026-01-05T04:00:00Z');
  book.save(2, invoice('A-2', '2026-02-05', '50.20', 'paid'), '2026-02-05T04:00:00Z');
  book.save(3, invoice('A-3', '2026-02-06', '200', 'paid', 'Bob'), '2026-02-06T04:00:00Z');
  book.save(4, invoice('A-4', '2026-02-07', '999', 'unpaid', 'Bob'), '2026-02-07T04:00:00Z');
  const loaded = book.load(), totals = paidTotals(loaded.invoices, loaded.customers);
  assert.equal(totals.total, 35030); assert.equal(totals.count, 3);
  assert.deepEqual(months(loaded), [['2026-02', 25020, 2], ['2026-01', 10010, 1]]);
  assert.deepEqual(totals.customers.map(({ name, total, count }) => [name, total, count]), [['Bob', 20000, 1], ['Ann', 15030, 2]]);
});

test('the paid month is when it was marked paid in Singapore, and later edits keep it', () => {
  const book = sheet();
  book.save(1, invoice('A-1', '2026-01-20', '80', 'unpaid'), '2026-01-20T04:00:00Z');
  book.save(1, invoice('A-1', '2026-01-20', '80', 'paid'), '2026-02-28T17:00:00Z'); // 1 March in Singapore
  assert.deepEqual(months(book.load()), [['2026-03', 8000, 1]]);
  book.save(1, invoice('A-1', '2026-01-20', '90', 'paid'), '2026-05-01T04:00:00Z');
  assert.deepEqual(months(book.load()), [['2026-03', 9000, 1]]);
});

test('deleting removes a payment, undo restores its month, and re-paying uses the new month', () => {
  const book = sheet(), paid = invoice('A-1', '2026-01-20', '80', 'paid'), unpaid = { ...paid, status: 'unpaid' };
  book.save(1, unpaid, '2026-01-20T04:00:00Z');
  book.save(1, paid, '2026-02-10T04:00:00Z');
  book.remove(1, '2026-04-01T04:00:00Z');
  assert.deepEqual(months(book.load()), []);
  book.save(1, paid, '2026-04-02T04:00:00Z');
  assert.deepEqual(months(book.load()), [['2026-02', 8000, 1]]);
  book.save(1, unpaid, '2026-05-01T04:00:00Z');
  assert.deepEqual(months(book.load()), []);
  book.save(1, paid, '2026-06-01T04:00:00Z');
  assert.deepEqual(months(book.load()), [['2026-06', 8000, 1]]);
});

test('customers sharing a name stay separate and use their current saved name', () => {
  const record = (id, customerId) => ({ id, customerId, paidOn: null, invoice: invoice(id, '2026-01-05', '10', 'paid', 'Old name') });
  const totals = paidTotals([record('a', '1'), record('b', '2')], [{ id: '1', name: 'Sam' }, { id: '2', name: 'Sam' }]);
  assert.deepEqual(totals.customers.map(({ id, name, total }) => [id, name, total]), [['1', 'Sam', 1000], ['2', 'Sam', 1000]]);
});

test('an entered payment date decides the month, whenever the invoice was issued or saved', () => {
  const book = sheet(), paid = { ...invoice('A-1', '2026-01-28', '80', 'paid'), paidDate: '2026-02-03' };
  book.save(1, paid, '2026-04-01T04:00:00Z');
  assert.deepEqual(months(book.load()), [['2026-02', 8000, 1]]);
  book.save(1, { ...paid, paidDate: '2026-03-09' }, '2026-05-01T04:00:00Z');
  assert.deepEqual(months(book.load()), [['2026-03', 8000, 1]]);
  book.remove(1, '2026-05-02T04:00:00Z');
  book.save(1, { ...paid, paidDate: '2026-03-09' }, '2026-05-03T04:00:00Z');
  assert.deepEqual(months(book.load()), [['2026-03', 8000, 1]]);
});

test('a paid invoice needs a real payment date, while older records without one stay valid', () => {
  const paid = invoice('A-1', '2026-01-28', '80', 'paid');
  assert.deepEqual(validateInvoice(paid), []);
  assert.equal('paidDate' in normalizeInvoice(paid), false);
  for (const paidDate of ['', '2026-02-30']) assert.deepEqual(validateInvoice({ ...paid, paidDate }), ['Choose the date this invoice was paid.']);
  assert.equal(normalizeInvoice({ ...paid, paidDate: '2026-02-03' }).paidDate, '2026-02-03');
  assert.equal('paidDate' in normalizeInvoice({ ...paid, status: 'unpaid', paidDate: '2026-02-03' }), false);
  const sale = saleEntry([], { id: uuid(1), invoice: { ...paid, paidDate: '2026-02-03' }, date: '2026-01-28' });
  assert.equal(sale.data.draft.paidDate, '2026-02-03');
});
