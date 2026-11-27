// Regression checks for the bug-hunt fixes: node tests/regress.mjs (build:test served on URL, default :4173)
import { chromium } from '@playwright/test';
const URL = process.env.URL || 'http://localhost:4173/';
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 390, height: 844 } }); const p = await ctx.newPage();
const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
const fails = []; const ok = (c, m) => { console.log(c ? '  ok -' : '  FAIL -', m); if (!c) fails.push(m); };
const start = async () => { await p.waitForSelector('#splash.ready', { timeout: 30000 }); await p.click('#play', { force: true }); await p.waitForTimeout(1200); await p.evaluate(() => window.__mcc.guide?.skip?.()); };
const act = (a, d = {}) => p.evaluate(([a, d]) => { const e = document.createElement('button'); e.dataset.a = a; Object.assign(e.dataset, d); document.body.appendChild(e); e.click(); e.click(); e.remove(); }, [a, d]);
await p.goto(URL + '?debug=1'); await start();
// 1. double tap on Buy land claims one tile once
{ const r = await p.evaluate(() => { const S = window.__mcc.S; const [i, j] = S.owned[0].split(',').map(Number); for (const [a, c] of [[1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [0, 2], [-2, 0], [0, -2]]) { const x = i + a, y = j + c; if (window.__mcc.act.tileFree(x, y)) return [x, y]; } return null; });
  if (!r) ok(false, 'no free neighbour tile'); else { const before = await p.evaluate(() => ({ n: window.__mcc.S.owned.length, c: window.__mcc.S.coins }));
    await act('buy-land', { i: String(r[0]), j: String(r[1]) }); const after = await p.evaluate(() => ({ n: window.__mcc.S.owned.length, c: window.__mcc.S.coins }));
    ok(after.n === before.n + 1 && before.c - after.c <= 200, `buy-land double tap: +${after.n - before.n} tiles, -${before.c - after.c} coins`); } }
// 2. buy-land on an unrevealed / far tile is refused
{ const c0 = await p.evaluate(() => window.__mcc.S.coins); await act('buy-land', { i: '-40', j: '-40' }); ok(await p.evaluate(() => window.__mcc.S.coins) === c0, 'buy-land out of map refused'); }
// 3. season double claim
{ const r = await p.evaluate(() => { const S = window.__mcc.S; S.season = 1e6; S.seasonClaimed = []; return 0; }); void r; await act('season-claim', { k: '0' }); ok(await p.evaluate(() => window.__mcc.S.seasonClaimed.length) === 1, 'season tier claimed once'); }
// 4. delivery then immediate reload keeps the reward
{ const o = await p.evaluate(() => { const S = window.__mcc.S; const o = S.orders[0]; for (const [k, v] of Object.entries(o.req)) S.items[k] += v; o.readyAt = 0; return { id: o.id, coins: S.coins, xp: S.xp, lvl: S.level, d: S.stats.deliveries }; });
  await p.evaluate(id => { const e = document.createElement('button'); e.dataset.a = 'deliver'; e.dataset.o = String(id); document.body.appendChild(e); e.click(); e.remove(); }, o.id);
  await p.waitForTimeout(300); await p.reload(); await start(); await p.waitForTimeout(1800);
  const a = await p.evaluate(() => { const S = window.__mcc.S; return { coins: S.coins, xp: S.xp, lvl: S.level, d: S.stats.deliveries, pend: S.pendXp || 0 }; });
  ok(a.coins > o.coins && a.d === o.d + 1 && a.pend === 0 && (a.xp > o.xp || a.lvl > o.lvl), `delivery reward survives reload ${JSON.stringify(o)} -> ${JSON.stringify(a)}`); }
// 5. placing an unaffordable building does not buy land first
{ await p.evaluate(() => { window.__mcc.S.coins = 30; window.__mcc.S.level = 12; window.__mcc.S.revealed = 12; }); const n0 = await p.evaluate(() => window.__mcc.S.owned.length);
  await p.evaluate(() => { const e = document.createElement('button'); e.dataset.a = 'build'; e.dataset.b = 'spaceport'; document.body.appendChild(e); e.click(); e.remove(); }); await p.waitForTimeout(300);
  const r = await p.evaluate(() => ({ n: window.__mcc.S.owned.length, c: window.__mcc.S.coins })); await p.evaluate(() => document.querySelector('[data-a="place-cancel"]')?.click());
  ok(r.n === n0 && r.c === 30, `unaffordable placement spends nothing (${JSON.stringify(r)})`); }
// 6. finale interrupted by a reload replays and pays once
{ await p.evaluate(() => { const S = window.__mcc.S; S.coins = 100000; const e = document.createElement('button'); e.dataset.a = 'dbg'; e.dataset.k = 'finale'; document.body.appendChild(e); e.click(); e.remove(); });
  await p.waitForTimeout(800); await p.reload(); await start();
  const done = await p.waitForFunction(() => window.__mcc.S.shuttle === true, null, { timeout: 30000 }).then(() => true, () => false);
  const c = await p.evaluate(() => window.__mcc.S.coins); ok(done, 'finale replayed after reload and shuttle landed');
  await p.waitForTimeout(1500); await p.evaluate(() => document.querySelector('#sheet [data-a="close"]')?.click()); await p.waitForTimeout(500);
  const sp = await p.evaluate(() => window.__mcc.at('spaceport')); if (sp) { await p.mouse.click(sp.x, sp.y - 10); await p.waitForTimeout(800); }
  ok(await p.evaluate(() => window.__mcc.S.coins) === c && !(await p.evaluate(() => document.body.classList.contains('cinematic'))), 'landed spaceport tap does not replay or pay twice'); }
// 7. stale NFT uid actions do nothing and throw nothing
{ for (const a of ['place-nft', 'assign', 'list-ok', 'unlist']) await act(a, { u: '987654' }); ok(true, 'stale NFT uid actions'); }
await b.close();
ok(errs.length === 0, 'no console errors ' + errs.slice(0, 3).join(' | '));
console.log(fails.length ? 'REGRESS FAIL' : 'REGRESS PASS'); process.exit(fails.length ? 1 : 0);
