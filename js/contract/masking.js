/**
 * Field masking.
 *
 * THE RULE: masking happens on the way OUT, at the boundary where data leaves
 * the store and enters a screen.
 *
 * In a client/server ERP this hook lives in the API's response serialiser, so
 * a warehouse tablet never receives the cost and margin *bytes* — not receives
 * them and hides them. This app has no server, so the same hook sits at the
 * repository boundary in `db.js`: every read goes through `mask()` before any
 * screen sees it. The placement is the point. A screen cannot forget to hide a
 * column it was never given.
 *
 * Keys are DELETED, not blanked. A null tells the viewer that a value exists
 * and is being withheld, which is itself a disclosure — "this product has a
 * margin and you may not see it" is different information from "products have
 * no margin field for you".
 */

/**
 * Field name → the capability required to see it.
 *
 * ⚠️ NAME THESE PRECISELY. The registry is flat and strikes by key name at any
 * depth, which is what makes it hard to forget and also the one thing that
 * needs care. `supplier_name` is listed, but a bare `name` is not: `name` is
 * also a product's and a customer's own name, and a generic entry would blank
 * half the application for everyone without the supplier right. Too generic
 * breaks unrelated screens; too specific leaks through an alias.
 */
export const FIELD_CAPABILITY = {
  // What we paid
  cost: 'field:cost',
  unit_cost: 'field:cost',
  landed_cost: 'field:cost',

  // What we made
  margin: 'field:margin',
  margin_pct: 'field:margin',
  markup: 'field:margin',

  // Where we buy — commercially the most sensitive thing in an ERP
  supplier_id: 'field:supplier',
  supplier_code: 'field:supplier',
  supplier_name: 'field:supplier',
  /** The long form is gated by the same right as the short form. Otherwise the
   *  label is a way around the mask: "NW" means nothing to an outsider, while
   *  "Northern Wholesale GmbH" is the answer to "who do they buy from?" —
   *  which is the question the mask exists to prevent. */
  supplier_full_name: 'field:supplier',
  supplier_price: 'field:supplier',

  // Personal data
  email: 'field:contact',
  phone: 'field:contact',
};

/**
 * Removes every guarded key the viewer may not see, recursively.
 * `can` is a predicate: (capability) => boolean.
 */
export function mask(value, can, extra = {}) {
  const registry = extra === EMPTY ? FIELD_CAPABILITY : { ...FIELD_CAPABILITY, ...extra };
  const seen = new WeakSet();

  const walk = (v) => {
    if (v === null || typeof v !== 'object') return v;
    // Cycles are possible once records reference each other, and an infinite
    // recursion inside the security layer is a denial of service.
    if (seen.has(v)) return v;
    seen.add(v);

    if (Array.isArray(v)) return v.map(walk);
    if (v instanceof Date) return v;

    const out = {};
    for (const [key, val] of Object.entries(v)) {
      const required = registry[key];
      if (required && !can(required)) continue; // dropped entirely
      out[key] = walk(val);
    }
    return out;
  };

  return walk(value);
}

const EMPTY = Object.freeze({});

/** Which keys this viewer loses — drives the "hidden columns" note in the UI
 *  and the admin screen that explains why a field is missing. */
export function maskedKeysFor(can, extra = EMPTY) {
  const registry = extra === EMPTY ? FIELD_CAPABILITY : { ...FIELD_CAPABILITY, ...extra };
  return Object.entries(registry)
    .filter(([, cap]) => !can(cap))
    .map(([key]) => key)
    .sort();
}

/** The distinct capabilities behind the keys this viewer loses — a shorter,
 *  friendlier thing to show a human than twelve field names. */
export function maskedGroupsFor(can) {
  const groups = new Set(
    Object.entries(FIELD_CAPABILITY)
      .filter(([, cap]) => !can(cap))
      .map(([, cap]) => cap),
  );
  return [...groups].sort();
}
