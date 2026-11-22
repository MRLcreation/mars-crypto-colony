// First-time guide: a fresh save is played to level 3 by following ONLY the guide's targets.
// Asserts: target visible and clickable at every step, guide card does not overlap the target,
// works at 390x844 and 1280x800. Usage: npm run build:test && npx vite preview --port 4173
//   then: node tests/onboarding.mjs
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const URL = process.env.URL || 'http://localhost:4173/';
const out = 'screenshots/';
mkdirSync(out, { recursive: true });
mkdirSync(out + 'guide', { recursive: true });

const VPS = [
  { name: 'mobile', width: 390, height: 844, dpr: 2, mobile: true },
  { name: 'desktop', width: 1280, height: 800, dpr: 1, mobile: false },
];

const SHOT_STEPS = new Set(['plant', 'harvest', 'deliver', 'build-pen', 'research-start', 'reach-3', 'build-bakery', 'bake']);

const b = await chromium.launch();
const fails = [];
const fail = (vp, msg, info) => { const m = `[${vp}] ${msg}`; fails.push(m); console.log('FAIL', m, info ? JSON.stringify(info).slice(0, 400) : ''); };
const ok = (vp, msg) => console.log('  ok', `[${vp}]`, msg);

function overlap(a, b) {
  if (!a || !b) return 0;
  const x = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const y = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return x * y;
}
function onScreen(r, vw, vh) {
  if (!r) return false;
  const vis = overlap(r, { left: 0, top: 0, right: vw, bottom: vh });
  return r.w > 4 && r.h > 4 && vis > 8;
}

