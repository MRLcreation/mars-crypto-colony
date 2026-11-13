// Research Lab + Tech Tree end-to-end. Usage: node tests/research.mjs (server on :4173)
// Screenshots: screenshots/research_*.png
import { chromium } from '@playwright/test';
const URL = process.env.URL || 'http://localhost:4173/';
const b = await chromium.launch(); const errs = []; const fails = [];
const check = (ok, name, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== '' ? ' — ' + JSON.stringify(info) : '')); if (!ok) fails.push(name); };
for (const [tag, vp, mob] of [['mobile', { width: 390, height: 844 }, true], ['desktop', { width: 1280, height: 800 }, false]]) {
  const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: mob ? 2 : 1, isMobile: mob, hasTouch: mob }); const p = await ctx.newPage();
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  const click = async (sel, t = 350) => { await p.waitForFunction(s => !!document.querySelector(s), sel, { timeout: 5000 }); const ok = await p.evaluate(s => { const e = document.querySelector(s); if (!e) return false; e.click(); return true; }, sel); if (!ok) throw new Error('missing ' + sel); await p.waitForTimeout(t); };
  const ev = f => p.evaluate(f); const shot = n => p.screenshot({ path: `screenshots/research_${n}_${tag}.png` });
  await p.goto(URL + '?debug=1&autoplay=1'); await p.waitForTimeout(1800);
  await ev(() => { document.querySelector('[data-a="tut-skip"]')?.click(); window.__mcc?.guide?.skip?.(); });
  // level 2 unlocks the lab -> close level card -> wait for the zone reveal -> research guide appears
  await click('[data-a="debug"]'); await click('[data-a="dbg"][data-k="lvl"]', 900); await click('#sheet.show [data-a="lvl-next"]', 500);
  await p.waitForTimeout(5500);
  const tut = await ev(() => window.__mcc.S.tutorial); check(tut === 99 || tut === 10, 'guide is skipped or at the lab step', tut);
  if (tag === 'mobile') await shot('guide');
  // build it from the Tech tab
  await click('#buildBtn'); await click('[data-a="tab"][data-t="tech"]', 400); await shot('build_tab');
  await click('[data-a="build"][data-b="lab"]', 800); await click('[data-a="place-ok"]', 1200);
  const lab = await ev(() => window.__mcc.S.objects.find(o => o.t === 'lab')); check(!!lab && lab.tier === 1, 'Research Lab placed (tier 1)', lab && { x: lab.x, y: lab.y });
  check(await ev(() => !!window.__mcc.S.objects.find(o => o.t === 'lab') && (window.__mcc.S.tutorial === 99 || window.__mcc.S.tutorial === 11)), 'lab is up (guide skipped or at start-research)');
  // RP accrues over time (debug x8): fake one minute
  const rp0 = await ev(() => window.__mcc.S.rp); await ev(() => { window.__mcc.S.rpAt = Date.now() - 60000; }); await p.waitForTimeout(1300);
  const rp1 = await ev(() => window.__mcc.S.rp); check(rp1 - rp0 >= 15, 'lab generates Research Points over time', { rp0, rp1, perMin: await ev(() => window.__mcc.fx.rpPerMin()) });
  const hudRp = await ev(() => document.querySelector('#h-rp')?.textContent); check(hudRp === String(rp1) || Number(hudRp) >= rp1, 'RP shown in HUD', hudRp);
  // lab on the map, zoomed in
  await ev(() => { const { W, S } = window.__mcc; const l = S.objects.find(o => o.t === 'lab'); W.cam.z = 1.0; W.cam.x = (l.x - l.y) * 64; W.cam.y = (l.x + l.y + 2) * 32 - 40; }); await p.waitForTimeout(900);
  await shot('lab_on_map');
  // tap the lab -> tech tree
  await ev(() => { window.__mcc.S.rp += 400; window.__mcc.S.coins += 4000; });
  const pos = await ev(() => window.__mcc.at('lab')); await p.mouse.click(pos.x, pos.y - 30); await p.waitForTimeout(700);
  check(await ev(() => document.querySelector('#sheet.show .tgraph') != null), 'tapping the lab opens the Tech Tree');
  const nodes = await ev(() => ({ n: document.querySelectorAll('.tn').length, rows: document.querySelectorAll('.trow').length, links: document.querySelectorAll('.tlinks line').length, locked: document.querySelectorAll('.tn.locked').length, avail: document.querySelectorAll('.tn.avail').length }));
  check(nodes.n === 20 && nodes.rows === 5 && nodes.links >= 15, 'tech tree: 5 branches x 4 tiers with links', nodes);
  await shot('tech_tree');
  // locked node cannot start
  await click('[data-a="tech-sel"][data-t="ind3"]'); const lockedBtn = await ev(() => document.querySelector('[data-a="tech-start"][data-t="ind3"]')?.disabled); check(lockedBtn === true, 'locked node (prereq + level gate) cannot be researched');
  // start Hydroponic Soil
  const cs0 = await ev(() => window.__mcc.fx.cropSpeed());
  await click('[data-a="tech-sel"][data-t="agri1"]'); await click('[data-a="tech-start"][data-t="agri1"]', 600);
  const act = await ev(() => window.__mcc.S.research.active); check(act && act.id === 'agri1', 'research started (RP + coins spent, real-time timer)', act && { left: Math.round((act.endAt - Date.now()) / 1000) + 's' });
  await click('[data-a="tech-sel"][data-t="live1"]'); const busy = await ev(() => { document.querySelector('[data-a="tech-start"][data-t="live1"]')?.click(); return window.__mcc.S.research.active.id; }); check(busy === 'agri1', 'only one research at a time');
  await p.waitForTimeout(400); if (tag === 'mobile') await shot('in_progress');
  // let it finish on its own timer, see the Done badge on the lab, then claim from the map
  await click('#sheet.show [data-a="close"]', 400); await ev(() => { window.__mcc.S.research.active.endAt = Date.now() - 1; }); await p.waitForTimeout(1300);
  await shot('done_badge');
  const pos2 = await ev(() => window.__mcc.at('lab')); await p.mouse.click(pos2.x, pos2.y - 30); await p.waitForTimeout(900);
  const done = await ev(() => window.__mcc.S.research.done); const cs1 = await ev(() => window.__mcc.fx.cropSpeed());
  check(done.includes('agri1'), 'claiming completes the research', done); check(Math.abs(cs1 - cs0 - 0.1) < 1e-9, 'effect applies to the simulation (crop speed +10%)', { cs0, cs1 });
  check(await ev(() => document.querySelector('#banner').textContent.includes('Research complete')), 'reward notification shown');
  await shot('complete');
  check(await ev(() => window.__mcc.S.tutorial) === 99, 'research guide finished');
  check(await ev(() => window.__mcc.S.daily.prog.research) === 1, 'daily mission "Complete a research project" progressed');
  // speed-up with coins
  await p.waitForTimeout(400); await ev(() => { const el = document.querySelector('#h-rp-top.on, #h-rp-pill, [data-a="research"]'); el && el.click(); }); await p.waitForTimeout(600); await click('[data-a="tech-sel"][data-t="ind1"]'); await click('[data-a="tech-start"][data-t="ind1"]', 400);
  const c0 = await ev(() => window.__mcc.S.coins); await click('[data-a="tech-speed"]', 700); const c1 = await ev(() => window.__mcc.S.coins);
  check(await ev(() => window.__mcc.S.research.done.includes('ind1')) && c1 < c0, 'speed-up with coins finishes research', { paid: c0 - c1 });
  // lab upgrade -> Advanced Lab
  await ev(() => { window.__mcc.S.level = 5; window.__mcc.S.coins += 3000; }); await p.waitForTimeout(1100); await click('[data-a="lab-upgrade"]', 600);
  const tier = await ev(() => window.__mcc.S.objects.find(o => o.t === 'lab').tier); check(tier === 2, 'lab upgrades to Advanced Lab (faster RP)', { tier, perMin: await ev(() => window.__mcc.fx.rpPerMin()) });
  if (tag === 'mobile') await shot('tech_tree_after');
  await click('#sheet.show [data-a="close"]', 600); await shot('advanced_lab');
  // every effect kind feeds the simulation
  const fx = await ev(() => { const { S, fx } = window.__mcc; const base = { f: fx.factorySpeed(), d: fx.deliveryMul(), m: fx.miningRate(), pens: fx.penMax(), orders: fx.orderSlots() };
    const keep = [...S.research.done]; S.research.done = ['agri1','agri2','agri3','agri4','live1','live2','live3','live4','ind1','ind2','ind3','ind4','log1','log2','log3','log4','min1','min2','min3','min4'];
    const all = { f: fx.factorySpeed(), d: fx.deliveryMul(), m: fx.miningRate(), pens: fx.penMax(), orders: fx.orderSlots(), queue: fx.rs('queue'), milk: fx.rs('milk') }; S.research.done = keep; return { base, all }; });
  check(fx.all.f > fx.base.f && fx.all.d > fx.base.d && fx.all.m > fx.base.m && fx.all.pens === fx.base.pens + 2 && fx.all.orders === fx.base.orders + 1 && fx.all.queue === 2 && fx.all.milk === 1, 'all branch effects change the multipliers', fx);
  // persistence
  await ev(() => window.__mcc.S.rp); await p.waitForTimeout(5500); await p.reload(); await p.waitForTimeout(2200);
  const per = await ev(() => ({ done: window.__mcc.S.research.done, tier: window.__mcc.S.objects.find(o => o.t === 'lab')?.tier, rp: window.__mcc.S.rp }));
  check(per.done.includes('agri1') && per.done.includes('ind1') && per.tier === 2, 'research + lab tier persist after reload', per);
  await ctx.close();
}
console.log(errs.length ? 'ERRORS\n' + errs.join('\n') : 'no console errors'); console.log(fails.length ? `${fails.length} FAILED` : 'ALL PASS');
await b.close(); process.exit(fails.length || errs.length ? 1 : 0);
