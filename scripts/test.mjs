#!/usr/bin/env node
/**
 * Unit tests. No dependencies, no browser, no build step.
 *
 *   node scripts/test.mjs
 *
 * Everything under js/contract, js/matcher.js, js/lib/fmt.js, js/lib/table.js
 * and the pure parts of js/posting.js is deliberately free of DOM and
 * IndexedDB access at module scope, which is what makes it testable in plain
 * Node. That is a design constraint, not a happy accident: the logic worth
 * testing is the logic that decides things, and it should not need a browser
 * to run.
 */

import { CAPABILITIES, isCapability, parseCapabilities } from '../js/contract/capabilities.js';
import { ROLES, ROLE_IDS, effectiveCapabilities } from '../js/contract/roles.js';
import { mask, maskedKeysFor, FIELD_CAPABILITY } from '../js/contract/masking.js';
import { NAV, navFor, guardFor, landingFor } from '../js/contract/nav.js';
import { matchLine, matchDocument, summarise, normalise, tokenise, editDistance, TIERS } from '../js/matcher.js';
import { assertBalanced } from '../js/posting.js';
import { sumByCurrency, moneyByCurrency, money, confidenceLabel } from '../js/lib/fmt.js';
import { table } from '../js/lib/table.js';

let passed = 0;
let failed = 0;
const failures = [];
let group = '';

const describe = (name) => { group = name; console.log(`\n${name}`); };

function it(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    failures.push({ group, name, message: err.message });
    console.log(`  ✗ ${name}\n      ${err.message}`);
  }
}

function assert(cond, message) {
  if (!cond) throw new Error(message || 'assertion failed');
}
const eq = (actual, expected, message) => {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  assert(a === b, message || `expected ${b}, got ${a}`);
};
const throws = (fn, re) => {
  try { fn(); } catch (err) {
    if (re && !re.test(err.message)) throw new Error(`wrong error: ${err.message}`);
    return;
  }
  throw new Error('expected a throw');
};

const canFor = (role) => {
  const caps = effectiveCapabilities({ role });
  return (c) => caps.has(c);
};

/* ── Capabilities ───────────────────────────────────────────────────────── */

describe('capability vocabulary');

it('is closed — an unknown grant is a loud error, not a silent filter', () => {
  throws(() => parseCapabilities(['view:sales', 'view:nonsense']), /Unknown capabilities: view:nonsense/);
  eq(parseCapabilities(['view:sales', 'field:cost']), ['view:sales', 'field:cost']);
});

it('contains every capability each role grants', () => {
  for (const role of ROLE_IDS) {
    for (const cap of ROLES[role].capabilities) {
      assert(isCapability(cap), `role ${role} grants unknown "${cap}"`);
    }
  }
});

it('guards every nav entry with a real capability', () => {
  for (const item of NAV) {
    assert(isCapability(item.requires), `${item.id} has no real guard`);
  }
});

it('has no orphan — each capability is granted by at least one role', () => {
  const granted = new Set(ROLE_IDS.flatMap((r) => ROLES[r].capabilities));
  const orphans = CAPABILITIES.filter((c) => !granted.has(c));
  eq(orphans, [], `orphaned (usually a half-applied rename): ${orphans.join(', ')}`);
});

it('maps every masked field to a capability that exists', () => {
  for (const [field, cap] of Object.entries(FIELD_CAPABILITY)) {
    assert(isCapability(cap), `field ${field} maps to unknown capability ${cap}`);
  }
});

/* ── Roles ──────────────────────────────────────────────────────────────── */

describe('role bundles');

it('gives sales no cost and no margin', () => {
  const can = canFor('sales');
  assert(!can('field:cost'), 'sales must not see cost');
  assert(!can('field:margin'), 'sales must not see margin');
  assert(can('field:contact'), 'sales needs customer contact details');
});

it('gives back office cost but never the supplier', () => {
  const can = canFor('backoffice');
  assert(can('field:cost'), 'the books need cost');
  assert(!can('field:supplier'), 'the books do not need to know who we buy from');
});

it('keeps the warehouse role bare', () => {
  const caps = [...effectiveCapabilities({ role: 'warehouse' })].sort();
  eq(caps, ['stock:move', 'view:catalog', 'view:warehouse']);
});

it('separates reviewing a document from posting it', () => {
  assert(canFor('purchasing')('doc:review'), 'purchasing reviews');
  assert(!canFor('purchasing')('doc:post'), 'purchasing must not post');
  assert(canFor('backoffice')('doc:post'), 'back office posts');
});

