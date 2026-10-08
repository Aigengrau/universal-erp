/**
 * Posting a document: the moment automation stops being a demo.
 *
 * Everything before this is advisory — a suggestion on a screen. Posting
 * changes stock and writes to the books, so it is the step that has to be
 * right, and it is deliberately the narrowest part of the system:
 *
 *   · ONE transaction. Stock, ledger and the document's status move together
 *     or not at all. A posted document whose stock did not move is a
 *     reconciliation someone does by hand next month.
 *   · NOTHING is posted while a line still needs review. Partial posting
 *     sounds helpful and produces documents that are half in the books, which
 *     is the hardest state to unpick.
 *   · The entry BALANCES, and that is asserted rather than assumed. An
 *     unbalanced journal entry is not a rounding nuisance, it is a corrupt
 *     ledger, and the cheapest place to catch it is before it is written.
 *   · Idempotent. Posting the same document twice is a no-op, because the
 *     button will be double-clicked.
 */

import * as db from './db.js';
import { summarise } from './matcher.js';
import { ACCOUNTS, round } from './seed.js';

export class PostingError extends Error {}

/**
 * Receives goods against a supplier document.
 *
 * Accounting shape — the standard goods-received entry:
 *   DR Inventory      (we now hold the goods)
 *   CR Accounts payable (we now owe the supplier)
 */
export async function postDocument(docId, session) {
  if (!session.can('doc:post')) {
    throw new PostingError('You do not have the capability to post documents.');
  }

  return db.transact(['documents', 'products', 'stock_moves', 'ledger'], async (t) => {
    const doc = await t.get('documents', docId);
    if (!doc) throw new PostingError('Document not found.');
    if (doc.status === 'posted') return { alreadyPosted: true, doc };

    const summary = summarise(doc);
    if (!summary.ready) {
      throw new PostingError(
        `${summary.needsReview} line(s) still need review. Resolve them before posting — ` +
        `a partly posted document is worse than an unposted one.`,
      );
    }

    const at = new Date().toISOString();
    const moves = [];
    const ledgerLines = [];
    let total = 0;

    for (const line of doc.lines) {
      // Excluded lines are decided, not pending: a service charge or fee that
      // genuinely is not a catalogue product. They move no stock. In a fuller
      // system they would post to an expense account instead of being skipped;
      // that is noted in the README as a deliberate omission rather than
      // silently dropped value.
      if (line.status === 'excluded') continue;

      const productId = line.product_id;
      if (!productId) throw new PostingError(`Line ${line.n} has no product.`);

      const product = await t.get('products', productId);
      if (!product) throw new PostingError(`Line ${line.n} points at a product that no longer exists.`);

      const qty = Number(line.raw_qty);
      const unitCost = Number(line.raw_price);
      if (!Number.isFinite(qty) || qty <= 0) throw new PostingError(`Line ${line.n} has an invalid quantity.`);
      if (!Number.isFinite(unitCost) || unitCost < 0) throw new PostingError(`Line ${line.n} has an invalid price.`);

      const lineValue = round(qty * unitCost);
      total = round(total + lineValue);

      /**
       * Weighted-average cost. The alternative is FIFO layers, which is more
       * correct and much more machinery; the point here is that the cost field
       * is MAINTAINED by the receipt rather than left to drift, since every
       * margin figure on every screen depends on it.
       *
       * Note each line is applied separately, so the same product arriving
       * twice on one document at two prices averages correctly — which is the
       * reason the matcher is forbidden from deduplicating those lines.
       */
      const newStock = product.stock + qty;
      const newCost = newStock > 0
        ? round((product.stock * product.cost + lineValue) / newStock)
        : product.cost;

      t.put('products', { ...product, stock: newStock, cost: newCost });

      const move = {
        id: `sm-${doc.id}-${line.n}`,
        product_id: productId, sku: product.sku, name: product.name,
        qty, direction: 'in', unit_cost: unitCost,
        reason: 'goods received', ref: doc.number, doc_id: doc.id,
        at, by: session.userId,
        cost_before: product.cost, cost_after: newCost,
      };
      moves.push(move);
      t.put('stock_moves', move);
    }

    ledgerLines.push(
      { account: ACCOUNTS.INVENTORY.code, name: ACCOUNTS.INVENTORY.name, debit: total, credit: 0 },
      { account: ACCOUNTS.PAYABLES.code, name: ACCOUNTS.PAYABLES.name, debit: 0, credit: total },
    );

    assertBalanced(ledgerLines);

    const entry = {
      id: `l-${doc.id}`,
      date: doc.date,
      memo: `Goods received — ${doc.number}`,
      ref: doc.number,
      doc_id: doc.id,
      currency: doc.currency,
      posted_by: session.userId,
      posted_at: at,
      lines: ledgerLines,
    };
    t.put('ledger', entry);

    t.put('documents', {
      ...doc,
      status: 'posted',
      posted_at: at,
      posted_by: session.userId,
      posted_total: total,
    });

    return { doc: { ...doc, status: 'posted' }, entry, moves, total };
  }, { reason: 'post document', actor: session.userId });
}

/**
 * Debits must equal credits. Compared in integer cents: 0.1 + 0.2 !== 0.3 in
 * floating point, and a ledger that rejects valid entries over a representation
 * artefact is its own kind of broken.
 */
export function assertBalanced(lines) {
  const cents = (n) => Math.round(Number(n || 0) * 100);
  const debit = lines.reduce((s, l) => s + cents(l.debit), 0);
  const credit = lines.reduce((s, l) => s + cents(l.credit), 0);
  if (debit !== credit) {
    throw new PostingError(
      `Entry does not balance: debits ${(debit / 100).toFixed(2)} vs credits ${(credit / 100).toFixed(2)}.`,
    );
  }
  return true;
}

/** Trial balance across every posted entry — the check that the books as a
 *  whole are still coherent, not just each entry in isolation. */
export async function trialBalance() {
  const entries = await db.listRaw('ledger');
  const accounts = new Map();

  for (const entry of entries) {
    for (const line of entry.lines) {
      const row = accounts.get(line.account) ?? { account: line.account, name: line.name, debit: 0, credit: 0 };
      row.debit = round(row.debit + Number(line.debit || 0));
      row.credit = round(row.credit + Number(line.credit || 0));
      accounts.set(line.account, row);
    }
  }

  const rows = [...accounts.values()].sort((a, b) => a.account.localeCompare(b.account));
  const totals = rows.reduce(
    (acc, r) => ({ debit: round(acc.debit + r.debit), credit: round(acc.credit + r.credit) }),
    { debit: 0, credit: 0 },
  );

  return { rows, totals, balanced: Math.round(totals.debit * 100) === Math.round(totals.credit * 100) };
}
