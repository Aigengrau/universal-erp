/**
 * Catalogue.
 *
 * The clearest demonstration of masking in the application: the same table,
 * five roles, and the cost / margin / supplier columns simply are not there
 * for roles that lack those fields. The screen declares every column and the
 * data decides which ones can be drawn.
 *
 * Note the margin column: it is computed from `cost`, so it declares
 * `field: 'cost'`. A derived value must be guarded by the field it derives
 * from, or masking leaks through the arithmetic — hiding `cost` while
 * displaying `unit_price − cost` would publish the cost by subtraction.
 */

import * as db from '../db.js';
import { t, raw, esc } from '../lib/dom.js';
import { table, pill } from '../lib/table.js';
import { money, num, pct } from '../lib/fmt.js';

export async function render(root, { session }) {
  const products = await db.list('products', session);
  const suppliers = await db.listRaw('suppliers');
  const byId = new Map(suppliers.map((s) => [s.id, s]));

  const rows = products.map((p) => ({
    ...p,
    // Only attach the supplier name when the record still carries supplier_id
    // — i.e. when masking let it through. Reading it from the raw store would
    // route around the mask, which is the mistake this comment exists to warn
    // the next person off.
    ...(p.supplier_id ? { supplier_full_name: byId.get(p.supplier_id)?.full_name ?? '—' } : {}),
  }));

  const columns = [
    { key: 'sku', label: 'SKU', always: true, render: (p) => raw(`<span class="mono">${esc(p.sku)}</span>`) },
    { key: 'name', label: 'Product', always: true },
    { key: 'category', label: 'Category', always: true, render: (p) => raw(pill(p.category, 'info').value) },
    { key: 'unit_price', label: 'Sell', always: true, align: 'right', render: (p) => money(p.unit_price) },
    { key: 'cost', label: 'Cost', align: 'right', render: (p) => money(p.cost) },
    {
      key: 'margin', label: 'Margin', field: 'cost', align: 'right',
      render: (p) => {
        const m = p.unit_price - p.cost;
        return raw(`${esc(money(m))} <span class="muted">${esc(pct(m / p.unit_price))}</span>`);
      },
    },
    { key: 'supplier_full_name', label: 'Supplier', field: 'supplier_id' },
    {
      key: 'stock', label: 'On hand', always: true, align: 'right',
      render: (p) => raw(p.stock < p.reorder_at
        ? `<span style="color:var(--bad);font-weight:650">${num(p.stock)}</span>`
        : num(p.stock)),
    },
  ];

  const stockValue = session.can('field:cost')
    ? products.reduce((s, p) => s + p.stock * p.cost, 0)
    : null;

  root.innerHTML = t`
    <div class="page-head">
      <div>
        <h1>Catalogue</h1>
        <p class="sub">${num(products.length)} products. As
          <strong>${session.label}</strong> you see
          ${raw(columns.filter((c) => c.always || Object.prototype.hasOwnProperty.call(products[0] ?? {}, c.field ?? c.key)).length)}
          of ${columns.length} columns.</p>
      </div>
      ${raw(stockValue == null ? '' : t`<div class="spacer"></div>
        <div class="kpi" style="margin:0">
          <p class="kpi__label">Stock at cost</p>
          <div class="kpi__value sm">${money(stockValue)}</div>
        </div>`)}
    </div>

    <div class="card card--flush">
      ${raw(table(rows, columns, { empty: 'No products.' }))}
    </div>

    <div class="card">
      <h2>Why the margin column disappears with cost</h2>
      <p class="hint">Margin is derived from cost, so it is guarded by the
        <span class="mono">cost</span> field rather than by one of its own. Hiding
        cost while showing <span class="mono">sell − cost</span> would publish the
        cost by subtraction — a derived value has to inherit the guard of whatever
        it was derived from.</p>
    </div>`;
}
