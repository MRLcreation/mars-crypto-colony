// Min zoom + pan extremes at several viewports: the world must never show an edge, cliff or void. Usage: node tests/zoomfix.mjs
import { chromium } from '@playwright/test';
const URL = process.env.URL || 'http://localhost:4173/';
const VPS = [['1280x800', 1280, 800, false], ['1920x1080', 1920, 1080, false], ['390x844', 390, 844, true]];
const b = await chromium.launch(); const errs = [];
for (const [tag, w, h, mobile] of VPS) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
  const p = await ctx.newPage(); p.on('pageerror', e => errs.push(tag + ' ' + e.message));
  await p.goto(URL + '?debug=1&autoplay=1'); await p.waitForTimeout(2200);
  await p.evaluate(() => { document.querySelector('[data-a="tut-skip"]')?.click(); });
  await p.mouse.move(w / 2, h / 2); for (let k = 0; k < 30; k++) { await p.mouse.wheel(0, 200); await p.waitForTimeout(20); } await p.waitForTimeout(600);
  const z = await p.evaluate(() => window.__mcc.W.cam.z); console.log(tag, 'min zoom', z.toFixed(3));
  const shots = [['minzoom', null], ['pan_up', [0, -1]], ['pan_down', [0, 1]], ['pan_left', [-1, 0]], ['pan_right', [1, 0]]];
  for (const [n, dir] of shots) {
    if (dir) { await p.evaluate(([dx, dy]) => { const c = window.__mcc.W.cam; c.x += dx * 99999; c.y += dy * 99999; }, dir); await p.waitForTimeout(1800); }
    await p.screenshot({ path: `screenshots/zoomfix_${tag}_${n}.png` });
    // the clear colour only shows where no terrain was drawn (void)
    const frac = await p.evaluate(() => { const c = document.getElementById('world'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let v = 0; for (let k = 0; k < d.length; k += 16) if (d[k] === 180 && d[k + 1] === 90 && d[k + 2] === 56) v++; return v / (d.length / 16); }); if (frac > 0.002) errs.push(`${tag} ${n}: ${(frac * 100).toFixed(2)}% void pixels`);
  }
  const fps = await p.evaluate(() => new Promise(r => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 2000) requestAnimationFrame(f); else r(n / 2); }; requestAnimationFrame(f); }));
  console.log(tag, 'fps at min zoom (headless)', fps); await ctx.close();
}
console.log(errs.length ? 'ERRORS\n' + errs.join('\n') : 'no edge/void visible, no errors'); await b.close();
