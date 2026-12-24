import { normalizeDesign } from './invoice-design.mjs';
import { MAX_SIGNATURE_LENGTH, normalizeSignatureImage } from './invoice-signature.mjs';

export const MAX_ITEMS = 40;
// One definition for the form, readable Sheet settings and stored invoice profiles.
export const SELLER_FIELDS = {
  name: { label: 'Business name', id: 'seller-name', limit: 120 },
  address: { label: 'Business address', id: 'seller-address', limit: 240 },
  contact: { label: 'Contact name', id: 'seller-contact', limit: 50 },
  phoneLabel: { label: 'Phone label', id: 'seller-phone-label', limit: 40, default: 'Contact', isLabel: true },
  phone: { label: 'Phone number', sheetKey: 'Business phone', id: 'seller-phone', limit: 60 },
  email: { label: 'Business email', id: 'seller-email', limit: 120 },
  registrationLabel: { label: 'Registration label', id: 'seller-registration-label', limit: 40, default: 'UEN / Registration No', isLabel: true },
  registration: { label: 'Registration number', sheetKey: 'UEN / registration', id: 'seller-registration', limit: 80 },
  payment: { label: 'Payment instructions', id: 'seller-payment', limit: 800 },
  terms: { label: 'Invoice footer', id: 'seller-terms', limit: 240 },
  signature: { label: 'Authorised signature', id: 'seller-signature', limit: 60 },
  signatureImage: { label: 'Signature image', id: 'seller-signature-image', limit: MAX_SIGNATURE_LENGTH, isImage: true },
  messageTemplate: { label: 'WhatsApp message template (optional)', sheetKey: 'WhatsApp message template', id: 'seller-message-template', limit: 3000, printed: false },
  reviewUrl: { label: 'Review link (optional)', sheetKey: 'Review link', id: 'seller-review-url', limit: 1000, printed: false },
};
export function messageTemplateFromPrefix(value) {
  const prefix = typeof value === 'string' ? value.slice(0, 1000).trim() : '';
  return prefix ? `${prefix.replace(/[{}]/g, brace => brace + brace)}\n\n{invoice_summary}` : '';
}
export function normalizeSeller(source) {
  // Upgrade old profiles without changing their prefix + standard-message behaviour.
  source = { ...source, messageTemplate: typeof source?.messageTemplate === 'string' ? source.messageTemplate : messageTemplateFromPrefix(source?.messagePrefix) };
  return Object.fromEntries(Object.entries(SELLER_FIELDS).map(([key, field]) => {
    const value = typeof source?.[key] === 'string' ? source[key] : field.default ?? '';
    if (field.isImage) return [key, normalizeSignatureImage(value)];
    return [key, (field.isLabel ? value.replace(/\s+/g, ' ').trim() : value).slice(0, field.limit)];
  }));
}
export function sameSeller(left, right, { printedOnly = false } = {}) {
  return Object.entries(SELLER_FIELDS).every(([key, field]) => (printedOnly && field.printed === false) || left[key] === right[key]);
}
export function sellerHeaderLines(source) {
  const seller = normalizeSeller(source);
  const labelled = (label, value) => {
    if (!value.trim()) return '';
    const prefix = label.replace(/[:：]+\s*$/u, '').trim();
    return prefix ? `${prefix}: ${value.trim()}` : value.trim();
  };
  return [seller.address, [seller.contact.trim(), labelled(seller.phoneLabel, seller.phone)].filter(Boolean).join(' | '),
    seller.email, labelled(seller.registrationLabel, seller.registration)].filter(value => value.trim());
}
export function validateSeller(seller) {
  const errors = [];
  if (typeof seller?.name !== 'string' || !seller.name.trim()) errors.push('Enter your business name in Settings.');
  for (const [key, field] of Object.entries(SELLER_FIELDS)) {
    if (typeof seller?.[key] !== 'string' || seller[key].length > field.limit) errors.push(`${field.label} is too long or invalid.`);
  }
  if (seller?.signatureImage && !normalizeSignatureImage(seller.signatureImage)) errors.push('Upload a valid signature image in Settings.');
  if (seller?.reviewUrl?.trim()) {
    try {
      const link = new URL(seller.reviewUrl.trim());
      if (link.protocol !== 'https:' || link.username || link.password) throw new Error();
    } catch { errors.push('Use a complete HTTPS URL for the review link, or leave it blank.'); }
  }
  return errors;
}

const singaporeDateFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Singapore', year: 'numeric', month: '2-digit', day: '2-digit' });
const displayDateFormatter = new Intl.DateTimeFormat('en-SG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Singapore' });
const moneyFormatter = new Intl.NumberFormat('en-SG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const singaporeDate = (now = new Date()) => singaporeDateFormatter.format(now);

export function newInvoice(seller, now = new Date(), design) {
  const suffix = globalThis.crypto.randomUUID().slice(0, 6).toUpperCase();
  return {
    number: `${singaporeDate(now).replaceAll("-", "").slice(2)}-${suffix}`,
    date: singaporeDate(now),
    status: "unpaid",
    customer: { name: "", phone: "", address: "" },
    items: [{ description: "", quantity: "1", price: "" }],
    notes: "",
    seller: normalizeSeller(seller),
    design: normalizeDesign(design),
  };
}

export function invoiceNumberStartError(value) {
  if (value === '') return '';
  const parts = typeof value === 'string' && value.length <= 70 && !/[\r\n]/.test(value) && value.match(/^(.*?)(\d+)$/);
  return parts && BigInt(parts[2]) > 0n ? '' : 'Use a starting invoice number ending in a positive number, such as 40108 or INV-0001 (up to 70 characters).';
}

export function nextInvoiceNumber(start, savedNumbers = []) {
  if (!start) return null;
  const error = invoiceNumberStartError(start);
  if (error) throw new Error(error);
  const [, prefix, digits] = start.match(/^(.*?)(\d+)$/);
  let next = BigInt(digits);
  for (const value of savedNumbers) {
    const number = String(value ?? '').trim();
    if (number.length > 70 || number.slice(0, prefix.length).toUpperCase() !== prefix.toUpperCase()) continue;
    const suffix = number.slice(prefix.length);
    if (/^\d+$/.test(suffix) && BigInt(suffix) >= next) next = BigInt(suffix) + 1n;
  }
  const result = prefix + String(next).padStart(digits.length, '0');
  if (result.length > 70) throw new Error('This invoice number series is full. Choose a shorter starting number or a new prefix in Business details.');
  return result;
}

// newInvoice() numbers (YYMMDD-XXXXXX) are random, so they are not a series to continue.
export const isRandomNumber = number => /^\d{6}-[0-9A-F]{6}$/i.test(number);

// Rows are Sheet revisions in append order; lastNumber is the last invoice generated on this device.
// With perCustomer, a customer's own last invoice comes first; customers without one use the starting number, if any.
export function continueInvoiceNumber({ start = '', rows = [], lastNumber = '', usedNumbers = [], perCustomer = false, customerId = null } = {}) {
  const clean = value => String(value ?? '').trim();
  const used = [...rows.map(row => row[3]), lastNumber, ...usedNumbers].map(clean).filter(Boolean);
  if (start && !perCustomer) return nextInvoiceNumber(start, used);
  // A Map keeps each invoice at its original position, so re-saving an old invoice does not make it the last one.
  const issued = [...new Map(rows.map(row => [row[0], row])).values()]
    .filter(row => !perCustomer || (customerId && row[5] === customerId)).map(row => clean(row[3]));
  const sequential = number => number && !isRandomNumber(number) && !invoiceNumberStartError(number);
  const split = number => number.match(/^(.*?)(\d+)$/).slice(1);
  let last = issued.findLast(sequential);
  const device = clean(lastNumber);
  if (!perCustomer && sequential(device)) {
    // The Sheet chooses the series. A device number only moves it forward, e.g. after generating without the Sheet.
    const [prefix, digits] = split(device), [sheetPrefix, sheetDigits] = last ? split(last) : [];
    if (!last || (prefix.toUpperCase() === sheetPrefix.toUpperCase() && BigInt(digits) > BigInt(sheetDigits))) last = device;
  }
  if (!last) return start ? nextInvoiceNumber(start, used) : null;
  const [prefix, digits] = split(last);
  const taken = new Set(used.map(number => number.toUpperCase()));
  let next = BigInt(digits), result;
  do result = prefix + String(++next).padStart(digits.length, '0'); while (taken.has(result.toUpperCase()));
  return result.length > 70 ? null : result;
}

// Work in integer cents: 0.10 + 0.20 must always produce exactly 0.30.
export function priceInCents(value) {
  const input = String(value).trim();
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(input)) return null;
  const [whole, fraction = ""] = input.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

export function normalizeSavedItem(source) {
  if (!['description', 'quantity', 'price'].every(key => typeof source?.[key] === 'string')) return null;
  const description = source.description.trim(), quantity = source.quantity, price = source.price.trim();
  if (!description || description.length > 240 || !/^\d{1,3}$/.test(quantity) || Number(quantity) < 1 || (price && priceInCents(price) === null)) return null;
  return { description, quantity, price };
}

export function lineSubtotal(item) {
  const cents = priceInCents(item.price);
  const quantity = String(item.quantity);
  if (cents === null || !/^\d{1,3}$/.test(quantity) || Number(quantity) < 1) return null;
  return cents * Number(quantity);
}

export const lineDiscount = item => item.discount === undefined || item.discount === '' ? 0 : typeof item.discount === 'string' ? priceInCents(item.discount) : null;
export function discountError(item) {
  const discount = lineDiscount(item);
  if (discount === null) return 'Enter a discount of 0 or more with up to two decimal places.';
  return discount > (lineSubtotal(item) ?? 0) ? 'Discount cannot exceed this item’s amount.' : '';
}
export const lineTotal = item => lineSubtotal(item) === null || discountError(item) ? null : lineSubtotal(item) - lineDiscount(item);
export const invoiceSubtotal = invoice => (Array.isArray(invoice.items) ? invoice.items : []).reduce((sum, item) => sum + (lineSubtotal(item) ?? 0), 0);
export const invoiceDiscount = invoice => (Array.isArray(invoice.items) ? invoice.items : []).reduce((sum, item) => sum + (lineDiscount(item) ?? 0), 0);
export const invoiceTotal = invoice => invoiceSubtotal(invoice) - invoiceDiscount(invoice);
export const formatMoney = cents => `${cents < 0 ? '-' : ''}S$${moneyFormatter.format(Math.abs(cents) / 100)}`;
export const displayDate = date => displayDateFormatter.format(new Date(`${date}T12:00:00+08:00`));

export function whatsappNumber(value) {
  const input = String(value).trim();
  if (!input) return "";
  if (!/^\+?[\d\s()-]+$/.test(input)) return null;
  let digits = input.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length === 8 && !input.startsWith("+")) digits = `65${digits}`;
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}

