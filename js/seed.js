/**
 * Demo data. Entirely invented.
 *
 * A generic distributor — buys from suppliers, holds stock, sells to trade
 * customers — because that shape is recognisable whatever industry someone
 * comes from, and the automation it needs is the same one every distributor
 * needs.
 *
 * The incoming documents at the bottom are the interesting part. Their line
 * descriptions are deliberately messy in the ways real supplier documents are
 * messy: abbreviations, a different word order, a trailing pack size, a typo,
 * a product that is not in our catalogue at all, and the same product twice at
 * two different prices. Each one exercises a different branch of the matcher.
 */

import * as db from './db.js';

const ACCOUNTS = {
  INVENTORY: { code: '1200', name: 'Inventory' },
  PAYABLES: { code: '2000', name: 'Accounts payable' },
  SALES: { code: '4000', name: 'Sales' },
  COGS: { code: '5000', name: 'Cost of goods sold' },
};

export { ACCOUNTS };

const SUPPLIERS = [
  { id: 's1', code: 'NW', name: 'NW', full_name: 'Northern Wholesale GmbH', country: 'DE', currency: 'EUR' },
  { id: 's2', code: 'AL', name: 'AL', full_name: 'Alpine Logistics AG', country: 'CH', currency: 'EUR' },
  { id: 's3', code: 'PT', name: 'PT', full_name: 'Pacific Trading Co', country: 'SG', currency: 'USD' },
];

const PRODUCTS = [
  { id: 'p1', sku: 'LMP-100', ean: '4001234000019', name: 'Desk lamp, matte black', category: 'Lighting', unit_price: 39.9, cost: 24.1, supplier_id: 's1', stock: 48, reorder_at: 20 },
  { id: 'p2', sku: 'LMP-104', ean: '4001234000026', name: 'LED strip 5m, warm white', category: 'Lighting', unit_price: 24.0, cost: 14.5, supplier_id: 's3', stock: 12, reorder_at: 30 },
  { id: 'p3', sku: 'FRN-102', ean: '4001234000033', name: 'Oak shelf 80cm', category: 'Furniture', unit_price: 89.0, cost: 61.0, supplier_id: 's2', stock: 7, reorder_at: 10 },
  { id: 'p4', sku: 'FRN-103', ean: '4001234000040', name: 'Felt chair pad, set of 4', category: 'Furniture', unit_price: 7.25, cost: 3.1, supplier_id: 's2', stock: 220, reorder_at: 50 },
  { id: 'p5', sku: 'FIT-105', ean: '4001234000057', name: 'Cable tray 1m, steel', category: 'Fittings', unit_price: 12.75, cost: 7.4, supplier_id: 's1', stock: 4, reorder_at: 40 },
  { id: 'p6', sku: 'FIT-106', ean: '4001234000064', name: 'Cable clip 8mm, pack of 100', category: 'Fittings', unit_price: 4.5, cost: 1.95, supplier_id: 's1', stock: 310, reorder_at: 100 },
  { id: 'p7', sku: 'LMP-110', ean: '4001234000071', name: 'Pendant lamp, brass', category: 'Lighting', unit_price: 119.0, cost: 78.0, supplier_id: 's2', stock: 15, reorder_at: 8 },
  { id: 'p8', sku: 'FRN-108', ean: '4001234000088', name: 'Oak shelf 120cm', category: 'Furniture', unit_price: 124.0, cost: 86.5, supplier_id: 's2', stock: 3, reorder_at: 6 },
];

const CUSTOMERS = [
  { id: 'c1', code: 'CUST-0001', name: 'Northwind Supplies Ltd', country: 'DE', email: 'buying@northwind.test', phone: '+49 30 0000 01', terms: 30 },
  { id: 'c2', code: 'CUST-0002', name: 'Meridian Retail SARL', country: 'FR', email: 'achats@meridian.test', phone: '+33 1 0000 02', terms: 45 },
  { id: 'c3', code: 'CUST-0003', name: 'Takahashi Trading KK', country: 'JP', email: 'eigyo@takahashi.test', phone: '+81 3 0000 03', terms: 30 },
  { id: 'c4', code: 'CUST-0004', name: 'Harbour & Co', country: 'GB', email: 'orders@harbour.test', phone: '+44 20 0000 04', terms: 0 },
];

const ORDERS = [
  {
    id: 'o1', no: 'SO-26001', customer_id: 'c1', status: 'confirmed', currency: 'EUR', date: '2026-09-14',
    lines: [
      { product_id: 'p1', qty: 10, unit_price: 39.9, cost: 24.1 },
      { product_id: 'p3', qty: 2, unit_price: 89.0, cost: 61.0 },
    ],
  },
  {
    id: 'o2', no: 'SO-26002', customer_id: 'c2', status: 'confirmed', currency: 'EUR', date: '2026-09-22',
    lines: [{ product_id: 'p2', qty: 20, unit_price: 23.0, cost: 14.5 }],
  },
  {
    id: 'o3', no: 'SO-26003', customer_id: 'c3', status: 'draft', currency: 'USD', date: '2026-10-02',
    lines: [
      { product_id: 'p5', qty: 40, unit_price: 12.75, cost: 7.4 },
      { product_id: 'p6', qty: 10, unit_price: 4.5, cost: 1.95 },
    ],
  },
  {
    id: 'o4', no: 'SO-26004', customer_id: 'c4', status: 'confirmed', currency: 'EUR', date: '2026-10-05',
    lines: [
      { product_id: 'p7', qty: 3, unit_price: 119.0, cost: 78.0 },
      { product_id: 'p8', qty: 1, unit_price: 124.0, cost: 86.5 },
    ],
  },
];

