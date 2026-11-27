// Mars Crypto Colony production server: serves the built game (dist/), the player API (/api) and the admin panel (/admin).
// Works without a database too (static game only; the client then stays in offline/local-save mode).
import express from 'express';
import cookieParser from 'cookie-parser';
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initDb } from './db.mjs';
import api from './api.mjs';
import admin from './admin.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist'); const ADMIN_DIR = join(ROOT, 'admin');

export async function createApp({ databaseUrl = process.env.DATABASE_URL } = {}) {
  if (databaseUrl) await initDb(databaseUrl);
  else console.warn('DATABASE_URL not set: running without backend (static game only)');
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Railway edge proxy -> correct req.ip / req.secure
  app.use((req, res, next) => { res.set({ 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin' }); next(); });

  app.use('/api', express.json({ limit: '1mb' }), api);

  // Admin panel: static UI + JSON API. Never framed, never indexed.
  app.use('/admin', (req, res, next) => { res.set({ 'x-frame-options': 'DENY', 'x-robots-tag': 'noindex, nofollow',
    'content-security-policy': "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'" }); next(); });
  app.use('/admin/api', cookieParser(), admin);
  app.get('/admin', (req, res, next) => (req.originalUrl.endsWith('/') ? next() : res.redirect(301, '/admin/')));
  app.use('/admin', express.static(ADMIN_DIR, { index: 'index.html', maxAge: 0, setHeaders: r => r.set('cache-control', 'no-cache') }));

  // TON Connect manifest: built from PUBLIC_URL or the request host while the file still holds the placeholder.
  app.get('/tonconnect-manifest.json', async (req, res) => {
    const raw = await readFile(join(DIST, 'tonconnect-manifest.json'), 'utf8').catch(() => '{}');
    res.set({ 'access-control-allow-origin': '*', 'cache-control': 'no-cache' });
    if (raw.includes('YOUR-DEPLOY-URL') || process.env.PUBLIC_URL) {
      const base = (process.env.PUBLIC_URL || `https://${req.headers['x-forwarded-host'] || req.headers.host}`).replace(/\/$/, '');
      return res.json({ ...JSON.parse(raw.replaceAll('https://YOUR-DEPLOY-URL', base)), url: base });
    }
    res.type('application/json').send(raw);
  });

  app.use(express.static(DIST, { index: 'index.html', setHeaders: (res, p) => res.set('cache-control', p.endsWith('.html') ? 'no-cache' : 'public, max-age=604800') }));
  app.use(async (req, res) => {
    if (req.method !== 'GET' || req.path.startsWith('/api') || req.path.startsWith('/admin')) return res.status(404).json({ ok: false, error: 'not found' });
    try { res.set('cache-control', 'no-cache').type('html').send(await readFile(join(DIST, 'index.html'))); } catch { res.status(404).send('build missing: run npm run build'); }
  });
  // Last-resort error handler: malformed JSON / oversized bodies become JSON 4xx; anything else a JSON 500 (no HTML stack pages).
  app.use((err, req, res, _next) => {
    const status = Number(err?.status || err?.statusCode) || 500;
    if (status >= 500) console.error('server error', req.method, req.path, err);
    if (res.headersSent) return;
    const error = err?.type === 'entity.parse.failed' ? 'invalid JSON' : err?.type === 'entity.too.large' ? 'request too large' : status < 500 ? 'bad request' : 'server error';
    res.status(status >= 400 && status < 600 ? status : 500).json({ ok: false, error });
  });
  return app;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const PORT = process.env.PORT || 8080;
  createApp().then(app => app.listen(PORT, () => console.log('Mars Crypto Colony on :' + PORT))).catch(e => { console.error('startup failed', e); process.exit(1); });
}