const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
export function validateInvoice(invoice) {
  const errors = [];
  const bounded = (value, max) => typeof value === "string" && value.trim().length > 0 && value.length <= max;
  if (!bounded(invoice.customer?.name, 120)) errors.push("Enter a customer name (up to 120 characters).");
  errors.push(...validateSeller(invoice.seller));
  if (!bounded(invoice.number, 70) || /[\r\n]/.test(invoice.number)) errors.push("Enter an invoice number (up to 70 characters).");
  if (invoice.status !== undefined && !['unpaid', 'paid'].includes(invoice.status)) errors.push("Choose Unpaid or Paid for the payment status.");
  if (!validDate(invoice.date)) errors.push("Choose a valid invoice date.");
  // Invoices saved before payment dates existed have no paidDate and stay valid.
  if (invoice.status === 'paid' && invoice.paidDate !== undefined && !validDate(invoice.paidDate)) errors.push('Choose the date this invoice was paid.');
  if (whatsappNumber(invoice.customer?.phone ?? "") === null) errors.push("Enter a valid WhatsApp number, or leave it blank. Include the country code for numbers outside Singapore.");
  if (!Array.isArray(invoice.items) || !invoice.items.length || invoice.items.length > MAX_ITEMS) {
    errors.push(`Add between 1 and ${MAX_ITEMS} invoice items.`);
  } else invoice.items.forEach((item, index) => {
    if (!bounded(item.description, 240)) errors.push(`Item ${index + 1}: enter a description (up to 240 characters).`);
    if (lineSubtotal(item) === null) errors.push(`Item ${index + 1}: use a quantity from 1 to 999 and a price with up to two decimal places.`);
    if (discountError(item)) errors.push(`Item ${index + 1}: ${discountError(item)}`);
  });
  for (const [value, max, label] of [
    [invoice.customer?.address, 400, "Service address"], [invoice.customer?.phone, 40, "Customer phone"],
    [invoice.notes, 1200, "Notes"],
  ]) if (typeof value !== "string" || value.length > max) errors.push(`${label} is too long or invalid.`);
  return errors;
}

function itemSummary(invoice) {
  return invoice.items.map(item => `${item.description.trim()}${Number(item.quantity) > 1 ? ` x ${item.quantity}` : ''}: ${formatMoney(lineTotal(item))}${lineDiscount(item) > 0 ? ` (discount -${formatMoney(lineDiscount(item))})` : ''}`);
}