async function run(vp) {
  const tag = vp.name;
  const ctx = await b.newContext({
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor: vp.dpr, isMobile: vp.mobile, hasTouch: vp.mobile,
  });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });

  await p.addInitScript(() => { try { localStorage.clear(); } catch {} });
  await p.goto(URL + '?debug=1&autoplay=1', { waitUntil: 'domcontentloaded' });
  const ready = await p.waitForFunction(() => !!window.__mcc?.guide && document.body.classList.contains('playing'), null, { timeout: 20000 }).then(() => true, () => false);
  if (!ready) { fail(tag, 'game did not boot (need npm run build:test)', { errs }); await ctx.close(); return; }
  await p.waitForTimeout(700);

  const G = (fn, arg) => p.evaluate(fn, arg);
  const info = () => G(() => {
    const g = window.__mcc.guide;
    const t = g.target();
    const c = g.cardRect();
    return {
      step: g.step(), done: g.done(), text: g.text(), canSpeed: g.canSpeed(),
      target: t, card: c,
      level: window.__mcc.S.level, xp: window.__mcc.S.xp, coins: window.__mcc.S.coins,
      harvested: window.__mcc.S.stats.harvested, deliveries: window.__mcc.S.stats.deliveries,
      milk: window.__mcc.S.stats.milk, produced: window.__mcc.S.stats.produced,
      lab: !!window.__mcc.S.objects.some(o => o.t === 'lab'),
      pen: !!window.__mcc.S.objects.some(o => o.t === 'pen'),
      bakery: !!window.__mcc.S.objects.some(o => o.t === 'bakery'),
      panel: document.getElementById('sheet')?.classList.contains('show') ? document.getElementById('sheet').dataset.name : '',
    };
  });

  const clickSel = async (sel) => {
    const found = await G(s => {
      const e = document.querySelector(s);
      if (!e) return { ok: false };
      const r = e.getBoundingClientRect();
      const st = getComputedStyle(e);
      const vis = st.display !== 'none' && st.visibility !== 'hidden' && r.width > 0 && r.height > 0;
      if (vis && !e.disabled) { e.click(); return { ok: true, vis, w: r.width, h: r.height }; }
      return { ok: vis, vis, disabled: !!e.disabled, w: r.width, h: r.height };
    }, sel);
    return found;
  };

  const shot = async (name) => {
    const path = `${out}guide/${tag}_${name}.png`;
    await p.screenshot({ path });
    console.log('  shot', path);
    return path;
  };

  // Opening HUD (new pro layout + first guide step)
  await shot('01_plant_hud');
  if (tag === 'mobile') await p.screenshot({ path: `${out}after_hud_mobile.png` });
  if (tag === 'desktop') await p.screenshot({ path: `${out}after_hud_desktop.png` });

  const snapped = new Set();
  let stall = 0, lastKey = '', stepsTaken = 0;
  const MAX = 130; // level-3 lands near step 89; need Continue + bakery + bake after that
  for (let k = 0; k < MAX; k++) {
    let i = await info();
    if (i.done && i.level >= 3) { ok(tag, `guide complete at L${i.level} after ${k} actions`); break; }
    if (!i.step || i.step === 'done') {
      if (i.level >= 3) { ok(tag, `done at L${i.level}`); break; }
      fail(tag, 'guide ended before level 3', i); break;
    }

    const t = i.target;
    const key = `${i.step}|${t?.kind}|${t?.sel || ''}|${t?.obj?.id || ''}|${i.level}|${i.harvested}|${i.deliveries}|${i.milk}|${i.produced}|${i.panel}`;
    if (key === lastKey) stall++; else { stall = 0; lastKey = key; }
    if (stall === 0) console.log(`  [${tag} #${k}] ${i.step} L${i.level} xp${i.xp}  target=${t?.kind}${t?.sel ? ' ' + t.sel : ''}${t?.obj ? ' ' + t.obj.t + '#' + t.obj.id : ''}  ${i.canSpeed ? 'speed' : ''}`);

    // --- asserts: target visible & clickable, no overlap with the card ---
    if (t && t.kind !== 'none') {
      if (t.sel) await G(sel => { document.querySelector(sel)?.scrollIntoView({ block: 'center', inline: 'nearest' }); }, t.sel);
      await p.waitForTimeout(200);
      i = await info();
      const rect = i.target?.rect || t.rect;
      if (!onScreen(rect, vp.width, vp.height)) {
        // give the camera a moment to focus, then re-check
        await p.waitForTimeout(600);
        i = await info();
        const r2 = i.target?.rect;
        if (!onScreen(r2, vp.width, vp.height)) {
          fail(tag, `target not visible at step ${i.step}`, { rect: r2 || rect, step: i.step, sel: t.sel, obj: t.obj });
        } else ok(tag, `target visible at ${i.step} (after focus)`);
      }
      // clickable: element exists (for el/tool) or object is on the map
      if (t.sel) {
        const clk = await G(s => {
          const e = document.querySelector(s);
          if (!e) return { ok: false, why: 'missing' };
          const r = e.getBoundingClientRect();
          const st = getComputedStyle(e);
          const pe = st.pointerEvents;
          return { ok: st.display !== 'none' && st.visibility !== 'hidden' && r.width > 0 && r.height > 0 && pe !== 'none' && !e.disabled, display: st.display, pe, disabled: !!e.disabled, w: r.width, h: r.height };
        }, t.sel);
        if (!clk.ok) fail(tag, `target not clickable at step ${i.step}`, { sel: t.sel, clk });
      }
      // overlap: guide card vs target (allow a sliver of 4px for shadows)
      if (i.card && (i.target?.rect || rect)) {
        const r = i.target?.rect || rect;
        const area = overlap(i.card, r);
        if (area > 40) {
          fail(tag, `guide card overlaps target at step ${i.step} (${Math.round(area)}px²)`, { card: i.card, target: r });
          await shot(`OVERLAP_${i.step}_${k}`);
        }
      }
    }

    if (SHOT_STEPS.has(i.step) && !snapped.has(i.step)) {
      snapped.add(i.step);
      await shot(`${String(snapped.size).padStart(2, '0')}_${i.step}`);
    }

    // --- perform the guided action ---
    if (i.canSpeed && (i.step === 'grow' || (t && t.kind !== 'el' && (i.step === 'farm-again' || i.step === 'reach-3' || i.step === 'milk')))) {
      const r = await clickSel('[data-a="guide-speed"]');
      if (r?.ok) { await p.waitForTimeout(350); stepsTaken++; continue; }
    }

    if (t?.kind === 'tool' || t?.sel === '#tool.show .tool-b') {
      const tb = await p.locator('#tool .tool-b').boundingBox();
      if (!tb) { fail(tag, `no tool bubble at ${i.step}`); await p.waitForTimeout(400); continue; }
      const pts = await G(() => {
        const tnow = Date.now();
        return window.__mcc.S.objects.filter(o => o.t === 'plot' && o.crop && o.plantedAt && tnow >= o.plantedAt + (o.growMs || 0))
          .map(o => window.__mcc.atObj(o));
      });
      const empties = await G(() => window.__mcc.S.objects.filter(o => o.t === 'plot' && !o.crop).map(o => window.__mcc.atObj(o)));
      const path = (pts && pts.length) ? pts : empties;
      await p.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2);
      await p.mouse.down();
      for (const q of path) await p.mouse.move(q.x, q.y - 24, { steps: 5 });
      await p.mouse.up();
      // tap the tool as a fallback (batch)
      await p.waitForTimeout(200);
      if ((await info()).step === i.step) await clickSel('#tool .tool-b');
      await p.waitForTimeout(400);
    } else if (t?.kind === 'el' || t?.sel) {
      const r = await clickSel(t.sel);
      if (!r?.ok) {
        // force-click via coordinates if the evaluate click didn't fire (e.g. disabled just flipped)
        if (t.rect) {
          await p.mouse.click(t.rect.left + t.rect.w / 2, t.rect.top + t.rect.h / 2);
        } else fail(tag, `could not click ${t.sel} at ${i.step}`, r);
      }
      await p.waitForTimeout(450);
    } else if (t?.kind === 'obj' && t.obj) {
      const c = await G(id => {
        const o = window.__mcc.S.objects.find(x => x.id === id);
        return o ? window.__mcc.atObj(o) : null;
      }, t.obj.id);
      if (!c) { fail(tag, `object ${t.obj.t}#${t.obj.id} missing at ${i.step}`); break; }
      await p.mouse.click(c.x, c.y - 8);
      await p.waitForTimeout(450);
    } else if (t?.kind === 'none' || !t) {
      await p.waitForTimeout(600);
    }

    if (stall > 8) {
      fail(tag, `stalled at step ${i.step}`, await info());
      await shot(`STALL_${i.step}`);
      break;
    }
    stepsTaken++;
  }

  const end = await info();
  if (!(end.done && end.level >= 3)) fail(tag, 'did not finish guide to level 3', end);
  else ok(tag, `finished L${end.level} coins=${end.coins} harvested=${end.harvested} lab=${end.lab} pen=${end.pen} bakery=${end.bakery}`);

  // Next-goal chip should appear after the guide
  await p.waitForTimeout(800);
  const goal = await G(() => {
    const e = document.getElementById('goal');
    return { show: e?.classList.contains('show'), html: e?.innerText?.slice(0, 80), display: e ? getComputedStyle(e).display : 'missing' };
  });
  if (!goal.show) fail(tag, 'next-goal chip not shown after guide', goal);
  else ok(tag, 'next-goal chip: ' + (goal.html || '').replace(/\s+/g, ' '));
  await shot('99_complete_goal');
  if (tag === 'mobile') await p.screenshot({ path: `${out}after_guide_complete_mobile.png` });
  if (tag === 'desktop') await p.screenshot({ path: `${out}after_guide_complete_desktop.png` });

  // Replay guide is in Profile / Settings
  await clickSel('#hud [data-a="profile"]');
  await p.waitForTimeout(400);
  const replay = await G(() => !!document.querySelector('[data-a="guide-replay"]'));
  if (!replay) fail(tag, 'Replay guide button missing from Profile settings');
  else ok(tag, 'Replay guide in settings');
  await shot('99b_settings_replay');
  await clickSel('#sheet.show [data-a="close"]');

  // Skip / no emoji in the guide card (Commander name, etc.)
  if (errs.length) errs.filter(e => !/favicon|fonts\.gstatic|telegram/i.test(e)).forEach(e => fail(tag, e));

  await ctx.close();
  return stepsTaken;
}

console.log('ONBOARDING — follow the guide to level 3');
for (const vp of VPS) {
  console.log('\n==', vp.name, `${vp.width}x${vp.height}`, '==');
  try { await run(vp); }
  catch (e) { fail(vp.name, 'threw ' + (e && e.stack || e)); }
}

console.log('\n' + (fails.length ? ('FAILED\n' + fails.join('\n')) : 'ALL PASS'));
await b.close();
process.exit(fails.length ? 1 : 0);
