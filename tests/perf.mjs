// Smoothness / QA benchmark against a production build (no debug hooks needed).
// Plays a fresh save by following the guide spotlight with real taps, then pans, pinch/wheel-zooms,
// drag-farms, opens panels, and samples memory. Reports frame-time stats per phase.
// Usage: URL=https://... VP=mobile|desk|hd [THROTTLE=4] [MEM_SEC=300] [VIDEO=1] [TAG=before] node tests/perf.mjs
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync, renameSync } from 'node:fs';
const URL = process.env.URL || 'http://localhost:4173/';
const VP = process.env.VP || 'mobile'; const THROTTLE = Number(process.env.THROTTLE || 1); const MEM_SEC = Number(process.env.MEM_SEC || 0);
const TAG = process.env.TAG || 'run'; const VIDEO = !!process.env.VIDEO; const GUIDE_MAX = Number(process.env.GUIDE_MAX || 170);
const vps = { mobile: { width: 390, height: 844, dpr: 2, mobile: true }, desk: { width: 1280, height: 800, dpr: 1, mobile: false }, hd: { width: 1920, height: 1080, dpr: 1, mobile: false } };
const vp = vps[VP]; const name = `${TAG}_${VP}${THROTTLE > 1 ? '_cpu' + THROTTLE : ''}`;
mkdirSync('screenshots/perf', { recursive: true });
// GPU=1 forces GPU raster on SwiftShader (on this box it is ~6x slower than default software Canvas2D raster, so the default is used).
const b = await chromium.launch({ args: process.env.GPU ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] : [] });
const ctx = await b.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.dpr, isMobile: vp.mobile, hasTouch: vp.mobile,
  ...(VIDEO ? { recordVideo: { dir: 'screenshots/perf/vid', size: { width: vp.width, height: vp.height } } } : {}) });
const p = await ctx.newPage(); const cdp = await ctx.newCDPSession(p);
const errs = []; p.on('pageerror', e => errs.push('pageerror: ' + e.message)); p.on('console', m => { if (m.type() === 'error' && !/favicon|ERR_|Failed to load resource|tonconnect|manifest/i.test(m.text())) errs.push('console: ' + m.text()); });
let bytes = 0, reqs = 0; await cdp.send('Network.enable'); cdp.on('Network.loadingFinished', e => { bytes += e.encodedDataLength; reqs++; });
await cdp.send('Performance.enable');
if (THROTTLE > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
await p.addInitScript(() => {
  try { if (!sessionStorage.getItem('perf_keep')) { localStorage.clear(); sessionStorage.setItem('perf_keep', '1'); } } catch {}
  const P = window.__perf = { phase: 'load', frames: [], long: [], events: [] };
  let last = 0, revUntil = 0, wasBanner = false, wasLvl = false, lvlUntil = 0; const loop = (t) => { if (last) { const sh = document.querySelector('#sheet.show'); const ban = !!document.querySelector('#banner.show'); if (ban && !wasBanner) revUntil = t + 3500; wasBanner = ban; const lv = sh && sh.dataset.name === 'levelup'; if (lv && !wasLvl) lvlUntil = t + 2500; wasLvl = !!lv;
    const tag = t < revUntil ? 'reveal' : t < lvlUntil ? 'levelup' : document.body.classList.contains('cinematic') ? 'cinematic' : (sh ? 'panel:' + (sh.dataset.name || '') : ''); P.frames.push([t - last, P.phase, tag]); } last = t; requestAnimationFrame(loop); }; requestAnimationFrame(loop);
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) P.long.push([e.startTime, e.duration, P.phase]); }).observe({ type: 'longtask', buffered: true }); } catch {}
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) if (e.interactionId || e.name === 'pointerdown' || e.name === 'click' || e.name === 'pointerup') P.events.push([e.name, e.duration, e.processingStart - e.startTime, P.phase, e.processingEnd - e.processingStart]); }).observe({ type: 'event', durationThreshold: 16, buffered: true }); } catch {}
});
const t0 = Date.now();
await p.goto(URL, { waitUntil: 'domcontentloaded' });
await p.waitForSelector('#splash.ready', { timeout: 120000 });
const loadMs = Date.now() - t0; const loadBytes = bytes; const loadReqs = reqs;
const nav = await p.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; return { dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd) }; });
const phase = (s) => p.evaluate(s => { window.__perf.phase = s; }, s);
const W = vp.width, H = vp.height;
// --- input helpers: real touch on mobile (CDP), mouse on desktop
async function touchDrag(pts, stepMs = 16) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pts[0][0], y: pts[0][1] }] });
  for (const [x, y] of pts.slice(1)) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] }); await p.waitForTimeout(stepMs); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
