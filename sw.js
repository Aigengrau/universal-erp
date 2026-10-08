/**
 * Service worker.
 *
 * Cache-first for the app shell, because the shell is versioned: a new release
 * changes CACHE and the old one is dropped wholesale. There is nothing to
 * revalidate — every file here is static, and the data lives in IndexedDB
 * rather than being fetched.
 *
 * Offline support is a genuine requirement rather than a badge: the warehouse
 * screen is used in a building with bad signal, and a stock count that stops
 * working in the racking is a stock count nobody finishes.
 */

const CACHE = 'universal-erp-v1';

const SHELL = [
  './',
  'index.html',
  'css/app.css',
  'manifest.webmanifest',
  'icons/icon.svg',
  'js/main.js',
  'js/db.js',
  'js/seed.js',
  'js/matcher.js',
  'js/posting.js',
  'js/contract/capabilities.js',
  'js/contract/roles.js',
  'js/contract/masking.js',
  'js/contract/nav.js',
  'js/lib/dom.js',
  'js/lib/fmt.js',
  'js/lib/session.js',
  'js/lib/table.js',
  'js/modules/dashboard.js',
  'js/modules/orders.js',
  'js/modules/customers.js',
  'js/modules/products.js',
  'js/modules/purchasing.js',
  'js/modules/intake.js',
  'js/modules/warehouse.js',
  'js/modules/ledger.js',
  'js/modules/admin.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      // addAll is atomic — one missing file fails the install rather than
      // leaving a half-cached shell that breaks only when offline.
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;

  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      return fetch(request).catch(() => {
        // A navigation that misses the cache while offline still gets the app,
        // which then renders from IndexedDB.
        if (request.mode === 'navigate') return caches.match('index.html');
        throw new Error('offline and not cached');
      });
    }),
  );
});
