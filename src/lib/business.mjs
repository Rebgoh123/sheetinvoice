import { invoiceTotal, invoiceDiscount, lineDiscount, priceInCents, validateInvoice, singaporeDate } from './invoice.mjs';

export const BUSINESS_TAB = 'Business ledger';
export const BUSINESS_HEADER = ['Entry ID', 'Revision ID', 'Saved at', 'Type', 'Record JSON'];
export const BUSINESS_LIMIT = 5000;
export const COST_CATEGORIES = ['Materials used', 'Labour', 'Subcontractors', 'Transport', 'Rent', 'Utilities', 'Software', 'Marketing', 'Insurance', 'Other'];
const uuid = value => typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value);
const text = (value, limit, required = false) => typeof value === 'string' && value.length <= limit && (!required || !!value.trim());
const integer = (value, min = 0, max = 100_000_000_000_000) => Number.isSafeInteger(value) && value >= min && value <= max;
export const validBusinessDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

export function validateBusinessRecord(record) {
  if (!record || !uuid(record.id) || !uuid(record.revision) || !['catalog', 'stock', 'sale', 'expense'].includes(record.type)) throw new Error('Invalid business record identifier or type.');
  const d = record.data;
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error('Invalid business record details.');
  let valid = false;
  if (record.type === 'catalog') valid = text(d.name, 120, true) && ['service', 'product'].includes(d.kind) && text(d.sku, 40) && text(d.unit, 30, true)
    && (d.priceCents === null || integer(d.priceCents, 0, 999_999_999)) && (d.unitCostCents === null || integer(d.unitCostCents, 0, 999_999_999))
    && typeof d.trackStock === 'boolean' && (!d.trackStock || d.kind === 'product') && integer(d.reorderLevel, 0, 1_000_000) && typeof d.active === 'boolean';
  if (record.type === 'stock') valid = uuid(d.itemId) && validBusinessDate(d.date) && integer(d.quantity, -1_000_000, 1_000_000) && d.quantity !== 0
    && integer(d.costCents, -100_000_000_000_000) && (d.quantity > 0 ? d.costCents >= 0 : d.costCents <= 0) && text(d.reason, 300, true);
  if (record.type === 'expense') valid = validBusinessDate(d.date) && text(d.description, 240, true) && COST_CATEGORIES.includes(d.category)
    && ['job', 'operating'].includes(d.group) && integer(d.amountCents, 1) && text(d.supplier, 120) && (d.invoiceId === null || uuid(d.invoiceId)) && text(d.jobLabel, 190) && typeof d.active === 'boolean';
  if (record.type === 'sale') valid = validBusinessDate(d.date) && uuid(d.invoiceId) && d.invoiceId === record.id && text(d.number, 70, true) && text(d.customer, 120, true)
    && integer(d.revenueCents) && typeof d.active === 'boolean' && Array.isArray(d.lines) && d.lines.length > 0 && d.lines.length <= 40
    && d.lines.every(line => (line.catalogId === null || uuid(line.catalogId)) && ['service', 'product'].includes(line.kind) && text(line.description, 240, true)
      && integer(line.discountCents ?? 0, 0, line.quantity * line.priceCents)
      && integer(line.quantity, 1, 999) && integer(line.priceCents, 0, 999_999_999) && (line.costCents === null || integer(line.costCents))
      && typeof line.tracked === 'boolean' && (!line.tracked || (line.kind === 'product' && line.catalogId !== null && line.costCents !== null)))
    && integer(d.discountCents ?? 0)
    && (!d.lines.some(line => line.discountCents !== undefined) || (d.discountCents ?? 0) === d.lines.reduce((sum, line) => sum + (line.discountCents ?? 0), 0))
    && d.revenueCents === d.lines.reduce((sum, line) => sum + line.quantity * line.priceCents, 0) - (d.discountCents ?? 0);
  if (!valid || JSON.stringify(d).length > 45000) throw new Error(`Invalid ${record.type} record. Check its dates, quantities and amounts.`);
  return record;
}

export function businessEntry(type, data, existing = null, id = existing?.id || crypto.randomUUID()) {
  return validateBusinessRecord({ id, revision: crypto.randomUUID(), baseRevision: existing?.revision || null, updatedAt: new Date().toISOString(), type, data: structuredClone(data) });
}

