// Monkey test: random taps, drags, pinches/wheel and screen switches for DURATION seconds (default 180) on a phone
// viewport, asserting no page/console errors and valid state invariants every few seconds.
// Usage: npm run build:test && (vite preview :4173 or npm start) ; URL=... DURATION=180 node tests/monkey.mjs
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
const URL = process.env.URL || 'http://localhost:4173/'; const DUR = Number(process.env.DURATION || 180) * 1000;
const SEED = Number(process.env.SEED || 1234); let rs = SEED; const rnd = () => ((rs = (rs * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = a => a[Math.floor(rnd() * a.length)];
mkdirSync('screenshots/monkey', { recursive: true });
const SKIP = ['leave-guild', 'connect', 'ton-connect', 'disconnect', 'pay', 'net', 'dbg', 'debug', 'copy-addr', 'refresh-bal', 'share-ref', 'copy-ref', 'guide-replay'];
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const p = await ctx.newPage(); const errs = []; p.on('dialog', d => d.dismiss());
p.on('pageerror', e => errs.push('pageerror: ' + e.message)); p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource.*(tonconnect|bridge)/.test(m.text())) errs.push('console: ' + m.text()); });
await p.goto(URL + '?debug=1'); await p.waitForSelector('#splash.ready', { timeout: 30000 }); await p.click('#play', { force: true }); await p.waitForTimeout(1500);
const check = () => p.evaluate(() => { const S = window.__mcc.S; const bad = [];
  for (const k of ['coins', 'mars', 'rp', 'xp', 'level', 'revealed']) if (!Number.isFinite(S[k]) || S[k] < 0) bad.push(k + '=' + S[k]);
  for (const [k, v] of Object.entries(S.items)) if (!Number.isInteger(v) || v < 0) bad.push('item ' + k + '=' + v);
  if (S.level > 12 || S.level < 1) bad.push('level ' + S.level);
  const ids = S.objects.map(o => o.id); if (new Set(ids).size !== ids.length) bad.push('duplicate object ids');
  if (new Set(S.owned).size !== S.owned.length) bad.push('duplicate owned tiles');
  const uids = S.inv.map(i => i.uid); if (new Set(uids).size !== uids.length) bad.push('duplicate nft uids');
  if (new Set(S.seasonClaimed || []).size !== (S.seasonClaimed || []).length) bad.push('season tier claimed twice');
  const occ = new Map(); for (const o of S.objects) for (let a = 0; a < (o.w || 1); a++) for (let c = 0; c < (o.h || 1); c++) { const k = (o.x + a) + ',' + (o.y + c); if (occ.has(k)) bad.push(`overlap ${o.t}#${o.id} with ${occ.get(k)} at ${k}`); occ.set(k, o.t + '#' + o.id); }
  for (const o of S.objects) if (o.queue && o.queue.length > 6) bad.push('queue overflow ' + o.t);
  const txt = document.body.innerText.match(/.{0,25}\b(NaN|undefined|Infinity|\[object Object\])\b.{0,25}/); if (txt) bad.push('text: ' + txt[0].replace(/\n/g, ' '));
  const sh = document.getElementById('sheet'); if (sh.classList.contains('show') && !window.__mcc.act.panel() && !document.body.classList.contains('cinematic')) bad.push('sheet shown with no panel');
  return { bad: [...new Set(bad)].slice(0, 6), lvl: S.level, coins: S.coins, panel: window.__mcc.act.panel() }; });
