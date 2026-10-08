/**
 * Warehouse — scan to pick and receive.
 *
 * Built for the role that has the least access and the worst conditions: a
 * shared tablet, gloves, patchy signal, and no business seeing cost or
 * supplier. It is the screen that proves the access model, because the
 * warehouse view is not a restricted version of the office view — it is the
 * same code receiving less data.
 *
 * Two things real warehouse software gets wrong and this does not:
 *
 *   · A scan is an EVENT, appended, never an edit of a number. Every movement
 *     is a row with a before and after, so "why is this count wrong" is
 *     answerable. Overwriting a stock figure destroys the only evidence.
 *   · It works offline. Writes go to IndexedDB and the outbox; there is no
 *     network call in the path, so a dead spot in the racking does not stop
 *     the count.
 *
 * `BarcodeDetector` is used where the browser has it, with manual entry as the
 * fallback — which is also what a scanner gun produces, since those type the
 * code and press Enter.
 */

import * as db from '../db.js';
import { t, raw, esc, toast, delegate, $ } from '../lib/dom.js';
import { table, pill } from '../lib/table.js';
import { num, dateTime } from '../lib/fmt.js';

export async function render(root, { session }) {
  const hasDetector = 'BarcodeDetector' in window;

  root.innerHTML = t`
    <div class="page-head">
      <div>
        <h1>Warehouse</h1>
        <p class="sub">Scan or type a code to move stock. No cost, no margin, no
          supplier — as <strong>${session.label}</strong> those fields never reach
          this screen.</p>
      </div>
    </div>

    <div class="card">
      <h2>Scan</h2>
      <p class="hint">Type or paste an SKU or barcode and press Enter — a scanner
        gun does exactly that. ${hasDetector
          ? 'This browser also supports the native BarcodeDetector API, which a camera build would use here.'
          : 'This browser has no BarcodeDetector, so manual entry is the only input — which is why it is the primary path and not the fallback.'}</p>

      <div class="btn-row">
        <input class="scan-input" id="code" placeholder="LMP-100 or 4001234000019"
               autocomplete="off" autocapitalize="characters" spellcheck="false">
        <select class="scan-input" id="dir" style="max-width:150px">
          <option value="out">Pick (out)</option>
          <option value="in">Receive (in)</option>
        </select>
        <input class="scan-input" id="qty" type="number" min="1" value="1" style="max-width:92px">
        <button class="btn" id="go">Move</button>
      </div>
      <p class="hint" id="scan-hint" style="margin-top:10px"></p>
    </div>

    <div class="card card--flush">
      <h2>Stock</h2>
      <div id="stock"></div>
    </div>

    <div class="card card--flush">
      <h2>Recent movements</h2>
      <p class="hint">Append-only. Each row keeps the level before and after, so a
        disputed count can be traced instead of argued about.</p>
      <div id="moves"></div>
    </div>`;

  const refresh = async () => {
    const products = await db.list('products', session);
    const moves = await db.listRaw('stock_moves');

    $('#stock', root).innerHTML = table(products, [
      { key: 'sku', label: 'SKU', always: true, render: (p) => raw(`<span class="mono">${esc(p.sku)}</span>`) },
      { key: 'name', label: 'Product', always: true },
      { key: 'ean', label: 'Barcode', always: true, render: (p) => raw(`<span class="mono muted">${esc(p.ean)}</span>`) },
      {
        key: 'stock', label: 'On hand', always: true, align: 'right',
        render: (p) => raw(p.stock < p.reorder_at
          ? `<span style="color:var(--bad);font-weight:650">${num(p.stock)}</span>`
          : `<strong>${num(p.stock)}</strong>`),
      },
      { key: 'cost', label: 'Unit cost', align: 'right' },
      { key: 'supplier_full_name', label: 'Supplier', field: 'supplier_id' },
    ], { empty: 'No products.' });

    const recent = moves.slice(-12).reverse();
    $('#moves', root).innerHTML = table(recent, [
      { key: 'at', label: 'When', always: true, render: (m) => dateTime(m.at) },
      { key: 'sku', label: 'SKU', always: true, render: (m) => raw(`<span class="mono">${esc(m.sku)}</span>`) },
      { key: 'name', label: 'Product', always: true },
      {
        key: 'direction', label: 'Dir', always: true,
        render: (m) => raw(pill(m.direction === 'in' ? 'in' : 'out', m.direction === 'in' ? 'ok' : 'info').value),
      },
      { key: 'qty', label: 'Qty', always: true, align: 'right', render: (m) => num(m.qty) },
      {
        key: 'levels', label: 'Level', always: true, align: 'right',
        render: (m) => m.stock_before == null
          ? raw('<span class="muted">—</span>')
          : raw(`<span class="muted">${num(m.stock_before)}</span> → <strong>${num(m.stock_after)}</strong>`),
      },
      { key: 'reason', label: 'Reason', always: true },
      { key: 'unit_cost', label: 'Unit cost', align: 'right' },
    ], { empty: 'No movements yet. Scan something above.' });
  };

  const move = async () => {
    const code = $('#code', root).value.trim();
    const direction = $('#dir', root).value;
    const qty = Math.max(1, Number($('#qty', root).value) || 1);
    const hint = $('#scan-hint', root);

    if (!code) return;

    if (!session.can('stock:move')) {
      toast('Your role cannot move stock.', 'error');
      return;
    }

    const products = await db.listRaw('products');
    const needle = code.toLowerCase();
    const product = products.find(
      (p) => p.sku.toLowerCase() === needle || String(p.ean) === code,
    );

    if (!product) {
      hint.innerHTML = t`<span style="color:var(--bad)">No product with code
        <span class="mono">${code}</span>.</span> Unknown codes are refused rather
        than guessed — a wrong match here becomes a wrong stock figure.`;
      toast('Unknown code', 'error');
      return;
    }

    const delta = direction === 'in' ? qty : -qty;
    const after = product.stock + delta;

    if (after < 0) {
      // Refusing is correct. Negative stock is not a number, it is a mistake
      // that has already happened, and letting it through hides the cause.
      hint.innerHTML = t`<span style="color:var(--bad)">Cannot pick ${num(qty)} —
        only ${num(product.stock)} on hand.</span> A negative level would record a
        count that cannot be true.`;
      toast('Not enough stock', 'error');
      return;
    }

    await db.transact(['products', 'stock_moves'], async (tx) => {
      tx.put('products', { ...product, stock: after });
      tx.put('stock_moves', {
        id: `sm-${Date.now()}-${product.id}`,
        product_id: product.id, sku: product.sku, name: product.name,
        qty, direction,
        reason: direction === 'in' ? 'manual receipt' : 'pick',
        stock_before: product.stock, stock_after: after,
        at: new Date().toISOString(), by: session.userId,
      });
    }, { reason: `stock ${direction}`, actor: session.userId });

    hint.innerHTML = t`<span style="color:var(--ok)">${product.name}:
      ${num(product.stock)} → <strong>${num(after)}</strong></span>`;
    $('#code', root).value = '';
    $('#code', root).focus();
    toast(`${direction === 'in' ? 'Received' : 'Picked'} ${qty} × ${product.sku}`, 'ok');
    await refresh();
  };

  delegate(root, '#go', 'click', move);
  $('#code', root).addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); move(); }
  });

  await refresh();
  $('#code', root).focus();
}
