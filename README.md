# Universal ERP

A working ERP that runs entirely in your browser. No server, no sign-up, no
install — open the page and it is already populated.

**[Open the demo →](https://aigengrau.github.io/universal-erp/)**

It is a deliberately small version of the thing I actually build: an internal
platform for a business that buys, holds and sells stock. Catalogue, orders,
purchasing, warehouse, document intake, double-entry ledger, and the access
control that keeps them apart.

---

## Try these three things

**1. Change the role in the header.** Switch from *Purchasing* to *Warehouse*
and watch the cost, margin and supplier columns disappear — along with half the
menu. Nothing on those screens checks your permissions; the columns vanish
because the fields were removed from the records before the screen ever
received them.

**2. Open *Document intake* and post a document.** Three supplier invoices are
waiting, in three different layouts, with the line descriptions as mangled as
they really arrive. Watch what the matcher does — and particularly what it
*refuses* to do with line 2 of the Alpine invoice.

**3. Then look at the *Ledger*.** Posting wrote a balanced journal entry and
moved the stock in the same transaction.

## Why an ERP demo at all

Most portfolio projects are a to-do list with a framework attached. The
problems that make business software hard do not show up in a to-do list:

| The hard part | Where it is here |
|---|---|
| Who may see which *field*, not just which screen | `js/contract/masking.js` |
| Reading documents humans typed, without guessing | `js/matcher.js` |
| Money that must still balance afterwards | `js/posting.js` |
| Multiple currencies that must never be added up | `js/lib/fmt.js` |
| Working offline, because the warehouse has no signal | `sw.js`, `js/db.js` |

## 1 · Authorisation is one contract, not scattered conditionals

A role has no powers of its own. It is a named bundle of capabilities, and
**no code in this application branches on a role name** — there is a test that
fails if one ever does.

```js
sales: {
  capabilities: [
    'view:dashboard', 'view:sales', 'view:customers', 'view:catalog',
    'order:create', 'field:contact',
    // Not field:cost or field:margin — a salesperson who can see margin
    // can discount to the floor.
  ],
}
```

Three things fall out of that, and the third is the one that matters in
practice:

- **The navigation is generated from the capabilities**, so the menu cannot
  drift from the guards. The bug this kills is the ordinary one: a screen is
  added, its guard is right, and the menu entry is left visible to everyone.
- **Typing a URL is refused exactly like clicking is.** A hidden menu entry is
  presentation, not access control.
- **"Give this one person cost visibility" is a grant, not a new role.** No
  code change, no near-duplicate role, and no widening of anyone else's
  access. Revocation works the same way and wins over the bundle.

The *Roles & access* screen renders the whole matrix from that same contract —
there is no second list that could disagree with the running system.

## 2 · Field masking happens on the way **out**

The two tempting alternatives both fail the same way. Hide it in the UI and the
data still crosses the wire. Select different columns per role in each query
and you are correct everywhere except the one endpoint somebody added on a
Friday — which you discover when a warehouse tablet is showing supplier prices.

So masking is applied centrally, at the boundary where data leaves the store:

```js
// js/db.js — every screen read goes through this
export async function list(store, session) {
  return mask(await listRaw(store), session.can);
}
```

A new screen is therefore protected without its author doing anything, and
cannot forget. Keys are **deleted, not blanked**: a `null` tells the viewer
that a value exists and is being withheld, which is itself a disclosure.

Two details that took a real system to learn:

**A derived value inherits the guard of what it derives from.** The margin
column declares `field: 'cost'`, because showing `sell − cost` while hiding
`cost` publishes the cost by subtraction.

**Name the guarded fields precisely.** The registry matches on key name at any
depth — that is what makes it hard to forget, and it is the one thing that
needs care. It lists `supplier_name` but no bare `name`, because `name` is also
a product's and a customer's; one generic entry would blank half the
application. But `supplier_full_name` must be guarded by the same right as the
short form, or the label becomes the way around the mask: `NW` means nothing to
an outsider, while *Northern Wholesale GmbH* is the answer to "who do they buy
from?", which is the question the mask exists to prevent.

> **Honest caveat.** There is no server here, so the mask runs in your browser.
> That makes the role switcher a demonstration of the mechanism, not a security
> boundary — the console can read the store directly. The mechanism is
> identical either way; only its side of the wire differs. The companion
> repository **[rbac-field-masking](../rbac-field-masking)** is the server
> version, with tests asserting the masked bytes are absent from the HTTP
> response body.

## 3 · Document automation that admits what it does not know

The business problem is the same in every distributor: invoices arrive as PDFs
and spreadsheets, somebody retypes them, and that somebody is slow, expensive
and occasionally wrong in ways nobody notices until stocktake.

The pipeline is **parse → match → review what is uncertain → post**, and the
third step is the one that gets skipped. Skipping it is why these projects
fail: an automation that is 95% right and silent about the rest is worse than
none, because the 5% is now invisible and in the books.

Every line is scored on a ladder of signals, strongest first:

| Signal | Score | Why |
|---|---|---|
| EAN / barcode | 1.00 | The supplier told us exactly what it is |
| SKU in the text | 0.98 | Near-certain |
| Exact normalised name | 0.95 | Certain enough |
| Words + numbers + characters | ≤ 0.94 | Capped, so fuzzy can never look certain |

Only the top tier applies on its own, and **only if it also beats the
runner-up by a clear margin.** For fuzzy matching the relative score is the
real safety mechanism, not the absolute one — *"Shelf oak"* scoring 0.77
against both the 80cm and the 120cm shelf is a coin toss however respectable
the number looks. That line goes to the review queue with both shelves offered
as one-click alternatives. *"Shelf oak 80"* matches outright.

Numbers are scored separately from words, which is the detail that makes it
work: both shelves share every single word, and a bag-of-words score dilutes
the one token that distinguishes them into insignificance.

The fixtures exercise each branch on purpose — an abbreviation, a scrambled
word order, a typo (`strp`), a barcode that contradicts a misleading name, a
service line that is not in the catalogue at all, and **the same product twice
at two different agreed prices.** That last one matters: both lines are
correct, and anything that "helpfully" deduplicates them loses real money.

## 4 · Posting is the narrow part

Everything before posting is advisory — a suggestion on a screen. Posting
changes stock and writes to the books, so:

- **One transaction.** Stock, ledger and document status move together or not
  at all. A posted document whose stock did not move is a reconciliation
  somebody does by hand next month.
- **Nothing posts while a line needs review.** Partial posting sounds helpful
  and produces documents half in the books, which is the hardest state to
  unpick.
- **The entry balances, and it is asserted before it is written.** An
  unbalanced journal entry is not a rounding nuisance, it is a corrupt ledger.
  It is compared in integer cents, because `0.1 + 0.2 !== 0.3` and a ledger
  that rejects valid entries over a representation artefact is its own kind of
  broken.
- **Idempotent**, because the button will be double-clicked.
- Receiving maintains **weighted-average cost**, per line — so the same
  product arriving twice at two prices averages correctly, which is the other
  reason those duplicate lines must survive.

## 5 · Local-first, and the warehouse is why

Data lives in IndexedDB. There is no network call in any write path, so the
*Warehouse* screen keeps working in a dead spot in the racking — and a stock
count that stops working halfway is a stock count nobody finishes.

Every write also appends to an **outbox** in the same transaction, so a change
that is not in the log did not happen. Nothing consumes it here (there is no
server to sync with) but it is the shape a local-first app needs in order to
gain one, and meanwhile it is an audit trail for free. The *Ledger* screen
shows its tail.

Stock movements are **events, appended** — each with the level before and
after. Overwriting a stock figure destroys the only evidence of why it is
wrong.

## Running it

```bash
node serve.mjs            # → http://localhost:8080
node scripts/test.mjs     # 47 unit tests
node scripts/smoke.mjs    # every module imports; shell list is complete
```

No dependencies, no build step, no `npm install`. The tests run in plain Node
because the logic worth testing — masking, matching, balancing, currency
handling, column visibility — is deliberately free of DOM and IndexedDB access
at module scope. That is a design constraint, not a coincidence.

`serve.mjs` exists only because ES modules and service workers are blocked on
`file://`. It serves the files unchanged, exactly as GitHub Pages will.

## Layout

```
index.html              the shell
css/app.css             one stylesheet, tokens + dark mode
js/
  contract/             the single source of truth
    capabilities.js       closed vocabulary
    roles.js              bundles, grants, revocations
    masking.js            field → capability registry
    nav.js                nav generated from capabilities
  db.js                 IndexedDB + the masking boundary + the outbox
  matcher.js            document line → catalogue product, with confidence
  posting.js            stock + double entry, in one transaction
  seed.js               demo data; the messy invoice fixtures
  lib/                  dom, formatting, session, masked-aware tables
  modules/              nine screens, one render(root, ctx) each
sw.js                   offline shell
scripts/                tests
```

## What this is not

A production ERP. No auth, no multi-tenancy, no tax handling, no FIFO cost
layers, no reporting beyond the dashboard, and exclusions are skipped at
posting rather than booked to an expense account. The matcher's synonym table
is a dozen entries where a real one grows for years.

It is a focused demonstration of the decisions I would want to argue for in a
review — and of the fact that they are testable.

MIT licensed. All data is invented.
