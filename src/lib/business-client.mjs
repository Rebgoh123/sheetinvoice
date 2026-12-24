import { formatMoney, invoiceDiscount, lineDiscount, priceInCents, singaporeDate } from './invoice.mjs';
import { businessEntry, expenseEntry, saleEntry, stockEntry, inventoryBalances, monthlyProfit, validateBusinessBook, legacyCatalogEntries } from './business.mjs';
import { createLoadMore } from './load-more.mjs';
import { loadBusinessBook, saveBusinessBook, commitDeviceEntry } from './business-storage.mjs';

const $ = id => document.getElementById(id);
const moneyInput = cents => cents === null ? '' : (cents / 100).toFixed(2);
const node = (tag, text, className) => { const element = document.createElement(tag); if (text !== undefined) element.textContent = text; if (className) element.className = className; return element; };
const option = (value, label) => new Option(label, value);

export function createBusinessController(options) {
  let records = [], scope = '', source = null, fatal = '', cacheFailed = false, busy = false;
  let catalogId = null, costId = null, costOriginal = null, pendingStock = null, pending = null, report = null, jobDraftId = null, lastInvoiceDate = null;
  const context = () => options.getConnection();
  const externallyBusy = () => !!context().busy;
  const scopeFor = c => c.workbook || c.workbookId ? `${c.accountId || 'account'}:${c.workbook?.id || c.workbookId}` : 'local';
  const readOnly = () => scope !== 'local' && !context().workbook;
  const currentItem = id => records.find(r => r.type === 'catalog' && r.id === id);
  const currentSale = () => records.find(r => r.type === 'sale' && r.id === options.getDraft().id);
  const activeItems = () => records.filter(r => r.type === 'catalog' && r.data.active);
  const showError = error => {
    // The stock dialog is modal, so its errors must show inside it.
    if ($('stock-dialog').open) { $('stock-error').textContent = error.message || String(error); $('stock-error').hidden = false; $('stock-error').focus(); return; }
    $('business-error').textContent = error.message || String(error); $('business-error').hidden = false; $('business-error').focus({ preventScroll: true }); window.scrollTo({ top: 0, behavior: 'instant' }); };
  const feedback = message => { $('business-feedback').textContent = message; $('business-feedback').hidden = !message; };
  const location = () => context().workbook ? `Google Sheet “${context().workbook.name}”` : 'this device';

  function updateDisabled() {
    const blocked = busy || externallyBusy() || readOnly() || !!fatal;
    for (const formId of ['catalog-form', 'cost-form', 'stock-form']) for (const control of $(formId).querySelectorAll('input,select,button')) control.disabled = blocked;
    for (const id of ['catalog-add', 'cost-add', 'add-job-cost', 'confirm-job', 'reverse-job', 'business-import-device', 'legacy-items-import']) $(id).disabled = blocked;
    for (const container of ['catalog-list', 'cost-list', 'pnl-jobs']) for (const button of $(container).querySelectorAll('button')) button.disabled = blocked;
    $('business-confirm-save').disabled = busy || externallyBusy() || readOnly() || (!!fatal && scope !== 'local');
    $('business-confirm-save').textContent = busy ? 'Saving…' : 'Confirm';
    $('business-confirm-cancel').disabled = busy;
    $('business-export').disabled = busy || !!fatal;
    $('pnl-export').disabled = busy || !!fatal;
    $('business-import-backup').disabled = busy || readOnly() || (!!fatal && scope !== 'local');
    $('catalog-track').disabled ||= $('catalog-kind').value !== 'product';
    $('catalog-cost').disabled ||= $('catalog-cost-field').hidden;
    $('catalog-reorder').disabled ||= $('catalog-reorder-field').hidden;
    $('stock-cost').disabled ||= $('stock-kind').value !== 'receive';
    const lines = options.getDraft().invoice.items;
    for (const tag of $('catalog-tags').children) {
      const quantity = lines.filter(line => line.catalogId === tag.dataset.item).reduce((sum, line) => sum + (Number(line.quantity) || 0), 0);
      const count = tag.querySelector('.iv-tag-count'); count.hidden = !quantity; count.textContent = `×${quantity}`;
      tag.disabled = busy || externallyBusy() || quantity >= 999;
    }
  }
  function mode() {
    const message = busy || externallyBusy() ? context().workbook || readOnly() ? 'Working with Google Sheet records… Keep this page open.' : busy ? 'Working with device records…' : 'Working… Keep this page open.'
      : fatal ? `Business records unavailable: ${fatal}` : readOnly()
      ? 'Cached Google Sheet records · reconnect before making changes. Reports may be out of date.'
      : context().workbook ? `Business records saved to “${context().workbook.name}”.${cacheFailed ? ' This browser could not keep an offline copy.' : ' A readable copy is cached on this device.'}`
      : 'Device-only business records · saved in this browser. Connect a Sheet to import them, and export regular backups.';
    document.querySelectorAll('[data-business-mode]').forEach(el => { el.textContent = message; });
    $('business-record-warning').hidden = !fatal && !cacheFailed;
    $('business-record-warning').textContent = fatal ? `Business records unavailable: ${fatal}` : cacheFailed ? 'Your Sheet records are available, but this browser could not keep an offline copy.' : '';
    $('business-backup-help').textContent = context().workbook
      ? 'Export a backup of this Sheet’s business records. Import is available for an empty business book.'
      : readOnly() ? 'This is a cached copy of your Sheet’s business records. Reconnect for a current backup.'
      : 'Device records are stored only in this browser. Export regular backups. Import is available for an empty business book.';
    $('pnl-content').hidden = !!fatal;
    let local = [];
    try { local = loadBusinessBook('local'); } catch { /* The local book is separately recoverable from a backup. */ }
    $('business-import-hint').hidden = !context().workbook || !!records.length || !local.length || !!fatal;
    const legacy = context().workbook && !fatal ? legacyCatalogEntries(records, context().workbook.savedItems).length : 0;
    $('legacy-items-hint').hidden = !legacy;
    $('legacy-items-text').textContent = `${legacy} saved item${legacy === 1 ? '' : 's'} from your Sheet’s older Saved items tab ${legacy === 1 ? 'is' : 'are'} not here yet.`;
    $('business-catalog-empty').textContent = legacy ? `Your Sheet has ${legacy} saved item${legacy === 1 ? '' : 's'} from an older version. Choose Manage to add ${legacy === 1 ? 'it' : 'them'} here.`
      : 'Save the services and products you use often, then tap to add them here. Lines you type below are treated as services.';
    updateDisabled();
  }
  function refresh(force = false) {
    const c = context(), nextScope = scopeFor(c), nextSource = c.workbook?.businessRecords;
    if (force || nextScope !== scope || nextSource !== source) {
      if (nextScope !== scope) { $('catalog-form').hidden = true; $('cost-form').hidden = true; pendingStock = null; jobDraftId = null; }
      scope = nextScope; source = nextSource; fatal = c.workbook?.businessWarning || ''; cacheFailed = false;
      try {
        records = c.workbook ? c.workbook.businessRecords : loadBusinessBook(scope);
        if (!fatal && c.workbook) { try { saveBusinessBook(scope, records); } catch { cacheFailed = true; } }
      } catch (error) { records = []; fatal = error.message; }
      render();
    }
    mode(); updateInvoice(); renderReport();
  }
  async function run(action, { allowRecovery = false } = {}) {
    if (busy || externallyBusy()) return;
    if (readOnly() || (fatal && !allowRecovery)) { showError(new Error(fatal || 'Reconnect your Google Sheet before making changes.')); return; }
    busy = true; $('business-error').hidden = true; feedback(''); options.setBusy(true); updateDisabled();
    try { await action(); }
    catch (error) { if (error.name === 'SheetsError') options.onCloudError(error); if (error.name !== 'SheetsError' || $('stock-dialog').open) showError(error); }
    finally { busy = false; options.setBusy(false); refresh(); updateDisabled(); }
  }
  async function commit(entry, invoiceRecord = null) {
    const c = context(), initialScope = scope;
    if (c.workbook && c.sheets) {
      const result = await c.sheets.saveBusiness(c.workbook.id, entry, invoiceRecord);
      if (context().sheets !== c.sheets || context().workbook?.id !== c.workbook.id) throw new Error('The Google connection changed. Refresh records to check whether the save completed.');
      options.onWorkbook(result.workbook); refresh(true); return result;
    }
    const save = () => {
      if (initialScope !== 'local' || scopeFor(context()) !== initialScope || context().epoch !== c.epoch) throw new Error('The business book changed. Review the active book before saving.');
      records = commitDeviceEntry(initialScope, entry); source = null;
    };
    if (navigator.locks) await navigator.locks.request(`sheetinvoice-business:${scope}`, save);
    else save();
    render(); return { local: true };
  }
  async function refreshFromSheet() {
    const c = context();
    if (c.sheets && c.workbook) {
      const next = await c.sheets.load(c.workbook.id);
      if (context().sheets !== c.sheets || context().workbook?.id !== c.workbook.id) throw new Error('The Google connection changed. Refresh again.');
      options.onWorkbook(next);
    }
    refresh(true);
  }
  function buttons(actions) {
    const container = node('div', undefined, 'business-row-actions');
    for (const [label, action] of actions) { const button = node('button', label, 'iv-text-button'); button.type = 'button'; button.addEventListener('click', action); container.append(button); }
    return container;
  }
  function row(title, detail, amount, actions = []) {
    const li = node('li', undefined, 'business-record');
    const main = node('div', undefined, 'business-record-main'); main.append(node('strong', title), node('p', detail, 'field-help')); li.append(main);
    if (amount !== null) li.append(node('span', amount, 'business-record-value'));
    if (actions.length) li.append(buttons(actions));
    return li;
  }
  const loadMore = (list, controls, renderRow) => createLoadMore({ list: $(list), controls: $(controls), renderRow, onMore: updateDisabled });
  let stockBalances = new Map();
  const showCatalog = loadMore('catalog-list', 'catalog-more-rows', catalogRow), showCosts = loadMore('cost-list', 'cost-more', costRow), showJobs = loadMore('pnl-jobs', 'pnl-jobs-more', jobRow);
  function catalogRow(entry) {
    const d = entry.data, balance = stockBalances.get(entry.id) || { quantity: 0, costCents: 0 };
    const stock = d.trackStock ? `${balance.quantity} ${d.unit} on hand · ${formatMoney(balance.costCents)} stock value${balance.quantity <= d.reorderLevel ? ' · Low stock' : ''}` : d.kind === 'service' ? 'Service · no inventory' : 'Product · stock tracking off';
    const detail = [d.sku, stock, !d.active ? 'Archived' : ''].filter(Boolean).join(' · ');
    const actions = d.active ? [['Edit', () => openCatalog(entry)], ...(d.trackStock ? [['Receive / use stock', () => openStock(entry)]] : []), ['Archive', () => run(async () => { await commit(businessEntry('catalog', { ...d, active: false }, entry)); feedback(`Item archived on ${location()}.`); })]]
      : [['Restore item', () => run(async () => { await commit(businessEntry('catalog', { ...d, active: true }, entry)); feedback(`Item restored on ${location()}.`); })]];
    return row(d.name, detail, d.priceCents === null ? 'Price on invoice' : formatMoney(d.priceCents), actions);
  }
  function renderCatalog() {
    const balances = stockBalances = inventoryBalances(records), showArchived = $('catalog-show-archived').checked;
    const items = records.filter(r => r.type === 'catalog' && (r.data.active || showArchived)).sort((a,b) => a.data.name.localeCompare(b.data.name));
    showCatalog(items, `${scope},${showArchived}`); $('catalog-empty').hidden = !!items.length;
    const selection = $('stock-item').value;
    $('stock-item').replaceChildren(option('', 'Choose a product'));
    for (const entry of activeItems().filter(r => r.data.trackStock)) $('stock-item').append(option(entry.id, `${entry.data.name} · ${balances.get(entry.id)?.quantity || 0} on hand`));
    $('stock-item').value = selection;
    renderStockHistory();
    $('catalog-tags').replaceChildren();
    for (const entry of activeItems().sort((a,b) => a.data.name.localeCompare(b.data.name))) {
      const d = entry.data, tag = node('button', undefined, 'iv-item-tag'); tag.type = 'button'; tag.dataset.item = entry.id;
      tag.dataset.search = `${d.name} ${d.sku}`.toLowerCase();
      tag.append(node('span', d.name), node('span', [d.priceCents === null ? '' : formatMoney(d.priceCents), d.trackStock ? `${balances.get(entry.id)?.quantity || 0} in stock` : ''].filter(Boolean).join(' · '), 'iv-tag-price'), node('span', '', 'iv-tag-count'));
      tag.addEventListener('click', () => { const item = currentItem(entry.id); if (item?.data.active) options.addItem(item); });
      $('catalog-tags').append(tag);
    }
    $('business-catalog-empty').hidden = !!activeItems().length;
    $('catalog-filter').hidden = activeItems().length <= 8;
    filterTags();
  }
  function filterTags() {
    const query = $('catalog-filter').hidden ? '' : $('catalog-filter').value.trim().toLowerCase();
    for (const tag of $('catalog-tags').children) tag.hidden = !!query && !tag.dataset.search.includes(query);
  }
  function renderStockHistory() {
    const itemId = $('stock-item').value, item = currentItem(itemId), movements = [];
    for (const entry of records) {
      if (entry.type === 'stock' && entry.data.itemId === itemId) movements.push({ date: entry.data.date, quantity: entry.data.quantity, detail: entry.data.reason });
      if (entry.type === 'sale' && entry.data.active) for (const line of entry.data.lines) if (line.tracked && line.catalogId === itemId) movements.push({ date: entry.data.date, quantity: -line.quantity, detail: `Confirmed invoice ${entry.data.number}` });
    }
    const balance = inventoryBalances(records).get(itemId) || { quantity: 0, costCents: 0 };
    $('stock-on-hand').textContent = item ? `${balance.quantity} ${item.data.unit} on hand · ${formatMoney(balance.costCents)} stock value` : '';
    $('stock-history').replaceChildren();
    for (const movement of movements.sort((a,b) => b.date.localeCompare(a.date)).slice(0,100)) $('stock-history').append(row(movement.detail, movement.date, `${movement.quantity > 0 ? '+' : ''}${movement.quantity}`));
    if (!movements.length) $('stock-history').append(node('li', 'No stock movements yet.', 'field-help'));
  }
  function openStock(entry) {
    if (pendingStock && $('stock-item').value !== entry.id) pendingStock = null;
    $('stock-item').value = entry.id; $('stock-dialog-title').textContent = entry.data.name; $('stock-error').hidden = true;
    renderStockHistory(); $('stock-dialog').showModal(); updateDisabled(); $('stock-quantity').focus();
  }
  function catalogFields() {
    const product = $('catalog-kind').value === 'product', tracked = product && $('catalog-track').checked;
    if (!product) $('catalog-track').checked = false;
    $('catalog-cost-field').hidden = !product || tracked;
    $('catalog-reorder-field').hidden = !tracked;
    $('catalog-stock-help').textContent = !product ? 'Services do not consume stock. Record optional labour or materials under Costs.' : tracked ? 'After saving, choose Receive / use stock on this product to record opening stock and its purchase cost. Stock cost uses a moving weighted average and is frozen when a job is confirmed.' : 'This product has no stock balance. Enter its internal unit cost, or add a direct job cost later.';
    updateDisabled();
  }
  function openCatalog(entry = null) {
    catalogId = entry?.id || crypto.randomUUID();
    $('catalog-form').reset(); $('catalog-form').hidden = false;
    $('catalog-form-heading').textContent = entry ? 'Edit' : 'New service or product';
    const d = entry?.data || { name: '', kind: 'service', sku: '', unit: 'job', priceCents: null, unitCostCents: null, trackStock: false, reorderLevel: 0 };
    for (const [id, value] of Object.entries({ 'catalog-name': d.name, 'catalog-kind': d.kind, 'catalog-sku': d.sku, 'catalog-unit': d.unit, 'catalog-price': moneyInput(d.priceCents), 'catalog-cost': moneyInput(d.unitCostCents), 'catalog-reorder': d.reorderLevel })) $(id).value = value;
    $('catalog-more').open = !!entry && (d.kind !== 'service' || !!d.sku || d.unit !== 'job');
    $('catalog-track').checked = d.trackStock; catalogFields(); $('catalog-name').focus();
  }
  function renderJobOptions() {
    const value = $('cost-job').value, existing = records.find(r => r.id === costId && r.type === 'expense');
    const jobs = new Map(records.filter(r => r.type === 'sale').map(r => [r.id, `${r.data.number} · ${r.data.customer}${r.data.active ? '' : ' (reversed)'}`]));
    const draft = options.getDraft();
    if (draft.invoice.customer.name.trim() && !jobs.has(draft.id)) jobs.set(draft.id, `${draft.invoice.number} · ${draft.invoice.customer.name} (current draft)`);
    if (existing?.data.invoiceId && !jobs.has(existing.data.invoiceId)) jobs.set(existing.data.invoiceId, existing.data.jobLabel || 'Linked job');
    $('cost-job').replaceChildren(option('', 'Unassigned job cost'));
    for (const [id, label] of jobs) $('cost-job').append(option(id, label));
    $('cost-job').value = value;
  }
  function openCost(entry = null, job = null) {
    costId = entry?.id || crypto.randomUUID(); costOriginal = entry; $('cost-form').reset(); $('cost-form').hidden = false;
    $('cost-form-heading').textContent = entry ? 'Edit cost' : 'New cost';
    const d = entry?.data || { description: '', date: singaporeDate(), amountCents: null, group: job ? 'job' : 'operating', category: job ? 'Labour' : 'Other', supplier: '', invoiceId: job?.id || null };
    for (const [id, value] of Object.entries({ 'cost-description': d.description, 'cost-date': d.date, 'cost-amount': moneyInput(d.amountCents), 'cost-group': d.group, 'cost-category': d.category, 'cost-supplier': d.supplier })) $(id).value = value;
    renderJobOptions(); $('cost-job').value = d.invoiceId || ''; $('cost-job-field').hidden = d.group !== 'job';
    options.showView('costs'); $('cost-description').focus(); updateDisabled();
  }
  function closeCost() {
    $('cost-form').reset(); $('cost-form').hidden = true; costId = null; costOriginal = null;
  }
  function costRow(entry) {
    const d = entry.data;
    const linkedJob = records.find(r => r.id === d.invoiceId && r.type === 'sale');
    const jobLabel = linkedJob ? `${linkedJob.data.number} · ${linkedJob.data.customer}${linkedJob.data.active ? '' : ' · Reversed job'}` : d.jobLabel;
    const actions = d.active ? [['Edit', () => openCost(entry)], ['Remove', () => run(async () => { await commit(businessEntry('expense', { ...d, active: false }, entry)); if (costId === entry.id) closeCost(); feedback(`Cost removed from P&L. Its revision remains in ${location()}. Use Show removed to restore it.`); })]]
      : [['Restore cost', () => run(async () => { await commit(businessEntry('expense', { ...d, active: true }, entry)); feedback(`Cost restored on ${location()}.`); })]];
    return row(d.description, [d.date, d.category, d.group === 'job' ? 'Job cost' : 'Operating expense', jobLabel, d.supplier, d.active ? '' : 'Removed'].filter(Boolean).join(' · '), formatMoney(d.amountCents), actions);
  }
  function renderCosts() {
    const showRemoved = $('cost-show-removed').checked;
    const costs = records.filter(r => r.type === 'expense' && (r.data.active || showRemoved)).sort((a,b) => b.data.date.localeCompare(a.data.date));
    showCosts(costs, `${scope},${showRemoved}`); $('costs-empty').hidden = !!costs.length;
    // Opening the form fills the job list, so a closed form needs no options.
    if (!$('cost-form').hidden) renderJobOptions();
  }
  function jobRow(entry) {
    const status = options.getPaymentStatus(entry.id), snapshot = entry.data.draft?.status;
    const payment = status ? `${status === 'paid' ? 'Paid' : 'Unpaid'} invoice` : snapshot ? `${snapshot === 'paid' ? 'Paid' : 'Unpaid'} at confirmation` : 'Payment status unavailable';
    return row(entry.data.number, `${entry.data.date} · ${entry.data.customer} · ${entry.data.active ? payment : 'Reversed · excluded from revenue'}`, formatMoney(entry.data.revenueCents), [['Open job', () => options.openJob(entry)], ['Add job cost', () => openCost(null, entry)]]);
  }
  function renderReport() {
    try {
      report = monthlyProfit(records, $('pnl-month').value);
      for (const [id, value] of Object.entries({ 'pnl-revenue': report.revenue, 'pnl-direct': report.directCosts, 'pnl-gross': report.grossProfit, 'pnl-profit': report.operatingProfit, 'pnl-sales-total': report.revenue, 'pnl-item-costs': report.itemCosts, 'pnl-stock-costs': report.stockUsageCosts, 'pnl-job-costs': report.jobCosts, 'pnl-gross-total': report.grossProfit, 'pnl-operating': report.operatingExpenses, 'pnl-profit-total': report.operatingProfit })) $(id).textContent = formatMoney(value);
      $('pnl-profit').dataset.negative = String(report.operatingProfit < 0);
      $('pnl-period').textContent = new Intl.DateTimeFormat('en-SG', { month: 'long', year: 'numeric' }).format(new Date(`${report.month}-15T12:00:00`));
      $('pnl-warning').hidden = !report.missingCostLines && !readOnly();
      $('pnl-warning').textContent = [readOnly() ? 'This is a cached report. Reconnect for current Sheet records.' : '', report.missingCostLines ? `${report.missingCostLines} product line(s) had no unit cost at confirmation. Check that their cost is covered under Costs. Profit reflects recorded amounts only.` : ''].filter(Boolean).join(' ');
      const jobs = records.filter(r => r.type === 'sale' && r.data.date.startsWith(report.month) && (r.data.active || $('pnl-show-reversed').checked));
      showJobs(jobs.sort((a,b) => b.data.date.localeCompare(a.data.date)), `${scope},${report.month},${$('pnl-show-reversed').checked}`); $('pnl-no-jobs').hidden = !!jobs.length;
      $('pnl-categories').replaceChildren();
      for (const [category, amount] of report.categories) $('pnl-categories').append(row(category, 'Costs incurred in this month', formatMoney(amount)));
      if (report.itemCosts) $('pnl-categories').append(row('Product costs on confirmed sales', 'Frozen unit-cost snapshots', formatMoney(report.itemCosts)));
      if (report.stockUsageCosts) $('pnl-categories').append(row('Stock used / written off', 'Recorded stock movements', formatMoney(report.stockUsageCosts)));
    } catch (error) { report = null; $('pnl-warning').textContent = error.message; $('pnl-warning').hidden = false; }
    // Report rows are rebuilt on refresh and month changes; keep their new buttons locked too.
    updateDisabled();
  }
  function render() { renderCatalog(); renderCosts(); renderReport(); mode(); updateInvoice(); }
  function updateInvoice() {
    const draft = options.getDraft(), sale = currentSale();
    $('confirm-job').textContent = sale?.data.active ? 'Review updated confirmation' : 'Confirm sale / job';
    $('reverse-job').hidden = !sale?.data.active;
    $('job-summary-status').textContent = sale?.data.active ? 'Confirmed' : '';
    if (jobDraftId !== draft.id || !$('job-date').value) $('job-date').value = sale?.data.date || draft.invoice.date || singaporeDate();
    else if (!sale && lastInvoiceDate !== draft.invoice.date && $('job-date').value === lastInvoiceDate) $('job-date').value = draft.invoice.date;
    jobDraftId = draft.id; lastInvoiceDate = draft.invoice.date;
    const changed = sale?.data.active && (invoiceDiscount(draft.invoice) !== (sale.data.discountCents ?? 0) || $('job-date').value !== sale.data.date || draft.invoice.number.trim() !== sale.data.number || draft.invoice.customer.name.trim() !== sale.data.customer || draft.invoice.items.length !== sale.data.lines.length || draft.invoice.items.some((line, i) => {
      const saved = sale.data.lines[i]; return !saved || (line.catalogId || null) !== saved.catalogId || line.description.trim() !== saved.description || Number(line.quantity) !== saved.quantity || priceInCents(line.price) !== saved.priceCents || lineDiscount(line) !== (saved.discountCents ?? 0);
    }));
    $('job-status').textContent = sale?.data.active
      ? `${changed ? 'Changes not yet confirmed. ' : ''}P&L and stock use the confirmation for ${sale.data.date} in ${scope === 'local' ? 'this device’s records' : 'your Sheet'}.${changed ? ' Review updated confirmation to apply your changes.' : ' Revenue is counted once; payment status is separate.'}`
      : 'Drafts and previews do not affect stock or P&L. Confirm only when the sale or job is earned and goods are issued.';
    updateDisabled();
  }
  function present(title, description, lines, action, warning = '') {
    const reviewedScope = scope, reviewedEpoch = context().epoch;
    pending = () => { if (scope !== reviewedScope || context().epoch !== reviewedEpoch) throw new Error('The business book changed. Close this dialog and review again.'); return action(); };
    $('business-confirm-title').textContent = title; $('business-confirm-description').textContent = description;
    $('business-confirm-lines').replaceChildren(...lines.map(value => node('li', value)));
    $('business-confirm-warning').textContent = warning; $('business-confirm-warning').hidden = !warning;
    $('business-confirm-dialog').showModal(); updateDisabled();
  }
  function reviewCurrent() { return run(async () => {
    await refreshFromSheet();
    const payload = options.readInvoice(); if (!payload) return;
    const entry = saleEntry(records, { id: payload.id, invoice: payload.invoice, date: $('job-date').value });
    const previous = records.find(r => r.id === payload.id && r.type === 'sale' && r.data.active);
    const changes = new Map();
    for (const [lines, key] of [[previous?.data.lines || [], 'before'], [entry.data.lines, 'after']]) for (const line of lines) if (line.tracked) {
      if (!changes.has(line.catalogId)) changes.set(line.catalogId, { name: line.description, before: 0, after: 0 });
      changes.get(line.catalogId)[key] += line.quantity;
    }
    const stockLines = [...changes.values()].map(change => {
      const delta = change.after - change.before;
      return `${change.name}: ${change.after} on this job · ${delta > 0 ? `${delta} ${previous ? 'more ' : ''}issued from stock` : delta < 0 ? `${-delta} returned to stock` : 'stock unchanged'}`;
    });
    const returning = [...changes.values()].some(change => change.after < change.before);
    const productCosts = entry.data.lines.reduce((sum, line) => sum + (line.costCents || 0), 0);
    const missing = entry.data.lines.some(line => line.kind === 'product' && line.costCents === null);
    present(previous ? 'Update this confirmed job?' : 'Confirm sale or job?', `${entry.data.number} · ${entry.data.customer} · ${entry.data.date}`, [`Revenue: ${formatMoney(entry.data.revenueCents)}`, `Recorded product costs: ${formatMoney(productCosts)}${missing ? ' · some unit costs missing' : ''}`, ...stockLines, 'Services do not consume stock. Internal costs stay off the customer invoice.'], async () => {
      if (options.getDraft().version !== payload.version) throw new Error('The invoice changed after review. Close this dialog and review the latest details.');
      const result = await commit(entry, context().workbook ? { id: payload.id, revision: payload.revision, baseRevision: payload.baseRevision, customerId: payload.customerId, invoice: payload.invoice } : null);
      options.onConfirmed(result, payload);
      feedback(`Job confirmed on ${location()}. Revenue and recorded product costs are included in P&L for ${entry.data.date.slice(0,7)}.`);
    }, previous ? `This updates the existing confirmation; revenue is counted once.${returning ? ' Confirm returned quantities only when the goods are actually back on hand.' : ' Stock quantities will be adjusted to match.'}` : 'This adds revenue to P&L and issues tracked products. Saving or downloading alone does not confirm a job.');
  }); }
  function reverseCurrent() {
    const entry = currentSale(); if (!entry?.data.active) return;
    present('Reverse this confirmation?', `${entry.data.number} · ${entry.data.customer}`, ['Remove this job’s revenue and product costs from P&L.', 'Restore every tracked product quantity to stock.', 'Keep the invoice and any separately incurred job costs.'], async () => {
      await commit(businessEntry('sale', { ...entry.data, active: false }, entry)); feedback(`Confirmation reversed on ${location()}. Review any incurred job costs separately.`);
    }, 'Restore stock only if the goods are actually back on hand. Invoice deletion does not reverse confirmation automatically.');
  }
  function download(name, value, type) {
    const url = URL.createObjectURL(new Blob([value], { type })); const link = node('a'); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  $('catalog-add').addEventListener('click', () => openCatalog());
  // Unit lives under More options; open it so the browser can point at a missing value.
  $('catalog-form').addEventListener('invalid', event => { if ($('catalog-more').contains(event.target)) $('catalog-more').open = true; }, true);
  $('catalog-cancel').addEventListener('click', () => { $('catalog-form').hidden = true; });
  $('catalog-kind').addEventListener('change', () => { $('catalog-unit').value = $('catalog-kind').value === 'service' ? 'job' : 'unit'; catalogFields(); });
  $('catalog-track').addEventListener('change', catalogFields);
  $('catalog-show-archived').addEventListener('change', () => { renderCatalog(); updateDisabled(); });
  $('catalog-form').addEventListener('submit', event => { event.preventDefault(); run(async () => {
    const existing = currentItem(catalogId), kind = $('catalog-kind').value, trackStock = kind === 'product' && $('catalog-track').checked;
    const entry = businessEntry('catalog', { name: $('catalog-name').value.trim(), kind, sku: $('catalog-sku').value.trim(), unit: $('catalog-unit').value.trim(),
      priceCents: $('catalog-price').value ? priceInCents($('catalog-price').value) : null, unitCostCents: kind === 'product' && !trackStock && $('catalog-cost').value ? priceInCents($('catalog-cost').value) : null,
      trackStock, reorderLevel: trackStock ? Number($('catalog-reorder').value) : 0, active: true }, existing, catalogId);
    await commit(entry); $('catalog-form').hidden = true; feedback(`Item saved to ${location()}.`);
  }); });
  $('catalog-filter').addEventListener('input', filterTags);
  $('catalog-manage').addEventListener('click', () => options.showView('catalog'));
  $('legacy-items-import').addEventListener('click', () => run(async () => {
    const entries = legacyCatalogEntries(records, context().workbook?.savedItems);
    if (!entries.length) return;
    await commit(entries); feedback(`${entries.length} saved item${entries.length === 1 ? '' : 's'} added as services to ${location()}. Edit any that are products.`);
  }));
  $('stock-kind').addEventListener('change', () => { const receiving = $('stock-kind').value === 'receive'; $('stock-cost-field').hidden = !receiving; $('stock-cost').required = receiving; updateDisabled(); });
  $('stock-close').addEventListener('click', () => { if (!busy) $('stock-dialog').close(); });
  $('stock-dialog').addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  $('stock-form').addEventListener('submit', event => { event.preventDefault(); run(async () => {
    const quantity = Number($('stock-quantity').value) * ($('stock-kind').value === 'use' ? -1 : 1);
    const input = { itemId: $('stock-item').value, date: $('stock-date').value, quantity, unitCostCents: quantity > 0 ? priceInCents($('stock-cost').value) : null, reason: $('stock-reason').value };
    const signature = JSON.stringify(input);
    if (pendingStock && pendingStock.signature !== signature) throw new Error('Retry the unchanged stock movement first, or refresh records to check whether it was saved.');
    if (!pendingStock) pendingStock = { signature, entry: stockEntry(records, input) };
    await commit(pendingStock.entry); pendingStock = null;
    $('stock-quantity').value = ''; $('stock-reason').value = ''; $('stock-dialog').close(); feedback(`Stock movement saved to ${location()}.`);
  }); });
  $('cost-add').addEventListener('click', () => openCost());
  $('cost-cancel').addEventListener('click', closeCost);
  $('cost-group').addEventListener('change', () => { $('cost-job-field').hidden = $('cost-group').value !== 'job'; });
  $('cost-show-removed').addEventListener('change', () => { renderCosts(); updateDisabled(); });
  $('cost-form').addEventListener('submit', event => { event.preventDefault(); run(async () => {
    const group = $('cost-group').value, job = group === 'job' ? $('cost-job').value : '';
    if ($('cost-date').value > singaporeDate()) throw new Error('Use the date the cost was incurred, on or before today.');
    const entry = expenseEntry(records, { date: $('cost-date').value, description: $('cost-description').value.trim(), amountCents: priceInCents($('cost-amount').value),
      group, category: $('cost-category').value, supplier: $('cost-supplier').value.trim(), invoiceId: job || null, jobLabel: job ? $('cost-job').selectedOptions[0].textContent : '' }, costOriginal, costId);
    await commit(entry); closeCost(); feedback(`Cost saved to ${location()}, dated ${entry.data.date}.`);
  }); });
  $('pnl-month').value = singaporeDate().slice(0,7); $('stock-date').value = singaporeDate(); $('stock-date').max = singaporeDate(); $('cost-date').max = singaporeDate(); $('job-date').max = singaporeDate();
  $('pnl-month').addEventListener('change', renderReport);
  $('pnl-show-reversed').addEventListener('change', renderReport);
  $('confirm-job').addEventListener('click', reviewCurrent);
  $('job-date').addEventListener('change', updateInvoice);
  $('reverse-job').addEventListener('click', reverseCurrent);
  $('add-job-cost').addEventListener('click', () => openCost(null, options.getDraft()));
  $('business-confirm-cancel').addEventListener('click', () => { $('business-confirm-dialog').close(); pending = null; });
  $('business-confirm-dialog').addEventListener('cancel', event => { if (busy) event.preventDefault(); else pending = null; });
  $('business-confirm-save').addEventListener('click', () => run(async () => { if (pending) { await pending(); pending = null; $('business-confirm-dialog').close(); render(); } }, { allowRecovery: true }));
  $('business-export').addEventListener('click', () => { download(`sheetinvoice-business-${singaporeDate()}.json`, JSON.stringify({ version: 1, records }, null, 2), 'application/json'); feedback('Business backup download started. Keep it in a safe place.'); });
  $('pnl-export').addEventListener('click', () => {
    if (!report) return;
    const lines = [['Month', report.month], ['Basis', 'Accrual - confirmed jobs; costs incurred; SGD; before tax and financing'], ['Revenue SGD', report.revenue/100], ['Product costs SGD', report.itemCosts/100], ['Stock used / written off SGD', report.stockUsageCosts/100], ['Other job costs SGD', report.jobCosts/100], ['Gross profit SGD', report.grossProfit/100], ['Operating expenses SGD', report.operatingExpenses/100], ['Operating profit / loss SGD', report.operatingProfit/100], ['Product lines missing cost', report.missingCostLines]];
    download(`pnl-${report.month}.csv`, lines.map(line => line.map(value => `"${String(value).replaceAll('"','""')}"`).join(',')).join('\r\n'), 'text/csv');
  });
  function reviewImport(imported) {
    validateBusinessBook(imported);
    if (records.length) throw new Error('Import is available for an empty business book. Export your current records before merging them manually.');
    present('Import business records?', `${imported.length} records will be added to ${location()}.`, ['Services, products, stock movements, confirmed jobs and costs will be imported.', 'Existing Google invoice history is kept separately. Imported confirmations contribute to P&L.'], async () => {
      const c = context();
      if (c.workbook && c.sheets) { const next = await c.sheets.importBusiness(c.workbook.id, imported); if (context().sheets !== c.sheets) throw new Error('The connection changed. Refresh to check the import.'); options.onWorkbook(next); }
      else { if (scope !== 'local') throw new Error('Reconnect before importing.'); saveBusinessBook(scope, imported); records = imported; fatal = ''; }
      feedback(`Imported ${imported.length} business records to ${location()}.`); refresh(true);
    });
  }
  $('business-import-device').addEventListener('click', () => { try { reviewImport(loadBusinessBook('local')); } catch (error) { showError(error); } });
  $('business-import-backup').addEventListener('click', () => $('business-backup-file').click());
  $('business-backup-file').addEventListener('change', async () => {
    const file = $('business-backup-file').files[0]; if (!file) return;
    try { if (file.size > 4_000_000) throw new Error('Choose a business backup smaller than 4 MB.'); const data = JSON.parse(await file.text()); if (data.version !== 1) throw new Error('Unsupported business backup.'); reviewImport(data.records); } catch (error) { showError(error); }
    finally { $('business-backup-file').value = ''; }
  });
  window.addEventListener('storage', event => { if (event.key?.startsWith('sheetinvoice-business-v1:')) refresh(true); });
  function reset() {
    for (const id of ['catalog-form', 'cost-form']) { $(id).reset(); $(id).hidden = true; }
    $('stock-form').reset(); $('stock-date').value = singaporeDate(); $('stock-cost-field').hidden = false; $('stock-cost').required = true;
    $('business-confirm-dialog').close(); $('stock-dialog').close(); pending = null; pendingStock = null; catalogId = null; costId = null; costOriginal = null; jobDraftId = null;
    scope = ''; source = null; refresh(true);
  }
  refresh(true);
  function saveLine(line, onSaved) {
    return run(async () => {
      const name = line.description.trim().slice(0, 120), price = line.price.trim() ? priceInCents(line.price) : null;
      const existing = activeItems().find(r => r.data.name.trim().toLowerCase() === name.toLowerCase());
      const entry = existing || businessEntry('catalog', { name, kind: 'service', sku: '', unit: 'job', priceCents: price, unitCostCents: null, trackStock: false, reorderLevel: 0, active: true });
      if (!existing) await commit(entry);
      onSaved(entry);
      feedback(existing ? `${existing.data.name} was already saved. This line now uses it.` : `${name} saved. Tap it under Services & products on your next invoice.`);
    });
  }
  return { refresh, reset, updateInvoice, saveLine, afterSheetRefresh: () => { pendingStock = null; }, records: () => records, item: currentItem };
}
