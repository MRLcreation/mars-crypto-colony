// Tiny zero-dependency static server for the production build (used by Railway: `npm start`).
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
const ROOT = join(process.cwd(), 'dist'); const PORT = process.env.PORT || 8080;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon', '.webm': 'video/webm' };
http.createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html';
    // TON Connect manifest: if public/tonconnect-manifest.json still has the placeholder URL, serve one built from the
    // request host (or PUBLIC_URL) so wallets always see the real deploy URL. Edit the file to pin it instead.
    if (p === '/tonconnect-manifest.json') {
      const raw = await readFile(join(ROOT, 'tonconnect-manifest.json'), 'utf8').catch(() => '{}');
      if (raw.includes('YOUR-DEPLOY-URL') || process.env.PUBLIC_URL) {
        const base = (process.env.PUBLIC_URL || `https://${req.headers['x-forwarded-host'] || req.headers.host}`).replace(/\/$/, '');
        const m = { ...JSON.parse(raw.replaceAll('https://YOUR-DEPLOY-URL', base)), url: base };
        res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': 'no-cache' }); return res.end(JSON.stringify(m));
      }
      res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': 'no-cache' }); return res.end(raw);
    }
    let f = normalize(join(ROOT, p)); if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
    try { if (!(await stat(f)).isFile()) throw 0; } catch { f = join(ROOT, 'index.html'); }
    const body = await readFile(f); const ext = extname(f);
    res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=604800',
      'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin' });
    res.end(body);
  } catch (e) { res.writeHead(500); res.end('error'); }
}).listen(PORT, () => console.log('Mars Crypto Colony on :' + PORT));