it('applies revocation after grant, so revocation wins', () => {
  const caps = effectiveCapabilities({
    role: 'purchasing', granted: ['doc:post'], revoked: ['doc:post', 'field:margin'],
  });
  assert(!caps.has('doc:post'));
  assert(!caps.has('field:margin'));
});

it('supports a per-user grant without inventing a role', () => {
  const caps = effectiveCapabilities({ role: 'sales', granted: ['field:cost'] });
  assert(caps.has('field:cost'), 'granted');
  assert(!caps.has('field:margin'), 'the grant was narrow');
});

/* ── Masking ────────────────────────────────────────────────────────────── */

describe('field masking');

it('deletes the key rather than nulling it', () => {
  const out = mask({ sku: 'A', cost: 10, margin: 4 }, canFor('sales'));
  eq(out, { sku: 'A' });
  assert(!('cost' in out), 'the key must be gone, not null — a null discloses that a value exists');
});

it('masks inside arrays and nested objects', () => {
  const out = mask({
    rows: [{ id: 1, cost: 5, sub: { margin: 2, qty: 9 } }],
    meta: { supplier_name: 'NW' },
  }, canFor('warehouse'));
  const json = JSON.stringify(out);
  assert(!json.includes('cost'), 'nested cost leaked');
  assert(!json.includes('margin'), 'deep margin leaked');
  assert(!json.includes('supplier_name'), 'supplier leaked');
  assert(json.includes('"qty":9'), 'innocent sibling was dropped');
});

it('masks the supplier long name under the same right as the short one', () => {
  const out = mask({ supplier_name: 'NW', supplier_full_name: 'Northern Wholesale GmbH' }, canFor('sales'));
  eq(out, {}, 'the label must not be a way around the mask');
});

it('does NOT mask a bare name — it is also a product and customer name', () => {
  const out = mask({ name: 'Northwind Supplies Ltd', code: 'CUST-0001' }, canFor('purchasing'));
  eq(out, { name: 'Northwind Supplies Ltd', code: 'CUST-0001' });
});

it('survives a cyclic record instead of recursing forever', () => {
  const node = { id: 1, cost: 5 };
  node.self = node;
  mask(node, canFor('warehouse'));
});

it('reports what a viewer loses', () => {
  const keys = maskedKeysFor(canFor('warehouse'));
  for (const expected of ['cost', 'margin', 'supplier_name', 'email']) {
    assert(keys.includes(expected), `${expected} should be listed as masked`);
  }
  eq(maskedKeysFor(canFor('owner')), [], 'owner loses nothing');
});

/* ── Nav ────────────────────────────────────────────────────────────────── */

describe('navigation is derived');

it('shows the owner everything and the warehouse almost nothing', () => {
  eq(navFor(canFor('owner')).length, NAV.length);
  eq(navFor(canFor('warehouse')).map((n) => n.id), ['products', 'warehouse']);
});

it('uses the same capability for the guard as for the menu entry', () => {
  for (const item of NAV) eq(guardFor(item.id), item.requires);
});

it('lands a role on a screen it can actually open', () => {
  for (const role of ROLE_IDS) {
    const can = canFor(role);
    const landing = landingFor(can);
    assert(landing, `${role} has no landing screen`);
    assert(can(guardFor(landing)), `${role} would land on a refusal`);
  }
});

/* ── Matcher ────────────────────────────────────────────────────────────── */

describe('matcher');

const PRODUCTS = [
  { id: 'p1', sku: 'LMP-100', ean: '4001234000019', name: 'Desk lamp, matte black' },
  { id: 'p2', sku: 'LMP-104', ean: '4001234000026', name: 'LED strip 5m, warm white' },
  { id: 'p3', sku: 'FRN-102', ean: '4001234000033', name: 'Oak shelf 80cm' },
  { id: 'p8', sku: 'FRN-108', ean: '4001234000088', name: 'Oak shelf 120cm' },
  { id: 'p4', sku: 'FRN-103', ean: '4001234000040', name: 'Felt chair pad, set of 4' },
];

const line = (raw_name, raw_code = '', n = 1) => ({ n, raw_name, raw_code, raw_qty: 1, raw_price: 1 });

it('treats an EAN as decisive, outranking a misleading name', () => {
  const r = matchLine(line('TOTALLY DIFFERENT TEXT', '4001234000026'), PRODUCTS);
  eq(r.product_id, 'p2');
  eq(r.confidence, 1);
  eq(r.status, 'matched');
});

it('matches an SKU embedded in the description', () => {
  const r = matchLine(line('LMP-100 Desk lamp matte blk'), PRODUCTS);
  eq(r.product_id, 'p1');
  assert(r.confidence >= 0.98, `expected >= 0.98, got ${r.confidence}`);
});

