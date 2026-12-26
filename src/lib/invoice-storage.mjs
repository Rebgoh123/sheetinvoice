import { sessionStore } from 'sheet-connect';
import { normalizeSeller, normalizeInvoice } from './invoice.mjs';
import { normalizeDesign } from './invoice-design.mjs';

const KEY = 'sheetinvoice-device-v1';
const session = sessionStore('sheetinvoice-google-tab-v1');
export const FORGET_KEY = 'sheetinvoice-forget-v1';
const FEATURES_KEY = 'sheetinvoice-features-v1';
export const OPTIONAL_FEATURES = ['catalog', 'pnl'];
const uuid = value => typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value);
const fileId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{10,200}$/.test(value);

export const loadGoogleSession = (clientId, marker, storage) => session.load(clientId, { marker, storage });
export const saveGoogleSession = (value, clientId, marker, storage) => session.save(value, clientId, { marker, storage });
export const clearGoogleSession = storage => session.clear(storage);

export function loadDevice(storage) {
  try {
    storage ??= globalThis.localStorage;
    const raw = storage.getItem(KEY);
    if (!raw || raw.length > 150000) return null;
    const saved = JSON.parse(raw);
    if (saved.version !== 1) return null;
    const invoice = normalizeInvoice(saved.invoice, { preserveLegacyLabels: uuid(saved.baseRevision) });
    if (!invoice || !invoice.items.length) return null;
    const accountId = typeof saved.accountId === 'string' && /^[a-zA-Z0-9_-]{1,200}$/.test(saved.accountId) ? saved.accountId : null;
    const workbookId = accountId && fileId(saved.workbookId) ? saved.workbookId : null;
    return { invoice, business: normalizeSeller(saved.business), design: normalizeDesign(saved.design), exportFormat: saved.exportFormat === 'jpg' ? 'jpg' : 'pdf',
      numberStart: typeof saved.numberStart === 'string' ? saved.numberStart.slice(0, 70) : '',
      automaticNumber: typeof saved.automaticNumber === 'string' && saved.automaticNumber === invoice.number ? invoice.number : null,
      numberPerCustomer: saved.numberPerCustomer === true,
      lastNumber: typeof saved.lastNumber === 'string' ? saved.lastNumber.slice(0, 70) : '',
      accountId, workbookId,
      workbookName: workbookId && typeof saved.workbookName === 'string' ? saved.workbookName.slice(0, 500) : '',
      recordId: uuid(saved.recordId) ? saved.recordId : crypto.randomUUID(),
      recordRevision: uuid(saved.recordRevision) ? saved.recordRevision : crypto.randomUUID(),
      baseRevision: workbookId && uuid(saved.recordId) && uuid(saved.baseRevision) ? saved.baseRevision : null,
      customerId: workbookId && uuid(saved.customerId) ? saved.customerId : null,
      dirty: saved.dirty === true, profileDirty: saved.profileDirty === true };
  } catch { return null; }
}
export function saveDevice(value, storage) {
  try {
    storage ??= globalThis.localStorage;
    const next = value ? JSON.stringify({ ...value, version: 1 }) : null;
    if (storage.getItem(KEY) !== next) {
      if (next === null) storage.removeItem(KEY);
      else storage.setItem(KEY, next);
    }
    return true;
  } catch { return false; }
}
// Unset features are absent so the app can turn them on for people who already use them.
export function loadFeatures(storage) {
  try {
    storage ??= globalThis.localStorage;
    const saved = JSON.parse(storage.getItem(FEATURES_KEY) || '{}');
    return Object.fromEntries(OPTIONAL_FEATURES.filter(name => typeof saved?.[name] === 'boolean').map(name => [name, saved[name]]));
  } catch { return {}; }
}
export function saveFeatures(features, storage) {
  try { (storage ?? globalThis.localStorage).setItem(FEATURES_KEY, JSON.stringify(features)); return true; } catch { return false; }
}

export function forgetDevice(storage, broadcast = true) {
  const sessionCleared = clearGoogleSession();
  try {
    storage ??= globalThis.localStorage;
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
    for (const key of keys) if (key === KEY || key === FEATURES_KEY || key?.startsWith('sheetinvoice-sheet-')) storage.removeItem(key);
    if (broadcast) storage.setItem(FORGET_KEY, crypto.randomUUID());
    return sessionCleared;
  } catch { return false; }
}
