import test from 'node:test';
import assert from 'node:assert/strict';
import { loadDevice, saveDevice } from '../src/lib/invoice-storage.mjs';
import { newInvoice } from '../src/lib/invoice.mjs';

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
