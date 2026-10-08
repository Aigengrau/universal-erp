#!/usr/bin/env node
/**
 * Import smoke test.
 *
 *   node scripts/smoke.mjs
 *
 * With no build step there is no compiler to catch a syntax error or a
 * mistyped import path — the first you hear of it is a blank screen. This
 * imports every file in the application, asserts each screen exports the
 * `render` the router expects, and checks the service worker precaches all of
 * them.
 *
 * Screen modules reach for `document` only inside functions, so importing them
 * in Node is safe; a minimal global shim covers anything that touches the
 * environment at module scope, and needing more than that shim is itself a bug
 * worth hearing about.
 */

import { readdir, readFile } from 'node:fs/promises';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';

const ROOT = new URL('../', import.meta.url);
const ROOT_DIR = fileURLToPath(ROOT);
const JS_DIR = fileURLToPath(new URL('js/', ROOT));

// Minimal browser shims, so an accidental module-scope DOM access does not
// fail this test for the wrong reason.
globalThis.window ??= globalThis;
globalThis.localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };
globalThis.indexedDB ??= {
  open: () => { throw new Error('indexedDB is not available in Node'); },
};

const SCREENS = [
  'dashboard', 'orders', 'customers', 'products',
  'purchasing', 'intake', 'warehouse', 'ledger', 'admin',
];

/**
 * The entry point is excluded from the import sweep: its whole job is to boot
 * the application on import, which is right in a browser and meaningless here.
 * It is still checked — by index.html's reference list below, and by the
 * service-worker shell list.
 */
const NOT_IMPORTABLE = new Set(['js/main.js']);

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(path)));
    else if (entry.name.endsWith('.js')) out.push(path);
  }
  return out;
}

const rel = (file) => relative(ROOT_DIR, file).split('\\').join('/');

let failed = 0;
const ok = (msg) => console.log(`  ✓ ${msg}`);
const bad = (msg, err) => { failed++; console.log(`  ✗ ${msg}\n      ${err}`); };

/* ── Every module imports ───────────────────────────────────────────────── */

console.log('\nimporting every module');

const files = (await walk(JS_DIR)).sort();

for (const file of files) {
  const path = rel(file);
  if (NOT_IMPORTABLE.has(path)) {
    console.log(`  – ${path} (entry point, not imported)`);
    continue;
  }
  try {
    await import(pathToFileURL(file).href);
    ok(path);
  } catch (err) {
    bad(path, err.message);
  }
}

/* ── Every screen honours the router's contract ─────────────────────────── */

console.log('\nscreen contract');

for (const screen of SCREENS) {
  try {
    const mod = await import(new URL(`js/modules/${screen}.js`, ROOT).href);
    if (typeof mod.render !== 'function') throw new Error('does not export render()');
    ok(`${screen} exports render()`);
  } catch (err) {
    bad(screen, err.message);
  }
}

/* ── The service worker precaches everything that ships ─────────────────── */

console.log('\nservice worker shell list');

try {
  const sw = await readFile(new URL('sw.js', ROOT), 'utf8');
  // A module missing from the shell list works online and 404s offline — the
  // worst kind of bug, because it only appears where you cannot debug it.
  const missing = files.map(rel).filter((p) => !sw.includes(`'${p}'`));
  if (missing.length) throw new Error(`not precached: ${missing.join(', ')}`);
  ok(`all ${files.length} modules precached`);
} catch (err) {
  bad('sw.js', err.message);
}

/* ── index.html references files that exist ─────────────────────────────── */

console.log('\nindex.html references');

try {
  const html = await readFile(new URL('index.html', ROOT), 'utf8');
  const refs = [...html.matchAll(/(?:src|href)="([^"#:]+)"/g)]
    .map((m) => m[1])
    .filter((p) => !p.startsWith('data:'));

  for (const ref of refs) {
    await readFile(new URL(ref, ROOT));
  }
  ok(`${refs.length} referenced file(s) exist`);
} catch (err) {
  bad('index.html', err.message);
}

console.log(`\n${'─'.repeat(58)}`);
console.log(failed ? `${failed} problem(s)` : 'all clear');
process.exit(failed ? 1 : 0);
