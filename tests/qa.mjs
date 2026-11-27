// Exploratory client QA: node tests/qa.mjs   (URL = full server serving a build:test, default :4180)
// Every screen + tab on 390x844, 360x640, 1280x800: clicks every safe button, double-taps reward buttons, checks
// console errors, failed requests, NaN/undefined text, negative/non-finite resources, and save/reload consistency.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
const URL = process.env.URL || 'http://localhost:4180/';
const out = 'screenshots/qa'; mkdirSync(out, { recursive: true });
const VPS = [['390x844', 390, 844, true], ['360x640', 360, 640, true], ['desk', 1280, 800, false]].filter(v => !process.env.ONLY || process.env.ONLY === v[0]);
const SKIP = new Set(['close', 'leave-guild', 'connect', 'ton-connect', 'disconnect', 'pay', 'net', 'guide-replay', 'dbg', 'debug', 'tut-skip', 'copy-addr', 'refresh-bal', 'build', 'place-nft', 'fly', 'tab', 'colony', 'lvl-next', 'share-ref']);
const SCREENS = ['build', 'market', 'missions', 'community', 'storage', 'inventory', 'map', 'history', 'networks', 'wallet', 'research'];
const issues = []; const add = (vp, m) => { if (!issues.some(i => i.vp === vp && i.m === m)) { issues.push({ vp, m }); console.log('ISSUE', vp, m); } };
const b = await chromium.launch();
for (const [tag, w, h, mob] of VPS) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: mob ? 2 : 1, isMobile: mob, hasTouch: mob });
  const p = await ctx.newPage(); p.on('dialog', d => d.accept());
  p.on('console', m => { if (m.type() === 'error') add(tag, 'console: ' + m.text().slice(0, 160)); });
  p.on('pageerror', e => add(tag, 'pageerror: ' + e.message.slice(0, 160)));
  p.on('requestfailed', r => { if (!/tonconnect|walletconnect|bridge|fonts/.test(r.url())) add(tag, 'reqfailed: ' + r.url().slice(0, 100) + ' ' + r.failure()?.errorText); });
  p.on('response', r => { if (r.status() >= 400 && !/manifest|favicon/.test(r.url())) add(tag, `http ${r.status()} ${r.request().method()} ${r.url().replace(URL, '/').slice(0, 90)}`); });
  await p.goto(URL + '?debug=1'); await p.waitForSelector('#splash.ready', { timeout: 30000 }); await p.click('#play', { force: true }); await p.waitForTimeout(1500);
  await p.evaluate(() => { document.querySelector('[data-a="tut-skip"]')?.click(); window.__mcc?.guide?.skip?.(); });
  const act = (a, extra = {}) => p.evaluate(([a, extra]) => { const e = document.createElement('button'); e.dataset.a = a; Object.assign(e.dataset, extra); e.style.display = 'none'; document.body.appendChild(e); e.click(); e.remove(); }, [a, extra]);
  const inv = async (where) => { const r = await p.evaluate(() => { const S = window.__mcc.S; const bad = [];
      for (const k of ['coins', 'mars', 'rp', 'xp', 'level']) if (!Number.isFinite(S[k]) || S[k] < 0) bad.push(k + '=' + S[k]);
      for (const [k, v] of Object.entries(S.items)) if (!Number.isFinite(v) || v < 0) bad.push('item ' + k + '=' + v);
      const txt = document.body.innerText; const m = txt.match(/.{0,30}\b(NaN|undefined|Infinity|null|\[object Object\])\b.{0,30}/); if (m) bad.push('text: ' + m[0].replace(/\n/g, ' '));
      const sh = document.querySelector('#sheet.show'); if (sh && sh.scrollWidth > sh.clientWidth + 2) bad.push('sheet h-overflow ' + sh.scrollWidth + '>' + sh.clientWidth);
      return bad; }); for (const x of r) add(tag, where + ': ' + x); };
  const sweep = async (lbl) => {
    for (const s of SCREENS) {
      await act(s); await p.waitForTimeout(250);
      const tabs = await p.evaluate(() => [...document.querySelectorAll('#sheet [data-a="tab"]')].map(e => e.dataset.t));
      for (const t of (tabs.length ? tabs : [null])) {
        if (t) { await act(s); await p.waitForTimeout(120); await p.evaluate(t => document.querySelector(`#sheet [data-a="tab"][data-t="${t}"]`)?.click(), t); await p.waitForTimeout(250); }
        await inv(`${lbl}/${s}/${t}`);
        if (lbl === 'L12' && ['390x844', 'desk'].includes(tag) && ['market', 'research', 'community'].includes(s)) await p.screenshot({ path: `${out}/${tag}_${s}_${t}.png` });
        const btns = await p.evaluate(SK => [...document.querySelectorAll('#sheet.show [data-a]')].filter(e => !e.disabled && !SK.includes(e.dataset.a)).map(e => ({ a: e.dataset.a, d: { ...e.dataset } })), [...SKIP]);
        for (const bt of btns.slice(0, 25)) {
          await p.evaluate(({ a, d }) => { const sel = `#sheet [data-a="${a}"]` + Object.entries(d).filter(([k]) => k !== 'a').map(([k, v]) => `[data-${k.replace(/[A-Z]/g, x => '-' + x.toLowerCase())}="${v}"]`).join('');
            document.querySelector(sel)?.click(); document.querySelector(sel)?.click(); }, bt).catch(e => add(tag, 'click err ' + bt.a + ' ' + e.message.slice(0, 80)));
          await p.waitForTimeout(150); await inv(`${lbl}/${s}/${t}/${bt.a}${bt.d.k ? ':' + bt.d.k : ''}`);
          await p.evaluate(() => { document.querySelectorAll('#placebar [data-a="place-cancel"]').forEach(e => e.click()); });
          if (!(await p.evaluate(() => document.querySelector('#sheet.show') != null))) { await act(s); await p.waitForTimeout(100); if (t) await p.evaluate(t => document.querySelector(`#sheet [data-a="tab"][data-t="${t}"]`)?.click(), t); await p.waitForTimeout(100); }
        }
      }
      await act('close'); await p.waitForTimeout(100);
    }
  };
  await sweep('L1');
  await p.evaluate(() => { const e = document.createElement('button'); for (const k of ['l12', 'coins', 'coins', 'mars', 'items', 'rp']) { e.dataset.a = 'dbg'; e.dataset.k = k; document.body.appendChild(e); e.click(); } e.remove(); });
  await p.waitForTimeout(800); await act('close'); await p.waitForTimeout(300);
  await sweep('L12');
  const sc = await p.evaluate(() => { const S = window.__mcc.S; S.season = 1e6; S.seasonClaimed = []; const c0 = S.coins;
    const e = document.createElement('button'); e.dataset.a = 'season-claim'; e.dataset.k = '0'; document.body.appendChild(e); e.click(); e.click(); e.remove();
    return { n: S.seasonClaimed.length, c: S.coins - c0 }; });
  if (sc.n > 1) add(tag, 'season-claim double claim: ' + JSON.stringify(sc));
  await p.waitForTimeout(1500);
  const snap = () => p.evaluate(() => { const S = window.__mcc.S; return JSON.stringify({ c: S.coins, m: S.mars, l: S.level, x: S.xp, rp: S.rp, it: S.items, n: S.objects.length, inv: S.inv.length, own: S.owned.length, r: S.research.done.length }); });
  const s1 = await snap(); await p.reload(); await p.waitForSelector('#splash.ready', { timeout: 30000 }); await p.click('#play', { force: true }); await p.waitForTimeout(2500);
  const s2 = await snap(); if (s1 !== s2) add(tag, 'save/reload mismatch ' + s1 + ' VS ' + s2);
  await p.screenshot({ path: `${out}/${tag}_after.png` });
  await ctx.close();
}
await b.close();
writeFileSync(out + '/issues.json', JSON.stringify(issues, null, 1));
console.log(issues.length ? `QA ISSUES ${issues.length}` : 'QA CLEAN');
