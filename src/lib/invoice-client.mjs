import {
  MAX_ITEMS, SELLER_FIELDS, newInvoice, normalizeInvoice, normalizeSeller, sameSeller, validateSeller, invoiceTotal, invoiceSubtotal, invoiceDiscount, lineDiscount, discountError, lineTotal,
  formatMoney, displayDate, validateInvoice, invoiceSummary, whatsappUrl, invoiceFilename, priceInCents,
  continueInvoiceNumber, isRandomNumber, invoiceNumberStartError, sellerHeaderLines, singaporeDate,
} from "./invoice.mjs";
import { InvoiceSheets, DESIGN_TAB } from './invoice-sheets.mjs';
import { normalizeDesign } from './invoice-design.mjs';
import { prepareSignatureImage } from './invoice-signature.mjs';
import { prepareGoogle, preparePicker, chooseSheet } from './invoice-google.mjs';
import { loadDevice, saveDevice, forgetDevice, FORGET_KEY, loadGoogleSession, saveGoogleSession, clearGoogleSession, loadFeatures, saveFeatures, OPTIONAL_FEATURES } from './invoice-storage.mjs';
import { draftSaveStatus, invoiceSheetStatus, invoiceSaveHelp, exportSheetStatus, businessSaveStatus } from './invoice-status.mjs';
import { paidTotals, paymentDate } from './invoice-totals.mjs';
import { createBusinessController } from './business-client.mjs';
import { clearBusinessBooks } from './business-storage.mjs';

const $ = (id) => document.getElementById(id);
const form = $("invoice-form");
// Drafts/defaults use local storage. A short-lived Google token uses this tab's session storage.
function stored(key) { try { return localStorage.getItem(key); } catch { return null; } }
const remembered = loadDevice();
let forgetMarker = stored(FORGET_KEY);
let invoice = remembered?.invoice || newInvoice();
let automaticNumber = remembered ? remembered.automaticNumber : invoice.number;
let numberStart = remembered?.numberStart || '', lastNumber = remembered?.lastNumber || '';
let numberPerCustomer = remembered?.numberPerCustomer || false;
let business = remembered?.business || normalizeSeller(), profileDirty = remembered?.profileDirty || false;
let signatureBusy = false, signatureUpload = 0;
let cachedDesign = remembered?.design || normalizeDesign(), cacheAccountId = remembered?.accountId || null, deviceSaved = false;
let generated = null, objectUrls = [], previewUrls = [], exportPage = 0, revision = 0, generating = false, sharing = false;
let exportFormat = remembered?.exportFormat || 'pdf';
$('export-format').value = exportFormat;
let sheets = null, workbook = null, googleUser = null, tokenClient = null, googleBusy = false, googleLoadFailed = false;
let restoringSession = false;
let connectionEpoch = 0, loginEpoch = null, expiryTimer = null, dirty = remembered?.dirty || false;
let checkingAccess = false;
let businessUI = null, businessBusy = false;
let recordId = remembered?.recordId || crypto.randomUUID(), recordRevision = remembered?.recordRevision || crypto.randomUUID(), customerId = remembered?.customerId || null, recordWorkbookId = remembered?.workbookId || null;
let recordWorkbookName = remembered?.workbookName || '';
let baseRevision = remembered?.baseRevision || null, historyPage = 0, historyCount = 0;
let features = loadFeatures();
let activeView = 'invoice', previousView = 'invoice', customerMode = 'new', historyStatus = 'all';
const paymentRetries = new Map(), deletionRetries = new Map();
let pendingDeletion = null, lastDeleted = null;
let editReturnRecord = null, resetUndo = null, pendingEdit = null;
const googleConfig = JSON.parse($('invoice-google-config').textContent);
let googleUnavailable = !googleConfig.clientId;
const exportLabel = () => `${workbook ? 'Save & preview' : 'Preview'} ${exportFormat.toUpperCase()}`;

