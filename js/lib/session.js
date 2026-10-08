/**
 * The current viewer.
 *
 * In a real deployment this is assembled on the server from the session, and
 * the client is never trusted to assert its own capabilities. Here the role is
 * switchable from the header, because the switch IS the demo — it is the
 * fastest way to see that authorisation is one contract rather than a
 * scattering of conditionals.
 *
 * The honest caveat, stated in the UI as well as here: in this app the mask
 * runs on the client, so switching roles is a demonstration of the mechanism,
 * not a security boundary. The mechanism is identical; only its side of the
 * wire differs. In the server version the masked fields never reach the
 * browser at all — which is the whole reason masking belongs on output.
 */

import { ROLES, effectiveCapabilities } from '../contract/roles.js';
import { maskedGroupsFor, maskedKeysFor } from '../contract/masking.js';

const STORAGE_KEY = 'universal-erp:role';
const listeners = new Set();

let current = null;

function build(roleId, overrides = {}) {
  const role = ROLES[roleId] ? roleId : 'owner';
  const capabilities = effectiveCapabilities({ role, ...overrides });
  const can = (capability) => capabilities.has(capability);

  return {
    userId: `demo:${role}`,
    role,
    label: ROLES[role].label,
    blurb: ROLES[role].blurb,
    capabilities,
    granted: overrides.granted ?? [],
    revoked: overrides.revoked ?? [],
    can,
    /** Field names this viewer loses — shown as a note under each table. */
    get maskedKeys() { return maskedKeysFor(can); },
    /** The capabilities behind them: shorter and friendlier for a human. */
    get maskedGroups() { return maskedGroupsFor(can); },
  };
}

export function init() {
  let stored = null;
  try {
    stored = localStorage.getItem(STORAGE_KEY);
  } catch {
    // Private mode, or site data blocked. The app must still work — the
    // default role is simply not remembered between visits.
  }
  current = build(stored ?? 'owner');
  return current;
}

export const get = () => current ?? init();

export function setRole(roleId, overrides = {}) {
  current = build(roleId, overrides);
  try {
    localStorage.setItem(STORAGE_KEY, current.role);
  } catch {
    // Not fatal; see init().
  }
  for (const fn of listeners) fn(current);
  return current;
}

export function onChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Guards an action. Throws, rather than returning false, so a missing `if`
 * cannot turn a permission check into a no-op — a check whose result can be
 * ignored is not a check.
 */
export function require(capability) {
  const session = get();
  if (!session.can(capability)) {
    const err = new Error(`Not permitted: requires "${capability}"`);
    err.capability = capability;
    throw err;
  }
  return session;
}
