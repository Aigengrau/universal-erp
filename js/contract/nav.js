/**
 * Navigation, generated from capabilities.
 *
 * The nav is not a separate list that happens to agree with the permissions —
 * it is derived from them, so the two cannot drift. The bug this prevents is
 * the ordinary one: a screen is added, its guard is set correctly, and the menu
 * entry is left visible to everyone, so users click through to a refusal. Or
 * the reverse, which is worse: the guard is forgotten and the menu is the only
 * thing hiding the screen.
 */

export const NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: '◉', requires: 'view:dashboard' },
  { id: 'orders', label: 'Sales orders', icon: '▤', requires: 'view:sales' },
  { id: 'customers', label: 'Customers', icon: '◎', requires: 'view:customers' },
  { id: 'products', label: 'Catalogue', icon: '▦', requires: 'view:catalog' },
  { id: 'purchasing', label: 'Purchasing', icon: '⇄', requires: 'view:purchasing' },
  { id: 'intake', label: 'Document intake', icon: '⇥', requires: 'view:intake', badge: 'review' },
  { id: 'warehouse', label: 'Warehouse', icon: '▣', requires: 'view:warehouse' },
  { id: 'ledger', label: 'Ledger', icon: '≡', requires: 'view:ledger' },
  { id: 'admin', label: 'Roles & access', icon: '⚙', requires: 'view:admin' },
];

export const navFor = (can) => NAV.filter((item) => can(item.requires));

/** The guard for a screen id — the same capability that reveals its menu
 *  entry, so there is one source and no second list to keep in step. */
export function guardFor(screenId) {
  const item = NAV.find((n) => n.id === screenId);
  return item ? item.requires : null;
}

/** The first screen this viewer is allowed to open. A warehouse user has no
 *  dashboard, so "go home" cannot mean a fixed route. */
export const landingFor = (can) => navFor(can)[0]?.id ?? null;
