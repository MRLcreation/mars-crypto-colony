// Scans every panel/tab for emoji characters or unrendered template text. Usage: node tests/noemoji.mjs
import { chromium } from '@playwright/test';
const URL = process.env.URL || 'http://localhost:4173/';
const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage(); const bad = [];
const RX = /[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2300}-\u{23FF}\u{FE0F}]|\$\{/u;
const scan = async (where) => { const t = await p.evaluate(() => document.body.innerText + ' ' + [...document.querySelectorAll('[title]')].map(e => e.title).join(' ')); const m = t.match(RX); if (m) bad.push(where + ': ' + t.slice(Math.max(0, m.index - 30), m.index + 30).replace(/\n/g, ' ')); };
await p.goto(URL + '?debug=1'); await p.waitForSelector('#splash.ready'); await scan('splash'); await p.click('#play', { force: true }); await p.waitForTimeout(800); await scan('hud');
const panels = ['colony', 'market', 'missions', 'wallet', 'community', 'map', 'history', 'storage', 'profile', 'networks', 'build', 'inventory'];
for (const a of panels) { await p.evaluate(a => { const e = document.createElement('button'); e.dataset.a = a; document.body.appendChild(e); e.click(); e.remove(); }, a); await p.waitForTimeout(250); await scan(a);
  const tabs = await p.$$eval('#sheet.show [data-a="tab"]', es => es.map(e => e.dataset.t)); for (const t of tabs) { await p.click(`#sheet.show [data-a="tab"][data-t="${t}"]`); await p.waitForTimeout(150); await scan(a + '/' + t); } }
console.log(bad.length ? 'FOUND\n' + bad.join('\n') : 'no emojis / template leftovers in any panel'); await b.close();
