// Full playthrough: a fresh save from level 1 to 12 using the real game actions (the same functions the UI calls, via the
// debug-only __mcc.act hooks). Time is accelerated for the test only: ?debug=1 runs timers 8x and the test shifts game
// timestamps forward between steps ("time warp"). Asserts: no softlock, no negative resources, storage never over cap,
// every level reached, every map zone revealed, every region unlocked, research works, the shuttle finale plays.
// Usage: npm run build:test && npx vite preview --port 4173 & node tests/playthrough.mjs
import { chromium } from '@playwright/test';
const URL = process.env.URL || 'http://localhost:4173/'; const MAX_STEPS = Number(process.env.STEPS || 2500); const WARP = 4000;
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 390, height: 844 } }); const p = await ctx.newPage();
const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
const fails = []; const fail = (m, info) => { fails.push(m); console.log('FAIL', m, info ? JSON.stringify(info) : ''); };
await p.goto(URL + '?debug=1&autoplay=1'); await p.waitForTimeout(2500);
if (!(await p.waitForFunction(() => !!window.__mcc?.act, null, { timeout: 15000 }).then(() => true, () => false))) { console.log('FAIL test hooks missing (build with npm run build:test)', errs, await p.evaluate(() => Object.keys(window.__mcc || {}))); process.exit(1); }

