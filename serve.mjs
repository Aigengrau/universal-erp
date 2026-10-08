#!/usr/bin/env node
/**
 * A static file server for local development.
 *
 *   node serve.mjs          → http://localhost:8080
 *   node serve.mjs 3000
 *
 * The application needs a server only because ES modules and service workers
 * are blocked on `file://` by the same-origin policy. There is no build, no
 * bundler and no API — this hands over the files unchanged, which is exactly
 * what GitHub Pages will do in production.
 */

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)));
const PORT = Number(process.argv[2] ?? process.env.PORT ?? 8080);

/**
 * Correct types matter more here than usual: a browser refuses a module
 * served as text/plain, and refuses a service worker that is not JavaScript.
 * Both failures look like "the app is blank" rather than like a MIME problem.
 */
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`);
    let pathname = decodeURIComponent(url.pathname);
    if (pathname.endsWith('/')) pathname += 'index.html';

    // Resolve, then confirm the result is still inside ROOT. Without this a
    // request for /../../.ssh/id_ed25519 would be served happily.
    const target = resolve(join(ROOT, normalize(pathname)));
    if (target !== ROOT && !target.startsWith(ROOT + sep)) {
      res.writeHead(403, { 'content-type': 'text/plain' }).end('Forbidden');
      return;
    }

    const info = await stat(target).catch(() => null);
    if (!info || info.isDirectory()) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
      return;
    }

    const body = await readFile(target);
    res.writeHead(200, {
      'content-type': TYPES[extname(target).toLowerCase()] ?? 'application/octet-stream',
      'content-length': body.length,
      // No caching in development, or the service worker serves yesterday's
      // code back to you and you debug a file you already fixed.
      'cache-control': 'no-store',
      // The service worker must be allowed to control the whole origin.
      'service-worker-allowed': '/',
    });
    res.end(body);
  } catch (err) {
    res.writeHead(500, { 'content-type': 'text/plain' }).end(String(err.message));
  }
});

server.listen(PORT, () => {
  console.log(`Universal ERP → http://localhost:${PORT}`);
  console.log('Ctrl+C to stop.');
});
