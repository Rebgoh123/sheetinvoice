import test from 'node:test';
import assert from 'node:assert/strict';
import { draftSaveStatus, invoiceSheetStatus, invoiceSaveHelp, exportSheetStatus, businessSaveStatus } from '../src/lib/invoice-status.mjs';

test('a local draft never claims to be a Google Sheet record', () => {
  const draft = { dirty: true, deviceSaved: true, connected: true, sheetName: 'Service invoices' };
  assert.equal(draftSaveStatus(draft), 'Draft saved on this device');
  assert.equal(invoiceSheetStatus(draft), 'This draft has not been saved to Google Sheets.');
  assert.equal(exportSheetStatus({ savedToSheet: false, sheetName: draft.sheetName }), 'Not saved to Google Sheets. This file will not appear in Past transactions until you save the invoice to a Sheet.');
});

test('edits after a successful save stop claiming the latest details are in Sheets', () => {
  const saved = { dirty: false, baseRevision: 'saved-revision', sheetName: 'Service invoices' };
  assert.equal(invoiceSheetStatus(saved), 'Invoice record saved to “Service invoices”.');
  const edited = { ...saved, dirty: true, deviceSaved: true };
  assert.equal(draftSaveStatus(edited), 'Draft saved on this device');
  assert.equal(invoiceSheetStatus(edited), 'Your latest changes are not saved to “Service invoices” yet.');
});

test('failed browser storage does not announce a successful device save', () => {
  const state = { dirty: true, deviceSaved: false, connected: true, sheetName: 'Invoices' };
  assert.equal(draftSaveStatus(state), 'Draft not saved on this device');
  assert.match(businessSaveStatus(state), /^Business changes are only in this tab\./);
  assert.doesNotMatch(businessSaveStatus(state), /saved on this device/);
});

test('reconnection retains a known Sheet save without pretending to be connected', () => {
  assert.equal(invoiceSheetStatus({ dirty: false, baseRevision: 'saved-revision' }), 'Invoice record saved to your Google Sheet.');
  assert.equal(invoiceSaveHelp({ connected: false, reconnecting: true }), 'Reconnect to update your Sheet record. You can preview and download without connecting.');
});

test('a completed Sheet save remains successful even if the browser cannot keep a local copy', () => {
  const saved = { dirty: false, baseRevision: 'saved-revision', deviceSaved: false, sheetName: 'Invoices' };
  assert.equal(draftSaveStatus(saved), 'Invoice record saved to Google Sheet');
  assert.equal(invoiceSheetStatus(saved), 'Invoice record saved to “Invoices”.');
});

test('business details and exported files report their own save outcomes', () => {
  assert.equal(businessSaveStatus({ dirty: true, deviceSaved: true, connected: false }), 'Business details saved on this device. Connect a Sheet to save them there.');
  assert.equal(businessSaveStatus({ dirty: false, connected: true, sheetName: 'Invoices' }), 'Business details saved to “Invoices”.');
  assert.equal(exportSheetStatus({ savedToSheet: true, sheetName: 'Invoices' }), 'Invoice record saved to “Invoices”.');
});

test('an empty untouched draft has no misleading saved badge', () => {
  assert.equal(draftSaveStatus({ dirty: false, deviceSaved: true }), '');
  assert.equal(invoiceSheetStatus({ dirty: false }), '');
});

test('an unavailable Google integration explains the disabled save action', () => {
  assert.equal(invoiceSaveHelp({ connected: false, available: false }), 'Google Sheet saving is unavailable on this website. You can still preview and download.');
  assert.equal(businessSaveStatus({ dirty: true, deviceSaved: true, connected: false, available: false }), 'Business details saved on this device.');
});
