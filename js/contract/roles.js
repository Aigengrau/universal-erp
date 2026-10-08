/**
 * Roles — named bundles of capabilities, and nothing else.
 *
 * A role has no powers of its own and no code branches on it. When somebody
 * asks "can the warehouse see margin?", the answer is in this one table rather
 * than spread across every screen.
 *
 * It also makes the request that actually arrives cheap: "give this one
 * salesperson cost visibility" is a per-user grant, not a new role, not a code
 * change, and not a widening of every salesperson's access.
 */

export const ROLES = {
  owner: {
    label: 'Owner',
    blurb: 'Sees everything. The baseline to compare the others against.',
    capabilities: [
      'view:dashboard', 'view:sales', 'view:customers', 'view:catalog',
      'view:purchasing', 'view:intake', 'view:warehouse', 'view:ledger', 'view:admin',
      'order:create', 'order:confirm', 'doc:review', 'doc:post', 'stock:move',
      'field:cost', 'field:margin', 'field:supplier', 'field:contact',
    ],
  },

  sales: {
    label: 'Sales',
    blurb:
      'Sells and manages customers. Gets no cost and no margin — a salesperson ' +
      'who can see margin can discount to the floor.',
    capabilities: [
      'view:dashboard', 'view:sales', 'view:customers', 'view:catalog',
      'order:create',
      'field:contact',
    ],
  },

  purchasing: {
    label: 'Purchasing',
    blurb: 'Buys. Needs cost, margin and supplier identity; has no business in the customer book.',
    capabilities: [
      'view:dashboard', 'view:catalog', 'view:purchasing', 'view:intake', 'view:warehouse',
      'doc:review', 'stock:move',
      'field:cost', 'field:margin', 'field:supplier',
    ],
  },

  backoffice: {
    label: 'Back office',
    blurb:
      'Processes incoming documents and keeps the books. Sees cost because the ' +
      'ledger needs it, but never who we buy from.',
    capabilities: [
      'view:dashboard', 'view:sales', 'view:customers', 'view:catalog',
      'view:intake', 'view:ledger',
      'doc:review', 'doc:post',
      'field:cost', 'field:contact',
      // Deliberately no field:supplier. The books need the amount, not the source.
    ],
  },

  warehouse: {
    label: 'Warehouse',
    blurb:
      'Picks and receives. Deliberately bare: no cost, no margin, no supplier, ' +
      'no customer contact details — and because masking happens on output, it ' +
      'never receives those values at all.',
    capabilities: ['view:warehouse', 'view:catalog', 'stock:move'],
  },
};

export const ROLE_IDS = Object.keys(ROLES);

/**
 * The user's effective rights: their role's bundle, plus per-user grants,
 * minus per-user revocations. Revocation is applied last and wins — "this
 * particular person must not see margin" is a thing someone will need to say
 * about a user whose role otherwise includes it, and the alternative is
 * inventing a near-duplicate role every time it happens.
 */
export function effectiveCapabilities({ role, granted = [], revoked = [] }) {
  const caps = new Set(ROLES[role]?.capabilities ?? []);
  for (const c of granted) caps.add(c);
  for (const c of revoked) caps.delete(c);
  return caps;
}
