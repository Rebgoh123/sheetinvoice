import { invoiceTotal } from './invoice.mjs';

// Paid month comes from when the invoice was marked paid. Invoices first saved as paid use their invoice date.
export const paidMonth = record => (record.paidOn || record.invoice.date).slice(0, 7);

export function paidTotals(records, customers = []) {
  const names = new Map(customers.map(customer => [customer.id, customer.name]));
  const months = new Map(), people = new Map();
  let total = 0, count = 0;
  const add = (groups, key, base, cents) => {
    const group = groups.get(key) || { ...base, total: 0, count: 0 };
    group.total += cents; group.count++;
    groups.set(key, group);
  };
  for (const record of records) {
    if (record.invoice.status !== 'paid') continue;
    const cents = invoiceTotal(record.invoice), month = paidMonth(record), id = record.customerId;
    total += cents; count++;
    add(months, month, { month }, cents);
    // Saved customers are grouped by ID, so renames and shared names stay correct.
    add(people, id, { id, name: names.get(id) || record.invoice.customer.name }, cents);
  }
  return { total, count,
    months: [...months.values()].sort((a, b) => b.month.localeCompare(a.month)),
    customers: [...people.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)) };
}
