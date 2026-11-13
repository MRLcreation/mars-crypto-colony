// Telegram Mini App smoke test with a mocked window.Telegram.WebApp. Usage: node tests/telegram.mjs  (server on :4173)
import { chromium } from '@playwright/test';
const URL = process.env.URL || 'http://localhost:4173/';
const MOCK = `
(() => {
  const calls = window.__tgCalls = []; window.__tgLinks = []; const store = window.__tgCloud = {};
  const log = (n) => (...a) => { calls.push([n, ...a]); };
  let backCb = null;
  const cmp = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i]||0) !== (y[i]||0)) return (x[i]||0) - (y[i]||0); } return 0; };
  window.Telegram = { WebApp: {
    initData: 'query_id=TEST&user=%7B%22id%22%3A777000123%7D&auth_date=1794500000&hash=test',
    initDataUnsafe: { user: { id: 777000123, first_name: 'Uma', last_name: 'Cox', username: 'umacox', photo_url: location.origin + '/icon-192.png', language_code: 'en' }, start_param: 'ref_42' },
    platform: 'android', version: '8.0', colorScheme: 'dark',
    themeParams: { bg_color: '#17212b', text_color: '#f5f5f5', link_color: '#6ab3f3', button_color: '#5288c1', secondary_bg_color: '#232e3c' },
    safeAreaInset: { top: 24, bottom: 18, left: 0, right: 0 }, contentSafeAreaInset: { top: 46, bottom: 0, left: 0, right: 0 },
    viewportHeight: 844, viewportStableHeight: 844, isExpanded: true,
    isVersionAtLeast: (v) => cmp('8.0', v) >= 0,
    ready: log('ready'), expand: log('expand'), disableVerticalSwipes: log('disableVerticalSwipes'),
    setHeaderColor: log('setHeaderColor'), setBackgroundColor: log('setBackgroundColor'), setBottomBarColor: log('setBottomBarColor'),
    onEvent: log('onEvent'), offEvent: log('offEvent'),
    openTelegramLink: (u) => { window.__tgLinks.push(u); calls.push(['openTelegramLink', u]); }, openLink: log('openLink'),
    BackButton: { isVisible: false, show() { this.isVisible = true; calls.push(['BackButton.show']); }, hide() { this.isVisible = false; calls.push(['BackButton.hide']); }, onClick(cb) { backCb = cb; }, offClick() { backCb = null; } },
    HapticFeedback: { impactOccurred: log('haptic.impact'), notificationOccurred: log('haptic.notification'), selectionChanged: log('haptic.selection') },
    CloudStorage: {
      setItem(k, v, cb) { store[k] = v; setTimeout(() => cb && cb(null, true), 5); },
      getItem(k, cb) { setTimeout(() => cb(null, store[k] ?? ''), 5); },
      getItems(ks, cb) { const o = {}; ks.forEach(k => o[k] = store[k] ?? ''); setTimeout(() => cb(null, o), 5); },
      removeItem(k, cb) { delete store[k]; cb && cb(null, true); }, getKeys(cb) { cb(null, Object.keys(store)); },
    },
  } };
  window.__tgBack = () => backCb && backCb();
})();`;
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const p = await ctx.newPage(); const errs = []; const checks = [];
p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); }); p.on('pageerror', e => errs.push('pageerror: ' + e.message));
await ctx.route('https://telegram.org/js/telegram-web-app.js*', r => r.fulfill({ contentType: 'text/javascript', body: MOCK }));
const ok = (name, cond, info = '') => { checks.push(`${cond ? 'PASS' : 'FAIL'} ${name}${info ? ' — ' + info : ''}`); };
const click = async (sel) => { const r = await p.evaluate(s => { const e = document.querySelector(s); if (!e) return false; e.click(); return true; }, sel); if (!r) errs.push('missing element: ' + sel); await p.waitForTimeout(500); };
const shot = (n) => p.screenshot({ path: `screenshots/telegram_${n}.png` });