export function parseBusinessRows(values) {
  if (!values) return [];
  if (JSON.stringify(values[0]) !== JSON.stringify(BUSINESS_HEADER)) throw new Error('Business ledger columns were changed. Restore Entry ID, Revision ID, Saved at, Type and Record JSON.');
  if (values.length > 10000) throw new Error('The business ledger is full. Export your records and start a new workbook.');
  const latest = new Map();
  for (const row of values.slice(1)) {
    if (!row.some(value => String(value ?? '').trim())) continue;
    let data;
    try { data = JSON.parse(row[4]); } catch { throw new Error('A business ledger record is unreadable. Reports are unavailable until it is repaired.'); }
    const entry = validateBusinessRecord({ id: row[0], revision: row[1], updatedAt: row[2], type: row[3], data });
    if (latest.has(entry.id) && latest.get(entry.id).type !== entry.type) throw new Error('A business ledger identifier is used for different record types.');
    latest.set(entry.id, entry);
  }
  if (latest.size > BUSINESS_LIMIT) throw new Error('This business book has too many records for this version.');
  return validateBusinessBook([...latest.values()]);
}

export function validateBusinessBook(records) {
  if (!Array.isArray(records) || records.length > BUSINESS_LIMIT) throw new Error('Invalid or oversized business book.');
  const ids = new Set(), catalog = new Map();
  for (const record of records) {
    validateBusinessRecord(record);
    if (ids.has(record.id)) throw new Error('Duplicate business record identifiers.');
    ids.add(record.id); if (record.type === 'catalog') catalog.set(record.id, record);
  }
  for (const record of records) {
    if (record.type === 'stock' && !catalog.get(record.data.itemId)?.data.trackStock) throw new Error('A stock movement refers to an unavailable tracked product.');
    if (record.type === 'sale') for (const line of record.data.lines) if (line.catalogId && !catalog.has(line.catalogId)) throw new Error('A confirmed job refers to an unknown item.');
  }
  for (const [id, balance] of inventoryBalances(records)) if (!catalog.has(id) || balance.quantity < 0 || balance.costCents < 0 || (!balance.quantity && balance.costCents)) throw new Error('Stock balances are inconsistent. Reports are unavailable until the ledger is repaired.');
  return records;
}

export function inventoryBalances(records) {
  const balances = new Map();
  const get = id => { if (!balances.has(id)) balances.set(id, { quantity: 0, costCents: 0 }); return balances.get(id); };
  for (const record of records) {
    if (record.type === 'stock') { const b = get(record.data.itemId); b.quantity += record.data.quantity; b.costCents += record.data.costCents; }
    if (record.type === 'sale' && record.data.active) for (const line of record.data.lines) if (line.tracked) { const b = get(line.catalogId); b.quantity -= line.quantity; b.costCents -= line.costCents; }
  }
  for (const balance of balances.values()) if (!Number.isSafeInteger(balance.quantity) || !Number.isSafeInteger(balance.costCents)) throw new Error('Stock totals exceed the supported amount. Export records and start a new book.');
  return balances;
}

export function applyBusinessEntry(records, entry) {
  validateBusinessRecord(entry);
  const existing = records.find(record => record.id === entry.id);
  if (existing?.revision === entry.revision) return records;
  if ((existing?.revision || null) !== (entry.baseRevision || null)) throw new Error('This business record changed in another tab or device. Refresh and try again.');
  if (existing && existing.type !== entry.type) throw new Error('The record type cannot be changed.');
  if (records.length >= BUSINESS_LIMIT && !existing) throw new Error('This business book is full. Export your records before starting a new one.');
  if (entry.type === 'catalog') {
    const d = entry.data;
    if (d.sku.trim() && records.some(r => r.type === 'catalog' && r.id !== entry.id && r.data.active && r.data.sku.trim().toLowerCase() === d.sku.trim().toLowerCase())) throw new Error('That item code is already in use.');
    const used = records.some(r => (r.type === 'stock' && r.data.itemId === entry.id) || (r.type === 'sale' && r.data.lines.some(line => line.catalogId === entry.id)));
    if (existing && used && ['kind', 'trackStock', 'unit'].some(key => d[key] !== existing.data[key])) throw new Error('This item has been used. Keep its type, stock setting and unit, or create a new item.');
    if (!d.active && (inventoryBalances(records).get(entry.id)?.quantity || 0) !== 0) throw new Error('An item with stock on hand cannot be archived. Record a stock adjustment first.');
  }
  if (entry.type === 'stock') {
    if (existing) throw new Error('Stock movements cannot be edited. Add a correction with a reason.');
    const item = records.find(r => r.id === entry.data.itemId && r.type === 'catalog');
    if (!item?.data.active || !item.data.trackStock) throw new Error('Choose an active product with stock tracking.');
  }
  const next = records.filter(r => r.id !== entry.id).concat(entry);
  const catalog = new Map(next.filter(r => r.type === 'catalog').map(r => [r.id, r]));
  for (const [id, balance] of inventoryBalances(next)) {
    if (!catalog.has(id)) throw new Error('A stock movement refers to an unknown item.');
    if (balance.quantity < 0 || balance.costCents < 0 || (!balance.quantity && balance.costCents)) throw new Error(`Not enough stock or stock value for ${catalog.get(id).data.name}. Refresh stock and check the quantities.`);
  }
  return next;
}

