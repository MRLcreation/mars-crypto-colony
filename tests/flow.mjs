// End-to-end click-through (run against `npm start` or `vite preview`). Usage: VP=mobile|desk node tests/flow.mjs
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
const URL = process.env.URL || 'http://localhost:4173/';
const desk = process.env.VP === 'desk'; const tag = desk ? 'desktop' : 'mobile';
const vp = desk ? { width: 1280, height: 800 } : { width: 390, height: 844 };
const out = 'screenshots/'; mkdirSync(out + 'steps', { recursive: true });
const video = process.env.VIDEO ? { dir: out + 'video', size: vp } : undefined;
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: desk ? 1 : 2, isMobile: !desk, hasTouch: !desk, recordVideo: video });
const p = await ctx.newPage(); const errs = [];
p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); }); p.on('pageerror', e => errs.push('pageerror: ' + e.message));
const shot = async (n, final) => { await p.screenshot({ path: `${out}steps/${tag}_${n}.png` }); if (final) await p.screenshot({ path: `${out}${final}${desk ? '_desktop' : ''}.png` }); console.log('shot', n); };
const click = async (sel) => { const ok = await p.evaluate(s => { const e = document.querySelector(s); if (!e) return false; e.click(); return true; }, sel); if (!ok) errs.push('missing element: ' + sel); await p.waitForTimeout(450); };
const tapObj = async (t, n = 0) => { const c = await p.evaluate(([t, n]) => window.__mcc.at(t, n), [t, n]); if (!c) { errs.push('no obj ' + t); return; } await p.mouse.click(c.x, c.y - 10); await p.waitForTimeout(500); };
const S = (f) => p.evaluate(f);

await p.goto(URL + '?debug=1'); await p.waitForSelector('#splash.ready', { timeout: 20000 }); await p.waitForTimeout(700);
await shot('01_splash', 'splash');
await p.click('#play', { force: true }); await p.waitForTimeout(1400); await shot('02_colony');
await p.evaluate(() => { document.querySelector('[data-a="tut-skip"]')?.click(); window.__mcc?.guide?.skip?.(); }); await p.waitForTimeout(400);
// plant
await tapObj('plot', 0); await shot('03_plant_panel');
await click('button.seed[data-c="wheat"]'); await p.waitForTimeout(400);
console.log('planted', await S(() => window.__mcc.S.objects.filter(o => o.t === 'plot' && o.crop).length)); await p.waitForTimeout(300); await shot('04_planted');
await p.waitForTimeout(2500); await shot('05_ripe');
await tapObj('plot', 0); await p.waitForTimeout(500); await shot('06_sickle_bubble', 'sickle_bubble');
// swipe-to-farm: drag the sickle across the remaining ripe plots (must not pan the camera)
{ const cam0 = await S(() => ({ ...window.__mcc.W.cam })); const tb = await p.locator('#tool .tool-b').boundingBox();
  if (!tb) errs.push('no sickle tool bubble'); else {
    const pts = await S(() => window.__mcc.S.objects.filter(o => o.t === 'plot' && o.crop).map(o => window.__mcc.atObj(o)));
    await p.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2); await p.mouse.down();
    for (const q of pts) await p.mouse.move(q.x, q.y - 24, { steps: 6 });
    await shot('06b_swipe'); await p.mouse.up(); await p.waitForTimeout(400);
    const cam1 = await S(() => ({ ...window.__mcc.W.cam })); if (Math.hypot(cam1.x - cam0.x, cam1.y - cam0.y) > 1) errs.push('camera panned during tool drag');
    console.log('ripe after swipe', await S(() => window.__mcc.S.objects.filter(o => o.t === 'plot' && o.crop).length), 'of', pts.length); } }
await shot('06_harvest_wave'); await p.waitForTimeout(1500);
console.log('items after harvest', JSON.stringify(await S(() => window.__mcc.S.items)));
// delivery
await click('[data-nav="missions"]'); await shot('07_missions');
await S(() => { const s = window.__mcc.S; for (const k in s.items) s.items[k] += 6; });
await click('[data-a="tab"][data-t="deliveries"]'); await p.waitForTimeout(300);
await click('[data-a="deliver"]:not([disabled])'); await p.waitForTimeout(900); await shot('08_drone'); await p.waitForTimeout(2200); await shot('09_delivered');
// level up via debug + build bakery
await click('[data-a="debug"]'); await click('[data-a="dbg"][data-k="coins"]'); await click('[data-a="dbg"][data-k="lvl"]'); await p.waitForTimeout(800); await shot('10_levelup');
await click('#sheet.show [data-a="lvl-next"]'); await p.waitForTimeout(500);
await click('[data-a="debug"]'); await click('[data-a="dbg"][data-k="lvl"]'); await p.waitForTimeout(800); await click('#sheet.show [data-a="lvl-next"]'); await p.waitForTimeout(500);
// each level-up reveals a new zone (fog clears + camera glide); let both reveals finish
await p.waitForTimeout(8000); await shot('10b_region_revealed');
await click('#buildBtn'); await shot('11_build_menu'); await click('[data-a="tab"][data-t="production"]');
await click('[data-a="build"][data-b="bakery"]'); await p.waitForTimeout(700); await shot('12_placing');
await click('[data-a="place-ok"]'); await p.waitForTimeout(1200); await shot('13_built', 'colony');
await tapObj('bakery'); await shot('14_factory');
await click('[data-a="job"]'); await p.waitForTimeout(500); await shot('15_factory_queue');
await click('[data-a="close"]');
// market
await click('[data-nav="market"]'); await p.waitForTimeout(500); await shot('16_market', 'market');
await click('[data-a="buy-nft"]'); await p.waitForTimeout(600); await shot('17_market_bought');
await click('[data-a="close"]');
// wallet (no wallet injected)
await click('[data-nav="wallet"]'); await shot('18_wallet', 'wallet');
await shot('19_wallet_nowallet');
await click('[data-a="tab"][data-t="topup"]'); await p.waitForTimeout(400); await shot('20_topup', 'topup');
await click('[data-a="tab"][data-t="history"]'); await p.waitForTimeout(400); await shot('21_history');
await click('[data-a="close"]');
// community
await click('[data-nav="community"]'); await p.waitForTimeout(500); await shot('22_community', 'community');
for (const t of ['colonies', 'profile', 'guilds', 'referral', 'events']) { await click(`[data-a="tab"][data-t="${t}"]`); await shot('23_comm_' + t); }
await click('[data-a="close"]');
await click('#side [data-a="map"]'); await shot('24_map'); await click('[data-a="close"]');
// level 12 + finale
await click('[data-a="debug"]'); await click('[data-a="dbg"][data-k="l12"]'); await p.waitForTimeout(800); await shot('25_levelup12');
for (let k = 0; k < 14; k++) { const has = await S(() => !!document.querySelector('#sheet.show [data-a="lvl-next"], #sheet.show [data-a="next"]')); if (!has) break; await click('#sheet.show [data-a="lvl-next"], #sheet.show [data-a="next"]'); await p.waitForTimeout(350); }
await click('[data-a="debug"]'); await click('[data-a="dbg"][data-k="finale"]'); await p.waitForTimeout(3500); await shot('26_shuttle'); await p.waitForTimeout(7000);
await shot('27_finale', 'finale');
console.log('state', JSON.stringify(await S(() => ({ lvl: window.__mcc.S.level, coins: window.__mcc.S.coins, mars: window.__mcc.S.mars, tut: window.__mcc.S.tutorial }))));
console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'no errors');
await ctx.close(); await b.close();
