// Serves the built app (dist/) the same way Vercel does (see vercel.json):
//   /            → redirect to /shop/ (customers; the owner app is only under /admin)
//   /shop        → redirect to /shop/
//   /shop/...    → the file if it exists, else the customer app (dist/shop/index.html)
//   anything else→ the file if it exists, else the owner app (dist/index.html)
// Usage: node scripts/serve-dist.mjs [--port 4173]
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { gzipSync } from 'node:zlib';

const ROOT = join(import.meta.dirname, '..', 'dist');
const portArg = process.argv.indexOf('--port');
const PORT = Number(portArg > 0 ? process.argv[portArg + 1] : process.env.PORT ?? 4173);
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

async function fileAt(p) {
  const full = normalize(join(ROOT, p));
  if (!full.startsWith(ROOT)) return null;
  try { return (await stat(full)).isFile() ? full : null; } catch { return null; }
}

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
  if (path === '/') { res.writeHead(307, { Location: '/shop/' }); res.end(); return; }
  if (path === '/shop') { res.writeHead(308, { Location: '/shop/' + (req.url?.slice(5) ?? '') }); res.end(); return; }
  const file = (await fileAt(path)) ?? (await fileAt(path.startsWith('/shop/') ? '/shop/index.html' : '/index.html'));
  if (!file) { res.writeHead(404); res.end('Not found'); return; }
  const headers = {
    'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
    'Permissions-Policy': 'camera=(self), microphone=(), geolocation=(self)',
    'X-Frame-Options': 'DENY',
  };
  if (/sw\.js$|index\.html$/.test(file)) headers['Cache-Control'] = 'no-cache';
  else if (/^\/(shop\/)?assets\//.test(path)) headers['Cache-Control'] = 'public, max-age=31536000, immutable';
  let body = await readFile(file);
  // Vercel compresses text files; do the same so speed measurements here are fair.
  if (/gzip/.test(String(req.headers['accept-encoding'])) && /\.(html|m?js|css|svg|json|webmanifest|txt)$/.test(file)) {
    body = gzipSync(body);
    headers['Content-Encoding'] = 'gzip';
    headers['Vary'] = 'Accept-Encoding';
  }
  res.writeHead(200, headers);
  res.end(body);
}).listen(PORT, () => console.log(`Serving dist/ on http://localhost:${PORT} (owner: /admin/, customer: /shop/)`));
