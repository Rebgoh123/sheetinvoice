import test from 'node:test';
import assert from 'node:assert/strict';
import { loadDevice, saveDevice, loadFeatures, saveFeatures, forgetDevice } from '../src/lib/invoice-storage.mjs';
import { newInvoice, validateInvoice } from '../src/lib/invoice.mjs';

const storage = () => {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
};

test('reconnect remembers the selected Sheet identity and replaces it when switching Sheets', () => {
  const store = storage(), invoice = newInvoice();
  for (const [workbookId, workbookName] of [['qa-workbook-A', 'QA A'], ['qa-workbook-B', 'QA B']]) {
    assert.equal(saveDevice({ invoice, accountId: 'qa-account', workbookId, workbookName }, store), true);
    const remembered = loadDevice(store);
    assert.equal(remembered.accountId, 'qa-account');
    assert.equal(remembered.workbookId, workbookId);
    assert.equal(remembered.workbookName, workbookName);
  }
  saveDevice(null, store);
  assert.equal(loadDevice(store), null);
});

test('a cached Sheet name is ignored without a valid account and workbook; older drafts still load', () => {
  const store = storage(), invoice = newInvoice();
  for (const invalid of [{ accountId: null, workbookId: 'qa-workbook-A' }, { accountId: 'qa-account', workbookId: 'invalid' }]) {
    saveDevice({ invoice, workbookName: 'Unbound name', ...invalid }, store);
    assert.equal(loadDevice(store).workbookName, '');
  }
  saveDevice({ invoice, accountId: 'qa-account', workbookId: 'qa-workbook-A' }, store);
  assert.equal(loadDevice(store).workbookName, '');
});

test('optional tool choices are remembered, ignore junk and are cleared with device data', () => {
  const store = storage();
  assert.deepEqual(loadFeatures(store), {});
  assert.equal(saveFeatures({ catalog: true, pnl: false }, store), true);
  assert.deepEqual(loadFeatures(store), { catalog: true, pnl: false });
  store.setItem('sheetinvoice-features-v1', JSON.stringify({ catalog: 'yes', other: true }));
  assert.deepEqual(loadFeatures(store), {});
  store.setItem('sheetinvoice-features-v1', '{broken');
  assert.deepEqual(loadFeatures(store), {});
  saveFeatures({ catalog: true }, store);
  const keyed = { ...store, get length() { return 1; }, key: () => 'sheetinvoice-features-v1' };
  forgetDevice(keyed, false);
  assert.deepEqual(loadFeatures(store), {});
});

test('device drafts preserve discounts across reload and reset starts without one', () => {
  const store = storage(), invoice = newInvoice();
  invoice.items[0].discount = '12.35';
  assert.equal(saveDevice({ invoice }, store), true);
  assert.equal(loadDevice(store).invoice.items[0].discount, '12.35');
  saveDevice({ invoice: newInvoice() }, store);
  assert.equal(loadDevice(store).invoice.items[0].discount, '');
});


test('an oversized discount does not discard the rest of the saved draft on reload', () => {
  const store = storage(), invoice = newInvoice({ name: 'Test business' });
  invoice.customer.name = 'Customer to retain';
  invoice.items[0] = { description: 'Service to retain', quantity: '2', price: '85', discount: '10000000000000000000' };
  assert.equal(saveDevice({ invoice, dirty: true }, store), true);
  const restored = loadDevice(store);
  assert.ok(restored);
  assert.equal(restored.invoice.customer.name, 'Customer to retain');
  assert.equal(restored.invoice.items[0].description, 'Service to retain');
  assert.equal(restored.invoice.items[0].discount, '10000000000');
  assert.ok(validateInvoice(restored.invoice).some(error => /discount/i.test(error)));
});