const t0 = Date.now(); let n = 0, lastCheck = 0, fails = []; const counts = {};
while (Date.now() - t0 < DUR) {
  const r = rnd(); n++;
  try {
    if (r < 0.35) { const x = 10 + rnd() * 370, y = 80 + rnd() * 700; await p.touchscreen.tap(x, y); counts.tap = (counts.tap || 0) + 1; }
    else if (r < 0.5) { const x = 30 + rnd() * 330, y = 150 + rnd() * 550; await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + (rnd() - 0.5) * 300, y + (rnd() - 0.5) * 300, { steps: 6 }); await p.mouse.up(); counts.drag = (counts.drag || 0) + 1; }
    else if (r < 0.55) { await p.mouse.move(195, 420); await p.mouse.wheel(0, (rnd() - 0.5) * 600); counts.wheel = (counts.wheel || 0) + 1; }
    else if (r < 0.9) { // click a random visible action button (double-tap 30% of the time)
      const cand = await p.evaluate(SK => [...document.querySelectorAll('[data-a]')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.disabled && !SK.includes(e.dataset.a) && getComputedStyle(e).visibility !== 'hidden'; }).length, SKIP);
      if (cand) { const k = Math.floor(rnd() * cand); const dbl = rnd() < 0.3;
        const a = await p.evaluate(([SK, k, dbl]) => { const els = [...document.querySelectorAll('[data-a]')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.disabled && !SK.includes(e.dataset.a) && getComputedStyle(e).visibility !== 'hidden'; });
          const e = els[k]; if (!e) return null; const sel = e.dataset.a; e.click(); if (dbl) { const e2 = document.querySelector(`[data-a="${sel}"]`); e2?.click(); } return sel; }, [SKIP, k, dbl]);
        counts['btn:' + a] = (counts['btn:' + a] || 0) + 1; }
    } else if (r < 0.97) { await p.evaluate(k => { const e = document.createElement('button'); e.dataset.a = k; document.body.appendChild(e); e.click(); e.remove(); }, pick(['build', 'market', 'missions', 'community', 'storage', 'inventory', 'map', 'research', 'wallet', 'close', 'close'])); counts.screen = (counts.screen || 0) + 1; }
    else { // keep the colony moving: grow everything and top up a little so deeper screens get exercised
      await p.evaluate(() => { const e = document.createElement('button'); e.dataset.a = 'dbg'; for (const k of ['grow', rnd2() < 0.5 ? 'coins' : 'xp']) { e.dataset.k = k; document.body.appendChild(e); e.click(); } e.remove(); function rnd2() { return Math.random(); } }); counts.grow = (counts.grow || 0) + 1; }
  } catch (e) { if (!/Target closed|detached|navigation/.test(e.message)) fails.push('action error: ' + e.message.slice(0, 120)); }
  await p.waitForTimeout(40 + rnd() * 120);
  if (Date.now() - lastCheck > 4000) { lastCheck = Date.now(); const c = await check(); for (const x of c.bad) if (!fails.includes(x)) { fails.push(x); console.log('FAIL', x, 'at action', n); await p.screenshot({ path: `screenshots/monkey/fail_${fails.length}.png` }); } }
}
// save/reload must restore the same colony
await p.waitForTimeout(2500);
const snap = () => p.evaluate(() => { const S = window.__mcc.S; return JSON.stringify({ c: S.coins, m: S.mars, l: S.level, it: S.items, n: S.objects.length, inv: S.inv.length, own: S.owned.length, r: S.research.done.length }); });
const s1 = await snap(); await p.reload(); await p.waitForSelector('#splash.ready', { timeout: 30000 }); await p.click('#play', { force: true }); await p.waitForTimeout(1000);
const s2 = await snap(); const sj1 = JSON.parse(s1), sj2 = JSON.parse(s2); delete sj1.c; delete sj2.c; delete sj1.l; delete sj2.l;
if (JSON.stringify(sj1) !== JSON.stringify(sj2)) fails.push('save/reload mismatch ' + s1 + ' VS ' + s2);
const c = await check(); fails.push(...c.bad);
await p.screenshot({ path: 'screenshots/monkey/final.png' }); await b.close();
console.log('actions', n, 'level', c.lvl, JSON.stringify(Object.fromEntries(Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 25))));
const all = [...new Set([...fails, ...errs])];
if (all.length) { console.log('MONKEY FAIL\n' + all.slice(0, 30).join('\n')); process.exit(1); } else console.log('MONKEY PASS');
