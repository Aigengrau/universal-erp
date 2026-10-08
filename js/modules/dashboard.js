/**
 * Dashboard.
 *
 * Every tile is capability-aware. A role that cannot see margin does not get
 * a blank margin tile — it gets a tile saying the field is masked and which
 * capability would unlock it. That is more honest than hiding the tile
 * entirely, and it makes the access model legible instead of mysterious.
 *
 * Totals are per currency, never combined. See lib/fmt.js.
 */

import * as db from '../db.js';
import { matchDocument, summarise } from '../matcher.js';
import { trialBalance } from '../posting.js';
import { t, raw, esc } from '../lib/dom.js';
import { table, pill } from '../lib/table.js';
import { money, moneyByCurrency, num, sumByCurrency, date } from '../lib/fmt.js';

export async function render(root, { session }) {
  const orders = await db.listRaw('orders');
  const products = await db.listRaw('products');
  const docs = await db.listRaw('documents');
  const tb = await trialBalance();

  const confirmed = orders.filter((o) => o.status === 'confirmed');
  const lineValue = (l) => l.qty * l.unit_price;

  const revenue = sumByCurrency(
    confirmed.flatMap((o) => o.lines.map((l) => ({ ...l, currency: o.currency }))),
    { amount: lineValue, currency: (l) => l.currency },
  );

  const grossMargin = sumByCurrency(
    confirmed.flatMap((o) => o.lines.map((l) => ({ ...l, currency: o.currency }))),
    { amount: (l) => l.qty * (l.unit_price - l.cost), currency: (l) => l.currency },
  );

  const stockValue = products.reduce((s, p) => s + p.stock * p.cost, 0);
  const belowReorder = products.filter((p) => p.stock < p.reorder_at);

  const pending = docs.filter((d) => d.status !== 'posted').map((d) => matchDocument(d, products));
  const review = pending.reduce((n, d) => n + summarise(d).needsReview, 0);
  const autoLines = pending.reduce((n, d) => n + summarise(d).matched, 0);
  const totalLines = pending.reduce((n, d) => n + d.lines.length, 0);

  const tiles = [
    tile('Revenue · confirmed', moneyByCurrency(revenue), 'Per currency. Never combined.'),

    session.can('field:margin')
      ? tile('Gross margin', moneyByCurrency(grossMargin), 'Needs unit cost, so it is masked for most roles.')
      : locked('Gross margin', 'field:margin'),

    session.can('field:cost')
      ? tile('Stock at cost', money(stockValue), `${num(products.length)} SKUs`)
      : locked('Stock at cost', 'field:cost'),

    tile('Lines awaiting review', num(review),
      totalLines ? `${autoLines} of ${totalLines} matched automatically` : 'nothing pending'),

    session.can('view:ledger')
      ? tile('Trial balance', tb.balanced ? 'balanced' : 'OUT OF BALANCE',
          `${moneyByCurrency(new Map([['EUR', tb.totals.debit]]))} each side`, tb.balanced ? '' : 'bad')
      : locked('Trial balance', 'view:ledger'),

    tile('Below reorder point', num(belowReorder.length),
      belowReorder.length ? belowReorder.map((p) => p.sku).join(', ') : 'all healthy'),
  ];

  const reorderColumns = [
    { key: 'sku', label: 'SKU', always: true, render: (p) => raw(`<span class="mono">${esc(p.sku)}</span>`) },
    { key: 'name', label: 'Product', always: true },
    { key: 'stock', label: 'On hand', always: true, align: 'right', render: (p) => num(p.stock) },
    { key: 'reorder_at', label: 'Reorder at', always: true, align: 'right', render: (p) => num(p.reorder_at) },
    { key: 'cost', label: 'Unit cost', align: 'right', render: (p) => money(p.cost) },
    { key: 'supplier_name', label: 'Supplier', render: (p) => esc(p.supplier_name ?? '—') },
  ];

  // Masked read: this is the boundary. The screen below cannot render a column
  // whose field was removed here.
  const lowStock = await db.list('products', session, { filter: (p) => p.stock < p.reorder_at });
  const withSupplier = await withSupplierNames(lowStock, session);

  root.innerHTML = t`
    <div class="page-head">
      <div>
        <h1>Dashboard</h1>
        <p class="sub">Viewing as <strong>${session.label}</strong>. Switch role in the
          header — tiles and columns change because the data changes, not because
          this screen checks anything.</p>
      </div>
    </div>

    <div class="grid grid--kpi">${raw(tiles.join(''))}</div>

    <div class="card card--flush" style="margin-top:14px">
      <h2>Needs reordering</h2>
      <p class="hint">Stock below the reorder point. Supplier and cost columns
        appear only for roles that hold those fields.</p>
      ${raw(table(withSupplier, reorderColumns, { empty: 'Everything is above its reorder point.' }))}
    </div>

    ${raw(session.can('view:intake') ? renderPendingDocs(pending) : '')}`;
}

async function withSupplierNames(products, session) {
  if (!session.can('field:supplier')) return products;
  const suppliers = await db.listRaw('suppliers');
  const byId = new Map(suppliers.map((s) => [s.id, s]));
  return products.map((p) => ({ ...p, supplier_name: byId.get(p.supplier_id)?.full_name ?? '—' }));
}

function renderPendingDocs(docs) {
  if (!docs.length) return '';
  const rows = docs.map((d) => {
    const s = summarise(d);
    return t`<tr>
      <td><a href="#/intake/${d.id}">${d.number}</a></td>
      <td>${date(d.date)}</td>
      <td class="r">${num(d.lines.length)}</td>
      <td>${raw(pill(`${s.autoRate}% auto`, 'info').value)}</td>
      <td>${raw(s.needsReview ? pill(`${s.needsReview} to review`, 'warn').value : pill('ready', 'ok').value)}</td>
    </tr>`;
  });

  return t`
    <div class="card card--flush">
      <h2>Documents in progress</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Document</th><th>Date</th><th class="r">Lines</th><th>Matched</th><th>State</th></tr></thead>
        <tbody>${raw(rows.join(''))}</tbody>
      </table></div>
    </div>`;
}

const tile = (label, value, note = '', kind = '') => t`
  <div class="kpi">
    <p class="kpi__label">${label}</p>
    <div class="kpi__value ${String(value).length > 16 ? 'sm' : ''}" ${kind === 'bad' ? 'style="color:var(--bad)"' : ''}>${value}</div>
    ${raw(note ? `<p class="kpi__note">${esc(note)}</p>` : '')}
  </div>`;

const locked = (label, capability) => t`
  <div class="kpi kpi--locked">
    <p class="kpi__label">${label}</p>
    <div class="kpi__value">🔒 masked</div>
    <p class="kpi__note">Requires <span class="mono">${capability}</span></p>
  </div>`;
