/**
 * Document intake — the automation showcase.
 *
 * The business problem, which is the same in every distributor I have seen:
 * supplier invoices and price lists arrive as PDFs and spreadsheets, somebody
 * retypes them into the system, and that somebody is slow, expensive and
 * occasionally wrong in ways nobody notices until stocktake.
 *
 * The pipeline here is the one that actually works:
 *
 *   parse → match → REVIEW WHAT IS UNCERTAIN → post to stock + ledger
 *
 * The third step is the one that gets skipped, and skipping it is why these
 * projects fail. An automation that is 95% right and silent about the rest is
 * worse than no automation, because the 5% is now invisible and in the books.
 * So the matcher scores every line, applies only the confident ones, and puts
 * everything else in front of a human with its alternatives one click away.
 *
 * What gets demonstrated, in one screen: parsing heterogeneous layouts,
 * fuzzy matching with calibrated confidence, a human-in-the-loop queue,
 * separation of "review" from "post" as distinct capabilities, and an atomic
 * posting that moves stock and writes a balanced double entry together.
 */

import * as db from '../db.js';
import { matchDocument, summarise } from '../matcher.js';
import { postDocument, PostingError } from '../posting.js';
import { t, raw, esc, delegate, toast, $ } from '../lib/dom.js';
import { table, pill, bar } from '../lib/table.js';
import { money, num, date, dateTime, confidenceLabel } from '../lib/fmt.js';

let selectedId = null;

export async function render(root, { session, params }) {
  selectedId = params[0] ?? selectedId;

  root.innerHTML = t`
    <div class="page-head">
      <div>
        <h1>Document intake</h1>
        <p class="sub">Supplier invoices arrive as PDFs and spreadsheets. This
          parses them, matches the lines against the catalogue, and asks about
          only the ones it is not sure of — then posts stock and the ledger
          entry together.</p>
      </div>
    </div>
    <div id="intake-body"></div>`;

  delegate(root, '[data-doc]', 'click', (e, el) => {
    selectedId = el.dataset.doc;
    paint(root, session);
  });

  delegate(root, '[data-resolve]', 'click', async (e, el) => {
    await resolveLine(el.dataset.resolve, el.dataset.line, el.dataset.product, session, root);
  });

  delegate(root, '[data-post]', 'click', async (e, el) => {
    await post(el.dataset.post, session, root);
  });

  delegate(root, '[data-rematch]', 'click', async () => {
    toast('Re-ran the matcher — resolved lines were left alone');
    paint(root, session);
  });

  await paint(root, session);
}

/* ── Painting ───────────────────────────────────────────────────────────── */

async function paint(root, session) {
  const host = $('#intake-body', root);
  const products = await db.listRaw('products');
  const suppliers = await db.listRaw('suppliers');
  const stored = await db.listRaw('documents');

  // Matching is recomputed on view rather than stored. It is cheap, and it
  // means improving the matcher immediately improves every pending document
  // instead of only the ones that arrive afterwards.
  const docs = stored
    .map((d) => matchDocument(d, products))
    .sort((a, b) => (a.status === 'posted') - (b.status === 'posted') || a.date.localeCompare(b.date));

  if (!docs.length) {
    host.innerHTML = t`<div class="card"><div class="empty">No documents.</div></div>`;
    return;
  }

  const selected = docs.find((d) => d.id === selectedId) ?? docs[0];
  selectedId = selected.id;

  host.innerHTML = t`
    ${raw(renderQueue(docs, suppliers, session))}
    ${raw(renderDocument(selected, products, suppliers, session))}`;
}