it('matches a reordered, abbreviated description', () => {
  const r = matchLine(line('Felt pad chair x4'), PRODUCTS);
  eq(r.product_id, 'p4', `matched ${r.product_id} (${r.confidence})`);
});

it('tolerates a typo', () => {
  const r = matchLine(line('LED strp 5m warm white'), PRODUCTS);
  eq(r.product_id, 'p2');
  eq(r.status, 'matched');
});

it('REFUSES to choose between two plausible products', () => {
  // "Shelf oak" fits both the 80cm and the 120cm shelf. Guessing here would
  // post the wrong goods to the wrong SKU and nobody would notice.
  const r = matchLine(line('Shelf oak'), PRODUCTS);
  eq(r.product_id, null, `should not have picked ${r.product_id}`);
  eq(r.status, 'ambiguous');
  assert(r.candidates.length >= 2, 'must offer the alternatives');
});

it('disambiguates the same line once the size is present', () => {
  const r = matchLine(line('Shelf oak 80'), PRODUCTS);
  eq(r.product_id, 'p3', `matched ${r.product_id} (${r.confidence})`);
});

it('flags something that is not in the catalogue at all', () => {
  const r = matchLine(line('Assembly service, per unit'), PRODUCTS);
  eq(r.product_id, null);
  eq(r.status, 'unmatched');
  assert(r.confidence < TIERS.AMBIGUOUS, `confidence ${r.confidence} should be below the floor`);
});

it('normalises punctuation and casing', () => {
  const r = matchLine(line('Desk Lamp - Matte Black'), PRODUCTS);
  eq(r.product_id, 'p1');
});

it('caps a fuzzy score below a code match, so fuzzy can never look certain', () => {
  const fuzzy = matchLine(line('Desk lamp matte blk'), PRODUCTS);
  const code = matchLine(line('anything', '4001234000019'), PRODUCTS);
  assert(fuzzy.confidence <= 0.94, `fuzzy reached ${fuzzy.confidence}`);
  assert(code.confidence > fuzzy.confidence, 'a code match must outrank any fuzzy one');
});

it('keeps duplicate lines separate — the same product twice is legitimate', () => {
  const doc = {
    id: 'd', lines: [
      { ...line('Desk lamp matte black', '', 1), raw_qty: 24, raw_price: 24.1 },
      { ...line('Desk lamp matte black', '', 2), raw_qty: 6, raw_price: 23.4 },
    ],
  };
  const out = matchDocument(doc, PRODUCTS);
  eq(out.lines.length, 2, 'deduplicating would lose a real price');
  eq(out.lines[0].product_id, 'p1');
  eq(out.lines[1].product_id, 'p1');
  assert(out.lines[0].raw_price !== out.lines[1].raw_price, 'both prices must survive');
});

it('never re-matches a line a human already resolved', () => {
  const doc = {
    id: 'd', lines: [{ ...line('Shelf oak'), status: 'resolved', product_id: 'p8', confidence: 1 }],
  };
  const out = matchDocument(doc, PRODUCTS);
  eq(out.lines[0].product_id, 'p8', 'the matcher must not undo a decision');
  eq(out.lines[0].status, 'resolved');
});

it('summarises a document into something a human can act on', () => {
  const doc = matchDocument({
    id: 'd', lines: [
      line('LMP-100 Desk lamp', '', 1),
      line('Shelf oak', '', 2),
      line('Assembly service', '', 3),
    ],
  }, PRODUCTS);
  const s = summarise(doc);
  eq(s.total, 3);
  eq(s.matched, 1);
  eq(s.ambiguous, 1);
  eq(s.unmatched, 1);
  eq(s.needsReview, 2);
  eq(s.ready, false, 'must not be postable while lines need review');
});

it('becomes postable only once nothing needs review', () => {
  const doc = {
    id: 'd', lines: [
      { ...line('x', '', 1), status: 'matched', product_id: 'p1' },
      { ...line('y', '', 2), status: 'excluded', product_id: null },
    ],
  };
  const s = summarise(doc);
  eq(s.needsReview, 0);
  eq(s.postable, 1, 'an excluded line is decided but not postable');
  eq(s.ready, true);
});

it('refuses to post a document of nothing but exclusions', () => {
  const s = summarise({ id: 'd', lines: [{ ...line('x', '', 1), status: 'excluded' }] });
  eq(s.ready, false, 'there would be nothing to post');
});

describe('matcher internals');

it('normalises and tokenises predictably', () => {
  eq(normalise('Desk Lamp — Matte/Black!'), 'desk lamp matte black');
  assert(tokenise('Cable clips 8mm 100pc').includes('pack'), 'pc should fold to pack');
  assert(!tokenise('the set of pads').includes('the'), 'stopwords should go');
});

