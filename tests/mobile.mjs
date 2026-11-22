// Mobile layout audit: node tests/mobile.mjs [tag]   (vite preview of a build:test on URL, default :4173)
// Screens x viewports (5 portrait phones, 1 landscape phone, Telegram webview with safe-area insets).
// Checks: interactive elements inside the viewport, tap targets >= 44px (hit box incl. ::before expansion via data-hit),
// no horizontal overflow in sheets, no tiny text (< 11px), HUD / dock / guide card / tool bar do not overlap.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
const URL = process.env.URL || 'http://localhost:4173/';
const TAG = process.argv[2] || 'after';
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
const out = 'screenshots/mobile'; mkdirSync(out, { recursive: true });
const VPS = [
  ['360x640', 360, 640], ['375x667', 375, 667], ['390x844', 390, 844], ['412x915', 412, 915], ['430x932', 430, 932], ['land_844x390', 844, 390], ['tg_390x844', 390, 844, true],
].filter(v => !ONLY || ONLY.includes(v[0]));
const TG_MOCK = `window.Telegram = { WebApp: { initData: '', initDataUnsafe: { user: { id: 555000111, first_name: 'Uma', username: 'uma' } }, platform: 'ios', version: '8.0', colorScheme: 'dark',
  themeParams: { bg_color: '#17212b', text_color: '#f5f5f5', button_color: '#5288c1', secondary_bg_color: '#232e3c' },
  safeAreaInset: { top: 47, bottom: 34, left: 0, right: 0 }, contentSafeAreaInset: { top: 46, bottom: 0, left: 0, right: 0 }, viewportHeight: 844, viewportStableHeight: 844, isExpanded: true,
  isVersionAtLeast: () => true, ready() {}, expand() {}, disableVerticalSwipes() {}, setHeaderColor() {}, setBackgroundColor() {}, setBottomBarColor() {}, onEvent() {}, offEvent() {},
  openTelegramLink() {}, openLink() {}, BackButton: { show() {}, hide() {}, onClick() {}, offClick() {} }, HapticFeedback: { impactOccurred() {}, notificationOccurred() {}, selectionChanged() {} },
  CloudStorage: { setItem(k, v, cb) { cb && cb(null, true); }, getItem(k, cb) { cb(null, ''); }, getItems(ks, cb) { cb(null, {}); }, removeItem(k, cb) { cb && cb(null, true); }, getKeys(cb) { cb(null, []); } } } };`;