/** one decision step of the bot player, run inside the page */
const step = () => {
  const { S, act: A } = window.__mcc; const t = Date.now(); const out = { acts: [], delivered: 0 };
  const lv = S.level; const has = k => S.items[k] || 0;
  if (A.panel() === 'levelup' || A.panel() === 'finale' || A.panel() === 'info' || A.panel() === 'research' || A.panel() === 'plant') A.closePanel();
  if (document.body.classList.contains('cinematic')) { out.cinematic = true; return out; }
  const objs = ty => S.objects.filter(o => o.t === ty);
  // what open orders still need
  const need = {}; for (const o of S.orders) for (const [k, v] of Object.entries(o.req)) need[k] = (need[k] || 0) + v;
  // 1) harvest / collect
  for (const o of objs('plot')) if (o.crop && o.plantedAt && t >= o.plantedAt + (o.growMs || 0)) { if (!A.harvest(o.id)) break; out.acts.push('harvest'); }
  for (const o of S.objects) if (o.queue && o.queue.some(q => q.endAt <= t)) { if (A.collect(o.id)) out.acts.push('collect'); }
  for (const o of objs('pen')) if (o.milkAt && t >= o.milkAt) { if (A.milk(o.id)) out.acts.push('milk'); }
  for (const o of objs('mining')) if (A.mine(o.id)) out.acts.push('mine');
  if (S.research.active && S.research.active.endAt <= t) { A.claim(); out.acts.push('claim:' + S.research.done.at(-1)); }
  // 2) deliveries
  for (const o of [...S.orders]) { if (o.readyAt <= t && Object.entries(o.req).every(([k, v]) => has(k) >= v)) { A.deliver(o.id); out.delivered++; out.acts.push('deliver'); } }
  // skip orders that sat around too long
  window.__age = window.__age || {}; for (const o of S.orders) { window.__age[o.id] = (window.__age[o.id] || 0) + 1; if (window.__age[o.id] > 45) { A.skipOrder(o.id); out.acts.push('skip'); } }
  // 3) storage pressure: sell what no order needs
  if (A.storageUsed() >= A.storageCap() - 3) { let guard = 0; while (A.storageUsed() > A.storageCap() * 0.75 && guard++ < 60) { const ks = Object.keys(S.items).filter(k => has(k) > 0);
    const k = ks.sort((a, b) => (has(b) - (need[b] || 0)) - (has(a) - (need[a] || 0)))[0]; if (!k || !A.sell(k)) break; out.acts.push('sell'); } }
  // 4) factories + goats
  for (const o of S.objects) if (o.queue) { let n = 0; while (n++ < 2 && o.queue.length < A.qSlots() && A.job(o.id)) out.acts.push('job:' + o.t); }
  for (const o of objs('pen')) if (!o.milkAt && (has('corn') >= 1 || has('wheat') >= 2)) { if (A.feed(o.id)) out.acts.push('feed'); }
  // 5) plant: crop with the biggest shortfall (orders + factory/goat inputs)
  const want = { wheat: (need.wheat || 0) + (objs('bakery').length ? 6 : 0) + (objs('pen').length ? 2 : 0), corn: lv >= 2 ? (need.corn || 0) + objs('pen').length : -1, carrot: lv >= 3 ? (need.carrot || 0) + (objs('juicer').length ? 6 : 0) : -1 };
  const crop = Object.entries(want).filter(([, v]) => v >= 0).sort((a, b) => (b[1] - has(b[0])) - (a[1] - has(a[0])))[0][0];
  for (const o of objs('plot')) if (!o.crop && S.coins >= 60) { if (A.plant(o.id, crop)) out.acts.push('plant'); }
  // 6) research + lab upgrades
  if (!S.research.active) { const ids = ['agri1','ind1','log1','live1','min1','agri2','ind2','log2','live2','min2','agri3','ind3','log3','live3','min3','agri4','ind4','log4','live4','min4'];
    for (const id of ids) if (A.techState(id) === 'avail' && A.research(id)) { out.acts.push('research:' + id); break; } }
  if (S.coins > 6000) { if (A.upgradeLab()) out.acts.push('labup'); }
  // 7) build plan: the new building of each level first, then support buildings, then more plots
  const plan = [['lab', 1], ['pen', 1], ['bakery', 1], ['dairy', 1], ['mining', 1], ['juicer', 1], ['warehouse', 1], ['habitat', 1], ['dome', 1], ['datacenter', 1], ['rocketpad', 1], ['defense', 1], ['biodome', 1], ['spaceport', 1],
    ['warehouse', lv >= 10 ? 3 : lv >= 8 ? 2 : 1], ['pen', lv >= 4 ? 2 : 1], ['mining', lv >= 7 ? 2 : 1], ['techhub', 1], ['habitat', lv >= 6 ? 2 : 1], ['plot', Math.min(24, 6 + lv * 2)]];
  const B = window.__mcc.B; out.noSpace = '';
  for (const [ty, n] of plan) { const d = B[ty]; if (lv < d.level || objs(ty).length >= n) continue; const reserve = ty === 'spaceport' ? 0 : 150;
    if (S.coins < d.cost + reserve || S.mars < (d.costMars || 0)) { if (['spaceport', 'biodome', 'datacenter'].includes(ty) && lv >= d.level) break; continue; } // save up for key buildings
    if (A.build(ty)) { out.acts.push('build:' + ty); break; } out.noSpace = ty; break; }
  // 8) not enough free land: find the w x h spot that needs the fewest new tiles (all tiles owned-and-free or buyable),
  //    then buy its tiles in an order that keeps each purchase connected to the colony
  if (out.noSpace) { const d = B[out.noSpace]; const own = new Set(S.owned); const occ = (i, j) => S.objects.some(o => i >= o.x && i < o.x + o.w && j >= o.y && j < o.y + o.h);
    let best = null;
    for (let i = -9; i <= 27 - d.w; i++) for (let j = -9; j <= 27 - d.h; j++) { const buy = []; let ok = true, touch = false;
      for (let a = 0; a < d.w && ok; a++) for (let c = 0; c < d.h; c++) { const x = i + a, y = j + c; if (own.has(x + ',' + y)) { if (occ(x, y)) { ok = false; break; } touch = true; } else if (A.tileFree(x, y)) buy.push([x, y]); else { ok = false; break; } }
      if (!ok || !buy.length) continue; const score = buy.length * 100 + Math.hypot(i - 9, j - 9) - (touch ? 50 : 0); if (!best || score < best.score) best = { score, buy }; }
    if (best && S.coins >= A.landCost() * best.buy.length + 100) { let left = best.buy, pass = 0; while (left.length && pass++ < 6) left = left.filter(([i, j]) => !A.buyLand(i, j)); out.acts.push('land:' + (best.buy.length - left.length)); }
  }
  return out;
};
const snap = () => p.evaluate(() => { const { S, act: A } = window.__mcc; return { level: S.level, xp: S.xp, coins: S.coins, mars: S.mars, rp: S.rp, items: { ...S.items }, used: A.storageUsed(), cap: A.storageCap(), revealed: S.revealed, research: S.research.done.length, objs: S.objects.length, owned: S.owned.length, tut: S.tutorial, shuttle: S.shuttle, orders: S.orders.length }; });
const warp = ms => p.evaluate(ms => { const { S } = window.__mcc; for (const o of S.objects) { if (o.plantedAt) o.plantedAt -= ms; if (o.fedAt) o.fedAt -= ms; if (o.milkAt) o.milkAt -= ms; if (o.lastCollect) o.lastCollect -= ms; if (o.queue) o.queue.forEach(q => q.endAt -= ms); }
  if (S.research.active) S.research.active.endAt -= ms; S.rpAt -= ms; for (const o of S.orders) o.readyAt -= ms; }, ms);