const customerFields = ['name', 'phone', 'address'];
function fillBusinessForm() {
  clearFieldErrors($('business-form'));
  signatureUpload++; signatureBusy = false;
  $('message-field-status').textContent = '';
  for (const [key, field] of Object.entries(SELLER_FIELDS)) $(field.id).value = business[key];
  $('signature-upload').value = ''; $('signature-status').textContent = ''; $('signature-error').hidden = true;
  renderSignature();
  $('invoice-number-start').value = numberStart;
  $('invoice-number-per-customer').checked = numberPerCustomer;
  updateNumberingWarning();
}
function renderSignature() {
  $('signature-preview').hidden = !business.signatureImage;
  $('remove-signature').hidden = !business.signatureImage;
  if (business.signatureImage) $('signature-preview').src = business.signatureImage;
  else $('signature-preview').removeAttribute('src');
}
function readBusinessForm() {
  business = normalizeSeller(Object.fromEntries(Object.entries(SELLER_FIELDS).map(([key, field]) => [key, $(field.id).value])));
  numberStart = $('invoice-number-start').value.trim();
  numberPerCustomer = $('invoice-number-per-customer').checked;
  updateNumberingWarning();
}
function updateNumberingWarning(message = invoiceNumberStartError(numberStart)) {
  $('invoice-number-start').setCustomValidity(invoiceNumberStartError(numberStart));
  $('numbering-warning').textContent = message;
  $('numbering-warning').hidden = !message;
}
function suggestedNumber(next = workbook, forCustomer = customerId) {
  // While a remembered Sheet is disconnected, other invoices may have taken the next number. Reconnecting applies it.
  if (!next && recordWorkbookId) return null;
  const usedNumbers = (businessUI?.records() || []).filter(entry => entry.type === 'sale').map(entry => entry.data.number);
  return continueInvoiceNumber({ start: next ? next.numberStart : numberStart, rows: next?.tables.Invoices, lastNumber, usedNumbers,
    perCustomer: next ? next.numberPerCustomer : numberPerCustomer, customerId: forCustomer });
}
// Later invoices continue from this one. Editing an already saved invoice does not move the sequence.
function rememberNumber(record, savedToSheet) {
  if (record.baseRevision) return;
  lastNumber = record.invoice.number.trim();
  // This number is already on a generated file or confirmed job, so connecting a Sheet later must not change it.
  if (!savedToSheet && recordId === record.id) automaticNumber = null;
}
function applyNumbering(next) {
  if (baseRevision || automaticNumber !== invoice.number || next.tables.Invoices.some(row => row[0] === recordId)) return;
  if (businessUI?.records().some(entry => entry.type === 'sale' && entry.id === recordId)) { automaticNumber = null; return; }
  try {
    let number = suggestedNumber(next);
    // Do not leave the previous customer's next number on another customer's invoice.
    if (!number && next.numberPerCustomer && !isRandomNumber(invoice.number)) number = newInvoice(business).number;
    if (!number || number === invoice.number) return;
    invoice.number = number; automaticNumber = number; $('invoice-number').value = number;
    revision++; recordRevision = crypto.randomUUID(); discardExport();
  } catch (error) { updateNumberingWarning(error.message); }
}
function renumberForCustomer() {
  if (!workbook?.numberPerCustomer) return;
  applyNumbering(workbook); persist();
}
function businessChanged(event) {
  if (event.target.id === 'signature-upload') return;
  updateFieldError(event.target);
  $('message-field-status').textContent = '';
  readBusinessForm(); profileDirty = true;
  if (!['invoice-number-start', 'invoice-number-per-customer'].includes(event.target.id)) {
    const viewingInvoice = activeView === 'settings' && previousView === 'pdf' && generated;
    // Settings opened from a past invoice apply to that preview, preserving an unrelated draft.
    if (!viewingInvoice?.record) { invoice.seller = { ...business }; revision++; recordRevision = crypto.randomUUID(); dirty = true; }
    if (!viewingInvoice) discardExport();
    errors();
  }
  persist();
}
function showView(view, focus = true) {
  const changingView = activeView !== view;
  if (view === 'settings' && activeView !== 'settings') previousView = activeView;
  if (view === 'pdf' && !generated) view = 'invoice';
  activeView = view;
  for (const name of ['invoice', 'history', 'settings', 'catalog', 'costs', 'reports', 'pdf']) $(name === 'pdf' ? 'pdf-result' : `${name}-panel`).hidden = view !== name;
  for (const name of ['invoice', 'history', 'catalog', 'costs', 'reports']) {
    const exportTab = generated?.record ? 'history' : 'invoice';
    const selected = name === view || (name === exportTab && view === 'pdf');
    $(`${name}-tab`).setAttribute('aria-selected', String(selected));
    $(`${name}-tab`).setAttribute('aria-controls', selected && view === 'pdf' ? 'pdf-result' : `${name}-panel`);
    const settingsReturn = view === 'settings' && name === (previousView === 'pdf' ? exportTab : previousView);
    $(`${name}-tab`).tabIndex = selected || settingsReturn ? 0 : -1;
  }
  $('settings-button').setAttribute('aria-expanded', String(view === 'settings'));
  $('settings-done').firstChild.textContent = ({ pdf: 'Back to preview', history: 'Back to transactions', catalog: 'Back to services & products', costs: 'Back to costs', reports: 'Back to P&L' })[previousView] || 'Back to invoice';
  if (['catalog', 'costs', 'reports'].includes(view)) businessUI?.refresh();
  if (changingView) { $('business-error').hidden = true; $('business-feedback').hidden = true; }
  keepSelectedTabVisible();
  if (focus) {
    const heading = $(view === 'pdf' ? 'pdf-result' : `${view}-panel`).querySelector('h1');
    heading.tabIndex = -1; heading.focus({ preventScroll: true }); window.scrollTo({ top: 0, behavior: 'instant' });
  }
}
function keepSelectedTabVisible() {
  const nav = document.querySelector('.iv-tabs'), tab = nav.querySelector('[aria-selected=true]');
  if (!tab) return;
  const bounds = nav.getBoundingClientRect(), button = tab.getBoundingClientRect();
  if (button.right > bounds.right - 12) nav.scrollLeft += button.right - bounds.right + 12;
  else if (button.left < bounds.left + 12) nav.scrollLeft -= bounds.left - button.left + 12;
}
window.addEventListener('resize', keepSelectedTabVisible);
function updateCustomerControls() {
  const hasCustomers = !!workbook?.customers.length;
  if (!hasCustomers) customerMode = 'new';
  const saved = hasCustomers && customerMode === 'saved';
  $('saved-customer-field').hidden = !saved; $('saved-customer').required = saved;
  $('customer-name-field').hidden = saved; $('customer-name').required = !saved;
  $('customer-label').htmlFor = saved ? 'saved-customer' : 'customer-name';
  $('customer-label').textContent = saved ? 'Choose a customer' : 'Customer name';
  $('customer-mode').hidden = !hasCustomers;
  document.querySelectorAll('[data-customer-mode]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.customerMode === customerMode)));
}
function showPaymentDate() {
  const paid = $('payment-status').checked;
  $('payment-date-field').hidden = !paid; $('payment-date').required = paid;
}
function fillPayment() {
  $('payment-status').checked = invoice.status === 'paid'; $('payment-date').value = invoice.paidDate || '';
  clearFieldError($('payment-date')); showPaymentDate();
}
function fillForm() {
  clearFieldErrors(form);
  for (const field of customerFields) $(`customer-${field}`).value = invoice.customer[field];
  $("invoice-number").value = invoice.number;
  $("invoice-date").value = invoice.date;
  fillPayment();
  $("notes").value = invoice.notes;
  $('saved-customer').value = customerId || '';
  customerMode = customerId || (!invoice.customer.name.trim() && workbook?.customers.length) ? 'saved' : 'new';
  updateCustomerControls();
  renderItems(); updateTotals();
}
function readForm() {
  for (const field of customerFields) invoice.customer[field] = $(`customer-${field}`).value;
  invoice.number = $("invoice-number").value;
  invoice.date = $("invoice-date").value;
  invoice.status = $('payment-status').checked ? 'paid' : 'unpaid';
  if (invoice.status === 'paid') invoice.paidDate = $('payment-date').value; else delete invoice.paidDate;
  invoice.notes = $("notes").value;
  invoice.items = [...$("items").children].map((row, index) => ({
    ...invoice.items[index],
    description: row.querySelector(".item-description").value,
    quantity: row.querySelector(".item-quantity").value,
    price: row.querySelector(".item-price").value,
    discount: row.querySelector(".item-discount").value,
  }));
}
function persist() {
  if (googleUser) cacheAccountId = googleUser.id;
  if (workbook) cachedDesign = workbook.design;
  const hasData = exportFormat !== 'pdf' || dirty || profileDirty || recordWorkbookId || Object.entries(business).some(([key, value]) => !SELLER_FIELDS[key].isLabel && value.trim()) || Object.values(invoice.customer).some(value => value.trim()) || invoice.items.some(item => !isBlankItem(item)) || invoice.notes.trim();
  deviceSaved = saveDevice(hasData ? { invoice, business, exportFormat, numberStart, numberPerCustomer, automaticNumber, lastNumber, design: cachedDesign, accountId: cacheAccountId, workbookId: recordWorkbookId, workbookName: recordWorkbookName,
    recordId, recordRevision, baseRevision, customerId, dirty, profileDirty } : null);
  $('device-storage-status').textContent = deviceSaved ? '' : 'This browser could not save on this device. Keep the tab open or save to Google Sheets.';
  renderSaveStatuses();
  $('invoice-heading').textContent = baseRevision ? 'Edit invoice' : businessUI?.records().some(entry => entry.id === recordId && entry.type === 'sale' && entry.data.active) ? 'Edit confirmed job' : 'New invoice';
  $('close-edit').hidden = !baseRevision; $('new-invoice').hidden = !!baseRevision;
  $('reset-feedback').hidden = !resetUndo;
  $('invoice-details-summary').textContent = [invoice.number, invoice.date].filter(Boolean).join(' · ');
  businessUI?.updateInvoice();
}
function renderSaveStatuses() {
  const state = { dirty, baseRevision, deviceSaved, connected: !!workbook, sheetName: workbook?.name || recordWorkbookName, reconnecting: !!recordWorkbookId, available: !googleUnavailable };
  $('draft-status').textContent = draftSaveStatus(state);
  $('draft-status').hidden = !$('draft-status').textContent;
  $('invoice-save-help').textContent = invoiceSaveHelp(state);
  $('invoice-save-status').textContent = invoiceSheetStatus(state);
  $('invoice-save-status').hidden = !$('invoice-save-status').textContent;
  $('invoice-save-status').className = baseRevision && !dirty ? 'iv-feedback' : 'field-help';
  $('business-save-status').textContent = businessSaveStatus({ ...state, dirty: profileDirty });
  $('business-details-help').textContent = workbook
    ? 'Used on your invoices. Edits are kept on this device when browser storage is available. Save business details to update your Google Sheet.'
    : 'Used on your invoices. Edits are kept on this device when browser storage is available. Connect a Sheet to save your business details there.';
  $('history-resume-draft').hidden = !dirty && !baseRevision;
  $('history-resume-draft').textContent = baseRevision ? 'Return to invoice edit' : 'Return to draft';
}
function errors(messages = []) {
  const box = $("error-box"); box.replaceChildren(); box.hidden = !messages.length;
  if (!messages.length) return;
  showView('invoice', false);
  const list = document.createElement("ul");
  for (const message of messages) { const li = document.createElement("li"); li.textContent = message; list.append(li); }
  box.append(list); box.focus();
}
function clearExportUrls() {
  for (const url of new Set([...objectUrls, ...previewUrls])) URL.revokeObjectURL(url);
  objectUrls = []; previewUrls = []; $('invoice-image').removeAttribute('src'); $('enlarged-invoice-image').removeAttribute('src');
}
function createExportUrls() {
  clearExportUrls();
  objectUrls = generated.files.map(file => URL.createObjectURL(file));
  previewUrls = generated.format === 'jpg' ? objectUrls : generated.previews.map(blob => URL.createObjectURL(blob));
}
function showExportPage(index = 0) {
  if (!generated) return;
  const pages = generated.previews.length, image = generated.format === 'jpg';
  exportPage = Math.max(0, Math.min(index, pages - 1));
  const file = generated.files[image ? exportPage : 0], url = objectUrls[image ? exportPage : 0];
  $('download-pdf').href = url; $('download-pdf').download = file.name;
  $('download-pdf').querySelector('span').textContent = generated.files.length > 1 ? `Download JPG page ${exportPage + 1}` : `Download ${generated.format.toUpperCase()}`;
  $('download-status').hidden = true; $('download-status').textContent = '';
  $('result-filename').textContent = file.name;
  $('invoice-image').hidden = !pages; $('preview-unavailable').hidden = !!pages;
  $('enlarge-preview').hidden = !pages;
  if (pages) {
    const alt = `Invoice ${generated.invoice.number}, page ${exportPage + 1} of ${pages}`;
    for (const id of ['invoice-image', 'enlarged-invoice-image']) { $(id).src = previewUrls[exportPage]; $(id).alt = alt; }
  }
  $('image-page-controls').hidden = pages < 2;
  $('image-page').textContent = `Page ${exportPage + 1} of ${pages}`;
  $('image-previous').disabled = exportPage === 0; $('image-next').disabled = exportPage >= pages - 1;
}
function discardExport() {
  const returnView = generated?.record ? 'history' : 'invoice';
  generated = null;
  $('preview-dialog').close();
  clearExportUrls(); exportPage = 0;
  $('invoice-image').hidden = true; $('image-page-controls').hidden = true;
  $("pdf-result").hidden = true;
  $("share-status").textContent = "";
  for (const id of ["download-pdf", "open-whatsapp"]) $(id).removeAttribute("href");
  $("whatsapp-summary").value = "";
  $('sheet-save-status').textContent = '';
  $('download-status').textContent = ''; $('download-status').hidden = true;
  $('enlarge-preview').hidden = true; $('invoice-text-content').replaceChildren();
  $('result-error').hidden = true; $('result-format-status').textContent = '';
  if (activeView === 'pdf') showView(returnView, false);
  if (!generating) $("generate-pdf").querySelector("span").textContent = exportLabel();
}
async function invoiceFiles(snapshot, format, cachedPreviews) {
  const { generateInvoicePdf, generateInvoiceJpg } = await import('./invoice-export.mjs');
  let previews = cachedPreviews?.length ? cachedPreviews : null;
  if (!previews) {
    try { previews = await generateInvoiceJpg(snapshot); }
    catch (error) { if (format === 'jpg') throw error; previews = []; }
  }
  const blobs = format === 'jpg' ? previews : [new Blob([await generateInvoicePdf(snapshot)], { type: 'application/pdf' })];
  const files = blobs.map((blob, index) => new File([blob], invoiceFilename(snapshot, format, blobs.length > 1 ? index + 1 : null), { type: blob.type }));
  return { files, previews };
}
function displayExport(result) {
  const filesChanged = generated?.files !== result.files || generated?.previews !== result.previews;
  generated = { ...result, sheetName: result.sheetName || ((result.savedToSheet || result.record) ? workbook?.name : undefined) };
  const { files, previews, format, invoice: snapshot, record, savedToSheet } = result, formatLabel = format.toUpperCase();
  if (filesChanged || !objectUrls.length) createExportUrls();
  showExportPage();
  $('result-back').textContent = record ? 'Back to transactions' : 'Back to invoice';
  $('edit-invoice').hidden = !record;
  $('result-error').hidden = true; $('result-format-status').textContent = ''; $('share-status').textContent = '';
  document.querySelectorAll('[data-export-format]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.exportFormat === format)));
  $('whatsapp-summary').value = invoiceSummary(snapshot);
  $('open-whatsapp').href = whatsappUrl(snapshot);
  $('result-description').textContent = `${snapshot.customer.name.trim()} · ${displayDate(snapshot.date)} · ${formatMoney(invoiceTotal(snapshot))} · ${(files.reduce((size, file) => size + file.size, 0) / 1024).toFixed(0)} KB · ${formatLabel}${previews.length > 1 ? ` · ${previews.length} pages` : ''}`;
  $('result-payment-status').textContent = snapshot.status === 'paid' ? 'Paid' : 'Unpaid';
  $('result-payment-status').className = `iv-small-badge iv-badge-${snapshot.status}`;
  $('sheet-save-status').textContent = exportSheetStatus({ savedToSheet: savedToSheet || !!record, sheetName: generated.sheetName });
  $('sheet-save-status').hidden = false;
  renderTextPreview(snapshot);
  $('whatsapp-attachment-help').textContent = files.length > 1
    ? 'Open WhatsApp to send the message below. Download every JPG page and attach all the images to your message.'
    : `Open WhatsApp to send the message below. Download the ${formatLabel} and attach the file to your message.`;
  const canShare = supportsFileShare(files);
  $('share-pdf').querySelector('span').textContent = canShare ? 'Share invoice' : 'Download to share';
}
function renderTextPreview(snapshot) {
  const container = $('invoice-text-content'); container.replaceChildren();
  const details = document.createElement('dl');
  const entry = (label, value) => {
    if (!value?.trim()) return;
    const term = document.createElement('dt'), description = document.createElement('dd');
    term.textContent = label; description.textContent = value; details.append(term, description);
  };
  entry('Business', snapshot.seller.name);
  entry('Business details', sellerHeaderLines(snapshot.seller).join('\n'));
  entry('Invoice number', snapshot.number); entry('Date', displayDate(snapshot.date));
  entry('Payment status', snapshot.status === 'paid' ? 'Paid' : 'Unpaid');
  entry('Customer', snapshot.customer.name); entry('WhatsApp number', snapshot.customer.phone);
  entry('Service address', snapshot.customer.address);
  container.append(details);
  const table = document.createElement('table');
  const caption = table.createCaption(); caption.textContent = 'Invoice items (SGD)';
  const head = table.createTHead().insertRow();
  for (const label of ['Description', 'Qty', 'Unit price', 'Amount']) {
    const cell = document.createElement('th'); cell.scope = 'col'; cell.textContent = label; head.append(cell);
  }
  const body = table.createTBody();
  for (const item of snapshot.items) {
    const row = body.insertRow();
    for (const value of [item.description + (lineDiscount(item) > 0 ? `\nDiscount: -${formatMoney(lineDiscount(item))}` : ''), item.quantity, formatMoney(priceInCents(item.price)), formatMoney(lineTotal(item))]) row.insertCell().textContent = value;
  }
  const tableScroll = document.createElement('div'); tableScroll.className = 'iv-text-table'; tableScroll.tabIndex = 0;
  tableScroll.setAttribute('role', 'region'); tableScroll.setAttribute('aria-label', 'Invoice item details');
  tableScroll.append(table); container.append(tableScroll);
  const footer = document.createElement('dl');
  // Continue in a separate list so the items stay between identity and totals.
  const addFooter = (label, value) => {
    if (!value?.trim()) return;
    const term = document.createElement('dt'), description = document.createElement('dd');
    term.textContent = label; description.textContent = value; footer.append(term, description);
  };
  if (invoiceDiscount(snapshot) > 0) {
    addFooter('Subtotal', formatMoney(invoiceSubtotal(snapshot)));
    addFooter('Discount', `-${formatMoney(invoiceDiscount(snapshot))}`);
  }
  addFooter('Total (SGD)', formatMoney(invoiceTotal(snapshot)));
  if (snapshot.status !== 'paid') addFooter('Payment instructions', snapshot.seller.payment);
  addFooter('Notes', snapshot.notes); addFooter('Invoice footer', snapshot.seller.terms);
  addFooter('Authorised signature', snapshot.seller.signatureImage ? 'Signature image included in the invoice file.' : snapshot.seller.signature);
  container.append(footer);
}
async function refreshBusiness() {
  if (!sheets || !workbook) return;
  const active = sheets, id = workbook.id, epoch = connectionEpoch;
  const next = await active.load(id);
  if (epoch !== connectionEpoch || sheets !== active) throw new Error('Google connection changed. Try again.');
  useWorkbook(next, { businessOnly: true });
}
const currentBusinessInvoice = snapshot => ({ ...structuredClone(snapshot), seller: { ...business } });
async function renderCurrentExport(source, epoch, format = source.format) {
  if (epoch !== connectionEpoch || generated !== source) return false;
  const snapshot = currentBusinessInvoice(source.invoice), profileChanged = !sameSeller(snapshot.seller, source.invoice.seller);
  if (profileChanged || format !== source.format) {
    const appearanceChanged = !sameSeller(snapshot.seller, source.invoice.seller, { printedOnly: true });
    const output = appearanceChanged || format !== source.format
      ? await invoiceFiles(snapshot, format, appearanceChanged ? null : source.previews) : {};
    if (epoch !== connectionEpoch || generated !== source) return false;
    displayExport({ ...source, ...output, format, invoice: snapshot });
  }
  return true;
}
async function finishSettings() {
  if (generating || signatureBusy || googleBusy) return;
  if (previousView !== 'pdf' || !generated) showView(previousView);
  else if (await refreshExport()) showView('pdf');
}
function changed(event) {
  if (['export-format', 'saved-customer', 'catalog-filter', 'job-date'].includes(event?.target?.id)) return;
  updateFieldError(event?.target);
  resetUndo = null;
  if (event?.target?.id === 'invoice-number') automaticNumber = null;
  if (event?.target?.id === 'payment-status') {
    // Unticking and ticking a saved payment again keeps its date. A new payment defaults to today.
    const saved = workbook?.invoices.find(record => record.id === recordId && record.invoice.status === 'paid');
    if (event.target.checked) $('payment-date').value = saved ? paymentDate(saved) : singaporeDate();
    clearFieldError($('payment-date')); showPaymentDate();
  }
  readForm(); revision++; recordRevision = crypto.randomUUID(); dirty = true;
  const selected = workbook?.customers.find(customer => customer.id === customerId);
  if (selected && selected.name !== invoice.customer.name) { customerId = null; $('saved-customer').value = ''; }
  discardExport(); errors(); updateTotals(); persist();
}
function renderItems(focusIndex) {
  const container = $("items"); container.replaceChildren();
  invoice.items.forEach((item, index) => {
    const row = $("item-template").content.firstElementChild.cloneNode(true);
    for (const key of ['description', 'quantity', 'price', 'discount']) {
      const input = row.querySelector(`.item-${key}`);
      input.id = `item-${key}-${index}`; input.name = `items[${index}][${key}]`; input.value = item[key] ?? '';
      input.setAttribute('aria-label', `${key} for item ${index + 1}`);
      row.querySelector(`.${key}-label`).htmlFor = input.id;
    }
    const discountSection = row.querySelector('.iv-line-discount'), addDiscount = row.querySelector('.add-discount'), discountInput = row.querySelector('.item-discount');
    discountSection.id = `item-discount-controls-${index}`;
    addDiscount.setAttribute('aria-controls', discountSection.id);
    addDiscount.setAttribute('aria-label', `Add discount for item ${index + 1}`);
    row.querySelector('.remove-discount').setAttribute('aria-label', `Remove discount for item ${index + 1}`);
    const showDiscount = visible => {
      discountSection.hidden = !visible; addDiscount.hidden = visible;
      addDiscount.setAttribute('aria-expanded', String(visible));
    };
    showDiscount(!!item.discount);
    addDiscount.addEventListener('click', () => { showDiscount(true); discountInput.focus(); });
    row.querySelector('.remove-discount').addEventListener('click', () => {
      discountInput.value = ''; discountInput.setCustomValidity(''); clearFieldError(discountInput);
      showDiscount(false); changed(); addDiscount.focus();
    });
    const remove = row.querySelector(".remove-item");
    if (item.catalogId) {
      const linked = businessUI?.item(item.catalogId), info = row.querySelector('.item-catalog-info');
      info.hidden = false;
      info.querySelector('span').textContent = linked ? `${linked.data.kind === 'service' ? 'Service' : 'Product'} · ${linked.data.name}${linked.data.trackStock ? ' · stock tracked' : ''}` : 'Linked catalog item';
      info.querySelector('button').addEventListener('click', () => { readForm(); delete invoice.items[index].catalogId; renderItems(index); changed(); });
    }
    row.querySelector('.save-line').addEventListener('click', () => saveLine(index));
    remove.disabled = invoice.items.length === 1;
    remove.setAttribute("aria-label", `Remove item ${index + 1}`);
    remove.addEventListener("click", () => {
      readForm(); invoice.items.splice(index, 1); renderItems(Math.min(index, invoice.items.length - 1)); changed();
    });
    container.append(row);
  });
  $("add-item").disabled = invoice.items.length >= MAX_ITEMS;
  if (focusIndex !== undefined) container.children[focusIndex]?.querySelector(".item-description").focus();
}
function updateTotals() {
  invoice.items.forEach((item, index) => {
    const total = lineTotal(item);
    $('items').children[index].querySelector('.line-total strong').textContent = total === null ? '—' : formatMoney(total);
  });
  let invalidDiscount = false;
  invoice.items.forEach((item, index) => {
    const input = $('items').children[index].querySelector('.item-discount');
    const message = discountError(item);
    input.setCustomValidity(message); updateFieldError(input);
    invalidDiscount ||= !!message;
  });
  $('invoice-subtotal-row').hidden = !invoiceDiscount(invoice);
  $('invoice-subtotal').textContent = formatMoney(invoiceSubtotal(invoice));
  $('action-total').textContent = invalidDiscount ? '—' : formatMoney(invoiceTotal(invoice));
  updateSavedItemTags();
  updateSaveLines();
}
function updateSaveLines() {
  invoice.items.forEach((item, index) => {
    const row = $('items').children[index]; if (!row) return;
    row.querySelector('.item-save-line').hidden = !businessUI || !!item.catalogId || !item.description.trim();
    row.querySelector('.save-line').disabled = businessBusy || googleBusy || generating;
  });
}
// Saving a typed line builds the services list without leaving the invoice.
function saveLine(index) {
  if (businessBusy || googleBusy || generating) return;
  readForm();
  const line = invoice.items[index];
  if (!line?.description.trim() || line.catalogId) return;
  if (!featureOn('catalog')) { features = { ...features, catalog: true }; saveFeatures(features); }
  businessUI.saveLine(line, entry => {
    readForm();
    const current = invoice.items[index];
    if (current && !current.catalogId && current.description.trim() === line.description.trim()) { current.catalogId = entry.id; renderItems(); changed(); }
  });
}
function isBlankItem(item) { return !item.description.trim() && !item.price.trim() && !item.discount && item.quantity === '1'; }

function matchesSavedItem(line, item) {
  return !line.catalogId && line.description.trim() === item.description && priceInCents(line.price) === priceInCents(item.price)
    && /^\d{1,3}$/.test(line.quantity) && Number(line.quantity) > 0;
}

let renderedSavedItems;
function renderSavedItemTags() {
  const items = workbook?.savedItems;
  if (items !== renderedSavedItems) {
    renderedSavedItems = items;
    const tags = $('saved-item-tags');
    tags.replaceChildren();
    for (const item of items || []) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'iv-item-tag';
      const name = document.createElement('span');
      name.textContent = item.description;
      const price = document.createElement('span');
      price.className = 'iv-tag-price';
      price.textContent = item.price ? formatMoney(priceInCents(item.price)) : '';
      const count = document.createElement('span');
      count.className = 'iv-tag-count';
      count.hidden = true;
      button.append(name, price, count);
      button.addEventListener('click', () => addPickedItem(item, line => matchesSavedItem(line, item)));
      tags.append(button);
    }
    $('saved-items-quick-picks').hidden = !items?.length;
  }
  updateSavedItemTags();
}

function updateSavedItemTags() {
  const buttons = $('saved-item-tags').children;
  const full = invoice.items.length >= MAX_ITEMS && !invoice.items.some(item => !item.catalogId && isBlankItem(item));
  for (const [index, item] of (renderedSavedItems || []).entries()) {
    const button = buttons[index];
    const line = invoice.items.find(line => matchesSavedItem(line, item));
    const quantity = line ? Number(line.quantity) : 0;
    const count = button.querySelector('.iv-tag-count');
    count.hidden = !quantity;
    count.textContent = `×${quantity}`;
    button.disabled = businessBusy || googleBusy || generating || (line ? quantity + Number(item.quantity) > 999 : full);
  }
}
function renderOptionalTab(title, prefix, sectionId, warning) {
  $(sectionId).hidden = !workbook;
  const tab = workbook?.tabs[title], exists = Number.isInteger(tab), link = $(`edit-${prefix}`);
  $(`setup-${prefix}`).hidden = exists; link.hidden = !exists; link.removeAttribute('href');
  if (exists) link.href = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(workbook.id)}/edit#gid=${tab}`;
  $(`${prefix}-warning`).textContent = warning || '';
  $(`${prefix}-warning`).hidden = !warning;
  if (warning) $(sectionId).open = true;
}