async function drag(pts, stepMs = 16) { if (vp.mobile) return touchDrag(pts, stepMs); await p.mouse.move(pts[0][0], pts[0][1]); await p.mouse.down(); for (const [x, y] of pts.slice(1)) { await p.mouse.move(x, y); await p.waitForTimeout(stepMs); } await p.mouse.up(); }
async function tap(x, y) { if (vp.mobile) await p.touchscreen.tap(x, y); else await p.mouse.click(x, y); }
async function pinch(scaleTo, steps = 20) {
  const cx = W / 2, cy = H / 2; let d0 = 60, d1 = 60 * scaleTo;
  const pt = d => [{ x: cx - d, y: cy, id: 1 }, { x: cx + d, y: cy, id: 2 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(d0) });
  for (let k = 1; k <= steps; k++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt(d0 + (d1 - d0) * k / steps) }); await p.waitForTimeout(16); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
const line = (x0, y0, x1, y1, n = 30) => Array.from({ length: n + 1 }, (_, k) => [x0 + (x1 - x0) * k / n, y0 + (y1 - y0) * k / n]);
const vis = (sel) => p.evaluate(s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); const st = getComputedStyle(e); if (st.display === 'none' || st.visibility === 'hidden' || r.width < 2 || st.opacity === '0') return null; return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; }, sel);
// --- play
await phase('start'); await p.waitForTimeout(400);
const play = await vis('#play'); if (play) await tap(play.x, play.y); else errs.push('no play button');
await p.waitForTimeout(1500); await p.screenshot({ path: `screenshots/perf/${name}_01_start.png` });
await phase('guide');
const guideLog = []; let stall = 0, lastSig = '';
for (let k = 0; k < GUIDE_MAX; k++) {
  const st = await p.evaluate(() => {
    const card = document.querySelector('#tutorial.show'); const step = card?.dataset.step || ''; const txt = (card?.innerText || '').slice(0, 90).replace(/\s+/g, ' ');
    const spot = document.querySelector('#guide-spot'); const mask = document.querySelector('#guide-mask.show');
    let r = null; if (mask && spot && !spot.classList.contains('off')) { const b = spot.getBoundingClientRect(); r = { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width, h: b.height }; }
    const lvl = document.querySelector('#h-lvl')?.textContent; const sheet = document.querySelector('#sheet.show')?.dataset.name || '';
    const sp = document.querySelector('#tutorial [data-a="guide-speed"]'); const spr = sp ? sp.getBoundingClientRect() : null;
    const tgt = document.querySelector('[data-guide-target]'); const tr = tgt ? tgt.getBoundingClientRect() : null;
    const goal = !!document.querySelector('#goal.show, #goal:not(:empty)');
    return { step, txt, r, lvl, sheet, speed: spr && spr.width ? { x: spr.left + spr.width / 2, y: spr.top + spr.height / 2 } : null, tgt: tr && tr.width ? { x: tr.left + tr.width / 2, y: tr.top + tr.height / 2 } : null, guiding: document.body.classList.contains('guiding'), cine: document.body.classList.contains('cinematic') };
  });
  const sig = `${st.step}|${st.lvl}|${st.sheet}|${st.r ? Math.round(st.r.x / 20) + ',' + Math.round(st.r.y / 20) : '-'}`;
  if (sig === lastSig) stall++; else { stall = 0; lastSig = sig; guideLog.push(`L${st.lvl} ${st.step} sheet=${st.sheet} ${st.txt}`); }
  if (st.cine) { await p.waitForTimeout(800); continue; }
  if (!st.step && !st.guiding) { if (Number(st.lvl) >= 3) break; }
  if (Number(st.lvl) >= 3 && (st.step === 'bake' || !st.step) && k > 10 && stall > 4) break;
  if (stall > 12) { guideLog.push('STALL at ' + sig); errs.push('guide stalled at ' + sig); break; }
  const t = performance.now();
  if (st.speed) { await tap(st.speed.x, st.speed.y); await p.waitForTimeout(500); continue; }
  const target = st.tgt || st.r;
  if (target) {
    // a levelup / info sheet with a primary close button blocks? click target anyway
    await tap(target.x, target.y);
    await p.waitForTimeout(stall > 3 ? 900 : 500);
  } else {
    // no spotlight: close a sheet if one is open, otherwise wait
    const btn = await vis('#sheet.show [data-a="close"], #sheet.show .btn.primary');
    if (btn && stall > 2) await tap(btn.x, btn.y);
    await p.waitForTimeout(700);
  }
  if (k === 12) await p.screenshot({ path: `screenshots/perf/${name}_02_guide.png` });
  void t;
}
await p.screenshot({ path: `screenshots/perf/${name}_03_after_guide.png` });
const lvl = await p.evaluate(() => document.querySelector('#h-lvl')?.textContent);
// close any open sheet
for (let k = 0; k < 3; k++) { const btn = await vis('#sheet.show [data-a="close"]'); if (!btn) break; await tap(btn.x, btn.y); await p.waitForTimeout(400); }
// --- pan
await phase('pan');
for (let k = 0; k < 4; k++) { await drag(line(W * 0.2, H * 0.35, W * 0.8, H * 0.65, 40)); await p.waitForTimeout(500); await drag(line(W * 0.8, H * 0.6, W * 0.25, H * 0.4, 40)); await p.waitForTimeout(500); }
// fling
await phase('fling'); for (let k = 0; k < 3; k++) { await drag(line(W * 0.8, H * 0.5, W * 0.2, H * 0.45, 8), 10); await p.waitForTimeout(1200); }
// --- zoom
await phase('zoom');
if (vp.mobile) { for (let k = 0; k < 3; k++) { await pinch(0.45); await p.waitForTimeout(300); await pinch(2.2); await p.waitForTimeout(300); } }
else { await p.mouse.move(W / 2, H / 2); for (let r = 0; r < 3; r++) { for (let k = 0; k < 15; k++) { await p.mouse.wheel(0, 100); await p.waitForTimeout(16); } for (let k = 0; k < 15; k++) { await p.mouse.wheel(0, -100); await p.waitForTimeout(16); } } }
await p.waitForTimeout(600);
// --- drag-farm: drag from the tool bubble (if any) across the colony centre, else just the centre
await phase('dragfarm');
const hq = await vis('#edge.show'); if (hq) { await tap(hq.x, hq.y); await p.waitForTimeout(1200); }
for (let k = 0; k < 3; k++) {
  const tool = await vis('#tool.show .tool-b');
  const s = tool ? [tool.x, tool.y] : [W * 0.3, H * 0.5];
  const pts = [s, ...line(s[0], s[1], W * 0.5, H * 0.45, 12).slice(1), ...line(W * 0.5, H * 0.45, W * 0.65, H * 0.55, 12).slice(1), ...line(W * 0.65, H * 0.55, W * 0.4, H * 0.6, 12).slice(1)];
  await drag(pts, 16); await p.waitForTimeout(500);
}
// --- panels: open/close build, missions, community
await phase('panel');
for (const sel of ['#buildBtn', '[data-nav="missions"]', '[data-nav="market"]', '[data-nav="community"]', '#buildBtn']) {
  const e = await vis(sel); if (!e) continue; await tap(e.x, e.y); await p.waitForTimeout(900);
  const c = await vis('#sheet.show [data-a="close"]'); if (c) { await tap(c.x, c.y); await p.waitForTimeout(700); }
}
await p.screenshot({ path: `screenshots/perf/${name}_04_end.png` });
// --- memory over time (ambient + occasional pans)
const mem = [];
if (MEM_SEC) {
  await phase('idle');
  const heap = async () => { const m = await cdp.send('Performance.getMetrics'); const g = k => m.metrics.find(x => x.name === k)?.value || 0; return { heap: g('JSHeapUsedSize'), nodes: g('Nodes'), listeners: g('JSEventListeners') }; };
  await cdp.send('HeapProfiler.enable').catch(() => {}); await cdp.send('HeapProfiler.collectGarbage').catch(() => {});
  const tStart = Date.now(); mem.push({ s: 0, ...(await heap()) });
  while (Date.now() - tStart < MEM_SEC * 1000) {
    await p.waitForTimeout(10000);
    await drag(line(W * 0.3, H * 0.5, W * 0.6, H * 0.5, 15)); await drag(line(W * 0.6, H * 0.5, W * 0.3, H * 0.5, 15));
    mem.push({ s: Math.round((Date.now() - tStart) / 1000), ...(await heap()) });
  }
  await cdp.send('HeapProfiler.collectGarbage').catch(() => {}); mem.push({ s: 'gc', ...(await heap()) });
}
const P = await p.evaluate(() => window.__perf);
const stats = (arr) => { if (!arr.length) return null; const s = [...arr].sort((a, b) => a - b); const q = f => s[Math.min(s.length - 1, Math.floor(s.length * f))]; const sum = arr.reduce((a, b) => a + b, 0);
  return { n: arr.length, fps: +(1000 * arr.length / sum).toFixed(1), avg: +(sum / arr.length).toFixed(1), p95: +q(0.95).toFixed(1), p99: +q(0.99).toFixed(1), max: +s[s.length - 1].toFixed(1), jank: arr.filter(x => x > 50).length }; };
