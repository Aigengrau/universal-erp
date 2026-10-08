/**
 * Formatting.
 *
 * One rule worth stating: amounts in different currencies are NEVER added
 * together anywhere in this application. `sumByCurrency` returns a map rather
 * than a number, and every total on every screen is rendered per currency.
 *
 * A single combined figure across EUR and USD is confidently meaningless, and
 * it is the kind of wrong answer that looks completely fine on a dashboard —
 * which is why the function signature makes it awkward to get wrong rather
 * than relying on everyone remembering.
 */

const MONEY = new Map();

function formatter(currency) {
  if (!MONEY.has(currency)) {
    MONEY.set(currency, new Intl.NumberFormat('en-GB', {
      style: 'currency', currency, currencyDisplay: 'narrowSymbol',
      minimumFractionDigits: 2, maximumFractionDigits: 2,
    }));
  }
  return MONEY.get(currency);
}

export function money(amount, currency = 'EUR') {
  if (amount == null || Number.isNaN(Number(amount))) return '—';
  try {
    return formatter(currency).format(Number(amount));
  } catch {
    return `${Number(amount).toFixed(2)} ${currency}`;
  }
}

export const num = (n, digits = 0) =>
  n == null || Number.isNaN(Number(n))
    ? '—'
    : new Intl.NumberFormat('en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Number(n));

export const pct = (n) => (n == null ? '—' : `${Math.round(Number(n) * 100)}%`);

export function date(value) {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function dateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/**
 * Groups amounts by currency. Returns `Map<currency, total>`.
 *
 * Deliberately not `sum()`. The shape of the return value is the guard rail.
 */
export function sumByCurrency(rows, { amount, currency = () => 'EUR' }) {
  const out = new Map();
  for (const row of rows) {
    const cur = currency(row) ?? 'EUR';
    const value = Number(amount(row) ?? 0);
    if (!Number.isFinite(value)) continue;
    out.set(cur, Math.round(((out.get(cur) ?? 0) + value) * 100) / 100);
  }
  return out;
}

/** Renders a currency map as "€3,428.30 · $697.50" — never one combined total. */
export const moneyByCurrency = (map) =>
  map.size === 0 ? '—' : [...map].map(([cur, total]) => money(total, cur)).join('  ·  ');

/** A short, honest label for a confidence score. */
export function confidenceLabel(score) {
  if (score >= 0.98) return 'certain';
  if (score >= 0.9) return 'high';
  if (score >= 0.75) return 'medium';
  if (score >= 0.55) return 'low';
  return 'none';
}