// Older workbooks kept reusable lines in a Saved items tab. Bring any not yet in the catalog over as services.
export function legacyCatalogEntries(records, savedItems = []) {
  const names = new Set(records.filter(r => r.type === 'catalog' && r.data.active).map(r => r.data.name.trim().toLowerCase()));
  const entries = [];
  for (const item of savedItems) {
    const name = item.description.trim().slice(0, 120), key = name.toLowerCase();
    if (!name || names.has(key)) continue;
    names.add(key);
    entries.push(businessEntry('catalog', { name, kind: 'service', sku: '', unit: 'job', priceCents: item.price ? priceInCents(item.price) : null, unitCostCents: null, trackStock: false, reorderLevel: 0, active: true }));
  }
  return entries;
}

export function expenseEntry(records, data, previous = null, id = previous?.id || crypto.randomUUID()) {
  const current = records.find(record => record.id === id);
  if (current?.type === 'expense' && !current.data.active) throw new Error('This cost was removed. Use Show removed to restore it before editing.');
  if ((current?.revision || null) !== (previous?.revision || null)) throw new Error('This cost changed after you opened it. Close the editor and reopen the cost to review its latest details.');
  const entry = businessEntry('expense', { ...data, active: true }, previous, id);
  applyBusinessEntry(records, entry);
  return entry;
}

export function stockEntry(records, { itemId, date, quantity, unitCostCents, reason }) {
  requirePostingDate(date);
  requireStockDate(records, itemId, date);
  if (quantity > 0 && !integer(unitCostCents, 0, 999_999_999)) throw new Error('Enter a valid purchase cost per unit, including zero for free stock.');
  const balance = inventoryBalances(records).get(itemId) || { quantity: 0, costCents: 0 };
  if (quantity < 0 && -quantity > balance.quantity) throw new Error('The adjustment would make stock negative.');
  const costCents = quantity > 0 ? quantity * unitCostCents : -issueCost(balance, -quantity);
  const entry = businessEntry('stock', { itemId, date, quantity, costCents, reason: reason.trim() });
  applyBusinessEntry(records, entry);
  return entry;
}

function requirePostingDate(date) {
  if (!validBusinessDate(date) || date > singaporeDate()) throw new Error('Use a valid earned/movement date on or before today.');
}
function requireStockDate(records, itemId, date, exceptSaleId = null) {
  const later = records.some(r => r.type === 'stock' ? r.data.itemId === itemId && r.data.date > date
    : r.type === 'sale' && r.id !== exceptSaleId && r.data.active && r.data.date > date && r.data.lines.some(line => line.tracked && line.catalogId === itemId));
  if (later) throw new Error('Record stock transactions in date order. This product has a later stock movement or confirmed sale. Use the current movement date for a correction.');
}

function issueCost(balance, quantity) {
  if (quantity > balance.quantity) throw new Error('There is not enough stock for this sale.');
  return quantity === balance.quantity ? balance.costCents : Math.round(balance.costCents * quantity / balance.quantity);
}

