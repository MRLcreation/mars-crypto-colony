// Browser end-to-end test of the cloud backend + admin panel screenshots: node tests/cloud.mjs  (needs `npm run build:test` first: it uses ?debug test hooks, which production builds ignore)
// Uses TEST_DATABASE_URL like tests/server.mjs (creates/drops its own database).
import assert from 'node:assert/strict';
import pg from 'pg';
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const ADMIN_URL = process.env.TEST_DATABASE_URL || 'postgres://postgres@127.0.0.1:5433/postgres';
const dbName = 'mcc_e2e_' + process.pid;
const root = new pg.Client({ connectionString: ADMIN_URL }); await root.connect(); await root.query(`CREATE DATABASE ${dbName}`);
Object.assign(process.env, { JWT_SECRET: 'e2e', ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'e2e-password', SAVE_MIN_INTERVAL_MS: '0', TREASURY_ADDRESS: '0x1111111111111111111111111111111111111111' });
const { createApp } = await import('../server/index.mjs');
const app = await createApp({ databaseUrl: ADMIN_URL.replace(/\/[^/]*$/, '/' + dbName) });
const srv = app.listen(0); const BASE = `http://127.0.0.1:${srv.address().port}`;
const { q, pool } = await import('../server/db.mjs');
mkdirSync('screenshots/mobile', { recursive: true });
const b = await chromium.launch(); let failed = false;
const log = (...a) => console.log('  ', ...a);
try {
  // ---------------- player: play -> cloud save -> reload restores ----------------
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  await p.goto(BASE + '/?debug=1'); await p.waitForSelector('#splash.ready', { timeout: 20000 });
  await p.click('#play', { force: true }); await p.waitForTimeout(1500);
  await p.evaluate(() => { document.querySelector('[data-a="tut-skip"]')?.click(); window.__mcc?.guide?.skip?.(); }); await p.waitForTimeout(400);
  const cloud = () => p.evaluate(() => ({ online: window.__mccCloud.online, uid: window.__mccCloud.uid, version: window.__mccCloud.version }));
  assert.ok((await cloud()).online, 'client sees the backend'); const uid = (await cloud()).uid; assert.ok(uid > 0, 'signed in (device account)');
  // plant wheat on the first plot like a player would
  const c = await p.evaluate(() => window.__mcc.at('plot', 0)); await p.mouse.click(c.x, c.y - 10); await p.waitForTimeout(500);
  await p.evaluate(() => document.querySelector('button.seed[data-c="wheat"]')?.click()); await p.waitForTimeout(500);
  const planted = await p.evaluate(() => window.__mcc.S.objects.filter(o => o.t === 'plot' && o.crop).length); log('planted plots:', planted);
  await p.evaluate(() => { window.__mcc.S.name = 'Cloud Tester'; });
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); // tab switch -> immediate sync
  await p.waitForFunction(() => window.__mccCloud.version >= 1, null, { timeout: 15000 }).catch(() => {});
  await p.waitForTimeout(9000); // debounced background sync (8 s)
  let row = (await q('SELECT state, version FROM saves WHERE user_id = $1', [uid])).rows[0];
  assert.ok(row, 'cloud save stored'); const cloudPlanted = row.state.objects.filter(o => o.t === 'plot' && o.crop).length;
  assert.equal(cloudPlanted, planted, 'planted crops are in the cloud save'); log('cloud save v' + row.version, 'planted', cloudPlanted);
  // wipe the local save (keep the account token) and reload: the colony must come back from the server
  await p.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('mcc_save_v1')) localStorage.removeItem(k); });
  await p.reload(); await p.waitForSelector('#splash.ready', { timeout: 20000 });
  const restored = await p.evaluate(() => window.__mcc.S.objects.filter(o => o.t === 'plot' && o.crop).length);
  assert.equal(restored, planted, 'reload restored the colony from the cloud'); log('restored from cloud after wiping local save:', restored);
  await p.click('#play', { force: true }); await p.waitForTimeout(1200);

  // ---------------- admin: grant coins -> appears in the running game ----------------
  const before = await p.evaluate(() => window.__mcc.S.coins);
  const actx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const a = await actx.newPage();
  a.on('pageerror', e => errs.push('admin pageerror: ' + e.message));
  await a.goto(BASE + '/admin/'); await a.waitForSelector('#login-form'); await a.screenshot({ path: 'screenshots/admin_login.png' });
  await a.fill('[name=username]', 'admin'); await a.fill('[name=password]', 'e2e-password'); await a.click('button[type=submit]');
  await a.waitForSelector('.kpi'); 
  await a.goto(BASE + `/admin/#/users/${uid}`); await a.waitForSelector('[data-x="grant"]');
  await a.click('[data-x="grant"]'); await a.fill('[name=amount]', '2500'); await a.fill('[name=reason]', 'Welcome gift'); await a.click('#modal-card button[type=submit]');
  await a.waitForTimeout(800);
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); // returning to the tab polls the server
  await p.waitForFunction(b => window.__mcc.S.coins >= b + 2500, before, { timeout: 40000 });
  log('admin grant arrived in game: coins', before, '->', await p.evaluate(() => window.__mcc.S.coins));
  await p.waitForTimeout(600); await p.screenshot({ path: 'screenshots/cloud_grant_toast.png' });

  await a.waitForTimeout(4000); // let the admin toast fade before screenshots
  // ---------------- seed realistic data for the admin screenshots ----------------
  const names = ['Nova', 'RedFox', 'SatoshiMars', 'Olympus', 'HodlFarmer', 'CraterQueen', 'DustRider', 'PhobosPete', 'Valles', 'IceMiner', 'RoverRita', 'DomeKeeper'];
  for (let i = 0; i < names.length; i++) {
    const lvl = 1 + (i * 7) % 12; const tg = i % 3 !== 0;
    const u = (await q(`INSERT INTO users (display_name, referral_code, platform, telegram_id, username, level, xp, coins, mars, colony_value, created_at, last_seen) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now() - ($11 || ' days')::interval, now() - ($12 || ' hours')::interval) RETURNING id`,
      [names[i], 'MRL-S' + i, tg ? 'telegram' : 'web', tg ? 9000 + i : null, tg ? names[i].toLowerCase() : null, lvl, [0, 25, 70, 140, 240, 370, 530, 720, 950, 1220, 1530, 1900][lvl - 1] + 5, 800 + i * 950, 40 + i * 12, 4000 + lvl * 5200 + i * 300, i % 9, i * 3])).rows[0];
    await q('INSERT INTO saves (user_id, state) VALUES ($1, $2)', [u.id, { v: 1, name: names[i], level: lvl, coins: 800 + i * 950, mars: 40, xp: 0, objects: [], owned: [] }]);
    await q('INSERT INTO daily_activity (user_id, day) SELECT $1, current_date - g FROM generate_series(0, $2) g ON CONFLICT DO NOTHING', [u.id, i % 6]);
    if (i % 4 === 1) await q(`INSERT INTO topups (user_id, chain, tx_hash, amount_usdt, coins, status, from_address, verified_at, created_at) VALUES ($1,'evm:56',$2,$3,$4,'verified','0xA1b2C3d4E5f60718293a4B5c6D7e8F9012345678', now() - ($5 || ' days')::interval, now() - ($5 || ' days')::interval)`, [u.id, '0x' + String(i).padStart(2, '0').repeat(32), [5, 10, 25, 50][i % 4], [500, 1100, 3000, 6500][i % 4], i % 5]);
  }
  const rv = (await q('SELECT id FROM users WHERE display_name = $1', ['DustRider'])).rows[0].id;
  await q(`INSERT INTO topups (user_id, chain, tx_hash, amount_usdt, coins, status, from_address, error) VALUES ($1,'evm:137',$2,25,3000,'review','0x9f8E7d6C5b4A39281706F5e4D3c2B1a098765432','sender is not the wallet linked to this account')`, [rv, '0x' + 'be'.repeat(32)]);
  await q(`INSERT INTO topups (user_id, chain, order_ref, amount_usdt, coins, status, from_address, error) VALUES ($1,'ton','MCC-7QX2K',10,1100,'pending','0:4A6B…','transfer not found yet')`, [rv]);
  await q(`INSERT INTO events (kind, title, body, ends_at) VALUES ('event','Red Harvest Festival','Harvest crops this week to fill the community silo. Top colonies win the Golden Rocket trophy.', now() + interval '6 days')`);
  await q(`UPDATE users SET flags = '{"anticheat":2,"lastViolation":"coins jump 48210 in 12s"}' WHERE display_name = 'PhobosPete'`);

  // real guilds owned by seeded players
  const gid = {};
  for (const [nm, tag, em, owner, members] of [['Red Planet DAO', 'RPD', 'i_shield', 'SatoshiMars', ['Nova', 'CraterQueen', 'IceMiner']], ['Olympus Miners', 'OLM', 'i_pick', 'Olympus', ['DustRider', 'Valles']], ['Goat Gang', 'GGG', 'goat', 'RoverRita', []]]) {
    const o = (await q('SELECT id FROM users WHERE display_name = $1', [owner])).rows[0].id;
    const g = (await q(`INSERT INTO guilds (name, tag, emblem, owner_id, description, chest) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [nm, tag, em, o, nm === 'Goat Gang' ? 'Chill dairy farmers.' : 'Daily co-op orders and chest runs.', members.length * 900])).rows[0].id; gid[nm] = g;
    await q(`INSERT INTO guild_members (user_id, guild_id, role) VALUES ($1,$2,'owner')`, [o, g]);
    for (const m of members) await q(`INSERT INTO guild_members (user_id, guild_id, donated) SELECT id, $2, 300 FROM users WHERE display_name = $1`, [m, g]);
  }
  const shots = [['dashboard', '#/dashboard', '.kpi'], ['users', '#/users', '#rows tr'], ['user_detail', `#/users/${uid}`, '.tabs'], ['topups', '#/topups', '.tabs'], ['missions', '#/missions', 'table'],
    ['events', '#/events', 'table'], ['leaderboard', '#/leaderboard', 'table'], ['audit', '#/audit', 'table'], ['guilds', '#/guilds', '.card'], ['guild_detail', '#/guilds/1', 'table'], ['referrals', '#/referrals', '.card']];
  for (const [n, h, sel] of shots) { await a.goto(BASE + '/admin/' + h); await a.waitForSelector(sel); await a.waitForTimeout(400); await a.screenshot({ path: `screenshots/admin_${n}.png`, fullPage: n !== 'users' }); log('admin screenshot', n); }
  await a.goto(BASE + `/admin/#/users/${uid}`); await a.waitForSelector('.tabs'); await a.click('.tabs button[data-t="1"]'); await a.waitForTimeout(300); await a.screenshot({ path: 'screenshots/admin_user_ledger.png', fullPage: true });
  await a.click('[data-x="grant"]'); await a.waitForTimeout(300); await a.screenshot({ path: 'screenshots/admin_grant_modal.png' });
  // broadcast an announcement and see it in the game
  await a.goto(BASE + '/admin/#/events'); await a.waitForSelector('#add-an'); await a.click('#add-an');
  await a.fill('[name=title]', 'Server maintenance Sunday'); await a.fill('[name=body]', 'The colony servers update at 10:00 UTC. Your progress is saved in the cloud.');
  await a.click('#modal-card button[type=submit]'); await a.waitForTimeout(600);
  await p.reload(); await p.waitForSelector('#splash.ready'); await p.click('#play', { force: true });
  await p.waitForSelector('.mcc-note', { timeout: 10000 }); await p.waitForTimeout(700); await p.screenshot({ path: 'screenshots/cloud_announcement.png' });
  log('announcement shown in game');
  // live leaderboard in the Community panel
  await p.evaluate(() => document.querySelectorAll('.mcc-note button').forEach(b => b.click()));
  await p.waitForFunction(() => !!window.__mccCloud.board, null, { timeout: 10000 });
  await p.evaluate(() => document.querySelector('[data-nav="community"]')?.click()); await p.waitForTimeout(800);
  const lbText = await p.evaluate(() => document.querySelector('.lb')?.textContent || ''); assert.ok(lbText.includes('SatoshiMars') || lbText.includes('Nova'), 'live leaderboard shows real players');
  await p.screenshot({ path: 'screenshots/cloud_leaderboard.png' }); log('live leaderboard shown in Community panel');
  // real guilds in the game: list from the server, join, member list, donation recorded server-side
  await p.evaluate(() => document.querySelector('[data-a="tab"][data-t="guilds"]')?.click());
  await p.waitForFunction(() => (document.querySelector('.sheet-body')?.textContent || '').includes('Red Planet DAO'), null, { timeout: 10000 });
  let gtxt = await p.evaluate(() => document.querySelector('.sheet-body').textContent); assert.ok(!gtxt.includes('demo guild'), 'no demo guilds');
  const glb = await fetch(BASE + '/api/guilds/leaderboard').then(r => r.json()); const order = glb.rows.map(r => r.name);
  assert.ok(glb.rows[0].power >= glb.rows[1].power && glb.rows[1].power >= glb.rows[2].power, 'server ranks by member power');
  assert.ok(gtxt.indexOf(order[0]) < gtxt.indexOf(order[1]) && gtxt.indexOf(order[1]) < gtxt.indexOf(order[2]), 'guild ranking ordered by member power');
  await p.screenshot({ path: 'screenshots/cloud_guilds_list.png' });
  await p.evaluate(g => document.querySelector(`[data-a="join-guild"][data-g="${g}"]`)?.click(), gid['Olympus Miners']);
  await p.waitForFunction(() => (document.querySelector('.sheet-body')?.textContent || '').includes('Guild chest'), null, { timeout: 10000 });
  const mem = (await q('SELECT guild_id FROM guild_members WHERE user_id = $1', [uid])).rows[0]; assert.equal(mem?.guild_id, gid['Olympus Miners'], 'joined on the server');
  gtxt = await p.evaluate(() => document.querySelector('.sheet-body').textContent); assert.ok(gtxt.includes('Olympus') && gtxt.includes('(you)'), 'member list shows real members');
  const coins0 = await p.evaluate(() => window.__mcc.S.coins);
  await p.evaluate(() => document.querySelector('[data-a="donate"]')?.click()); await p.waitForTimeout(1500);
  const chest = (await q('SELECT chest FROM guilds WHERE id = $1', [gid['Olympus Miners']])).rows[0].chest; assert.equal(chest, 2 * 900 + 100, 'donation recorded on the server');
  assert.equal(await p.evaluate(() => window.__mcc.S.coins), coins0 - 100, 'donation spent coins once');
  await p.screenshot({ path: 'screenshots/cloud_guild_member.png' }); log('guilds: listed, joined, donated (server-backed)');
  await p.evaluate(() => document.querySelector('[data-a="tab"][data-t="referral"]')?.click()); await p.waitForTimeout(1200);
  const rtxt = await p.evaluate(() => document.querySelector('.sheet-body').textContent); assert.ok(rtxt.includes('Rare colonist NFT') && rtxt.includes('counted for tiers'), 'referral tiers from server');
  await p.screenshot({ path: 'screenshots/cloud_referral.png' });
  // small phone (360x640): guild screens online, no horizontal overflow
  for (const [vw, vh] of [[360, 640], [844, 390]]) {
    const mctx = await b.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); const m = await mctx.newPage();
    m.on('pageerror', e => errs.push('mobile pageerror: ' + e.message));
    await m.goto(BASE + '/?debug=1'); await m.waitForSelector('#splash.ready', { timeout: 20000 }); await m.click('#play', { force: true }); await m.waitForTimeout(1200);
    await m.evaluate(() => { document.querySelector('[data-a="tut-skip"]')?.click(); window.__mcc?.guide?.skip?.(); });
    await m.evaluate(() => document.querySelector('[data-nav="community"]')?.click()); await m.waitForTimeout(500);
    await m.evaluate(() => document.querySelector('[data-a="tab"][data-t="guilds"]')?.click());
    await m.waitForFunction(() => (document.querySelector('.sheet-body')?.textContent || '').includes('Red Planet DAO'), null, { timeout: 10000 });
    const ov = await m.evaluate(() => { const b = document.querySelector('.sheet-body'); return b.scrollWidth - b.clientWidth; }); assert.ok(ov <= 2, 'guild sheet has no horizontal overflow at ' + vw);
    await m.waitForTimeout(400); await m.screenshot({ path: `screenshots/mobile/after_${vw}x${vh}_guilds_online.png` });
    await m.evaluate(() => { const b = document.querySelector('.sheet-body'); b.scrollTop = b.scrollHeight; }); await m.waitForTimeout(300);
    await m.screenshot({ path: `screenshots/mobile/after_${vw}x${vh}_guilds_found.png` });
    await mctx.close();
  }
  log('mobile guild screens captured');
  if (errs.length) { console.log(errs.join('\n')); throw new Error('page errors'); }
  console.log('\ncloud e2e passed');
} catch (e) { failed = true; console.error('\nFAILED:', e); }
finally {
  await b.close(); srv.close(); await pool?.end();
  await root.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`).catch(() => {}); await root.end();
  process.exitCode = failed ? 1 : 0;
}
