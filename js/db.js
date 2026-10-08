/**
 * The store. IndexedDB, local-first, no server.
 *
 * Two things here are load-bearing.
 *
 * 1. THE MASKING BOUNDARY. `read()` applies field masking before any screen
 *    sees a record. In a client/server ERP this hook lives in the API's
 *    response serialiser; there is no server here, so it sits at the
 *    repository boundary instead. Either way it is central, which is what
 *    makes a new screen protected by default — the author of the screen does
 *    nothing to get it right and cannot forget.
 *
 *    `readRaw()` exists for the few callers that legitimately need unmasked
 *    values: the ledger posting arithmetic, the matcher, the KPI maths. It is
 *    named so that using it is a visible decision.
 *
 * 2. THE OUTBOX. Every write is also appended to an `outbox` store with a
 *    monotonic sequence. Nothing reads it in this demo — there is no server to
 *    sync with — but it is the shape a local-first app needs in order to
 *    become one later, and it doubles as an audit log. See docs/ARCHITECTURE.md.
 */

const DB_NAME = 'universal-erp';
const DB_VERSION = 1;

export const STORES = [
  'companies', 'suppliers', 'customers', 'products', 'orders',
  'documents', 'stock_moves', 'ledger', 'outbox', 'meta',
];

let _db = null;

export function open() {
  if (_db) return Promise.resolve(_db);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of STORES) {
        if (db.objectStoreNames.contains(name)) continue;
        if (name === 'outbox') {
          db.createObjectStore(name, { keyPath: 'seq', autoIncrement: true });
        } else if (name === 'meta') {
          db.createObjectStore(name);
        } else {
          db.createObjectStore(name, { keyPath: 'id' });
        }
      }
    };
    req.onsuccess = () => { _db = req.result; resolve(_db); };
    req.onerror = () => reject(req.error);
  });
}

function tx(storeNames, mode) {
  return open().then((db) => db.transaction(storeNames, mode));
}

const done = (transaction) =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });

const request = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

/* ── Reads ──────────────────────────────────────────────────────────────── */

/** Unmasked. For arithmetic and matching only — never for rendering. */
export async function readRaw(store, id) {
  const t = await tx([store], 'readonly');
  return request(t.objectStore(store).get(id));
}

export async function listRaw(store) {
  const t = await tx([store], 'readonly');
  return request(t.objectStore(store).getAll());
}

/**
 * Masked read. This is what screens use.
 * `session` is the current principal; `{ can }` is all that is needed.
 */
export async function read(store, id, session) {
  const { mask } = await import('./contract/masking.js');
  const row = await readRaw(store, id);
  return row == null ? row : mask(row, session.can);
}

export async function list(store, session, { filter } = {}) {
  const { mask } = await import('./contract/masking.js');
  let rows = await listRaw(store);
  if (filter) rows = rows.filter(filter);
  return mask(rows, session.can);
}

/* ── Writes ─────────────────────────────────────────────────────────────── */

let _seq = 0;

/**
 * Writes records and appends one outbox entry per record, in a single
 * transaction. If the outbox append fails the data write rolls back with it —
 * a change that is not in the log did not happen.
 */
export async function put(store, records, { reason = 'edit', actor = null } = {}) {
  const rows = Array.isArray(records) ? records : [records];
  const t = await tx([store, 'outbox'], 'readwrite');
  const os = t.objectStore(store);
  const outbox = t.objectStore('outbox');
  const at = new Date().toISOString();

  for (const row of rows) {
    os.put(row);
    outbox.add({
      store, op: 'put', id: row.id, reason, actor, at,
      // The local ordering a server would reconcile against.
      local: ++_seq,
    });
  }
  await done(t);
  return rows;
}

export async function remove(store, id, { reason = 'delete', actor = null } = {}) {
  const t = await tx([store, 'outbox'], 'readwrite');
  t.objectStore(store).delete(id);
  t.objectStore('outbox').add({
    store, op: 'delete', id, reason, actor,
    at: new Date().toISOString(), local: ++_seq,
  });
  await done(t);
}

/** Several stores, one transaction. Posting a document touches documents,
 *  products, stock_moves and ledger — and must be all or nothing. */
export async function transact(storeNames, fn, { reason = 'batch', actor = null } = {}) {
  const t = await tx([...new Set([...storeNames, 'outbox'])], 'readwrite');
  const outbox = t.objectStore('outbox');
  const at = new Date().toISOString();

  const api = {
    put(store, row) {
      t.objectStore(store).put(row);
      outbox.add({ store, op: 'put', id: row.id, reason, actor, at, local: ++_seq });
    },
    get(store, id) {
      return request(t.objectStore(store).get(id));
    },
    all(store) {
      return request(t.objectStore(store).getAll());
    },
  };

  const result = await fn(api);
  await done(t);
  return result;
}

/* ── Meta + lifecycle ───────────────────────────────────────────────────── */

export async function getMeta(key) {
  const t = await tx(['meta'], 'readonly');
  return request(t.objectStore('meta').get(key));
}

export async function setMeta(key, value) {
  const t = await tx(['meta'], 'readwrite');
  t.objectStore('meta').put(value, key);
  await done(t);
}

export async function outboxTail(limit = 25) {
  const rows = await listRaw('outbox');
  return rows.slice(-limit).reverse();
}

/** Wipes everything, so the demo can be reset to a known state. */
export async function reset() {
  const t = await tx(STORES, 'readwrite');
  for (const name of STORES) t.objectStore(name).clear();
  await done(t);
  _seq = 0;
}
