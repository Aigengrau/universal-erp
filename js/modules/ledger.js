/**
 * Ledger — real double entry, not a transaction list.
 *
 * Why bother in a demo: because this is where an ERP either is or is not
 * trustworthy. A system that records "stock went up" without the matching
 * "we owe someone" is a spreadsheet with ambitions. Every entry written by
 * this application balances, and it is checked before it is stored rather
 * than reconciled afterwards.
 *
 * The trial balance at the top is the honest check — not that each entry
 * balanced when written, but that the books as a whole still do.
 */

import * as db from '../db.js';
import { trialBalance } from '../posting.js';
import { t, raw, esc } from '../lib/dom.js';
import { table, pill } from '../lib/table.js';
import { money, num, date, dateTime } from '../lib/fmt.js';

export async function render(root, { session }) {
  const entries = (await db.listRaw('ledger')).sort((a, b) => b.date.localeCompare(a.date));
  const tb = await trialBalance();

  const tbRows = tb.rows.map((r) => t`
    <tr>
      <td class="mono">${r.account}</td>
      <td>${r.name}</td>
      <td class="r">${raw(r.debit ? esc(money(r.debit)) : '<span class="muted">—</span>')}</td>
      <td class="r">${raw(r.credit ? esc(money(r.credit)) : '<span class="muted">—</span>')}</td>
    </tr>`);

  const journal = entries.map((e) => {
    const total = e.lines.reduce((s, l) => s + Number(l.debit || 0), 0);
    const lines = e.lines.map((l) => t`
      <tr>
        <td></td>
        <td class="mono">${l.account}</td>
        <td>${l.name}</td>
        <td class="r">${raw(l.debit ? esc(money(l.debit, e.currency ?? 'EUR')) : '<span class="muted">—</span>')}</td>
        <td class="r">${raw(l.credit ? esc(money(l.credit, e.currency ?? 'EUR')) : '<span class="muted">—</span>')}</td>
      </tr>`);

    return t`
      <tr>
        <td>${date(e.date)}</td>
        <td colspan="2"><strong>${e.memo}</strong>
          ${raw(e.ref ? `<span class="muted mono"> ${esc(e.ref)}</span>` : '')}
          ${raw(e.posted_by ? `<div class="muted" style="font-size:11px">posted by ${esc(e.posted_by)}${e.posted_at ? ` · ${esc(dateTime(e.posted_at))}` : ''}</div>` : '')}
        </td>
        <td class="r"><strong>${money(total, e.currency ?? 'EUR')}</strong></td>
        <td class="r">${raw(pill('balanced', 'ok').value)}</td>
      </tr>
      ${raw(lines.join(''))}`;
  });

  root.innerHTML = t`
    <div class="page-head">
      <div>
        <h1>Ledger</h1>
        <p class="sub">${num(entries.length)} journal entries. Posting a document
          from intake writes one of these, in the same transaction that moves the
          stock.</p>
      </div>
      <div class="spacer"></div>
      <div class="kpi" style="margin:0">
        <p class="kpi__label">Trial balance</p>
        <div class="kpi__value sm" ${raw(tb.balanced ? '' : 'style="color:var(--bad)"')}>
          ${tb.balanced ? 'balanced' : 'OUT OF BALANCE'}
        </div>
        <p class="kpi__note">${money(tb.totals.debit)} each side</p>
      </div>
    </div>

    <div class="grid grid--2">
      <div class="card card--flush">
        <h2>Trial balance</h2>
        <p class="hint">Every account, both columns. The check is that the books as
          a whole balance — not merely that each entry did when it was written.</p>
        <div class="table-wrap"><table>
          <thead><tr><th>Account</th><th>Name</th><th class="r">Debit</th><th class="r">Credit</th></tr></thead>
          <tbody>${raw(tbRows.join(''))}</tbody>
          <tfoot><tr>
            <td colspan="2">Total</td>
            <td class="r">${money(tb.totals.debit)}</td>
            <td class="r">${money(tb.totals.credit)}</td>
          </tr></tfoot>
        </table></div>
      </div>

      <div class="card">
        <h2>Why it is checked before writing</h2>
        <p class="hint">An unbalanced journal entry is not a rounding nuisance, it is
          a corrupt ledger — and the cheapest moment to catch it is before it is
          stored. <span class="mono">assertBalanced()</span> runs on every entry and
          throws, which aborts the whole transaction: no stock movement, no status
          change, nothing half-applied.</p>
        <p class="hint">It compares integer cents rather than floats. In binary
          floating point <span class="mono">0.1 + 0.2 ≠ 0.3</span>, and a ledger that
          rejects valid entries over a representation artefact is its own kind of
          broken.</p>
      </div>
    </div>

    <div class="card card--flush">
      <h2>Journal</h2>
      <p class="hint">Entries newest first, each followed by its lines.</p>
      <div class="table-wrap"><table>
        <thead><tr><th>Date</th><th>Account</th><th>Name</th><th class="r">Debit</th><th class="r">Credit</th></tr></thead>
        <tbody>${raw(journal.join(''))}</tbody>
      </table></div>
    </div>

    ${raw(await renderOutbox())}`;
}

/**
 * The outbox. Nothing consumes it here — there is no server — but it is the
 * shape a local-first app needs in order to gain one, and meanwhile it is an
 * audit log for free.
 */
async function renderOutbox() {
  const tail = await db.outboxTail(12);
  if (!tail.length) return '';

  const rows = tail.map((o) => t`
    <tr>
      <td class="r mono">${o.local ?? '—'}</td>
      <td>${dateTime(o.at)}</td>
      <td class="mono">${o.store}</td>
      <td>${raw(pill(o.op, o.op === 'put' ? 'info' : 'bad').value)}</td>
      <td class="mono muted">${o.id ?? '—'}</td>
      <td>${o.reason ?? '—'}</td>
      <td class="muted">${o.actor ?? 'system'}</td>
    </tr>`);

  return t`
    <div class="card card--flush">
      <h2>Change outbox</h2>
      <p class="hint">Every write is appended here in the same transaction as the
        data, so a change that is not in the log did not happen. In a synced build
        this is what a server would replay; here it doubles as the audit trail.</p>
      <div class="table-wrap"><table>
        <thead><tr><th class="r">#</th><th>When</th><th>Store</th><th>Op</th><th>Record</th><th>Reason</th><th>By</th></tr></thead>
        <tbody>${raw(rows.join(''))}</tbody>
      </table></div>
    </div>`;
}