await p.goto(URL + '?debug=1'); await p.waitForSelector('#splash.ready', { timeout: 20000 }); await p.waitForTimeout(600);
await shot('splash');
await p.click('#play', { force: true }); await p.waitForTimeout(1500);
await p.evaluate(() => { document.querySelector('[data-a="tut-skip"]')?.click(); window.__mcc?.guide?.skip?.(); }); await p.waitForTimeout(400);
const calls = await p.evaluate(() => window.__tgCalls.map(c => c[0]));
ok('ready() called', calls.includes('ready')); ok('expand() called', calls.includes('expand')); ok('disableVerticalSwipes() called', calls.includes('disableVerticalSwipes'));
ok('header/background/bottom bar colors set', ['setHeaderColor', 'setBackgroundColor', 'setBottomBarColor'].every(c => calls.includes(c)));
const pad = await p.evaluate(() => ({ hud: getComputedStyle(document.getElementById('hud')).paddingTop, hudTop: document.querySelector('#hud .pill').getBoundingClientRect().top, tg: document.documentElement.style.getPropertyValue('--tg-safe-t') }));
ok('safe-area padding (HUD below Telegram header)', parseFloat(pad.hud) >= 78 && pad.hudTop >= 70, JSON.stringify(pad));
const net = await p.evaluate(() => document.getElementById('h-net').textContent.trim());
ok('network chip shows TON', net === 'TON', net);
const keys = await p.evaluate(() => Object.keys(localStorage));
ok('save keyed by Telegram user id', keys.includes('mcc_save_v1_tg_777000123'), keys.join(','));
ok('start_param referral captured', (await p.evaluate(() => localStorage.getItem('mcc_ref_from'))) === '42');
await shot('colony');
// plant (haptics)
const plot = await p.evaluate(() => window.__mcc.at('plot', 0)); await p.mouse.click(plot.x, plot.y - 10); await p.waitForTimeout(500);
await click('button.seed[data-c="wheat"]'); await p.waitForTimeout(500);
const hc = await p.evaluate(() => window.__tgCalls.filter(c => String(c[0]).startsWith('haptic')).length);
ok('HapticFeedback fired on taps/planting', hc > 0, hc + ' calls');
// profile
await click('#hud [data-a="profile"]');
const prof = await p.evaluate(() => ({ name: document.getElementById('pname')?.value, tg: document.querySelector('.tg-id')?.textContent, photo: !!document.querySelector('.profile img.tg-photo') }));
ok('profile shows Telegram name + username + photo', prof.name === 'Uma' && /@umacox/.test(prof.tg || '') && prof.photo, JSON.stringify(prof));
const back = await p.evaluate(() => window.Telegram.WebApp.BackButton.isVisible); ok('BackButton shown with modal', back);
await shot('profile');
await click('[data-a="tab"][data-t="leaderboard"]');
const lb = await p.evaluate(() => document.querySelector('.lb-r.me')?.textContent || ''); ok('leaderboard entry uses Telegram name', lb.includes('Uma (you)'), lb.slice(0, 40));
await click('[data-a="tab"][data-t="referral"]');
const link = await p.evaluate(() => document.getElementById('reflink').value);
ok('referral link format', link === 'https://t.me/YOUR_BOT_USERNAME/play?startapp=ref_777000123', link);
await shot('referral');
await click('[data-a="share-ref"]');
const share = await p.evaluate(() => window.__tgLinks[0] || '');
ok('Invite uses openTelegramLink(t.me/share/url)', share.startsWith('https://t.me/share/url?url=' + encodeURIComponent(link)), share.slice(0, 90));
await p.evaluate(() => window.__tgBack()); await p.waitForTimeout(400);
ok('BackButton closes modal', await p.evaluate(() => !document.getElementById('sheet').classList.contains('show') && !window.Telegram.WebApp.BackButton.isVisible));
// wallet / TON Connect
await click('[data-nav="wallet"]');
await p.waitForSelector('#sheet .ton-slot #ton-connect-btn button, #sheet .ton-slot #ton-connect-btn [data-tc-button]', { timeout: 15000 }).catch(() => {});
await p.waitForTimeout(1200);
const ton = await p.evaluate(() => ({ inSlot: !!document.querySelector('#sheet .ton-slot #ton-connect-btn'), btn: document.querySelector('#ton-connect-btn')?.innerText?.trim(), card: document.querySelector('.wal-card.ton h3')?.textContent }));
ok('TON Connect button renders in wallet panel', ton.inSlot && !!ton.btn, JSON.stringify(ton));
await shot('wallet');
await click('[data-a="tab"][data-t="topup"]');
const pay = await p.evaluate(() => { const b = document.querySelector('[data-a="pay"]'); return { disabled: b?.disabled, text: b?.textContent, notice: document.querySelector('.notice')?.textContent?.slice(0, 50) }; });
ok('TON Pay disabled without treasury', pay.disabled && /TON treasury/.test(pay.text || ''), JSON.stringify(pay));
await shot('topup');
await p.evaluate(() => { const b = document.querySelector('#ton-connect-btn button'); b && b.click(); }); await p.waitForTimeout(2500);
await shot('tonconnect_modal');
await p.keyboard.press('Escape'); await p.waitForTimeout(400);
// CloudStorage sync (debounced 8 s)
await p.waitForTimeout(8500);
const cloud = await p.evaluate(() => ({ n: window.__tgCloud.mcc_n, has0: !!window.__tgCloud.mcc_0 }));
ok('CloudStorage save sync', Number(cloud.n) > 0 && cloud.has0, JSON.stringify(cloud));
// reload: cloud save should be readable and newer-wins logic must not error
await p.reload(); await p.waitForSelector('#splash.ready', { timeout: 20000 });
ok('reload with cloud save', (await p.evaluate(() => window.__mcc.S.name)) === 'Uma');
console.log(checks.join('\n'));
console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'no console errors');
await b.close();