export function saleEntry(records, { id, invoice, date }) {
  const errors = validateInvoice(invoice);
  if (errors.length) throw new Error(errors.join(' '));
  requirePostingDate(date);
  const previous = records.find(r => r.id === id && r.type === 'sale');
  const oldLines = previous?.data.active ? previous.data.lines : [];
  const balances = inventoryBalances(records);
  const catalog = new Map(records.filter(r => r.type === 'catalog').map(r => [r.id, r]));
  const quantities = new Map();
  for (const line of invoice.items) if (line.catalogId) quantities.set(line.catalogId, (quantities.get(line.catalogId) || 0) + Number(line.quantity));
  const allocations = new Map();
  for (const [itemId, quantity] of quantities) {
    const item = catalog.get(itemId);
    if (!item || (!item.data.active && !oldLines.some(line => line.catalogId === itemId))) throw new Error('A linked item is unavailable. Choose an active item or unlink it from the invoice.');
    const d = item.data, old = oldLines.filter(line => line.catalogId === itemId), oldQuantity = old.reduce((sum, line) => sum + line.quantity, 0);
    let cost = d.kind === 'service' ? 0 : d.unitCostCents === null ? null : d.unitCostCents * quantity;
    if (!d.trackStock && oldQuantity && old.every(line => line.costCents !== null)) {
      const oldCost = old.reduce((sum, line) => sum + line.costCents, 0);
      cost = quantity <= oldQuantity ? Math.round(oldCost * quantity / oldQuantity) : d.unitCostCents === null ? null : oldCost + (quantity - oldQuantity) * d.unitCostCents;
    }
    if (d.trackStock) {
      if (quantity > oldQuantity || previous?.data.date !== date) requireStockDate(records, itemId, date, id);
      const balance = balances.get(itemId) || { quantity: 0, costCents: 0 };
      const oldCost = old.reduce((sum, line) => sum + (line.costCents || 0), 0);
      if (quantity > balance.quantity + oldQuantity) throw new Error(`Not enough ${d.name}: ${balance.quantity + oldQuantity} available for this job, ${quantity} requested.`);
      cost = quantity <= oldQuantity ? Math.round(oldCost * quantity / oldQuantity) : oldCost + issueCost(balance, quantity - oldQuantity);
    }
    allocations.set(itemId, { remainingQuantity: quantity, remainingCost: cost, kind: d.kind, tracked: d.trackStock });
  }
  const lines = invoice.items.map(line => {
    const allocation = allocations.get(line.catalogId), quantity = Number(line.quantity);
    let costCents = 0;
    if (allocation) {
      costCents = allocation.remainingCost === null ? null : quantity === allocation.remainingQuantity ? allocation.remainingCost : Math.round(allocation.remainingCost * quantity / allocation.remainingQuantity);
      allocation.remainingQuantity -= quantity;
      if (costCents !== null) allocation.remainingCost -= costCents;
    }
    return { catalogId: line.catalogId || null, kind: allocation?.kind || 'service', description: line.description.trim(), quantity,
      priceCents: priceInCents(line.price), discountCents: lineDiscount(line), costCents, tracked: allocation?.tracked || false };
  });
  const draft = { date: invoice.date, status: invoice.status, ...(invoice.paidDate ? { paidDate: invoice.paidDate } : {}), customer: structuredClone(invoice.customer), items: structuredClone(invoice.items), notes: invoice.notes };
  const entry = businessEntry('sale', { date, invoiceId: id, number: invoice.number.trim(), customer: invoice.customer.name.trim(), revenueCents: invoiceTotal(invoice), discountCents: invoiceDiscount(invoice), lines, active: true, draft }, previous, id);
  applyBusinessEntry(records, entry);
  return entry;
}

export function monthlyProfit(records, month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '')) throw new Error('Choose a reporting month.');
  const sales = records.filter(r => r.type === 'sale' && r.data.active && r.data.date.startsWith(month));
  const costs = records.filter(r => r.type === 'expense' && r.data.active && r.data.date.startsWith(month));
  const revenue = sales.reduce((sum, r) => sum + r.data.revenueCents, 0);
  const itemCosts = sales.reduce((sum, r) => sum + r.data.lines.reduce((n, line) => n + (line.costCents || 0), 0), 0);
  const stockUsage = records.filter(r => r.type === 'stock' && r.data.quantity < 0 && r.data.date.startsWith(month));
  const stockUsageCosts = stockUsage.reduce((sum, r) => sum - r.data.costCents, 0);
  const jobCosts = costs.filter(r => r.data.group === 'job').reduce((sum, r) => sum + r.data.amountCents, 0);
  const operatingExpenses = costs.filter(r => r.data.group === 'operating').reduce((sum, r) => sum + r.data.amountCents, 0);
  const directCosts = itemCosts + stockUsageCosts + jobCosts, grossProfit = revenue - directCosts;
  if (![revenue, itemCosts, stockUsageCosts, jobCosts, operatingExpenses, directCosts, grossProfit, grossProfit - operatingExpenses].every(Number.isSafeInteger)) throw new Error('Report totals exceed the supported amount. Export records and start a new book.');
  const categories = new Map();
  for (const r of costs) categories.set(r.data.category, (categories.get(r.data.category) || 0) + r.data.amountCents);
  return { month, revenue, itemCosts, stockUsageCosts, jobCosts, directCosts, grossProfit, operatingExpenses, operatingProfit: grossProfit - operatingExpenses, sales, costs, stockUsage,
    categories: [...categories], missingCostLines: sales.reduce((sum, r) => sum + r.data.lines.filter(line => line.kind === 'product' && line.costCents === null).length, 0) };
}