it('computes edit distance', () => {
  eq(editDistance('strip', 'strp'), 1);
  eq(editDistance('abc', 'abc'), 0);
  eq(editDistance('', 'abc'), 3);
});

/* ── Posting ────────────────────────────────────────────────────────────── */

describe('double-entry posting');

it('accepts a balanced entry', () => {
  assertBalanced([{ debit: 100, credit: 0 }, { debit: 0, credit: 100 }]);
});

it('rejects an unbalanced entry before it can be written', () => {
  throws(() => assertBalanced([{ debit: 100, credit: 0 }, { debit: 0, credit: 99 }]), /does not balance/);
});

it('compares integer cents, so floating point cannot reject a valid entry', () => {
  // 0.1 + 0.2 !== 0.3 in binary floating point.
  assertBalanced([
    { debit: 0.1, credit: 0 },
    { debit: 0.2, credit: 0 },
    { debit: 0, credit: 0.3 },
  ]);
});

it('treats a missing side as zero rather than NaN', () => {
  assertBalanced([{ debit: 50 }, { credit: 50 }]);
});

/* ── Money ──────────────────────────────────────────────────────────────── */

describe('money never crosses currencies');

it('groups by currency instead of returning one total', () => {
  const rows = [
    { amount: 100, cur: 'EUR' }, { amount: 50, cur: 'EUR' }, { amount: 70, cur: 'USD' },
  ];
  const out = sumByCurrency(rows, { amount: (r) => r.amount, currency: (r) => r.cur });
  assert(out instanceof Map, 'the return type is the guard rail');
  eq(out.get('EUR'), 150);
  eq(out.get('USD'), 70);
  eq(out.size, 2, 'two currencies must stay two numbers');
});

it('renders every currency rather than one combined figure', () => {
  const out = moneyByCurrency(new Map([['EUR', 150], ['USD', 70]]));
  assert(out.includes('150'), out);
  assert(out.includes('70'), out);
  assert(out.includes('·'), 'should be listed separately');
});

it('formats an unknown currency without throwing', () => {
  assert(money(10, 'XYZ').includes('10'));
});

it('labels confidence honestly', () => {
  eq(confidenceLabel(1), 'certain');
  eq(confidenceLabel(0.91), 'high');
  eq(confidenceLabel(0.3), 'none');
});

/* ── Table column visibility ────────────────────────────────────────────── */

describe('tables drop columns whose field was masked');

const COLUMNS = [
  { key: 'sku', label: 'SKU', always: true },
  { key: 'cost', label: 'Cost' },
  { key: 'margin', label: 'Margin', field: 'cost' },
  { key: 'supplier_full_name', label: 'Supplier', field: 'supplier_id' },
];

it('renders every column for a role that holds the fields', () => {
  const rows = mask([{ sku: 'A', cost: 5, supplier_id: 's1', supplier_full_name: 'NW Ltd' }], canFor('owner'));
  const html = table(rows, COLUMNS);
  for (const label of ['SKU', 'Cost', 'Margin', 'Supplier']) {
    assert(html.includes(label), `${label} should be rendered`);
  }
  assert(!html.includes('columns hidden'), 'nothing should be hidden');
});

it('drops cost, margin and supplier for a role without them', () => {
  const rows = mask([{ sku: 'A', cost: 5, supplier_id: 's1', supplier_full_name: 'NW Ltd' }], canFor('sales'));
  const html = table(rows, COLUMNS);
  assert(html.includes('SKU'), 'SKU should stay');
  assert(!html.includes('>Cost<'), 'cost column should be gone');
  assert(!html.includes('>Margin<'), 'margin column should be gone — it derives from cost');
  assert(!html.includes('NW Ltd'), 'supplier value should never appear');
  assert(html.includes('columns hidden'), 'the viewer should be told');
});

it('escapes record values, so a product name cannot become markup', () => {
  const html = table([{ sku: '<img src=x onerror=alert(1)>' }], [{ key: 'sku', label: 'SKU', always: true }]);
  assert(!html.includes('<img'), 'must be escaped');
  assert(html.includes('&lt;img'), 'should appear as text');
});

/* ── Summary ────────────────────────────────────────────────────────────── */

console.log(`\n${'─'.repeat(58)}`);
console.log(`${passed} passed, ${failed} failed`);
if (failed) {
  console.log('\nFailures:');
  for (const f of failures) console.log(`  ${f.group} › ${f.name}\n    ${f.message}`);
  process.exit(1);
}
