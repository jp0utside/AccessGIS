// A small static server that behaves like GitHub Pages, for checking a build before it is
// deployed: the site sits under a sub-path, a folder is served from its index.html, a folder
// address without the closing slash is redirected to the one with it, and an address with no
// file gets 404.html with status 404. There is no fallback to index.html. Text files are sent
// gzipped, as GitHub Pages sends them.
//
//   npx tsx scripts/serve-pages.ts [folder] [base] [port]     (dist, /AccessGIS/, 4174)

import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.geojson': 'application/geo+json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
};

/** Gzipped copies, made once per file. */
const zips = new Map<string, Buffer>();
function zipped(file: string): Buffer {
  let body = zips.get(file);
  if (!body) zips.set(file, (body = gzipSync(readFileSync(file))));
  return body;
}

const root = path.resolve(process.argv[2] ?? 'dist');
const base = '/' + (process.argv[3] ?? '/AccessGIS/').replace(/^\/+|\/+$/g, '') + '/';
const port = Number(process.argv[4] ?? 4174);

createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const send = (status: number, file: string): void => {
    const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
    // Text is sent gzipped when the browser takes it, as GitHub Pages sends it.
    const zip =
      !/^(font|image)\//.test(type) && /\bgzip\b/.test(String(request.headers['accept-encoding']));
    const body = zip ? zipped(file) : readFileSync(file);
    response.writeHead(status, {
      'content-type': type,
      'content-length': body.length,
      'cache-control': 'no-store',
      ...(zip ? { 'content-encoding': 'gzip' } : {}),
    });
    response.end(body);
  };
  const notFound = (): void => {
    const page = path.join(root, '404.html');
    if (existsSync(page)) send(404, page);
    else response.writeHead(404).end('Not found');
  };
  // The site answers under its base only, as a project site does.
  if (url.pathname === base.slice(0, -1)) {
    response.writeHead(301, { location: base + url.search }).end();
    return;
  }
  if (!url.pathname.startsWith(base)) return notFound();
  const relative = decodeURIComponent(url.pathname.slice(base.length));
  const file = path.join(root, relative);
  if (!file.startsWith(root)) return notFound();
  if (existsSync(file) && statSync(file).isDirectory()) {
    if (!url.pathname.endsWith('/')) {
      response.writeHead(301, { location: url.pathname + '/' + url.search }).end();
      return;
    }
    const index = path.join(file, 'index.html');
    return existsSync(index) ? send(200, index) : notFound();
  }
  return existsSync(file) ? send(200, file) : notFound();
}).listen(port, () => {
  console.log('Serving ' + root + ' at http://localhost:' + port + base);
});