const by = {}; for (const [dt, ph, tag] of P.frames) { if (ph === 'load' || ph === 'start') continue; (by[ph] ||= []).push(dt); if (tag) (by[tag.startsWith('panel') ? 'panel*' : tag] ||= []).push(dt); (by.ALL ||= []).push(dt); }
const out = { name, url: URL, vp: VP, throttle: THROTTLE, level: lvl, loadMs, nav, loadKB: Math.round(loadBytes / 1024), loadReqs, totalKB: Math.round(bytes / 1024), totalReqs: reqs, phases: {}, longtasks: {}, input: {}, mem, errs, guideLog };
for (const [k, v] of Object.entries(by)) out.phases[k] = stats(v);
for (const [, d, ph] of P.long) { const o = out.longtasks[ph] ||= { n: 0, total: 0, max: 0 }; o.n++; o.total += Math.round(d); o.max = Math.max(o.max, Math.round(d)); }
const ev = P.events.filter(e => e[0] === 'pointerdown' || e[0] === 'click' || e[0] === 'pointerup' || e[0] === 'touchend' || e[0] === 'touchstart');
const evBy = {}; for (const e of P.events) { const k = e[0] + '@' + e[3]; const o = evBy[k] ||= { n: 0, max: 0, over50: 0 }; o.n++; o.max = Math.max(o.max, Math.round(e[1])); if (e[1] > 50) o.over50++; }
out.input = { evBy, n: ev.length, ...stats(ev.map(e => e[1])), delayP95: stats(ev.map(e => e[2]))?.p95, delayAvg: stats(ev.map(e => e[2]))?.avg, handlerP95: stats(ev.map(e => e[4]))?.p95, handlerMax: stats(ev.map(e => e[4]))?.max };
writeFileSync(`screenshots/perf/${name}.json`, JSON.stringify(out, null, 1));
console.log(JSON.stringify({ ...out, guideLog: out.guideLog.slice(-40), mem: out.mem.length ? [out.mem[0], out.mem[out.mem.length - 2], out.mem[out.mem.length - 1]] : [] }, null, 1));
const v = p.video(); await ctx.close(); if (v) { const vp_ = await v.path(); renameSync(vp_, `screenshots/perf/${name}.webm`); }
await b.close();
