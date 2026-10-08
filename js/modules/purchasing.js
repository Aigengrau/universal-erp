/**
 * Purchasing — the reorder board.
 *
 * A worked example of turning data into a decision rather than a report. The
 * question a buyer actually has is "what do I order, from whom, and how much",
 * so the board answers that directly instead of presenting stock levels and
 * leaving the arithmetic to them.
 *
 * Suggested quantity is deliberately simple and deliberately explained:
 * cover = reorder point × 2, rounded up to the supplier's pack size. Real
 * replenishment needs lead times, demand variance and safety stock; the point
 * here is that the recommendation shows its working, because a buyer who
 * cannot see why will not trust it, and an automation nobody trusts is
 * shelfware.
 */

import * as db from '../db.js';
import { t, raw, esc } from '../lib/dom.js';
import { table, pill } from '../lib/table.js';
import { money, moneyByCurrency, num, sumByCurrency } from '../lib/fmt.js';

export async function render(root, { session }) {
  const products = await db.list('products', session);
  const suppliers = await db.listRaw('suppliers');
  const orders = await db.listRaw('orders');
  const bySupplier = new Map(suppliers.map((s) => [s.id, s]));

  // Committed demand: confirmed, unshipped order lines. Stock that is already
  // promised is not available, and treating it as available is how a
  // distributor oversells.
  const committed = new Map();
  for (const o of orders.filter((x) => x.status === 'confirmed')) {
    for (const l of o.lines) committed.set(l.product_id, (committed.get(l.product_id) ?? 0) + l.qty);
  }

  const rows = products
    .map((p) => {
      const promised = committed.get(p.id) ?? 0;
      const free = p.stock - promised;
      const target = p.reorder_at * 2;
      const suggest = free < p.reorder_at ? Math.max(0, Math.ceil((target - free) / 10) * 10) : 0;
      const supplier = p.supplier_id ? bySupplier.get(p.supplier_id) : null;

      return {
        ...p,
        promised, free, suggest,
        ...(supplier ? { supplier_full_name: supplier.full_name, supplier_currency: supplier.currency } : {}),
        ...(Object.prototype.hasOwnProperty.call(p, 'cost') ? { order_value: suggest * p.cost } : {}),
      };
    })
    .sort((a, b) => (b.suggest > 0) - (a.suggest > 0) || a.free - b.free);

  const toOrder = rows.filter((r) => r.suggest > 0);

  const spend = sumByCurrency(toOrder.filter((r) => 'order_value' in r), {
    amount: (r) => r.order_value,
    currency: (r) => r.supplier_currency ?? 'EUR',
  });

  const columns = [
    { key: 'sku', label: 'SKU', always: true, render: (p) => raw(`<span class="mono">${esc(p.sku)}</span>`) },
    { key: 'name', label: 'Product', always: true },
    { key: 'stock', label: 'On hand', always: true, align: 'right', render: (p) => num(p.stock) },
    {
      key: 'promised', label: 'Promised', always: true, align: 'right',
      hint: 'Quantity on confirmed, unshipped orders — not available to sell again',
      render: (p) => (p.promised ? num(p.promised) : raw('<span class="muted">—</span>')),
    },
    {
      key: 'free', label: 'Free', always: true, align: 'right',
      render: (p) => raw(p.free < p.reorder_at
        ? `<span style="color:var(--bad);font-weight:650">${num(p.free)}</span>`
        : num(p.free)),
    },
    { key: 'reorder_at', label: 'Reorder at', always: true, align: 'right', render: (p) => num(p.reorder_at) },
    {
      key: 'suggest', label: 'Order', always: true, align: 'right',
      render: (p) => raw(p.suggest
        ? `<strong>${num(p.suggest)}</strong>`
        : '<span class="muted">—</span>'),
    },
    { key: 'order_value', label: 'At cost', field: 'cost', align: 'right', render: (p) => money(p.order_value, p.supplier_currency ?? 'EUR') },
    { key: 'supplier_full_name', label: 'From', field: 'supplier_id' },
  ];

  root.innerHTML = t`
    <div class="page-head">
      <div>
        <h1>Purchasing</h1>
        <p class="sub">What to order, from whom, and roughly what it costs.
          ${num(toOrder.length)} of ${num(rows.length)} products are below their
          free-stock reorder point.</p>
      </div>
      ${raw(spend.size ? t`<div class="spacer"></div>
        <div class="kpi" style="margin:0">
          <p class="kpi__label">Suggested spend</p>
          <div class="kpi__value sm">${moneyByCurrency(spend)}</div>
          <p class="kpi__note">Per supplier currency</p>
        </div>` : '')}
    </div>

    <div class="card card--flush">
      <h2>Reorder board</h2>
      <p class="hint">“Free” is on-hand minus what is already promised to confirmed
        orders. Ranking on free stock rather than on-hand is the difference between
        a board that prevents overselling and one that causes it.</p>
      ${raw(table(rows, columns, { empty: 'Nothing to reorder.' }))}
    </div>

    <div class="card">
      <h2>How the suggestion is calculated</h2>
      <p class="hint">Target cover is twice the reorder point; the suggestion is the
        gap between that and free stock, rounded up to a pack of ten. That is
        intentionally crude — real replenishment needs lead time, demand variance
        and safety stock. What matters is that it shows its working: a buyer who
        cannot see why will not trust the number, and an automation nobody trusts
        does not get used.</p>
    </div>`;
}