await p.evaluate(() => { window.__mcc.B = window.__mcc.act.defs; });
const t0 = Date.now(); let lastXp = -1, stall = 0, lastLevel = 1; const levelAt = { 1: 0 }; const counts = {}; let cineMs = 0, cineEnd = 0, shuttleAt = 0;
let s = await snap();
for (let k = 0; k < MAX_STEPS; k++) {
  const r = await p.evaluate(step); for (const a of r.acts) { const n = a.split(':')[0]; counts[n] = (counts[n] || 0) + 1; }
  if (process.env.VERBOSE) console.log(k, `L${s.level} xp${s.xp} c${s.coins} m${s.mars} rp${s.rp} used${s.used}/${s.cap} res${s.research}`, r.acts.join(' '), r.noSpace || '', `${Math.round((Date.now() - t0) / 1000)}s`);
  if (r.cinematic) { await p.waitForTimeout(500); stall = 0; }
  if (r.delivered) await p.waitForTimeout(2050); else await p.waitForTimeout(30);
  await warp(WARP); s = await snap();
  // invariants
  if (s.coins < 0 || s.mars < 0 || s.rp < 0 || Object.values(s.items).some(v => v < 0)) fail('negative resource', s);
  if (s.used > s.cap) fail('storage over capacity', { used: s.used, cap: s.cap });
  if (s.level > lastLevel) { for (let l = lastLevel + 1; l <= s.level; l++) levelAt[l] = k; console.log(`level ${s.level} at step ${k} (game time ~${Math.round(k * WARP * 8 / 60000)} min @x8) coins ${s.coins} mars ${s.mars} rp ${s.rp} research ${s.research} objects ${s.objs} land ${s.owned}`); lastLevel = s.level; }
  if (r.cinematic) { cineMs = cineMs || Date.now(); } else if (cineMs && !cineEnd) cineEnd = Date.now();
  if (s.xp === lastXp) { if (!r.cinematic) stall++; } else { stall = 0; lastXp = s.xp; }
  if (stall > 150) { fail('softlock: no XP for 150 steps', { s, last: r.acts }); break; }
  if (s.shuttle && !shuttleAt) { shuttleAt = k; console.log(`spaceport built and shuttle landed by step ${k}`); }
  if (s.level >= 12 && s.shuttle) break;
  if (fails.length > 5) break;
}
// let pending reveals + finale finish
for (let k = 0; k < 90 && !(s.revealed >= 12 && s.shuttle); k++) { await p.evaluate(() => { const A = window.__mcc.act; if (['levelup', 'finale'].includes(A.panel())) A.closePanel(); }); await p.waitForTimeout(1000); s = await snap(); }
const fin = await p.evaluate(() => { const { S, act: A } = window.__mcc; return { items: S.items, orders: S.orders.map(o => o.req), coins: S.coins, level: S.level, revealed: S.revealed, shuttle: S.shuttle, research: S.research.done, lab: S.objects.find(o => o.t === 'lab')?.tier, objs: [...new Set(S.objects.map(o => o.t))] }; });
console.log('final', JSON.stringify(fin)); if (cineMs) console.log(`finale cinematic ${Math.round(((cineEnd || Date.now()) - cineMs) / 100) / 10}s`); console.log('actions', JSON.stringify(counts)); console.log('levels reached at step', JSON.stringify(levelAt), `(${Math.round((Date.now() - t0) / 1000)}s real)`);
if (fin.level < 12) fail('did not reach level 12', fin.level);
for (let l = 2; l <= 12; l++) if (levelAt[l] == null) fail('level not reached: ' + l);
if (fin.revealed < 12) fail('not every map zone revealed', fin.revealed);
if (fin.research.length < 4) fail('research did not progress', fin.research);
if (!fin.shuttle) fail('shuttle finale did not complete');
await p.screenshot({ path: 'screenshots/playthrough_end.png' });
console.log(errs.length ? 'ERRORS\n' + errs.join('\n') : 'no console errors'); console.log(fails.length ? fails.length + ' FAILED' : 'PLAYTHROUGH PASS');
await b.close(); process.exit(fails.length || errs.length ? 1 : 0);