form.addEventListener("input", changed);
$('business-form').addEventListener('input', businessChanged);
$('upload-signature').addEventListener('click', () => $('signature-upload').click());
$('signature-upload').addEventListener('change', async () => {
  const input = $('signature-upload'), file = input.files[0];
  if (!file || signatureBusy || generating || googleBusy) return;
  const request = ++signatureUpload, epoch = connectionEpoch;
  signatureBusy = true; updateCloudControls(); $('signature-error').hidden = true;
  $('signature-status').textContent = 'Preparing image…';
  try {
    const image = await prepareSignatureImage(file);
    if (request !== signatureUpload || epoch !== connectionEpoch) return;
    $('seller-signature-image').value = image;
    businessChanged({ target: $('seller-signature-image') }); renderSignature();
    const localStatus = deviceSaved ? 'Signature image saved on this device.' : 'Signature image is only in this tab.';
    $('signature-status').textContent = `${localStatus}${workbook ? ' Save business details to update your Sheet.' : ''}`;
  } catch (error) {
    if (request !== signatureUpload || epoch !== connectionEpoch) return;
    $('signature-status').textContent = ''; $('signature-error').textContent = error.message; $('signature-error').hidden = false;
  } finally {
    if (request === signatureUpload) { signatureBusy = false; input.value = ''; updateCloudControls(); }
  }
});
$('remove-signature').addEventListener('click', () => {
  if (signatureBusy || generating || googleBusy) return;
  $('seller-signature-image').value = '';
  businessChanged({ target: $('seller-signature-image') }); renderSignature();
  $('signature-error').hidden = true; $('signature-status').textContent = `Image removed. Initials will be used if filled in.${workbook ? ' Save business details to update your Sheet.' : ''}`;
});
$("add-item").addEventListener("click", () => {
  readForm(); if (invoice.items.length >= MAX_ITEMS) return;
  invoice.items.push({ description: "", quantity: "1", price: "" });
  renderItems(invoice.items.length - 1); changed();
});
async function completeInvoice({ exportFile = true } = {}) {
  if (generating || businessBusy || signatureBusy || (googleBusy && sheets)) return;
  $('google-error').hidden = true;
  if (!exportFile && !workbook) return;
  readForm(); errors();
  const epoch = connectionEpoch, format = exportFormat, formatLabel = format.toUpperCase(), button = $('generate-pdf');
  let snapshot;
  generating = true; updateCloudControls();
  try {
    await refreshBusiness();
    if (epoch !== connectionEpoch) return;
    if (!sameSeller(invoice.seller, business)) {
      invoice.seller = { ...business }; revision++; recordRevision = crypto.randomUUID(); dirty = true;
    }
    if (!invoice.seller.name.trim()) {
      showView('settings'); $('business-defaults').open = true;
      showFieldError($('seller-name'), 'Enter your business name for this invoice.');
      $('seller-name').focus(); return;
    }
    const validation = validateInvoice(invoice);
    if (validation.length) { errors(validation); return; }
    const version = revision;
    snapshot = structuredClone(invoice);
    const saveRecord = { id: recordId, revision: recordRevision, baseRevision, customerId, invoice: snapshot };
    discardExport();
    let savedToSheet = false;
    if (sheets && workbook) {
      button.querySelector('span').textContent = 'Saving…';
      const saved = await sheets.save(workbook.id, saveRecord);
      if (epoch !== connectionEpoch) return;
      workbook = saved.workbook; savedToSheet = true; rememberNumber(saveRecord, true);
      if (recordId === saveRecord.id) baseRevision = saveRecord.revision;
      if (version === revision) { customerId = saved.customerId; dirty = false; resetUndo = null; }
      renderCloudRecords();
    }
    if (!exportFile) {
      return;
    }
    button.querySelector('span').textContent = `Creating ${formatLabel}…`;
    const output = await invoiceFiles(snapshot, format);
    if (epoch !== connectionEpoch) return;
    if (version !== revision) { errors([savedToSheet ? `Earlier details saved. Choose Save & preview ${formatLabel} again for your latest edits.` : `The details changed. Preview the ${formatLabel} again.`]); return; }
    if (!savedToSheet) rememberNumber(saveRecord, false);
    displayExport({ ...output, format, invoice: snapshot, savedToSheet });
    showView('pdf');
  } catch (error) {
    if (epoch !== connectionEpoch) return;
    if (error.name === 'SheetsError' || !snapshot) cloudError(error);
    else errors([`The ${formatLabel} could not be created. Your draft is still here. If the Sheet save completed, it remains in invoice history. Please try again.`]);
  } finally {
    generating = false; updateCloudControls(); persist();
  }
}
form.addEventListener('submit', event => {
  event.preventDefault();
  return completeInvoice({ exportFile: event.submitter?.value !== 'save-only' });
});
$('export-format').addEventListener('change', () => {
  exportFormat = $('export-format').value === 'jpg' ? 'jpg' : 'pdf';
  discardExport(); updateCloudControls(); persist();
});
for (const [id, direction] of [['image-previous', -1], ['image-next', 1]]) $(id).addEventListener('click', () => showExportPage(exportPage + direction));
$('enlarge-preview').addEventListener('click', () => { if (generated?.previews.length) $('preview-dialog').showModal(); });
$('close-preview').addEventListener('click', () => $('preview-dialog').close());
$('download-pdf').addEventListener('click', () => {
  if (!generated) return;
  $('download-status').textContent = generated.files.length > 1
    ? `JPG page ${exportPage + 1} download started. Download all ${generated.files.length} pages to keep the complete invoice.`
    : `${generated.format.toUpperCase()} download started. Check your device’s downloads.`;
  $('download-status').hidden = false;
});
$('result-back').addEventListener('click', () => showView(generated?.record ? 'history' : 'invoice'));
$('edit-invoice').addEventListener('click', () => { if (generated?.record) editRecord(generated.record, { returnToPreview: true }); });
document.querySelectorAll('[data-export-format]').forEach(button => button.addEventListener('click', () => {
  if (generated?.format !== button.dataset.exportFormat) refreshExport(button.dataset.exportFormat);
}));
async function refreshExport(format = generated?.format) {
  if (!generated || generating || sharing || googleBusy || signatureBusy) return;
  const source = generated, epoch = connectionEpoch;
  generating = true; updateCloudControls(); $('result-error').hidden = true;
  $('result-format-status').textContent = `Creating ${format.toUpperCase()}…`;
  try {
    // Switching file format only renders the snapshot; it never saves or edits a Sheet record.
    await refreshBusiness();
    if (!await renderCurrentExport(source, epoch, format)) return;
    exportFormat = format; $('export-format').value = format;
    return true;
  } catch (error) {
    if (epoch !== connectionEpoch || generated !== source) return;
    if (error.name === 'SheetsError' || activeView === 'settings') { cloudError(error); return; }
    $('result-error').textContent = `The ${format.toUpperCase()} could not be created. Your ${source.format.toUpperCase()} is still available. Try again.`;
    $('result-error').hidden = false;
  } finally {
    generating = false; $('result-format-status').textContent = ''; updateCloudControls(); persist();
  }
}
for (const name of ['invoice', 'history', 'catalog', 'costs', 'reports']) $(`${name}-tab`).addEventListener('click', () => showView(name));
document.querySelectorAll('[role=tab]').forEach(tab => tab.addEventListener('keydown', event => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  const tabs = [...document.querySelectorAll('[role=tab]')].filter(item => !item.hidden), index = tabs.indexOf(tab);
  event.preventDefault(); const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length;
  tabs[next].click(); tabs[next].focus();
}));
// Invoicing is always on; catalog and costs/P&L tools appear once chosen or once their records exist.
function featureOn(name) {
  if (typeof features[name] === 'boolean') return features[name];
  return !!businessUI?.records().some(r => name === 'catalog' ? r.type === 'catalog' : r.type === 'sale' || r.type === 'expense');
}
function applyFeatures() {
  const catalog = featureOn('catalog'), pnl = featureOn('pnl');
  $('catalog-tab').hidden = !catalog; $('costs-tab').hidden = !pnl; $('reports-tab').hidden = !pnl;
  // Tracked stock is issued by confirming a job, so keep confirmation available for stock users too.
  const tracked = !!businessUI?.records().some(r => r.type === 'catalog' && r.data.active && r.data.trackStock);
  $('quick-items').hidden = !catalog; $('job-details').hidden = !pnl && !(catalog && tracked); $('add-job-cost').hidden = !pnl;
  $('feature-catalog').checked = catalog; $('feature-pnl').checked = pnl;
  $('business-backup').hidden = !catalog && !pnl;
  const off = view => (view === 'catalog' && !catalog) || (['costs', 'reports'].includes(view) && !pnl);
  if (off(previousView)) { previousView = 'invoice'; $('settings-done').firstChild.textContent = 'Back to invoice'; }
  if (off(activeView)) showView('invoice', false);
}
for (const name of OPTIONAL_FEATURES) $(`feature-${name}`).addEventListener('change', event => { features = { ...features, [name]: event.target.checked }; saveFeatures(features); applyFeatures(); });
$('settings-button').addEventListener('click', () => activeView === 'settings' ? finishSettings() : showView('settings'));
$('settings-done').addEventListener('click', finishSettings);
function clearFieldError(input) {
  if (!input?.id) return;
  const id = `${input.id}-error`;
  $(id)?.remove(); input.removeAttribute('aria-invalid');
  const describedBy = (input.getAttribute('aria-describedby') || '').split(/\s+/).filter(value => value && value !== id);
  if (describedBy.length) input.setAttribute('aria-describedby', describedBy.join(' '));
  else input.removeAttribute('aria-describedby');
}
function clearFieldErrors(container) {
  for (const input of container.querySelectorAll('[aria-invalid="true"]')) clearFieldError(input);
}
function showFieldError(input, message) {
  if (!input?.id || input.type === 'hidden') return;
  const id = `${input.id}-error`;
  let error = $(id);
  if (!error) { error = document.createElement('p'); error.id = id; error.className = 'field-error'; input.after(error); }
  error.textContent = message; input.setAttribute('aria-invalid', 'true');
  const describedBy = new Set((input.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
  describedBy.add(id); input.setAttribute('aria-describedby', [...describedBy].join(' '));
}
function fieldErrorMessage(input) {
  if (input.validity.valueMissing) {
    if (input.classList.contains('item-description')) return 'Enter an item description.';
    if (input.classList.contains('item-quantity')) return 'Enter a quantity from 1 to 999.';
    if (input.classList.contains('item-price')) return 'Enter a unit price. Use 0 for a free item.';
    return ({ 'customer-name': 'Enter a customer name.', 'saved-customer': 'Choose a customer.', 'seller-name': 'Enter your business name.', 'invoice-number': 'Enter an invoice number.', 'invoice-date': 'Choose an invoice date.', 'payment-date': 'Choose the date this invoice was paid.',
      'catalog-name': 'Enter an item name.', 'catalog-unit': 'Enter a unit, such as job or unit.', 'stock-item': 'Choose a tracked product.', 'stock-date': 'Choose a movement date.',
      'stock-quantity': 'Enter a whole quantity.', 'stock-cost': 'Enter a purchase cost. Use 0 for free stock.', 'stock-reason': 'Enter a reason or reference.',
      'cost-description': 'Enter a cost description.', 'cost-date': 'Choose the date the cost was incurred.', 'cost-amount': 'Enter a cost amount greater than 0.' })[input.id] || input.validationMessage;
  }
  if (input.validity.rangeUnderflow) return `Enter ${input.min} or more.`;
  if (input.validity.rangeOverflow) return `Enter ${input.max} or less.`;
  if (input.validity.stepMismatch) return input.step === '1' ? 'Enter a whole quantity.' : 'Use up to two decimal places.';
  return input.validationMessage;
}
function updateFieldError(input) {
  if (input?.getAttribute('aria-invalid') !== 'true') return;
  if (input.validity.valid) clearFieldError(input);
  else showFieldError(input, fieldErrorMessage(input));
}
document.addEventListener('invalid', event => {
  let details = event.target.closest('details');
  while (details) { details.open = true; details = details.parentElement.closest('details'); }
  showFieldError(event.target, fieldErrorMessage(event.target));
}, true);
for (const id of ['catalog-form', 'stock-form', 'cost-form']) {
  const editor = $(id);
  for (const type of ['input', 'change']) editor.addEventListener(type, event => updateFieldError(event.target));
  editor.addEventListener('reset', () => clearFieldErrors(editor));
}
document.querySelectorAll('[data-customer-mode]').forEach(button => button.addEventListener('click', () => {
  if (customerMode === button.dataset.customerMode) return;
  customerMode = button.dataset.customerMode;
  if (customerMode === 'new' && customerId) {
    customerId = null; $('saved-customer').value = '';
    $('customer-name').value = ''; $('customer-phone').value = ''; changed(); renumberForCustomer();
  }
  updateCustomerControls();
}));

function supportsFileShare(files) {
  try { return !!(window.isSecureContext && navigator.share && navigator.canShare?.({ files })); } catch { return false; }
}
$("share-pdf").addEventListener("click", async () => {
  if (!generated || sharing) return;
  const { files, format } = generated, formatLabel = format.toUpperCase();
  if (!supportsFileShare(files)) {
    $("download-pdf").click();
    $("share-status").textContent = files.length > 1 ? 'Download each page, then open WhatsApp and attach all the JPG images to your message.' : `Download the ${formatLabel}, then open WhatsApp and attach it to your message.`;
    return;
  }
  sharing = true; updateCloudControls();
  try {
    // File is prepared before this click, preserving the required user gesture.
    await navigator.share({ files, title: `Invoice ${generated.invoice.number}`, text: invoiceSummary(generated.invoice) });
    $("share-status").textContent = "Share menu closed.";
  } catch (error) {
    $("share-status").textContent = error.name === "AbortError"
      ? `Sharing cancelled. Your ${formatLabel} is still ready.`
      : `File sharing wasn’t available. Download the ${formatLabel}${files.length > 1 ? ' pages' : ''} and attach ${files.length > 1 ? 'them' : 'it'} in WhatsApp instead.`;
  } finally { sharing = false; updateCloudControls(); }
});
$("copy-summary").addEventListener("click", async () => {
  if (!generated) return;
  const summary = $("whatsapp-summary");
  try {
    await navigator.clipboard.writeText(summary.value);
    $("share-status").textContent = "Summary copied. You can paste it into WhatsApp.";
  } catch {
    summary.focus(); summary.select(); summary.setSelectionRange(0, summary.value.length);
    $("share-status").textContent = "Select and copy the summary above, then paste it into WhatsApp.";
  }
});
function startInvoice(selectedCustomer, { offerUndo = true, navigate = true, focus = true } = {}) {
  let number;
  try { number = suggestedNumber(workbook, null); } catch (error) { if (navigate) { errors([error.message]); return; } }
  readForm();
  resetUndo = offerUndo ? (dirty || baseRevision || (generated && !generated.record) ? structuredClone({ invoice, automaticNumber, recordId, recordRevision, baseRevision, customerId, dirty, recordWorkbookId, editReturnRecord }) : resetUndo) : null;
  editReturnRecord = null;
  $('history-feedback').textContent = ''; $('history-feedback').hidden = true;
  revision++; recordId = crypto.randomUUID(); baseRevision = null; recordRevision = crypto.randomUUID(); customerId = null; dirty = false; $('saved-customer').value = ''; discardExport(); errors(); invoice = newInvoice(business, undefined, workbook?.design ?? cachedDesign);
  if (number) invoice.number = number;
  automaticNumber = invoice.number; fillForm(); persist(); updateCloudControls();
  if (selectedCustomer) {
    const customer = workbook?.customers.find(customer => customer.id === selectedCustomer);
    if (customer) { customerId = customer.id; invoice.customer = { name: customer.name, phone: customer.phone, address: customer.address }; fillForm(); renderCloudRecords(); persist(); renumberForCustomer(); }
  }
  if (navigate) showView('invoice', focus);
}
$('new-invoice').addEventListener('click', () => startInvoice(undefined, { focus: false }));
$('undo-reset').addEventListener('click', () => {
  if (!resetUndo || googleBusy || generating) return;
  ({ invoice, automaticNumber, recordId, recordRevision, baseRevision, customerId, dirty, recordWorkbookId, editReturnRecord } = resetUndo);
  resetUndo = null; invoice.seller = { ...business }; revision++;
  discardExport(); errors(); fillForm(); renderCloudRecords(); persist(); showView('invoice');
});
$('close-edit').addEventListener('click', async () => {
  if (googleBusy || generating || sharing) return;
  const returnRecord = editReturnRecord;
  // Closing ends the edit. The Invoice tab must no longer contain that saved transaction.
  startInvoice(undefined, { offerUndo: false, navigate: false });
  showView('history');
  if (returnRecord && workbook?.invoices.some(record => record.id === returnRecord.id)) await openRecord(returnRecord);
});
$('history-new-invoice').addEventListener('click', () => startInvoice($('history-customer').value));
$('history-resume-draft').addEventListener('click', () => showView('invoice'));
$("clear-device").addEventListener("click", () => {
  if (!window.confirm('Clear remembered invoices, business records, costs and defaults on this device and disconnect Google? Export a business backup first if needed. Saved Google Sheets records will stay.')) return;
  disconnectAndClear(); showView('invoice');
});
window.addEventListener("pagehide", () => { readForm(); persist(); clearExportUrls(); });
window.addEventListener('storage', event => {
  if (event.key === FORGET_KEY || event.key === null) { forgetMarker = stored(FORGET_KEY); disconnectAndClear(false); }
});
window.addEventListener('pageshow', event => {
  if (stored(FORGET_KEY) !== forgetMarker) disconnectAndClear(false);
  if (event.persisted && generated) { createExportUrls(); showExportPage(exportPage); }
});
function addBusinessItem(entry) {
  const item = { catalogId: entry.id, description: entry.data.name, quantity: '1', price: entry.data.priceCents === null ? '' : (entry.data.priceCents / 100).toFixed(2) };
  addPickedItem(item, line => line.catalogId === entry.id);
}

function addPickedItem(item, matches) {
  if (businessBusy || googleBusy || generating) return;
  readForm();
  let index = invoice.items.findIndex(matches);
  if (index >= 0) {
    const quantity = Number(invoice.items[index].quantity) + Number(item.quantity);
    if (quantity > 999) { errors(['An item can have at most 999 units on a line.']); return; }
    invoice.items[index].quantity = String(quantity);
  } else {
    index = invoice.items.findIndex(item => !item.catalogId && isBlankItem(item));
    if (index < 0) { if (invoice.items.length >= MAX_ITEMS) { errors([`Use at most ${MAX_ITEMS} invoice lines.`]); return; } index = invoice.items.length; }
    invoice.items[index] = { ...item };
  }
  renderItems(index); changed(); showView('invoice', false);
  $('catalog-add-status').textContent = `${item.description} added. Quantity ${invoice.items[index].quantity}. Total ${formatMoney(invoiceTotal(invoice))}.`;
}
function readBusinessInvoice() {
  readForm(); errors();
  if (!sameSeller(invoice.seller, business)) { invoice.seller = { ...business }; revision++; recordRevision = crypto.randomUUID(); dirty = true; }
  if (!invoice.seller.name.trim()) {
    showView('settings'); $('business-defaults').open = true;
    showFieldError($('seller-name'), 'Enter your business name for this invoice.'); $('seller-name').focus(); return null;
  }
  const validation = validateInvoice(invoice);
  if (validation.length) { errors(validation); return null; }
  return { id: recordId, revision: recordRevision, baseRevision, customerId, invoice: structuredClone(invoice), version: revision };
}
function openBusinessJob(entry) {
  if (businessBusy || googleBusy || generating) return;
  if (entry.id === recordId) { showView('invoice'); $('job-date').value = entry.data.date; $('job-details').open = true; return; }
  const saved = workbook?.invoices.find(record => record.id === entry.id);
  if (saved) { editRecord(saved); return; }
  const snapshot = entry.data.draft;
  if (!snapshot) { errors(['This job has no editable invoice snapshot. Its confirmation remains in P&L.']); return; }
  if (dirty && !window.confirm('Open this confirmed job and replace the current invoice draft? Your confirmed records and costs will stay.')) return;
  const next = normalizeInvoice({ ...newInvoice(business), ...snapshot, seller: business, number: entry.data.number });
  const validation = next ? validateInvoice(next) : ['Invalid snapshot'];
  if (validation.length) { errors(['The job snapshot cannot be reopened. Check its backup or Sheet record.']); return; }
  invoice = next; recordId = entry.id; recordRevision = crypto.randomUUID(); baseRevision = null; customerId = null;
  automaticNumber = null; dirty = true; revision++; resetUndo = null; editReturnRecord = null;
  discardExport(); errors(); fillForm(); persist(); showView('invoice'); $('job-date').value = entry.data.date; $('job-details').open = true;
}
fillBusinessForm(); fillForm();
businessUI = createBusinessController({
  getConnection: () => ({ sheets, workbook, workbookId: recordWorkbookId, accountId: googleUser?.id || cacheAccountId, epoch: connectionEpoch, busy: googleBusy || generating || signatureBusy || sharing }),
  getDraft: () => ({ id: recordId, invoice, version: revision }),
  getPaymentStatus: id => workbook?.invoices.find(record => record.id === id)?.invoice.status || (recordId === id ? invoice.status : null),
  setBusy: value => { businessBusy = value; updateCloudControls(); },
  onCloudError: cloudError, onWorkbook: next => useWorkbook(next, { businessOnly: true }),
  showView, addItem: addBusinessItem, readInvoice: readBusinessInvoice, openJob: openBusinessJob,
  onConfirmed: (result, payload) => {
    if (result.local) rememberNumber(payload, false);
    if (!result.local && recordId === payload.id) {
      baseRevision = payload.revision;
      if (revision === payload.version) { customerId = result.customerId; dirty = false; resetUndo = null; }
      renderCloudRecords();
    }
    persist();
  },
});
renderItems(); updateTotals(); applyFeatures(); $("invoice-app").hidden = false; persist();

function resetWorkingData() {
  editReturnRecord = null; resetUndo = null; features = loadFeatures();
  exportFormat = 'pdf'; $('export-format').value = exportFormat;
  cachedDesign = normalizeDesign(); cacheAccountId = null; recordWorkbookId = null; recordWorkbookName = '';
  business = normalizeSeller(); numberStart = ''; numberPerCustomer = false; lastNumber = ''; profileDirty = false; fillBusinessForm();
  invoice = newInvoice(); dirty = false; customerId = null;
  automaticNumber = invoice.number;
  recordId = crypto.randomUUID(); baseRevision = null; recordRevision = crypto.randomUUID(); revision++; discardExport(); fillForm(); businessUI?.reset();
}
function disconnectGoogle() {
  connectionEpoch++; clearTimeout(expiryTimer); sheets?.disconnect(); sheets = null; workbook = null; googleBusy = false; restoringSession = false;
  clearGoogleSession(); $('google-session-status').hidden = true;
  $('sheet-setup').hidden = true; $('sheet-connected').hidden = true;
  $('open-sheet').removeAttribute('href'); $('connected-sheet-name').textContent = ''; $('business-save-status').textContent = '';
}
function disconnectAndClear(broadcast = true) {
  disconnectGoogle(); googleUser = null;
  const businessCleared = clearBusinessBooks();
  const cleared = forgetDevice(undefined, broadcast) && businessCleared; forgetMarker = stored(FORGET_KEY); resetWorkingData();
  $('existing-sheet').replaceChildren(new Option('Choose a workbook', ''));
  $('google-error').hidden = true; $('google-status').textContent = 'Disconnected. Remembered data has been cleared from this device. Your Sheet is unchanged.';
  renderCloudRecords(); persist();
  if (!cleared) $('device-storage-status').textContent = 'This browser could not clear remembered data. Clear this site’s storage in your browser settings.';
}

function updateCloudControls() {
  const cloudBusy = googleBusy || generating || businessBusy, draftBusy = (googleBusy && !!sheets) || generating || businessBusy;
  const exportBusy = cloudBusy || sharing, imageBusy = cloudBusy || signatureBusy;
  const canRestore = !sheets && !!loadGoogleSession(googleConfig.clientId, forgetMarker);
  $('connect-google').disabled = (!tokenClient && !googleLoadFailed && !canRestore) || cloudBusy;
  $('connect-google').hidden = !!sheets;
  $('disconnect-google').disabled = (!sheets && !googleUser) || cloudBusy;
  $('invoice-number-per-customer').disabled = !workbook || cloudBusy;
  $('change-sheet').disabled = !workbook || cloudBusy;
  const connectLabel = restoringSession ? 'Restoring Sheet…' : googleBusy ? 'Connecting…' : recordWorkbookId ? 'Reconnect' : 'Connect Google Sheet';
  $('connect-google').textContent = connectLabel;
  $('refresh-sheet').hidden = !workbook;
  $('refresh-sheet').querySelector('span').textContent = googleBusy ? 'Working…' : 'Refresh records';
  $('sheet-connection-toggle').textContent = workbook ? 'Manage connection' : sheets && !googleBusy ? 'Choose a Sheet' : 'Connection details';
  $('change-sheet').hidden = !workbook;
  $('disconnect-google').hidden = !sheets && !googleUser;
  for (const id of ['create-sheet', 'refresh-sheet', 'save-business-defaults', 'setup-design', 'apply-design']) $(id).disabled = cloudBusy;
  $('save-business-defaults').disabled ||= signatureBusy;
  for (const id of ['upload-signature', 'remove-signature']) $(id).disabled = imageBusy;
  for (const button of document.querySelectorAll('[data-message-field]')) button.disabled = cloudBusy;
  $('settings-done').disabled = signatureBusy || generating;
  $('save-business-defaults').textContent = workbook ? (workbook.seller.name.trim() ? 'Save business details' : 'Save & start invoicing') : 'Use details & start invoicing';
  $('apply-design').hidden = !workbook || JSON.stringify(normalizeDesign(invoice.design)) === JSON.stringify(workbook.design);
  $('choose-sheet').disabled = !googleConfig.apiKey || !googleConfig.appId || !sheets || cloudBusy;
  $('use-existing-sheet').disabled = !sheets || !$('existing-sheet').value || cloudBusy;
  $('generate-pdf').disabled = draftBusy || signatureBusy;
  $('export-format').disabled = generating || sharing;
  for (const button of document.querySelectorAll('[data-export-format]')) button.disabled = exportBusy;
  $('edit-invoice').disabled = exportBusy;
  $('close-edit').disabled = exportBusy;
  $('undo-reset').disabled = cloudBusy;
  $('share-pdf').disabled = generating || sharing;
  if (!generating) $('generate-pdf').querySelector('span').textContent = exportLabel();
  $('save-invoice').disabled = imageBusy || !workbook || !sheets;
  $('undo-delete').disabled = cloudBusy;
  $('history-customer').disabled = !workbook || cloudBusy;
  document.querySelectorAll('[data-status]').forEach(button => button.disabled = !workbook || cloudBusy);
  for (const button of $('history-list').querySelectorAll('button')) button.disabled = cloudBusy;
  $('history-previous').disabled = cloudBusy || historyPage === 0;
  $('history-next').disabled = cloudBusy || historyPage >= Math.ceil(historyCount / 10) - 1;
  for (const control of [$('new-invoice'), $('history-new-invoice'), $('clear-device'), $('saved-customer'), ...document.querySelectorAll('[data-customer-mode]')]) control.disabled = draftBusy;
  $('connection-label').textContent = workbook ? googleBusy || businessBusy ? 'Working with Google Sheet…' : 'Sheet connected' : restoringSession ? 'Restoring Sheet…' : googleBusy ? 'Connecting…' : sheets ? 'Choose a Sheet' : recordWorkbookId ? 'Reconnect Sheet' : 'Not connected';
  $('connection-status').dataset.connected = String(!!workbook);
  $('connection-summary').textContent = workbook ? workbook.name : restoringSession ? 'Reopening your saved Sheet connection…' : googleBusy ? 'Your Sheet connection is being prepared…' : googleUnavailable ? 'Google Sheet connection is unavailable on this website.' : sheets ? 'Select one Sheet for invoices, items, costs and P&L.' : recordWorkbookId ? `${recordWorkbookName ? `${recordWorkbookName} · ` : ''}Cached records · Reconnect before making changes.` : 'Device only · Connect to keep records in your Google Sheet.';
  $('history-filters').hidden = !workbook;
  renderSaveStatuses();
  businessUI?.refresh(); applyFeatures(); renderSavedItemTags(); updateSaveLines();
}
function cloudError(error, { quiet = false, focus = true } = {}) {
  $('google-error').textContent = error.message || 'Google could not finish this action. Your draft is still here.';
  $('google-error').hidden = quiet;
  if (['expired', 'permission', 'privacy'].includes(error.code) && sheets) {
    const expired = error.code === 'expired';
    disconnectGoogle();
    if (generated?.record) discardExport();
    if (!expired) { clearBusinessBooks(); forgetDevice(); forgetMarker = stored(FORGET_KEY); googleUser = null; resetWorkingData(); }
    renderCloudRecords();
    $('google-status').textContent = expired ? 'Tap Reconnect to reopen the same Sheet. Your draft is remembered on this device.' : 'Sheet access is unavailable. Remembered data has been cleared. Connect again after checking sharing settings.';
  }
  updateCloudControls(); persist();
  if (!quiet && focus) { $('google-error').focus({ preventScroll: true }); window.scrollTo({ top: 0, behavior: 'instant' }); }
}
async function cloudAction(action) {
  if (googleBusy || generating || businessBusy || signatureBusy) return;
  const epoch = connectionEpoch;
  googleBusy = true; $('google-error').hidden = true; updateCloudControls();
  try { await action(); } catch (error) { if (epoch === connectionEpoch) cloudError(error); }
  finally { if (epoch === connectionEpoch) { googleBusy = false; updateCloudControls(); persist(); } }
}
function renderCloudRecords() {
  const selectedFilter = $('history-customer').value;
  const placeholder = new Option('Choose a customer', ''); placeholder.disabled = true;
  $('saved-customer').replaceChildren(placeholder);
  $('history-customer').replaceChildren(new Option('All customers', ''));
  for (const customer of workbook?.customers || []) {
    $('saved-customer').add(new Option(customer.name, customer.id));
    $('history-customer').add(new Option(customer.name, customer.id));
  }
  $('saved-customer').value = customerId || '';
  $('history-customer').value = workbook?.customers.some(customer => customer.id === selectedFilter) ? selectedFilter : '';
  if (!workbook) {
    historyStatus = 'all'; historyPage = 0; paymentRetries.clear(); deletionRetries.clear(); lastDeleted = null;
    pendingDeletion = null; $('delete-transaction').close();
    pendingEdit = null; $('replace-draft').close();
    $('history-feedback').textContent = ''; $('history-feedback').hidden = true;
  }
  $('undo-delete').hidden = !lastDeleted || lastDeleted.workbookId !== workbook?.id;
  updateCustomerControls(); renderHistory();
  renderOptionalTab(DESIGN_TAB, 'design', 'design-settings', workbook?.designWarning);
  $('design-status').textContent = '';
  $('history-count').textContent = workbook ? String(workbook.invoices.length) : '';
  $('history-count').hidden = !workbook;
  updateCloudControls();
}
const monthFormatter = new Intl.DateTimeFormat('en-SG', { month: 'long', year: 'numeric', timeZone: 'Asia/Singapore' });
function renderPaidTotals(customer) {
  const totals = paidTotals((workbook?.invoices || []).filter(record => !customer || record.customerId === customer), workbook?.customers);
  $('paid-totals').hidden = !workbook?.invoices.length;
  $('paid-total').textContent = formatMoney(totals.total);
  $('paid-totals-scope').textContent = customer ? ` from ${workbook.customers.find(item => item.id === customer)?.name}` : '';
  $('paid-totals-empty').hidden = totals.count > 0;
  $('paid-months').hidden = !totals.count;
  // One selected customer is already the whole total, so only their months are useful.
  $('paid-customers').hidden = !totals.count || !!customer;
  const fill = (id, groups, label) => $(id).tBodies[0].replaceChildren(...groups.map(group => {
    const row = document.createElement('tr'), heading = document.createElement('th');
    heading.scope = 'row'; heading.textContent = label(group); row.append(heading);
    for (const value of [group.count, formatMoney(group.total)]) row.insertCell().textContent = value;
    return row;
  }));
  fill('paid-months', totals.months, group => monthFormatter.format(new Date(`${group.month}-15T12:00:00+08:00`)));
  fill('paid-customers', totals.customers, group => group.name);
}
function renderHistory() {
  const customer = $('history-customer').value, list = $('history-list');
  const records = (workbook?.invoices || []).filter(record => (!customer || record.customerId === customer)
    && (historyStatus === 'all' || record.invoice.status === historyStatus));
  renderPaidTotals(customer);
  list.replaceChildren(); historyCount = records.length;
  historyPage = Math.min(historyPage, Math.max(0, Math.ceil(records.length / 10) - 1));
  $('history-empty').hidden = !workbook || records.length > 0;
  $('history-empty').textContent = workbook?.invoices.length ? 'No transactions for this selection.' : 'No saved invoices yet.';
  $('history-head').hidden = !records.length;
  $('history-summary').hidden = !workbook;
  const amount = paid => formatMoney(records.reduce((sum, record) => sum + ((record.invoice.status === 'paid') === paid ? invoiceTotal(record.invoice) : 0), 0));
  $('history-summary').textContent = `${records.length} ${records.length === 1 ? 'invoice' : 'invoices'} · ${amount(true)} paid · ${amount(false)} unpaid`;
  document.querySelectorAll('[data-status]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.status === historyStatus)));
  for (const record of records.slice(historyPage * 10, historyPage * 10 + 10)) {
    const saved = record.invoice, paid = saved.status === 'paid';
    const row = $('history-row-template').content.firstElementChild.cloneNode(true);
    row.dataset.recordId = record.id; row.dataset.revision = record.revision;
    for (const [field, value] of Object.entries({ number: saved.number, date: displayDate(saved.date), customer: saved.customer.name,
      service: saved.items.map(item => item.description).join(', '), amount: formatMoney(invoiceTotal(saved)) })) row.querySelector(`[data-field="${field}"]`).textContent = value;
    const badge = row.querySelector('[data-field="status"]');
    badge.className = `iv-small-badge iv-badge-${paid ? 'paid' : 'unpaid'}`; badge.textContent = paid ? 'Paid' : 'Unpaid';
    for (const [action, label] of [['open', 'Open'], ['edit', 'Edit'], ['pay', 'Mark paid:'], ['delete', 'Delete']]) {
      const button = row.querySelector(`[data-action="${action}"]`);
      button.title = `${label} invoice ${saved.number} for ${saved.customer.name}`; button.setAttribute('aria-label', button.title);
    }
    row.querySelector('[data-action="pay"]').hidden = paid;
    list.append(row);
  }
  $('history-pagination').hidden = records.length <= 10;
  $('history-page').textContent = records.length ? `${historyPage * 10 + 1}–${Math.min((historyPage + 1) * 10, records.length)} of ${records.length}` : '';
}
$('history-list').addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button || googleBusy || generating || sharing) return;
  const row = button.closest('[data-record-id]'), record = workbook?.invoices.find(record => record.id === row.dataset.recordId);
  if (!record || record.revision !== row.dataset.revision) {
    renderCloudRecords();
    cloudError(new Error('This transaction changed on another device. The list has been refreshed. Review it and try again.'));
    return;
  }
  if (button.dataset.action === 'open') return openRecord(record);
  if (button.dataset.action === 'edit') return openRecord(record, { edit: true });
  if (button.dataset.action === 'pay') return markRecordPaid(record);
  if (button.dataset.action !== 'delete') return;
  pendingDeletion = { record, workbookId: workbook.id };
  const confirmed = businessUI?.records().some(entry => entry.type === 'sale' && entry.id === record.id && entry.data.active);
  $('delete-transaction-description').textContent = `Delete invoice ${record.invoice.number} for ${record.invoice.customer.name} (${formatMoney(invoiceTotal(record.invoice))}) from your transactions? Customer details stay saved. You can undo this deletion here.${confirmed ? ' This job is confirmed: its revenue and stock movements remain. Reverse confirmation from the Invoice tab only if the goods are back on hand.' : ''}`;
  $('delete-transaction').showModal();
});
async function openRecord(record, { edit = false } = {}) {
  if (googleBusy || generating || sharing) return;
  const epoch = connectionEpoch, format = exportFormat, returnView = activeView;
  generating = true; updateCloudControls();
  $('google-error').hidden = true;
  $('history-feedback').textContent = `Opening invoice ${record.invoice.number}…`; $('history-feedback').hidden = false;
  try {
    await refreshBusiness();
    if (epoch !== connectionEpoch || activeView !== returnView) return;
    record = workbook.invoices.find(current => current.id === record.id);
    if (!record) throw new Error('This transaction was deleted. Your records have been refreshed.');
    if (edit) { generating = false; editRecord(record); return; }
    const snapshot = currentBusinessInvoice(record.invoice);
    const output = await invoiceFiles(snapshot, format);
    if (epoch !== connectionEpoch || activeView !== returnView) return;
    displayExport({ ...output, format, invoice: snapshot, record, savedToSheet: true });
    showView('pdf');
  } catch (error) {
    if (epoch !== connectionEpoch) return;
    cloudError(error.name === 'SheetsError' || !record ? error : new Error('This invoice could not be opened. Your draft and saved records are unchanged. Try again.'));
  } finally {
    generating = false; $('history-feedback').hidden = true; updateCloudControls();
  }
}
function editRecord(record, { returnToPreview = false, replaceDraft = false } = {}) {
  if (googleBusy || generating || sharing) return false;
  // Reopening the same edit resumes its local draft instead of replacing it with the Sheet copy.
  if (recordId === record.id && baseRevision === record.revision) {
    editReturnRecord = returnToPreview ? record : null;
    showView('invoice'); return true;
  }
  if (dirty && !replaceDraft) {
    pendingEdit = { record, returnToPreview, workbookId: workbook?.id };
    $('replace-draft-description').textContent = `Your current draft has changes that are not saved to Google Sheets. Editing invoice ${record.invoice.number} will replace this draft. Save to Sheet first if you want to keep it.`;
    $('replace-draft').showModal(); return false;
  }
  editReturnRecord = returnToPreview ? record : null; resetUndo = null;
  invoice = currentBusinessInvoice(record.invoice);
  if (invoice.status === 'paid') invoice.paidDate = paymentDate(record);
  automaticNumber = null; recordId = record.id; recordRevision = record.revision; baseRevision = record.revision; customerId = record.customerId; dirty = false; revision++; discardExport(); errors(); fillForm(); renderCloudRecords(); persist(); showView('invoice');
  return true;
}
$('cancel-edit').addEventListener('click', () => $('replace-draft').close());
$('replace-draft').addEventListener('close', () => { pendingEdit = null; });
$('confirm-edit').addEventListener('click', () => {
  const target = pendingEdit;
  $('replace-draft').close();
  if (target && workbook?.id === target.workbookId) editRecord(target.record, { returnToPreview: target.returnToPreview, replaceDraft: true });
});
async function markRecordPaid(record) {
  if (!workbook || !sheets) return;
  return cloudAction(async () => {
    const epoch = connectionEpoch, key = `${workbook.id}:${record.id}:${record.revision}`;
    if (!paymentRetries.has(key)) paymentRetries.set(key, crypto.randomUUID());
    const nextRevision = paymentRetries.get(key), paidDate = singaporeDate();
    $('history-feedback').hidden = true;
    const saved = await sheets.save(workbook.id, { id: record.id, revision: nextRevision, baseRevision: record.revision, customerId: record.customerId, invoice: { ...structuredClone(record.invoice), status: 'paid', paidDate } }, { updateCustomer: false });
    if (epoch !== connectionEpoch) return;
    workbook = saved.workbook; paymentRetries.delete(key);
    if (generated?.record?.id === record.id) discardExport();
    if (recordId === record.id) {
      invoice.status = 'paid'; invoice.paidDate = paidDate; fillPayment(); baseRevision = nextRevision;
      recordRevision = dirty ? crypto.randomUUID() : nextRevision; revision++; discardExport(); updateTotals(); persist();
    }
    renderCloudRecords(); $('history-feedback').textContent = `${record.invoice.number} marked paid.`; $('history-feedback').hidden = false;
  });
}
$('cancel-delete').addEventListener('click', () => $('delete-transaction').close());
$('delete-transaction').addEventListener('close', () => { pendingDeletion = null; });
$('confirm-delete').addEventListener('click', () => {
  const target = pendingDeletion;
  $('delete-transaction').close();
  if (!target || target.workbookId !== workbook?.id) return;
  return cloudAction(async () => {
    const { record, workbookId } = target, epoch = connectionEpoch, key = `${workbookId}:${record.id}:${record.revision}`;
    if (!deletionRetries.has(key)) deletionRetries.set(key, crypto.randomUUID());
    const deletionRevision = deletionRetries.get(key);
    const next = await sheets.deleteInvoice(workbookId, { id: record.id, revision: deletionRevision, baseRevision: record.revision });
    if (epoch !== connectionEpoch) return;
    workbook = next; deletionRetries.delete(key);
    lastDeleted = { record, workbookId, deletionRevision, revision: crypto.randomUUID() };
    if (generated?.record?.id === record.id || recordId === record.id) discardExport();
    if (recordId === record.id) {
      // Keep any unsaved work as a new draft, without reviving the deleted transaction.
      recordId = crypto.randomUUID(); recordRevision = crypto.randomUUID(); baseRevision = null;
      invoice.number = newInvoice(business).number; automaticNumber = invoice.number; dirty = true; revision++;
      applyNumbering(next); fillForm();
    }
    renderCloudRecords(); $('history-feedback').textContent = `${record.invoice.number} deleted.`; $('history-feedback').hidden = false;
  });
});
$('undo-delete').addEventListener('click', () => cloudAction(async () => {
  const target = lastDeleted, epoch = connectionEpoch;
  if (!target || target.workbookId !== workbook?.id) return;
  const saved = await sheets.save(target.workbookId, { ...target.record, revision: target.revision, baseRevision: target.deletionRevision }, { updateCustomer: false });
  if (epoch !== connectionEpoch) return;
  workbook = saved.workbook; lastDeleted = null;
  renderCloudRecords(); $('history-feedback').textContent = `${target.record.invoice.number} restored.`; $('history-feedback').hidden = false;
}));
$('history-customer').addEventListener('change', () => { historyPage = 0; renderHistory(); updateCloudControls(); });
document.querySelectorAll('[data-status]').forEach(button => button.addEventListener('click', () => { historyStatus = button.dataset.status; historyPage = 0; renderHistory(); updateCloudControls(); }));
for (const [id, direction] of [['history-previous', -1], ['history-next', 1]]) $(id).addEventListener('click', () => { historyPage += direction; renderHistory(); updateCloudControls(); });
function useWorkbook(next, { businessOnly = false, render = true } = {}) {
  if (recordWorkbookId && recordWorkbookId !== next.id) {
    recordId = crypto.randomUUID(); baseRevision = null; recordRevision = crypto.randomUUID(); customerId = null;
    lastNumber = ''; // Each Sheet has its own sequence.
  }
  if (!workbook || workbook.id !== next.id) { revision++; discardExport(); }
  const changedWorkbook = recordWorkbookId !== next.id;
  recordWorkbookId = next.id;
  recordWorkbookName = next.name;
  workbook = next;
  if (!profileDirty || changedWorkbook) { business = normalizeSeller(next.seller); numberStart = next.numberStart; numberPerCustomer = next.numberPerCustomer; profileDirty = false; fillBusinessForm(); }
  if (next.numberingWarning) {
    updateNumberingWarning(next.numberingWarning); $('business-defaults').open = true; $('invoice-number-start').closest('details').open = true;
  }
  if (!business.name.trim()) $('business-defaults').open = true;
  // Business details are live defaults; transaction/customer fields remain their own snapshot.
  if (!sameSeller(invoice.seller, business)) { invoice.seller = { ...business }; revision++; recordRevision = crypto.randomUUID(); }
  if (changedWorkbook) fillForm();
  if (!businessOnly && (!baseRevision || changedWorkbook) && JSON.stringify(invoice.design) !== JSON.stringify(next.design)) {
    invoice.design = normalizeDesign(next.design); revision++; recordRevision = crypto.randomUUID(); discardExport();
  }
  applyNumbering(next);
  $('sheet-setup').hidden = true; $('sheet-connected').hidden = false;
  $('connected-sheet-name').textContent = next.name;
  $('open-sheet').href = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(next.id)}/edit`;
  $('google-status').textContent = googleUser.email;
  if (render) renderCloudRecords();
  else updateCloudControls();
  persist();
}
function finishSheetConnection(next) {
  useWorkbook(next);
  setSheetConnectionOpen(false);
  if (!business.name.trim()) { showView('settings'); $('business-defaults').open = true; $('seller-name').focus(); }
}
async function showSheetSetup() {
  const active = sheets, epoch = connectionEpoch;
  const files = await active.list();
  if (epoch !== connectionEpoch) return;
  $('existing-sheet').replaceChildren(new Option('Choose a workbook', ''));
  for (const file of files) $('existing-sheet').add(new Option(file.name, file.id));
  $('known-sheet-options').hidden = !files.length;
  $('new-sheet-options').open = false;
  $('sheet-setup').hidden = false;
  setSheetConnectionOpen(true);
  $('google-status').textContent = `${googleUser.email} · Select your existing invoice Sheet, or create one if you’re starting fresh.`;
}
async function connected(token, restoring = false, interactive = false) {
  if (loginEpoch !== connectionEpoch) return;
  loginEpoch = null;
  if (!restoring) clearGoogleSession();
  const active = new InvoiceSheets(token), epoch = ++connectionEpoch;
  sheets?.disconnect(); sheets = active;
  googleBusy = true; $('google-error').hidden = true; updateCloudControls();
  try {
    const nextUser = await active.user();
    if (epoch !== connectionEpoch) return;
    const reconnecting = !!recordWorkbookId && nextUser.id === cacheAccountId;
    if (restoring && (nextUser.id !== token.accountId || (cacheAccountId && cacheAccountId !== nextUser.id))) {
      disconnectGoogle(); googleUser = null; renderCloudRecords();
      $('google-status').textContent = 'Connect your Google Sheet again to confirm the account. Your draft is still here.'; return;
    }
    if (cacheAccountId && cacheAccountId !== nextUser.id) {
      $('sheet-connected').hidden = true; $('sheet-setup').hidden = true;
      $('open-sheet').removeAttribute('href'); $('connected-sheet-name').textContent = '';
      if (!window.confirm('This is a different Google account. Clear remembered drafts, defaults and all device business books, then switch accounts? Export a business backup first if needed. Saved Sheets are unchanged.')) {
        disconnectGoogle(); googleUser = null; renderCloudRecords();
        $('google-status').textContent = 'Account switch cancelled. Your remembered draft is still on this device.'; return;
      }
      workbook = null; clearBusinessBooks(); saveDevice(null); resetWorkingData(); renderCloudRecords();
    }
    googleUser = nextUser; cacheAccountId = nextUser.id;
    $('google-session-status').hidden = saveGoogleSession({ ...token, accountId: nextUser.id }, googleConfig.clientId, forgetMarker);
    clearTimeout(expiryTimer);
    expiryTimer = setTimeout(() => cloudError(Object.assign(new Error('Your Google connection expired. Reconnect to continue. Your draft is still here.'), { code: 'expired' }), { quiet: true }), Math.max(0, token.expiresAt - Date.now()));
    const previous = recordWorkbookId;
    if (previous) {
      const next = await active.load(previous);
      if (epoch === connectionEpoch) { if (reconnecting || (restoring && !interactive)) useWorkbook(next); else finishSheetConnection(next); }
    } else { setSheetConnectionOpen(true); await showSheetSetup(); }
  } catch (error) {
    if (epoch === connectionEpoch) {
      if (!['expired', 'permission', 'privacy'].includes(error.code)) {
        disconnectGoogle(); googleUser = null; renderCloudRecords();
      }
      cloudError(error, { quiet: restoring && error.code === 'expired', focus: !restoring });
    }
  } finally {
    if (epoch === connectionEpoch) { googleBusy = false; restoringSession = false; updateCloudControls(); persist(); }
  }
}
function restoreGoogleConnection(interactive = false) {
  const session = loadGoogleSession(googleConfig.clientId, forgetMarker);
  if (!session) return false;
  if (cacheAccountId && session.accountId !== cacheAccountId) { clearGoogleSession(); return false; }
  restoringSession = true; loginEpoch = connectionEpoch;
  void connected(session, true, interactive);
  return true;
}
function connectSheet() {
  if (sheets) { setSheetConnectionOpen(true); return; }
  if (googleBusy) return;
  if (!recordWorkbookId) setSheetConnectionOpen(true);
  if (restoreGoogleConnection(true)) return;
  if (!tokenClient) { if (googleLoadFailed) initializeGoogle(); return; }
  googleBusy = true; $('google-error').hidden = true; updateCloudControls();
  loginEpoch = connectionEpoch;
  const accountId = googleUser?.id || cacheAccountId;
  try {
    tokenClient.requestAccessToken(accountId ? { prompt: '', login_hint: accountId } : { prompt: 'select_account' });
  } catch (error) { googleBusy = false; loginEpoch = null; cloudError(error); }
}
$('connect-google').addEventListener('click', connectSheet);
function setSheetConnectionOpen(open) {
  const returnFocus = !open && $('sheet-connection-panel').contains(document.activeElement);
  $('sheet-connection-panel').hidden = !open;
  $('sheet-connection-toggle').setAttribute('aria-expanded', String(open));
  if (returnFocus) $('sheet-connection-toggle').focus({ preventScroll: true });
}
$('sheet-connection-toggle').addEventListener('click', () => setSheetConnectionOpen($('sheet-connection-panel').hidden));
$('disconnect-google').addEventListener('click', () => {
  if (!window.confirm('Disconnect and clear remembered drafts, defaults and all business books on this device? Export a business backup first if needed. Saved Google Sheet records are unchanged.')) return;
  disconnectAndClear();
});
$('create-sheet-form').addEventListener('submit', event => { event.preventDefault(); cloudAction(async () => {
  readForm(); readBusinessForm(); const active = sheets, epoch = connectionEpoch;
  $('google-status').textContent = 'Creating your private invoice Sheet…';
  const next = await active.create($('sheet-name').value, business, numberStart, numberPerCustomer);
  if (epoch === connectionEpoch) { finishSheetConnection(next); $('business-save-status').textContent = business.name.trim() ? '' : 'Add your business name, then start invoicing.'; }
}); });
$('existing-sheet').addEventListener('change', updateCloudControls);
$('use-existing-sheet').addEventListener('click', () => cloudAction(async () => { const epoch = connectionEpoch, next = await sheets.load($('existing-sheet').value); if (epoch === connectionEpoch) finishSheetConnection(next); }));
$('choose-sheet').addEventListener('click', () => cloudAction(async () => {
  const epoch = connectionEpoch;
  await preparePicker(googleConfig);
  if (epoch !== connectionEpoch) return;
  const id = await chooseSheet(googleConfig, sheets.token);
  if (!id || epoch !== connectionEpoch) return;
  const next = await sheets.load(id);
  if (epoch === connectionEpoch) finishSheetConnection(next);
}));
$('refresh-sheet').addEventListener('click', () => cloudAction(async () => {
  if (!workbook) return;
  const epoch = connectionEpoch, next = await sheets.load(workbook.id);
  if (epoch === connectionEpoch) { useWorkbook(next); businessUI?.afterSheetRefresh(); }
}));
$('setup-design').addEventListener('click', () => cloudAction(async () => {
  if (!workbook) return;
  const epoch = connectionEpoch, next = await sheets.setupOptionalTab(workbook.id, DESIGN_TAB);
  if (epoch === connectionEpoch) useWorkbook(next);
}));
$('apply-design').addEventListener('click', () => {
  if (!workbook || googleBusy || generating) return;
  readForm(); invoice.design = normalizeDesign(workbook.design);
  revision++; recordRevision = crypto.randomUUID(); dirty = true; discardExport(); persist(); updateCloudControls();
  $('design-status').textContent = 'Design applied to this invoice. Save it to keep the change.';
});
$('change-sheet').addEventListener('click', () => cloudAction(async () => {
  if ((dirty || profileDirty) && !window.confirm('Change Sheet and discard this unsaved draft?')) return;
  workbook = null; saveDevice(null); resetWorkingData(); renderCloudRecords(); persist(); $('sheet-connected').hidden = true;
  await showSheetSetup();
}));
$('saved-customer').addEventListener('change', () => {
  readForm(); const address = invoice.customer.address;
  const previous = workbook?.customers.find(customer => customer.id === customerId);
  const selected = workbook?.customers.find(customer => customer.id === $('saved-customer').value);
  if (selected) invoice.customer = { name: selected.name, phone: selected.phone, address: selected.address };
  else invoice.customer = { name: '', phone: '', address: '' };
  // A customer can have jobs at different addresses; preserve an address already entered for this job.
  if (address.trim() && address !== previous?.address) invoice.customer.address = address;
  for (const field of customerFields) $(`customer-${field}`).value = invoice.customer[field];
  customerId = selected?.id || null; changed(); renumberForCustomer();
  customerMode = selected ? 'saved' : 'new'; updateCustomerControls();
});
$('business-form').addEventListener('submit', event => { event.preventDefault(); return cloudAction(async () => {
  readBusinessForm(); const errors = validateSeller(business);
  if (errors.length) throw new Error(errors.join(' '));
  if (!workbook || !sheets) { persist(); showView('invoice'); return; }
  const firstDetails = !workbook.seller.name.trim();
  const epoch = connectionEpoch, next = await sheets.saveSeller(workbook.id, business, numberStart, numberPerCustomer);
  if (epoch === connectionEpoch) { workbook = next; profileDirty = false; applyNumbering(next); persist(); if (firstDetails) showView('invoice'); }
}); });
document.querySelectorAll('[data-message-field]').forEach(button => button.addEventListener('click', () => {
  const input = $('seller-message-template'), field = `{${button.dataset.messageField}}`;
  if (input.value.length - (input.selectionEnd - input.selectionStart) + field.length > input.maxLength) {
    $('message-field-status').textContent = `Keep the message template within ${input.maxLength} characters.`;
    return;
  }
  $('message-field-status').textContent = '';
  input.setRangeText(field, input.selectionStart, input.selectionEnd, 'end'); input.focus();
  input.dispatchEvent(new Event('input', { bubbles: true }));
}));
window.addEventListener('beforeunload', event => { if ((dirty || profileDirty) && !deviceSaved) { event.preventDefault(); event.returnValue = ''; } });
window.addEventListener('focus', async () => {
  if (!sheets || !workbook || checkingAccess || googleBusy || generating || signatureBusy) return;
  const active = sheets, id = workbook.id, epoch = connectionEpoch, source = generated, version = revision;
  checkingAccess = true;
  try {
    const next = await active.load(id);
    // A background refresh must not overwrite a click or local edit made while it was loading.
    if (epoch !== connectionEpoch || googleBusy || generating || revision !== version || workbook?.id !== id) return;
    useWorkbook(next, { businessOnly: true, render: false });
    if (source && generated === source && activeView === 'pdf' && !sameSeller(source.invoice.seller, business)) {
      generating = true; updateCloudControls();
      try { await renderCurrentExport(source, epoch); }
      finally { generating = false; updateCloudControls(); }
    }
  } catch (error) { if (epoch === connectionEpoch) cloudError(error, { focus: false }); }
  finally { checkingAccess = false; }
});
async function initializeGoogle() {
  googleLoadFailed = false; updateCloudControls();
  try {
    tokenClient = await prepareGoogle(googleConfig, connected, error => { googleBusy = false; cloudError(error); });
  } catch (error) {
    googleUnavailable = error.code === 'configuration';
    googleLoadFailed = error.code !== 'configuration';
    if (!googleUser) $('google-status').textContent = error.message;
  } finally { updateCloudControls(); }
}
initializeGoogle();
restoreGoogleConnection();
