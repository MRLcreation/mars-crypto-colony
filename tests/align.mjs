// Sprite footprint alignment + ready-bubble centering.
// Usage: node tests/align.mjs   (vite preview on :4173, build:test)
// Screenshots: screenshots/after_align_{mobile,desktop}.png  (befores are taken separately)
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const URL = process.env.URL || 'http://localhost:4173/';
const out = 'screenshots'; mkdirSync(out, { recursive: true });
const TYPES = [
  ['plot', 1, 1, { crop: 'wheat', plantedAt: 1, growMs: 1000 }],
  ['pen', 2, 2, { fedAt: 1, milkAt: 1 }],
  ['hq', 2, 2, {}],
  ['bakery', 2, 2, { queue: [{ endAt: 1, dur: 1 }] }],
  ['dairy', 2, 2, { queue: [{ endAt: 1, dur: 1 }] }],
  ['habitat', 2, 2, {}],
  ['mining', 2, 2, { lastCollect: 1 }],
  ['juicer', 2, 2, { queue: [{ endAt: 1, dur: 1 }] }],
  ['warehouse', 2, 2, {}],
  ['dome', 2, 2, {}],
  ['datacenter', 2, 2, {}],
  ['rocketpad', 1, 1, {}],
  ['defense', 1, 1, {}],
  ['biodome', 2, 2, {}],
  ['spaceport', 3, 3, {}],
  ['beacon', 1, 1, {}],
  ['shrub', 1, 1, {}],
  ['crystals', 1, 1, {}],
  ['lamp', 1, 1, {}],
  ['lab', 2, 2, {}],
  ['techhub', 2, 2, {}],
  ['rocks', 1, 1, {}],
];

const b = await chromium.launch();
const errs = []; const fails = [];
const check = (ok, name, info = '') => {
  const line = (ok ? 'PASS ' : 'FAIL ') + name + (info !== '' ? ' — ' + JSON.stringify(info) : '');
  console.log(line);
  if (!ok) fails.push(name);
};

