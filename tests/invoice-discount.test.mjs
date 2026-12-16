import test from 'node:test';
import assert from 'node:assert/strict';
import { newInvoice, normalizeInvoice, invoiceSubtotal, invoiceDiscount, invoiceTotal, validateInvoice, invoiceSummary } from '../src/lib/invoice.mjs';
import { generateInvoicePdf } from '../src/lib/invoice-export.mjs';

const draft = discount => ({
  ...newInvoice({ name: 'Test Business' }), customer: { name: 'Test Customer', phone: '', address: '' },
  items: [{ description: 'Service', quantity: '3', price: '10.10' }, { description: 'Parts', quantity: '1', price: '0.20' }],
  ...(discount === undefined ? {} : { discount }),
});

test('discounts subtract exact integer cents, including zero and the full subtotal', () => {
  const invoice = draft('0.10');
  assert.equal(invoiceSubtotal(invoice), 3050);
  assert.equal(invoiceDiscount(invoice), 10);
  assert.equal(invoiceTotal(invoice), 3040);
  for (const [discount, total] of [['', 3050], ['0', 3050], ['30.50', 0]]) {
    assert.equal(invoiceTotal(draft(discount)), total);
    assert.deepEqual(validateInvoice(draft(discount)), []);
  }
});

test('negative, excessive, malformed and overprecision discounts are rejected', async () => {
  for (const discount of ['-1', '30.51', '1.001', 'NaN', 'Infinity', '1e1', '10000000', null, 1]) {
    assert.ok(validateInvoice(draft(discount)).some(message => /discount/i.test(message)), String(discount));
    await assert.rejects(generateInvoicePdf(draft(discount)), /discount/i);
  }
});

test('old invoice snapshots retain their totals and discounted snapshots round trip', () => {
  const legacy = draft(); delete legacy.discount;
  assert.equal(invoiceTotal(normalizeInvoice(legacy)), 3050);
  assert.equal(normalizeInvoice(legacy).discount, '');
  const invoice = normalizeInvoice(JSON.parse(JSON.stringify(draft('5.25'))));
  assert.equal(invoice.discount, '5.25');
  assert.equal(invoiceTotal(invoice), 2525);
  assert.equal(normalizeInvoice({ ...invoice, discount: 5 }), null);
});

test('standard and custom messages use discounted totals', () => {
  const invoice = draft('5.25');
  assert.match(invoiceSummary(invoice), /Subtotal: S\$30.50\nDiscount: -S\$5.25\nTotal: S\$25.25/);
  invoice.seller.messageTemplate = 'Please pay {total}';
  assert.equal(invoiceSummary(invoice), 'Please pay S$25.25');
  assert.doesNotMatch(invoiceSummary(draft('')), /Subtotal|Discount/);
});

test('discounted PDF generation supports short and multi-page invoices', async () => {
  const { PDFDocument } = await import('pdf-lib');
  const invoice = draft('5.25');
  assert.equal((await PDFDocument.load(await generateInvoicePdf(invoice))).getPageCount(), 1);
  invoice.items = Array.from({ length: 40 }, (_, i) => ({ description: `Service ${i + 1} `.repeat(15), quantity: '1', price: '10.10' }));
  assert.ok((await PDFDocument.load(await generateInvoicePdf(invoice))).getPageCount() > 1);
});

test('invalid item lists still return validation errors when a discount is present', () => {
  for (const items of [undefined, null, {}]) {
    assert.ok(validateInvoice({ ...draft('1'), items }).includes('Add between 1 and 40 invoice items.'));
  }
});
