/**
 * Customers.
 *
 * The PII case. Email and phone are guarded by `field:contact`, so purchasing
 * and warehouse never receive them. Note what is NOT masked: the customer's
 * own `name`. The masking registry deliberately lists no bare `name` key,
 * because `name` is also a product's name and a supplier's — a generic entry
 * would blank half the application for everyone. See contract/masking.js.
 */

import * as db from '../db.js';
import { t, raw, esc } from '../lib/dom.js';
import { table, pill } from '../lib/table.js';
import { money, moneyByCurrency, num, sumByCurrency } from '../lib/fmt.js';

export async function render(root, { session }) {
  const customers = await db.list('customers', session);
  const orders = await db.listRaw('orders');

  const rows = customers.map((c) => {
    const theirs = orders.filter((o) => o.customer_id === c.id && o.status !== 'cancelled');
    const value = sumByCurrency(theirs, {
      amount: (o) => o.lines.reduce((s, l) => s + l.qty * l.unit_price, 0),
      currency: (o) => o.currency,
    });
    return { ...c, order_count: theirs.length, value: moneyByCurrency(value) };
  });

  const columns = [
    { key: 'code', label: 'Code', always: true, render: (c) => raw(`<span class="mono">${esc(c.code)}</span>`) },
    { key: 'name', label: 'Customer', always: true },
    { key: 'country', label: 'Country', always: true, render: (c) => raw(pill(c.country, 'info').value) },
    { key: 'email', label: 'Email', render: (c) => raw(`<span class="mono">${esc(c.email)}</span>`) },
    { key: 'phone', label: 'Phone', render: (c) => raw(`<span class="nowrap">${esc(c.phone)}</span>`) },
    {
      key: 'terms', label: 'Terms', always: true, align: 'right',
      render: (c) => (c.terms ? `${c.terms} days` : 'prepay'),
    },
    { key: 'order_count', label: 'Orders', always: true, align: 'right', render: (c) => num(c.order_count) },
    { key: 'value', label: 'Lifetime value', always: true, align: 'right' },
  ];

  root.innerHTML = t`
    <div class="page-head">
      <div>
        <h1>Customers</h1>
        <p class="sub">${num(customers.length)} trade accounts. Contact details are
          guarded by <span class="mono">field:contact</span>.</p>
      </div>
    </div>

    <div class="card card--flush">
      ${raw(table(rows, columns, { empty: 'No customers.' }))}
    </div>

    <div class="card">
      <h2>Why the customer name is not masked</h2>
      <p class="hint">The masking registry matches on field name at any depth,
        which is what makes it hard to forget. It therefore lists
        <span class="mono">supplier_name</span> but no bare
        <span class="mono">name</span> — <span class="mono">name</span> is also a
        product's and a supplier's, and one generic entry would blank half the
        application for every role without the supplier right. Too generic breaks
        unrelated screens; too specific leaks through an alias.</p>
    </div>`;
}
