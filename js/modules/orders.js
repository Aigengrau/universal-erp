/**
 * Sales orders.
 *
 * Shows the per-currency rule under load: this list contains EUR and USD
 * orders, and there is no single combined total anywhere on the screen,
 * because there is no such number. `sumByCurrency` returns a map precisely so
 * that producing one is awkward.
 */

import * as db from '../db.js';
import { t, raw, esc, toast, delegate } from '../lib/dom.js';
import { table, pill } from '../lib/table.js';
import { money, moneyByCurrency, num, date, sumByCurrency } from '../lib/fmt.js';

const STATUS_KIND = { draft: '', confirmed: 'ok', shipped: 'info', cancelled: 'bad' };

export async function render(root, { session }) {
  const orders = await db.list('orders', session);
  const customers = await db.listRaw('customers');
  const products = await db.listRaw('products');
  const custById = new Map(customers.map((c) => [c.id, c]));
  const prodById = new Map(products.map((p) => [p.id, p]));

  const enriched = orders.map((o) => {
    const value = o.lines.reduce((s, l) => s + l.qty * l.unit_price, 0);
    const row = {
      ...o,
      customer: custById.get(o.customer_id)?.name ?? '—',
      items: o.lines.length,
      value,
    };
    // Order margin is derived from line cost, which masking has already
    // removed from the lines for roles without it. Deriving it here would
    // route around that, so it is computed only when cost survived.
    if (o.lines.every((l) => Object.prototype.hasOwnProperty.call(l, 'cost'))) {
      row.margin = o.lines.reduce((s, l) => s + l.qty * (l.unit_price - l.cost), 0);
    }
    return row;
  });

  const byCurrency = sumByCurrency(enriched.filter((o) => o.status !== 'cancelled'), {
    amount: (o) => o.value, currency: (o) => o.currency,
  });

  const columns = [
    { key: 'no', label: 'Order', always: true, render: (o) => raw(`<span class="mono">${esc(o.no)}</span>`) },
    { key: 'date', label: 'Date', always: true, render: (o) => date(o.date) },
    { key: 'customer', label: 'Customer', always: true },
    { key: 'status', label: 'Status', always: true, render: (o) => raw(pill(o.status, STATUS_KIND[o.status] ?? '').value) },
    { key: 'items', label: 'Lines', always: true, align: 'right', render: (o) => num(o.items) },
    { key: 'value', label: 'Value', always: true, align: 'right', render: (o) => money(o.value, o.currency) },
    { key: 'margin', label: 'Margin', align: 'right', render: (o) => money(o.margin, o.currency) },
  ];

  const canCreate = session.can('order:create');

  root.innerHTML = t`
    <div class="page-head">
      <div>
        <h1>Sales orders</h1>
        <p class="sub">${num(orders.length)} orders in two currencies.</p>
      </div>
      <div class="spacer"></div>
      <div class="kpi" style="margin:0">
        <p class="kpi__label">Open value</p>
        <div class="kpi__value sm">${moneyByCurrency(byCurrency)}</div>
        <p class="kpi__note">Reported per currency — a combined figure would be meaningless</p>
      </div>
    </div>

    <div class="card card--flush">
      ${raw(table(enriched, columns, { empty: 'No orders.' }))}
    </div>

    <div class="card">
      <h2>Order detail</h2>
      <p class="hint">Pick an order to see its lines.</p>
      <select class="scan-input" id="order-pick">
        <option value="">—</option>
        ${raw(enriched.map((o) => `<option value="${esc(o.id)}">${esc(o.no)} · ${esc(o.customer)}</option>`).join(''))}
      </select>
      <div id="order-detail" style="margin-top:12px"></div>
    </div>

    ${raw(canCreate ? '' : t`<p class="muted">The <strong>${session.label}</strong> role
       cannot create orders — it does not hold <span class="mono">order:create</span>.</p>`)}`;

  delegate(root, '#order-pick', 'change', async (e, el) => {
    const order = enriched.find((o) => o.id === el.value);
    const host = root.querySelector('#order-detail');
    if (!order) { host.innerHTML = ''; return; }

    const lineColumns = [
      { key: 'sku', label: 'SKU', always: true, render: (l) => raw(`<span class="mono">${esc(prodById.get(l.product_id)?.sku ?? '?')}</span>`) },
      { key: 'name', label: 'Product', always: true, render: (l) => esc(prodById.get(l.product_id)?.name ?? '—') },
      { key: 'qty', label: 'Qty', always: true, align: 'right', render: (l) => num(l.qty) },
      { key: 'unit_price', label: 'Unit', always: true, align: 'right', render: (l) => money(l.unit_price, order.currency) },
      { key: 'cost', label: 'Unit cost', align: 'right', render: (l) => money(l.cost, order.currency) },
      { key: 'line_total', label: 'Total', always: true, align: 'right', render: (l) => money(l.qty * l.unit_price, order.currency) },
    ];
    host.innerHTML = table(order.lines, lineColumns);
  });
}
