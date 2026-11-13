// Progressive map reveal + walking colonists. Usage: node tests/reveal.mjs  (writes screenshots/reveal_*.png, screenshots/walk_*.png, screenshots/video/walking.webm)
import { chromium } from '@playwright/test';
import { mkdirSync, renameSync, readdirSync } from 'node:fs';
const URL = process.env.URL || 'http://localhost:4173/'; mkdirSync('screenshots/video', { recursive: true });
const b = await chromium.launch(); const errs = [];
{ // reveal
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); const p = await ctx.newPage();
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(URL + '?debug=1&autoplay=1'); await p.waitForTimeout(2000); await p.evaluate(() => document.querySelector('[data-a="tut-skip"]')?.click());
  await p.mouse.move(195, 422); for (let k = 0; k < 30; k++) { await p.mouse.wheel(0, 200); await p.waitForTimeout(20); } await p.waitForTimeout(800);
  await p.screenshot({ path: 'screenshots/reveal_before_level1.png' });
  // try to pan far north: bounds keep the camera near the revealed home zone
  await p.evaluate(() => { window.__mcc.W.cam.y -= 99999; }); await p.waitForTimeout(1500); await p.screenshot({ path: 'screenshots/reveal_pan_limit_level1.png' });
  const lv = await p.evaluate(() => window.__mcc.S.revealed); console.log('revealed at start', lv);
  // level up (debug), close the level-up card -> reveal starts
  await p.evaluate(() => { const e = document.createElement('button'); e.dataset.a = 'debug'; document.body.appendChild(e); e.click(); e.remove(); }); await p.waitForTimeout(300);
  await p.evaluate(() => document.querySelector('[data-a="dbg"][data-k="lvl"]').click()); await p.waitForTimeout(900);
  await p.evaluate(() => document.querySelector('#sheet.show [data-a="lvl-next"]')?.click()); await p.waitForTimeout(1900);
  await p.screenshot({ path: 'screenshots/reveal_during_level2.png' }); await p.waitForTimeout(2600);
  await p.screenshot({ path: 'screenshots/reveal_after_level2.png' });
  console.log('revealed now', await p.evaluate(() => window.__mcc.S.revealed), 'banner', await p.evaluate(() => document.querySelector('#banner').textContent));
  // jump to level 12 and let all zones reveal
  await p.evaluate(() => { const e = document.createElement('button'); e.dataset.a = 'debug'; document.body.appendChild(e); e.click(); e.remove(); }); await p.waitForTimeout(300);
  await p.evaluate(() => document.querySelector('[data-a="dbg"][data-k="l12"]')?.click()); await p.waitForTimeout(1200);
  for (let k = 0; k < 4; k++) { await p.evaluate(() => document.querySelector('#sheet.show [data-a="lvl-next"], #sheet.show [data-a="close"]')?.click()); await p.waitForTimeout(400); }
  await p.waitForTimeout(46000); console.log('revealed after L12', await p.evaluate(() => window.__mcc.S.revealed));
  await p.evaluate(() => { const c = window.__mcc.W.cam; c.x = 0; c.y = 47 * 32; }); await p.waitForTimeout(800);
  await p.screenshot({ path: 'screenshots/reveal_after_level12.png' });
  await p.reload(); await p.waitForTimeout(2500); console.log('revealed persisted after reload', await p.evaluate(() => window.__mcc.S.revealed));
  await ctx.close();
}
{ // walking video, zoomed in on colonists
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, recordVideo: { dir: 'screenshots/video/tmp', size: { width: 390, height: 844 } } });
  const p = await ctx.newPage(); await p.goto(URL + '?debug=1&autoplay=1'); await p.waitForTimeout(1500);
  await p.evaluate(() => { document.querySelector('[data-a="tut-skip"]')?.click(); const W = window.__mcc.W; W.cam.z = 1.25; const a = W.agents[0]; const x = (a.x - a.y) * 64, y = (a.x + a.y) * 32; W.cam.x = x; W.cam.y = y; });
  for (let k = 0; k < 8; k++) { await p.waitForTimeout(800); await p.evaluate(() => { const W = window.__mcc.W; const a = W.agents[0]; W.cam.x += ((a.x - a.y) * 64 - W.cam.x) * 0.5; W.cam.y += ((a.x + a.y) * 32 - W.cam.y) * 0.5; }); if (k === 3) await p.screenshot({ path: 'screenshots/walk_closeup.png' }); }
  const fps = await p.evaluate(() => new Promise(r => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 2000) requestAnimationFrame(f); else r(n / 2); }; requestAnimationFrame(f); }));
  console.log('fps with fog + walkers (headless)', fps);
  await ctx.close(); const f = readdirSync('screenshots/video/tmp').find(x => x.endsWith('.webm')); renameSync('screenshots/video/tmp/' + f, 'screenshots/video/walking.webm');
}
console.log(errs.length ? 'ERRORS\n' + errs.join('\n') : 'no errors'); await b.close();
