import test from 'node:test';
import assert from 'node:assert/strict';
import { continueInvoiceNumber, newInvoice } from '../src/lib/invoice.mjs';
import { loadDevice, saveDevice } from '../src/lib/invoice-storage.mjs';

const row = (id, number) => [id, crypto.randomUUID(), '', number];

test('a blank starting number continues from the last invoice, keeping prefix and leading zeros', () => {
  assert.equal(continueInvoiceNumber({ rows: [row('a', '40108')] }), '40109');
  assert.equal(continueInvoiceNumber({ rows: [row('a', 40108)] }), '40109');
  assert.equal(continueInvoiceNumber({ rows: [row('a', 'INV-0099')] }), 'INV-0100');
  assert.equal(continueInvoiceNumber({ rows: [row('a', '900'), row('b', 'INV-0041')] }), 'INV-0042');
});

test('random automatic numbers and numbers without a sequence are not continued', () => {
  assert.equal(continueInvoiceNumber(), null);
  assert.equal(continueInvoiceNumber({ rows: [row('a', newInvoice().number), row('b', '261224-123456'), row('c', 'DEPOSIT')] }), null);
  assert.equal(continueInvoiceNumber({ rows: [row('a', 'INV-7'), row('b', '261224-123456')] }), 'INV-8');
});

test('re-saving an older invoice does not make it the last one, and used numbers are skipped', () => {
  assert.equal(continueInvoiceNumber({ rows: [row('a', 'OLD-5'), row('b', 'INV-1'), row('a', 'OLD-5')] }), 'INV-2');
  assert.equal(continueInvoiceNumber({ rows: [row('a', 'inv-3'), row('b', 'INV-2')], usedNumbers: ['INV-4'] }), 'INV-5');
});

test('an invoice generated without the Sheet is continued, but a device number already in the Sheet does not override later rows', () => {
  assert.equal(continueInvoiceNumber({ lastNumber: 'INV-7' }), 'INV-8');
  assert.equal(continueInvoiceNumber({ rows: [row('a', 'INV-7')], lastNumber: 'INV-8' }), 'INV-9');
  assert.equal(continueInvoiceNumber({ rows: [row('a', 'INV-7'), row('b', 'INV-8')], lastNumber: 'INV-7' }), 'INV-9');
});

test('connecting a Sheet continues its series, not a different one tried on this device', () => {
  const rows = [row('a', 'INV-0040'), row('b', 'INV-0041')];
  assert.equal(continueInvoiceNumber({ rows, lastNumber: 'TEST-1' }), 'INV-0042');
  assert.equal(continueInvoiceNumber({ rows, lastNumber: 'INV-0003' }), 'INV-0042');
  assert.equal(continueInvoiceNumber({ rows, lastNumber: 'inv-0050' }), 'inv-0051');
  assert.equal(continueInvoiceNumber({ rows: [row('a', '261224-ABCDEF')], lastNumber: 'TEST-1' }), 'TEST-2');
});

test('a configured starting number still selects the series and continues after its highest number', () => {
  const rows = [row('a', 'INV-0009'), row('b', 'INV-0003'), row('c', 'OTHER-50')];
  assert.equal(continueInvoiceNumber({ start: 'INV-0001', rows }), 'INV-0010');
  assert.equal(continueInvoiceNumber({ start: 'NEW-001', rows }), 'NEW-001');
  assert.throws(() => continueInvoiceNumber({ start: 'INV', rows }), /starting invoice number/);
});

test('the last generated number survives a reload; older drafts load without one', () => {
  const values = new Map(), store = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  saveDevice({ invoice: newInvoice(), lastNumber: 'INV-7', numberPerCustomer: true }, store);
  assert.equal(loadDevice(store).numberPerCustomer, true);
  assert.equal(loadDevice(store).lastNumber, 'INV-7');
  saveDevice({ invoice: newInvoice() }, store);
  assert.equal(loadDevice(store).lastNumber, '');
});

test('per-customer numbering continues each customer separately', () => {
  const by = (id, number, customerId) => [id, crypto.randomUUID(), '', number, '', customerId];
  const rows = [by('a', 'ACME-001', 'acme'), by('b', 'TAN-001', 'tan'), by('c', 'ACME-002', 'acme'), by('d', 'TAN-002', 'tan')];
  const next = options => continueInvoiceNumber({ rows, perCustomer: true, ...options });
  assert.equal(next({ customerId: 'acme' }), 'ACME-003');
  assert.equal(next({ customerId: 'tan', start: 'INV-0001' }), 'TAN-003');
  assert.equal(continueInvoiceNumber({ rows, customerId: 'acme' }), 'TAN-003', 'off by default');
  // A customer without invoices, or no customer yet, must not inherit someone else's series.
  for (const customerId of ['new', null]) {
    assert.equal(next({ customerId, lastNumber: 'TAN-009' }), null);
    assert.equal(next({ customerId, start: 'INV-0001' }), 'INV-0001');
  }
  // Moving an invoice to another customer moves its number too; a shared series never repeats a number.
  assert.equal(next({ rows: [...rows, by('d', 'TAN-002', 'acme')], customerId: 'acme' }), 'TAN-003');
  assert.equal(next({ rows: [by('a', '41', 'acme'), by('b', '42', 'tan')], customerId: 'acme' }), '43');
});