function renderQueue(docs, suppliers, session) {
  const supplierName = (id) => {
    const s = suppliers.find((x) => x.id === id);
    if (!s) return '—';
    // Supplier identity is masked like anywhere else: back office processes the
    // document without learning who we buy from.
    return session.can('field:supplier') ? s.full_name : '(supplier hidden)';
  };

  const rows = docs.map((doc) => {
    const sum = summarise(doc);
    const posted = doc.status === 'posted';
    return t`
      <div class="doc ${doc.id === selectedId ? 'is-selected' : ''}" data-doc="${doc.id}" role="button" tabindex="0">
        <div>
          <div class="doc__id">${doc.number}</div>
          <div class="doc__meta">${supplierName(doc.supplier_id)} · ${date(doc.date)} · ${doc.layout}</div>
        </div>
        <div class="doc__stats">
          ${raw(posted ? pill('posted', 'ok').value : '')}
          ${raw(sum.matched ? pill(`${sum.matched} matched`, 'ok').value : '')}
          ${raw(sum.resolved ? pill(`${sum.resolved} resolved`, 'accent').value : '')}
          ${raw(sum.ambiguous ? pill(`${sum.ambiguous} ambiguous`, 'warn').value : '')}
          ${raw(sum.unmatched ? pill(`${sum.unmatched} unmatched`, 'bad').value : '')}
          ${raw(sum.excluded ? pill(`${sum.excluded} excluded`, '').value : '')}
          ${raw(pill(`${sum.autoRate}% auto`, 'info').value)}
        </div>
      </div>`;
  });

  return t`
    <div class="card">
      <h2>Inbox</h2>
      <p class="hint">Three real-world layouts. Pick one to see what the matcher
         did with it and why.</p>
      <div class="doc-list">${raw(rows.join(''))}</div>
    </div>`;
}

function renderDocument(doc, products, suppliers, session) {
  const sum = summarise(doc);
  const posted = doc.status === 'posted';
  const byId = new Map(products.map((p) => [p.id, p]));

  const steps = t`
    <ol class="steps">
      <li class="is-done">1 · Parsed ${sum.total} lines</li>
      <li class="${sum.needsReview ? 'is-done' : 'is-done'}">2 · Matched ${sum.matched}</li>
      <li class="${sum.needsReview ? 'is-now' : 'is-done'}">3 · Review ${sum.needsReview}</li>
      <li class="${posted ? 'is-done' : sum.ready ? 'is-now' : ''}">4 · ${posted ? 'Posted' : 'Post to stock + ledger'}</li>
    </ol>`;

  const columns = [
    { key: 'n', label: '#', always: true, align: 'right' },
    {
      key: 'raw_name', label: 'As it arrived', always: true,
      render: (l) => raw(`<div>${esc(l.raw_name)}</div>
        ${l.raw_code ? `<div class="mono muted">${esc(l.raw_code)}</div>` : ''}
        <div class="line-why">${esc(l.why ?? '')}</div>`),
    },
    { key: 'raw_qty', label: 'Qty', always: true, align: 'right', render: (l) => num(l.raw_qty) },
    {
      key: 'raw_price', label: 'Unit', always: true, align: 'right',
      render: (l) => money(l.raw_price, doc.currency),
    },
    {
      key: 'matched_to', label: 'Matched to', always: true,
      render: (l) => {
        if (l.product_id) {
          const p = byId.get(l.product_id);
          return raw(`<div class="mono">${esc(p?.sku ?? '?')}</div>
            <div class="muted">${esc(p?.name ?? 'missing product')}</div>`);
        }
        if (posted) return raw('<span class="muted">—</span>');
        return raw(renderCandidates(l, session));
      },
    },
    {
      key: 'confidence', label: 'Confidence', always: true, align: 'right',
      render: (l) => {
        const kind = l.confidence >= 0.9 ? '' : l.confidence >= 0.55 ? 'warn' : 'bad';
        return raw(`${bar(l.confidence, kind).value}
          <div class="muted" style="font-size:11px">${confidenceLabel(l.confidence)} ${Math.round((l.confidence || 0) * 100)}%</div>`);
      },
    },
    {
      key: 'status', label: 'Status', always: true,
      render: (l) => {
        const map = { matched: 'ok', resolved: 'accent', ambiguous: 'warn', unmatched: 'bad', pending: '' };
        return raw(`${pill(l.status, map[l.status] ?? '').value}
          ${l.reason ? `<div class="muted" style="font-size:11px;max-width:30ch">${esc(l.reason)}</div>` : ''}`);
      },
    },
  ];

  const canPost = session.can('doc:post');
  // Excluded lines carry no stock value, so they are not in the posted total.
  const total = doc.lines
    .filter((l) => l.status !== 'excluded')
    .reduce((s, l) => s + Number(l.raw_qty) * Number(l.raw_price), 0);

  const action = posted
    ? t`<p class="muted">Posted ${dateTime(doc.posted_at)} by <span class="mono">${doc.posted_by}</span>.
         Stock was increased and a balanced entry written — see the Ledger and Warehouse screens.</p>`
    : !sum.ready
      ? t`<p class="muted">${sum.needsReview} line(s) still need a decision. Nothing posts until
           they are resolved — a partly posted document is harder to unpick than an unposted one.</p>`
      : canPost
        ? t`<div class="btn-row">
              <button class="btn" data-post="${doc.id}">Post ${money(total, doc.currency)} to stock + ledger</button>
              <span class="muted">Increases stock, updates weighted-average cost, writes DR Inventory / CR Payables.</span>
            </div>`
        : t`<p class="muted">Every line is resolved, but the
             <strong>${session.label}</strong> role does not hold <code>doc:post</code>.
             Reviewing and committing to the books are separate capabilities on purpose,
             so they can be separate people.</p>`;

  return t`
    <div class="card card--flush">
      <h2>${doc.number}</h2>
      <p class="hint">${doc.layout} · ${date(doc.date)} · ${doc.currency}</p>
      <div style="padding:0 15px">${raw(steps)}</div>
      ${raw(table(doc.lines, columns, { empty: 'No lines.' }))}
      <div style="padding:14px 15px;border-top:1px solid var(--line)">${raw(action)}</div>
    </div>`;
}

