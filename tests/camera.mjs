// Camera / big-map check: rubber-band bounds, inertia, off-screen indicator, zoomed-out overview, fps. Usage: VP=mobile|desk node tests/camera.mjs
import { chromium } from '@playwright/test';
const URL = process.env.URL || 'http://localhost:4173/'; const desk = process.env.VP === 'desk'; const tag = desk ? 'desktop' : 'mobile';
const vp = desk ? { width: 1280, height: 800 } : { width: 390, height: 844 };
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: desk ? 1 : 2, isMobile: !desk, hasTouch: !desk });
const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
const cam = () => p.evaluate(() => ({ ...window.__mcc.W.cam }));
await p.goto(URL + '?debug=1&autoplay=1'); await p.waitForTimeout(2500);
await p.screenshot({ path: `screenshots/after_colony_${tag}.png` });
// fps over 2s
const fps = await p.evaluate(() => new Promise(r => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 2000) requestAnimationFrame(f); else r(n / 2); }; requestAnimationFrame(f); }));
console.log('fps (headless, software raster)', fps);
// late game: whole map revealed so the camera can travel far from the outpost
await p.evaluate(() => { window.__mcc.S.revealed = 12; });
// fling far beyond the world edge: rubber band then spring back inside
const c0 = await cam(); await p.mouse.move(vp.width / 2, vp.height / 2); await p.mouse.down();
for (let k = 1; k <= 30; k++) await p.mouse.move(vp.width / 2 + k * 60, vp.height / 2 + k * 40);
const cDrag = await cam(); await p.mouse.up(); await p.waitForTimeout(150); const cGlide = await cam(); await p.waitForTimeout(1500); const cRest = await cam();
console.log('drag', JSON.stringify({ c0, cDrag, cGlide, cRest }));
await p.screenshot({ path: `screenshots/camera_edge_indicator_${tag}.png` });
const edge = await p.evaluate(() => document.querySelector('#edge')?.classList.contains('show')); console.log('edge indicator shown', edge); if (!edge) errs.push('edge indicator not shown when outpost off-screen');
await p.evaluate(() => document.querySelector('#edge').click()); await p.waitForTimeout(1300); const cBack = await cam(); console.log('after indicator tap', JSON.stringify(cBack));
const hq = await p.evaluate(() => { const o = window.__mcc.S.objects.find(o => o.t === 'hq'); return window.__mcc.atObj(o); });
if (hq.x < 0 || hq.x > vp.width || hq.y < 0 || hq.y > vp.height) errs.push('indicator tap did not recenter on HQ');
// zoomed-out overview of the whole map
await p.mouse.move(vp.width / 2, vp.height / 2); for (let k = 0; k < 25; k++) { await p.mouse.wheel(0, 120); await p.waitForTimeout(30); } await p.waitForTimeout(800);
console.log('min zoom', (await cam()).z); await p.screenshot({ path: `screenshots/after_map_overview_${tag}.png` });
const fps2 = await p.evaluate(() => new Promise(r => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 2000) requestAnimationFrame(f); else r(n / 2); }; requestAnimationFrame(f); }));
console.log('fps zoomed out', fps2);
// dust storm
await p.evaluate(() => window.__mcc.storm()); await p.waitForTimeout(3000); await p.screenshot({ path: `screenshots/after_dust_storm_${tag}.png` });
console.log(errs.length ? 'ERRORS ' + errs.join(' | ') : 'no errors'); await b.close();
