/**
 * Capabilities — the atomic units of authorisation.
 *
 * Nothing in this application is gated by a role name. A role is only a named
 * bundle of capabilities; the nav is generated from them, every screen checks
 * them, and sensitive columns are stripped by the `field:*` ones.
 *
 * This list is the closed vocabulary. A grant that is not in it is a loud
 * error rather than a permission that silently never matches — which is the
 * version you debug weeks later, after someone has been locked out or, worse,
 * after a guard has quietly not been firing.
 */

export const CAPABILITIES = [
  // ── Section visibility — drives the nav and the screen guards ───────────
  'view:dashboard',
  'view:sales',
  'view:customers',
  'view:catalog',
  'view:purchasing',
  /**
   * Separate from `view:purchasing` on purpose. Document intake is shared by
   * purchasing and back-office; granting a clerk `view:purchasing` so they
   * could process invoices would also hand them supplier pricing and the
   * reorder board. A screen that serves two roles gets its own capability
   * rather than borrowing another role's.
   */
  'view:intake',
  'view:warehouse',
  'view:ledger',
  'view:admin',

  // ── Actions ────────────────────────────────────────────────────────────
  'order:create',
  'order:confirm',
  'doc:review',
  /** Posting writes to the books and to stock. Separated from reviewing so
   *  that "check the matches" and "commit the money" can be different people. */
  'doc:post',
  'stock:move',

  // ── Field-level reads ──────────────────────────────────────────────────
  'field:cost',
  'field:margin',
  'field:supplier',
  'field:contact',
];

const SET = new Set(CAPABILITIES);

export const isCapability = (value) => SET.has(value);

export function parseCapabilities(values) {
  const unknown = values.filter((v) => !isCapability(v));
  if (unknown.length) {
    throw new Error(
      `Unknown capabilities: ${unknown.join(', ')}. The vocabulary is closed — add it to capabilities.js first.`,
    );
  }
  return [...values];
}