for (const [tag, vp, mob] of [['mobile', { width: 390, height: 844 }, true], ['desktop', { width: 1280, height: 800 }, false]]) {
  const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: mob ? 2 : 1, isMobile: mob, hasTouch: mob });
  const p = await ctx.newPage();
  p.on('pageerror', e => errs.push(e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(URL + '?debug=1&autoplay=1');
  await p.waitForFunction(() => !!window.__mcc?.align, null, { timeout: 15000 });
  await p.waitForTimeout(700);
  await p.evaluate(() => { document.querySelector('[data-a="tut-skip"]')?.click(); window.__mcc?.guide?.skip?.(); });

  // Realistic close-up: starter HQ + 4 plots, goat pen on the same tiles Uma photographed (6,10), milk ready, wheat ripe.
  await p.evaluate(() => {
    const { S, W } = window.__mcc;
    S.level = 3; S.revealed = 3; S.tutorial = 99; S.guide = 'done'; S.guideReplay = false;
    if (!S.objects.some(o => o.t === 'pen')) S.objects.push({ id: S.nextId++, t: 'pen', x: 6, y: 10, w: 2, h: 2, builtAt: 0, fedAt: 1, milkAt: 1 });
    else { const pen = S.objects.find(o => o.t === 'pen'); pen.fedAt = 1; pen.milkAt = 1; }
    for (const o of S.objects) if (o.t === 'plot') { o.crop = 'wheat'; o.plantedAt = 1; o.growMs = 1000; }
    const pen = S.objects.find(o => o.t === 'pen');
    W.cam.z = 1.15;
    W.cam.x = (pen.x + 1 - (pen.y + 1)) * 64;
    W.cam.y = (pen.x + 1 + pen.y + 1) * 32 - 20;
  });
  await p.waitForTimeout(700);
  await p.screenshot({ path: `${out}/after_align_${tag}.png` });

  // Build a tidy grid of every building, with ready bubbles, for measurement.
  const laid = await p.evaluate((TYPES) => {
    const { S } = window.__mcc;
    S.level = 12; S.revealed = 12; S.tutorial = 99; S.guide = 'done'; S.guideReplay = false;
    // own a wide pad so nothing is "illegal" if we later test placement around them
    for (let i = -4; i < 32; i++) for (let j = -4; j < 32; j++) {
      const k = i + ',' + j; if (!S.owned.includes(k)) S.owned.push(k);
    }
    // wipe starter objects and place a controlled set (keep no overlaps, skip the road at i=9 or j=9)
    S.objects = [];
    let x = 0, y = 0, rowH = 0;
    const placed = [];
    const road = (i, j, w, h) => { for (let a = 0; a < w; a++) for (let b = 0; b < h; b++) if (i + a === 9 || j + b === 9) return true; return false; };
    for (const [t, w, h, extra] of TYPES) {
      // skip the road cross
      while (road(x, y, w, h) || x + w > 22) { if (x + w > 22) { x = 0; y += rowH + 1; rowH = 0; } else x++; }
      const o = { id: S.nextId++, t, x, y, w, h, builtAt: 0, ...extra };
      S.objects.push(o);
      placed.push({ t, id: o.id, x, y, w, h });
      x += w + 1; rowH = Math.max(rowH, h);
    }
    // a ripe wheat plot already included; also a growing one for completeness
    return placed;
  }, TYPES);
  await p.waitForTimeout(400);

  // Walk the camera onto each building and measure.
  const seen = new Set();
  for (const item of laid) {
    const row = await p.evaluate(({ id, x, y, w, h }) => {
      const { W } = window.__mcc;
      W.cam.z = 1.0;
      W.cam.x = (x + w / 2 - (y + h / 2)) * 64;
      W.cam.y = (x + w / 2 + y + h / 2) * 32;
      return new Promise(res => requestAnimationFrame(() => requestAnimationFrame(() => res(window.__mcc.align().find(r => r.id === id)))));
    }, item);
    if (!row) { check(false, `${tag} ${item.t} has align row`); continue; }
    seen.add(item.t);

    // Sprite sits inside the footprint diamond (east-west), small AA tolerance.
    const tol = item.t === 'plot' ? 8 : 5;
    if (row.sprL != null && row.left != null) {
      const overflowL = row.left - row.sprL;
      const overflowR = row.sprR - row.right;
      check(overflowL <= tol && overflowR <= tol,
        `${tag} ${item.t} sprite inside footprint (EW)`,
        { overflowL: +overflowL.toFixed(2), overflowR: +overflowR.toFixed(2), s: row.fit?.s, sprL: +row.sprL.toFixed(1), left: +row.left.toFixed(1), sprR: +row.sprR.toFixed(1), right: +row.right.toFixed(1) });
    } else {
      check(false, `${tag} ${item.t} sprite pose recorded`);
    }

    // Ready bubbles (milk, wheat, factory output, mining) sit on the footprint centre x.
    const expectBub = ['plot', 'pen', 'bakery', 'dairy', 'juicer', 'mining'].includes(item.t);
    if (expectBub) {
      check(row.bubX != null, `${tag} ${item.t} ready bubble visible`);
      if (row.bubX != null) {
        const dx = Math.abs(row.bubX - row.footX);
        check(dx <= 2, `${tag} ${item.t} bubble x == footprint center x (±2px)`, { dx: +dx.toFixed(2), bubX: +row.bubX.toFixed(2), footX: +row.footX.toFixed(2), bubY: row.bubY, footY: +row.footY.toFixed(1) });
      }
    }
  }
  check(TYPES.every(([t]) => seen.has(t)), `${tag} every building type measured`, [...seen]);

  // Placement validation: footprints never cover a road or another footprint.
  const pv = await p.evaluate(() => {
    const V = window.__mcc.placementValid;
    const { S } = window.__mcc;
    // use a known clear 2x2 of owned non-road land: pick from align positions that are empty
    // road is i===9 or j===9
    const onRoad = V('pen', 8, 8, 2, 2); // covers 8,8 9,8 8,9 9,9 — has roads
    const onRoad2 = V('plot', 9, 6, 1, 1);
    // occupied: first object
    const o = S.objects[0];
    const occ = V(o.t, o.x, o.y, o.w, o.h);
    // a free 2x2: find one
    let free = false, freeAt = null;
    for (let i = 0; i < 20 && !free; i++) for (let j = 0; j < 20; j++) {
      if (V('pen', i, j, 2, 2)) { free = true; freeAt = [i, j]; break; }
    }
    // two objects would overlap if we tried to place on an existing cell
    return { onRoad, onRoad2, occ, free, freeAt };
  });
  check(pv.onRoad === false, `${tag} placementValid rejects a footprint that covers a road`);
  check(pv.onRoad2 === false, `${tag} placementValid rejects a single tile on the road`);
  check(pv.occ === false, `${tag} placementValid rejects an occupied footprint`);
  check(pv.free === true, `${tag} placementValid allows a clear owned 2x2`, pv.freeAt);

  await ctx.close();
}

console.log(errs.length ? 'ERRORS\n' + errs.join('\n') : 'no console errors');
console.log(fails.length ? `${fails.length} FAILED` : 'ALL PASS');
await b.close();
process.exit(fails.length || errs.length ? 1 : 0);
