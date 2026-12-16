import { validateBusinessBook, applyBusinessEntry } from './business.mjs';

const PREFIX = 'sheetinvoice-business-v1:';
const key = scope => PREFIX + scope;
export function loadBusinessBook(scope, storage = globalThis.localStorage) {
  const raw = storage.getItem(key(scope));
  if (!raw) return [];
  if (raw.length > 4_000_000) throw new Error('The device business book is too large. Export it before adding more records.');
  let value;
  try { value = JSON.parse(raw); } catch { throw new Error('The device business book could not be read. Restore a backup before continuing.'); }
  if (value.version !== 1) throw new Error('This device business book uses an unsupported version.');
  return validateBusinessBook(value.records);
}
export function saveBusinessBook(scope, records, storage = globalThis.localStorage) {
  validateBusinessBook(records);
  const raw = JSON.stringify({ version: 1, records });
  if (raw.length > 4_000_000) throw new Error('The device business book is full. Export a backup before continuing.');
  try { storage.setItem(key(scope), raw); }
  catch { throw new Error('This browser could not save the business records. Free device storage or connect a Google Sheet. No device save was completed.'); }
}
export function commitDeviceEntry(scope, entry, storage = globalThis.localStorage) {
  const records = applyBusinessEntry(loadBusinessBook(scope, storage), entry);
  saveBusinessBook(scope, records, storage);
  return records;
}
export function clearBusinessBooks(storage) {
  try {
    storage ??= globalThis.localStorage;
    const keys = [];
    for (let i = 0; i < storage.length; i++) if (storage.key(i)?.startsWith(PREFIX)) keys.push(storage.key(i));
    for (const value of keys) storage.removeItem(value);
    return true;
  } catch { return false; }
}