function renderCandidates(line, session) {
  if (!session.can('doc:review')) {
    return `<span class="muted">needs review — your role cannot resolve lines</span>`;
  }
  const buttons = (line.candidates ?? [])
    .filter((c) => c.score >= 0.3)
    .map((c) => `<button class="btn btn--sm btn--plain"
        data-resolve="${esc(line.__docId ?? '')}" data-line="${line.n}" data-product="${esc(c.product_id)}"
        title="${esc(c.reason)}">${esc(c.sku)} · ${Math.round(c.score * 100)}%</button>`)
    .join('');

  return `<div class="cands">${buttons}
    <button class="btn btn--sm btn--ghost" data-resolve="" data-line="${line.n}" data-product="none"
      title="Not a catalogue product — a service line, a fee, or something we do not stock">
      not in catalogue</button></div>`;
}

/* ── Actions ────────────────────────────────────────────────────────────── */

async function resolveLine(_docId, lineNo, productId, session, root) {
  if (!session.can('doc:review')) {
    toast('Your role cannot resolve document lines.', 'error');
    return;
  }

  const doc = await db.readRaw('documents', selectedId);
  if (!doc || doc.status === 'posted') return;

  const n = Number(lineNo);
  const lines = doc.lines.map((l) => {
    if (l.n !== n) return l;
    if (productId === 'none') {
      // Honest about what happened: the line is excluded from posting and
      // says why, rather than being silently dropped.
      return { ...l, product_id: null, status: 'excluded', confidence: 0,
        reason: 'marked as not a catalogue product', resolved_by: session.userId };
    }
    return { ...l, product_id: productId, status: 'resolved', confidence: 1,
      reason: `resolved by ${session.label}`, resolved_by: session.userId };
  });

  await db.put('documents', { ...doc, lines }, { reason: 'resolve line', actor: session.userId });
  toast(productId === 'none' ? 'Line excluded' : 'Line resolved', 'ok');
  await paint(root, session);
}

async function post(docId, session, root) {
  try {
    const result = await postDocument(docId, session);
    if (result.alreadyPosted) {
      toast('Already posted — nothing to do.');
    } else {
      toast(`Posted ${money(result.total, result.entry.currency)} · ${result.moves.length} stock movements`, 'ok');
    }
  } catch (err) {
    toast(err instanceof PostingError ? err.message : `Posting failed: ${err.message}`, 'error');
  }
  await paint(root, session);
}