const AUDIT = () => {
  const vw = innerWidth, vh = innerHeight; const issues = [];
  const vis = el => { const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return null; const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity === 0) return null;
    for (let p = el; p; p = p.parentElement) { const c = getComputedStyle(p); if (c.display === 'none' || c.visibility === 'hidden' || +c.opacity === 0) return null; } return r; };
  const name = el => (el.id ? '#' + el.id : '') + (el.dataset?.a ? `[${el.dataset.a}${el.dataset.t ? ':' + el.dataset.t : ''}${el.dataset.nav ? ':' + el.dataset.nav : ''}]` : '') + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '') + ' "' + (el.textContent || '').trim().slice(0, 18) + '"';
  const inScroller = el => { for (let p = el.parentElement; p; p = p.parentElement) { const c = getComputedStyle(p); if (/(auto|scroll)/.test(c.overflowX + c.overflowY) && (p.scrollWidth > p.clientWidth + 1 || p.scrollHeight > p.clientHeight + 1)) return p; } return null; };
  const ctrls = [...document.querySelectorAll('button, [data-a], input, select, a.link, .seed, #nav button')].filter(e => !e.closest('#splash.gone'));
  const small = [], off = [];
  for (const el of ctrls) {
    const r = vis(el); if (!r) continue;
    if (el.closest('[aria-hidden="true"]')) continue;
    const sc = inScroller(el);
    if (!sc && (r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1)) off.push(name(el) + ` @${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    if (sc) { const s = sc.getBoundingClientRect(); if (r.top < s.top - 1 || r.bottom > s.bottom + 1 || r.left < s.left - 1 || r.right > s.right + 1) continue; } // partly scrolled out: measured when scrolled into view
    if (el.tagName === 'INPUT' || el.tagName === 'SELECT') { if (r.height < 40) small.push(name(el) + ` ${Math.round(r.width)}x${Math.round(r.height)}`); continue; }
    // only controls that are tappable right now (topmost at their centre), measured by probing the real hit area
    // (pseudo-element hit expansions count, neighbours stealing the touch do not)
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2; const own = (x, y) => { const t = document.elementFromPoint(x, y); return !!t && (t === el || el.contains(t)); };
    if (cx < 0 || cy < 0 || cx > vw || cy > vh || !own(cx, cy)) continue;
    const d = 21.5; const clampX = x => Math.min(vw - 0.5, Math.max(0.5, x)), clampY = y => Math.min(vh - 0.5, Math.max(0.5, y));
    const okX = own(clampX(cx - d), cy) && own(clampX(cx + d), cy), okY = own(cx, clampY(cy - d)) && own(cx, clampY(cy + d));
    if (!okX || !okY) small.push(name(el) + ` ${Math.round(r.width)}x${Math.round(r.height)}`);
  }
  if (off.length) issues.push({ k: 'offscreen', n: off.length, list: off.slice(0, 12) });
  if (small.length) issues.push({ k: 'tap<44', n: small.length, list: small.slice(0, 14) });
  const body = document.querySelector('.sheet.show .sheet-body'); if (body && body.scrollWidth > body.clientWidth + 2) issues.push({ k: 'sheet-hscroll', n: body.scrollWidth - body.clientWidth });
  const sheetCard = document.querySelector('.sheet.show .sheet-card'); if (sheetCard) { const r = sheetCard.getBoundingClientRect(); if (r.top < -1 || r.bottom > vh + 1 || r.left < -1 || r.right > vw + 1) issues.push({ k: 'sheet-clipped', r: [r.left, r.top, r.right, r.bottom].map(Math.round) }); }
  const tiny = []; for (const el of document.querySelectorAll('#hud *, #nav *, .sheet.show *, #tut *, #goal *, #tool *')) { if (!el.childNodes.length || ![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) continue; const r = vis(el); if (!r) continue; const fs = parseFloat(getComputedStyle(el).fontSize); if (fs < 11) tiny.push(name(el) + ' ' + fs + 'px'); }
  if (tiny.length) issues.push({ k: 'text<11px', n: tiny.length, list: tiny.slice(0, 10) });
  const box = sel => { const e = document.querySelector(sel); return e ? vis(e) : null; };
  const pairs = [['#hud .bar', '#nav'], ['#goal', '#nav'], ['#tut .card', '#nav'], ['#tut .card', '#hud .bar'], ['#tool', '#nav'], ['#goal', '#hud .bar']];
  for (const [a, b] of pairs) { const A = box(a), B = box(b); if (A && B) { const ix = Math.min(A.right, B.right) - Math.max(A.left, B.left), iy = Math.min(A.bottom, B.bottom) - Math.max(A.top, B.top); if (ix > 2 && iy > 2) issues.push({ k: 'overlap', a, b, px: [Math.round(ix), Math.round(iy)] }); } }
  return issues;
};

const b = await chromium.launch(); const report = {}; const errs = [];
for (const [vtag, w, h, tg] of VPS) {
  const land = w > h;
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  if (tg) await ctx.route('https://telegram.org/js/telegram-web-app.js*', r => r.fulfill({ contentType: 'text/javascript', body: TG_MOCK }));
  const p = await ctx.newPage(); p.on('pageerror', e => errs.push(vtag + ' ' + e.message));
  const R = report[vtag] = {};
  const shot = async (n) => { await p.waitForTimeout(450); R[n] = await p.evaluate(AUDIT); await p.screenshot({ path: `${out}/${TAG}_${vtag}_${n}.png` }); };
  const click = async sel => { await p.evaluate(s => document.querySelector(s)?.click(), sel); await p.waitForTimeout(500); };
  await p.goto(URL + '?debug=1'); await p.waitForSelector('#splash.ready', { timeout: 30000 }); await shot('01_splash');
  await p.click('#play', { force: true }); await p.waitForTimeout(1600); await shot('02_guide');
  await p.evaluate(() => { document.querySelector('[data-a="tut-skip"]')?.click(); window.__mcc?.guide?.skip?.(); }); await p.waitForTimeout(400);
  // a mid-game colony: level 5, lab, pen, bakery, coins
  await p.evaluate(() => { const S = window.__mcc.S; S.xp = 380; S.level = 6; S.revealed = 6; S.coins = 60000; S.mars = 500; S.rp = 400; for (const t of ['lab', 'pen', 'bakery', 'mining']) window.__mcc.act.build(t); });
  await p.waitForTimeout(600); await shot('03_hud');
  const plot = await p.evaluate(() => { const o = window.__mcc.S.objects.find(x => x.t === 'plot' && !x.crop); return o ? window.__mcc.atObj(o) : null; });
  if (plot) { await p.evaluate(() => { window.__mcc.S.lastSeed = 'wheat'; }); await p.mouse.click(plot.x, plot.y - 6); await p.waitForTimeout(500); await shot('04_tool'); await p.evaluate(() => document.querySelector('[data-a="tool-x"], #tool .x')?.click()); }
  for (const [n, sel] of [['05_build', '[data-nav="build"]'], ['06_market', '[data-nav="market"]'], ['07_missions', '[data-nav="missions"]'], ['08_community', '[data-nav="community"]']]) {
    await click(sel); if (!(await p.evaluate(() => !!document.querySelector('.sheet.show')))) await p.evaluate(a => window.__mcc.act && document.querySelector(`[data-a="${a}"]`)?.click(), sel.match(/"(.+)"/)[1]);
    await shot(n); await click('.sheet.show [data-a="close"]');
  }
  await click('[data-nav="community"]'); await click('[data-a="tab"][data-t="guilds"]'); await shot('09_guilds'); await click('[data-a="tab"][data-t="referral"]'); await shot('10_referral'); await click('.sheet.show [data-a="close"]');
  await click('[data-a="research"]'); if (!(await p.evaluate(() => !!document.querySelector('.sheet.show')))) { const l = await p.evaluate(() => window.__mcc.at('lab')); if (l) await p.mouse.click(l.x, l.y); await p.waitForTimeout(500); }
  await shot('11_research'); await click('.sheet.show [data-a="close"]');
  await click('[data-a="wallet"]'); await shot('12_wallet'); await click('.sheet.show [data-a="close"]');
  await click('[data-a="storage"]'); await shot('13_storage'); await click('.sheet.show [data-a="close"]');
  await click('[data-a="map"]'); await shot('14_map'); await click('.sheet.show [data-a="close"]');
  await ctx.close();
  const sum = Object.entries(R).map(([k, v]) => `${k}:${v.map(i => i.k + (i.n ? '(' + i.n + ')' : '')).join(',') || 'ok'}`).join('  ');
  console.log(vtag, sum);
}
writeFileSync(`${out}/${TAG}_report.json`, JSON.stringify(report, null, 1));
if (errs.length) console.log('ERRORS', errs);
await b.close();