function standardInvoiceSummary(invoice) {
  return [
    `Hi ${invoice.customer.name.trim()},`, "",
    `Invoice ${invoice.number} | ${displayDate(invoice.date)}`,
    ...itemSummary(invoice),
    "",
    ...(invoiceDiscount(invoice) > 0 ? [`Subtotal: ${formatMoney(invoiceSubtotal(invoice))}`, `Discount: -${formatMoney(invoiceDiscount(invoice))}`] : []),
    `Total: ${formatMoney(invoiceTotal(invoice))}`,
    `Payment status: ${invoice.status === 'paid' ? 'Paid' : 'Unpaid'}`,
    ...(invoice.status !== 'paid' && invoice.seller.payment.trim() ? ["", invoice.seller.payment.trim()] : []),
    "", "Please see the invoice for details.", `Thank you, ${invoice.seller.name.trim()}.`,
    ...(invoice.seller.reviewUrl?.trim() ? ["", "We'd appreciate a review of our service:", invoice.seller.reviewUrl.trim()] : []),
  ].join("\n");
}

// One field list supplies the editor buttons and the plain-text renderer. No template code is executed.
export const WHATSAPP_FIELDS = {
  customer_name: { label: 'Customer name', value: invoice => invoice.customer.name.trim() },
  invoice_number: { label: 'Invoice number', value: invoice => invoice.number },
  total: { label: 'Total', value: invoice => formatMoney(invoiceTotal(invoice)) },
  invoice_date: { label: 'Invoice date', value: invoice => displayDate(invoice.date) },
  payment_status: { label: 'Payment status', value: invoice => invoice.status === 'paid' ? 'Paid' : 'Unpaid' },
  business_name: { label: 'Business name', value: invoice => invoice.seller.name.trim() },
  service_address: { label: 'Service address', value: invoice => invoice.customer.address.trim() },
  items: { label: 'Items & prices', value: invoice => itemSummary(invoice).join('\n') },
  payment_instructions: { label: 'Unpaid payment instructions', value: invoice => invoice.status === 'paid' ? '' : invoice.seller.payment.trim() },
  review_link: { label: 'Review link', value: invoice => invoice.seller.reviewUrl?.trim() || '' },
  invoice_summary: { label: 'Full invoice summary', value: standardInvoiceSummary },
};

export function invoiceSummary(invoice) {
  const template = invoice.seller.messageTemplate?.trim();
  if (!template) return standardInvoiceSummary(invoice);
  // Replace once, so braces in customer names or other values stay literal.
  return template.replace(/\{\{|\}\}|\{([a-z_]+)\}/g, (match, key) => {
    if (match === '{{') return '{';
    if (match === '}}') return '}';
    return Object.hasOwn(WHATSAPP_FIELDS, key) ? WHATSAPP_FIELDS[key].value(invoice) : match;
  });
}

export function whatsappUrl(invoice) {
  const number = whatsappNumber(invoice.customer.phone);
  if (number === null) throw new Error("Invalid WhatsApp number.");
  return `https://wa.me/${number}?text=${encodeURIComponent(invoiceSummary(invoice))}`;
}

export function invoiceFilename(invoice, format = 'pdf', page = null) {
  const safe = invoice.number.replace(/[^a-z0-9_-]/gi, "-").replace(/-+/g, "-").slice(0, 70) || "invoice";
  return `${safe}${page === null ? '' : `-page-${page}`}.${format === 'jpg' ? 'jpg' : 'pdf'}`;
}

// Only restore the shape we own, with length limits; stored data never becomes HTML.
export function normalizeInvoice(source, { preserveLegacyLabels = true } = {}) {
  if (!source || !Array.isArray(source.items)) return null;
  if (source.items.some(item => item?.discount !== undefined && typeof item.discount !== 'string')) return null;
  if (source.status !== undefined && !['unpaid', 'paid'].includes(source.status)) return null;
  const take = (value, max, fallback = "") => typeof value === "string" ? value.slice(0, max) : fallback;
  return {
    number: take(source.number, 70), date: take(source.date, 10),
    status: source.status || 'unpaid', ...(source.status === 'paid' && typeof source.paidDate === 'string' ? { paidDate: take(source.paidDate, 10) } : {}),
    customer: { name: take(source.customer?.name, 120), phone: take(source.customer?.phone, 40), address: take(source.customer?.address, 400) },
    seller: normalizeSeller({ ...source.seller, ...(preserveLegacyLabels ? {
      // Historical snapshots predate configurable labels; retain their printed wording.
      phoneLabel: source.seller?.phoneLabel ?? '', registrationLabel: source.seller?.registrationLabel ?? 'Registration',
    } : {}) }),
    design: normalizeDesign(source.design),
    items: source.items.slice(0, MAX_ITEMS).map((item) => ({ description: take(item?.description, 240), quantity: take(item?.quantity, 3, "1"), price: take(item?.price, 10), discount: take(item?.discount, 11),
      ...(typeof item?.catalogId === 'string' && /^[a-f0-9-]{36}$/i.test(item.catalogId) ? { catalogId: item.catalogId } : {}) })),
    notes: take(source.notes, 1200),
  };
}