/**
 * Incoming supplier documents, as they actually arrive: a human typed the
 * description, not a system. Every line here is a deliberate test of one
 * matching branch — see the `why` field, which the intake screen shows so the
 * demo explains itself.
 */
const DOCUMENTS = [
  {
    id: 'd1', number: 'NW-88431', supplier_id: 's1', date: '2026-10-06',
    currency: 'EUR', status: 'new', layout: 'Northern Wholesale · PDF invoice',
    lines: [
      { n: 1, raw_name: 'LMP-100 Desk lamp matte blk', raw_qty: 24, raw_price: 24.1, raw_code: 'LMP-100', why: 'Exact SKU in the description — matches outright.' },
      { n: 2, raw_name: 'Cable tray, steel, 1m', raw_qty: 100, raw_price: 7.4, raw_code: '', why: 'No code, but the words all match one product.' },
      { n: 3, raw_name: 'Cable clips 8mm 100pc', raw_qty: 20, raw_price: 1.95, raw_code: '', why: 'Abbreviated and reordered — fuzzy, but unambiguous.' },
      { n: 4, raw_name: 'Desk lamp matte black', raw_qty: 6, raw_price: 23.4, raw_code: '', why: 'The SAME product as line 1, at a different agreed price. Both lines are correct and both must survive.' },
    ],
  },
  {
    id: 'd2', number: 'AL-2026-5512', supplier_id: 's2', date: '2026-10-07',
    currency: 'EUR', status: 'new', layout: 'Alpine Logistics · spreadsheet',
    lines: [
      { n: 1, raw_name: 'Shelf oak 80', raw_qty: 12, raw_price: 61.0, raw_code: '', why: 'Terse. Two oak shelves exist (80cm and 120cm) — the size disambiguates it.' },
      { n: 2, raw_name: 'Shelf oak', raw_qty: 4, raw_price: 73.0, raw_code: '', why: 'AMBIGUOUS on purpose: could be either shelf. Goes to the review queue rather than being guessed.' },
      { n: 3, raw_name: 'Pendant lamp brass', raw_qty: 8, raw_price: 78.0, raw_code: '', why: 'Clean fuzzy match.' },
      { n: 4, raw_name: 'Felt pad chair x4', raw_qty: 50, raw_price: 3.1, raw_code: '', why: 'Word order scrambled, pack size written differently.' },
      { n: 5, raw_name: 'Assembly service, per unit', raw_qty: 12, raw_price: 5.0, raw_code: '', why: 'NOT IN THE CATALOGUE — a service line. Must be flagged, not forced onto a product.' },
    ],
  },
  {
    id: 'd3', number: 'PT/INV/99120', supplier_id: 's3', date: '2026-10-07',
    currency: 'USD', status: 'new', layout: 'Pacific Trading · PDF, EAN column',
    lines: [
      { n: 1, raw_name: 'LED STRIP 5M WARM', raw_qty: 60, raw_price: 14.5, raw_code: '4001234000026', why: 'EAN present — the strongest signal, beats the name entirely.' },
      { n: 2, raw_name: 'LED strp 5m warm white', raw_qty: 12, raw_price: 14.2, raw_code: '', why: 'Typo in "strip". Edit distance still carries it.' },
      { n: 3, raw_name: 'Desk Lamp - Matte Black', raw_qty: 10, raw_price: 24.6, raw_code: '', why: 'Different punctuation and casing; normalisation handles it.' },
    ],
  },
];

export async function isSeeded() {
  return (await db.getMeta('seeded')) === true;
}

export async function seed({ force = false } = {}) {
  if (!force && (await isSeeded())) return false;
  if (force) await db.reset();

  await db.put('companies', [{ id: 'co1', name: 'Demo Distribution', currency: 'EUR', accounts: ACCOUNTS }], { reason: 'seed' });
  await db.put('suppliers', SUPPLIERS, { reason: 'seed' });
  await db.put('products', PRODUCTS, { reason: 'seed' });
  await db.put('customers', CUSTOMERS, { reason: 'seed' });
  await db.put('orders', ORDERS, { reason: 'seed' });
  await db.put('documents', DOCUMENTS.map((d) => ({
    ...d,
    lines: d.lines.map((l) => ({ ...l, status: 'pending', product_id: null, confidence: 0, candidates: [] })),
  })), { reason: 'seed' });

  // Opening stock, so the ledger balances from the start rather than appearing
  // to conjure inventory out of nothing.
  const openingValue = PRODUCTS.reduce((sum, p) => sum + p.stock * p.cost, 0);
  await db.put('ledger', [{
    id: 'l1', date: '2026-09-01', memo: 'Opening balances', ref: null, posted_by: 'seed',
    lines: [
      { account: ACCOUNTS.INVENTORY.code, name: ACCOUNTS.INVENTORY.name, debit: round(openingValue), credit: 0 },
      { account: ACCOUNTS.PAYABLES.code, name: ACCOUNTS.PAYABLES.name, debit: 0, credit: round(openingValue) },
    ],
  }], { reason: 'seed' });

  await db.setMeta('seeded', true);
  return true;
}

export const round = (n) => Math.round(n * 100) / 100;
