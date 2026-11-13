// Scale / consistency check: ready bubbles (milk, factory output, crops, research), crops vs plots, colonists, at default zoom.
// Usage: TAG=after node tests/scale.mjs  -> screenshots/scale_<TAG>_<mobile|desktop>.png (+ _zoomin)
import { chromium } from '@playwright/test';
const URL = process.env.URL || 'http://localhost:4173/'; const TAG = process.env.TAG || 'after';
const b = await chromium.launch(); const errs = [];
for (const [name, vp, mob] of [['mobile', { width: 390, height: 844 }, true], ['desktop', { width: 1280, height: 800 }, false]]) {
  const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: mob ? 2 : 1, isMobile: mob, hasTouch: mob }); const p = await ctx.newPage();
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(URL + '?debug=1&autoplay=1'); await p.waitForTimeout(1800);
  await p.evaluate(() => {
    document.querySelector('[data-a="tut-skip"]')?.click(); const { S } = window.__mcc; S.level = 6; S.revealed = 6; S.xp = 380;
    const add = (t, x, y, w, h, extra) => { const o = { id: S.nextId++, t, x, y, w, h, builtAt: 0, ...extra }; S.objects.push(o); return o; };
    add('pen', 6, 10, 2, 2, { fedAt: 1, milkAt: 1 }); add('bakery', 10, 6, 2, 2, { queue: [{ endAt: 1, dur: 1 }, { endAt: 1, dur: 1 }] });
    if (window.__mcc.hasLab) add('lab', 12, 10, 2, 2, { lastCollect: Date.now() - 3600e3 });
    for (const o of S.objects) if (o.t === 'plot') { o.crop = 'wheat'; o.plantedAt = 1; o.growMs = 1000; }
    S.objects.filter(o => o.t === 'plot')[3].plantedAt = Date.now(); S.objects.filter(o => o.t === 'plot')[3].growMs = 1e9;
    S.objects.filter(o => o.t === 'plot')[2].plantedAt = Date.now() - 6e8; S.objects.filter(o => o.t === 'plot')[2].growMs = 1e9;
    window.__mcc.W.cam.x = (9 - 9) * 64; window.__mcc.W.cam.y = (9 + 9) * 32;
  });
  await p.waitForTimeout(1500); await p.screenshot({ path: `screenshots/scale_${TAG}_${name}.png` });
  await p.evaluate(() => { window.__mcc.W.cam.z = 1.4; window.__mcc.W.cam.x = (7 - 9) * 64; window.__mcc.W.cam.y = (7 + 9) * 32; }); await p.waitForTimeout(1200);
  await p.screenshot({ path: `screenshots/scale_${TAG}_${name}_zoomin.png` });
  console.log(name, 'zoom', await p.evaluate(() => window.__mcc.W.cam.z));
  await ctx.close();
}
console.log(errs.length ? 'ERRORS\n' + errs.join('\n') : 'no errors'); await b.close();
