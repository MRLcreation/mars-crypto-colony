// Backend integration tests: node tests/server.mjs
// Needs a Postgres server. TEST_DATABASE_URL (default postgres://postgres@127.0.0.1:5433/postgres) must point at a database
// on a server where the user may CREATE DATABASE; the test creates and drops its own "mcc_test_<pid>" database.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { Wallet, AbiCoder, zeroPadValue, id as keccak, parseUnits } from 'ethers';

const ADMIN_URL = process.env.TEST_DATABASE_URL || 'postgres://postgres@127.0.0.1:5433/postgres';
const dbName = 'mcc_test_' + process.pid;
const root = new pg.Client({ connectionString: ADMIN_URL }); await root.connect(); await root.query(`CREATE DATABASE ${dbName}`);
const DB_URL = ADMIN_URL.replace(/\/[^/]*$/, '/' + dbName);
const BOT = '123456:TEST-BOT-TOKEN';
const TREASURY = '0x1111111111111111111111111111111111111111';
Object.assign(process.env, { JWT_SECRET: 'test-secret', ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'correct horse battery', TELEGRAM_BOT_TOKEN: BOT, TREASURY_ADDRESS: TREASURY, SAVE_MIN_INTERVAL_MS: '0' });

const { createApp } = await import('../server/index.mjs');
const chain = await import('../server/chain.mjs');
const rules = await import('../server/rules.mjs');
const { signInitData } = await import('../server/auth.mjs');
const app = await createApp({ databaseUrl: DB_URL });
const srv = app.listen(0); const BASE = `http://127.0.0.1:${srv.address().port}`;
let passed = 0; const t = async (name, fn) => { await fn(); passed++; console.log('  ok -', name); };

const req = async (method, path, { body, token, cookie, csrf, headers = {} } = {}) => {
  const r = await fetch(BASE + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: 'Bearer ' + token } : {}), ...(cookie ? { cookie } : {}), ...(csrf ? { 'x-csrf-token': csrf } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
  return { status: r.status, j: await r.json().catch(() => null), headers: r.headers };
};
const fresh = (over = {}) => ({ v: 1, name: 'Tester', coins: 1250, mars: 48, xp: 0, level: 1, items: {}, objects: [{ t: 'hq' }], owned: Array(36).fill('0,0'), inv: [], savedAt: Date.now(), ...over });
const device = async (extra = {}) => (await req('POST', '/api/auth/device', { body: { name: 'Tester', ...extra } })).j;
const push = (token, baseVersion, state, colonyValue) => req('POST', '/api/save', { token, body: { baseVersion, state, meta: { colonyValue } } });

try {
  console.log('server tests');
  await t('server rules match client game data', () => {
    const data = readFileSync(new URL('../src/data.ts', import.meta.url), 'utf8'); const cfg = readFileSync(new URL('../src/config.ts', import.meta.url), 'utf8');
    const xp = JSON.parse(data.match(/LEVEL_XP = (\[[^\]]+\])/)[1]); assert.deepEqual(xp, rules.LEVEL_XP);
    const lv = [...data.slice(data.indexOf('export const LEVELS')).matchAll(/reward: (\d+), mars: (\d+)/g)].slice(0, 12);
    assert.deepEqual(lv.map(m => +m[1]), rules.LEVEL_REWARD); assert.deepEqual(lv.map(m => +m[2]), rules.LEVEL_MARS);
    const pk = [...cfg.matchAll(/\{ usdt: (\d+), coins: (\d+)/g)].map(m => ({ usdt: +m[1], coins: +m[2] })); assert.deepEqual(pk, rules.PACKAGES);
    const daily = readFileSync(new URL('../src/state.ts', import.meta.url), 'utf8'); for (const k of rules.MISSION_METRICS) assert.ok(daily.includes(`bump('${k}'`) || readFileSync(new URL('../src/game.ts', import.meta.url), 'utf8').includes(`bump('${k}'`), 'metric tracked: ' + k);
  });
  await t('health + static game + admin redirect', async () => {
    assert.equal((await req('GET', '/api/health')).j.db, true);
    assert.equal((await req('GET', '/admin')).status, 301);
    const html = await fetch(BASE + '/admin/').then(r => r.text()); assert.ok(html.includes('Admin control center'));
  });

  let A, B, verA = 0;
  await t('anonymous device account + cloud save round trip (reload restores)', async () => {
    A = await device(); assert.ok(A.token && A.user.referralCode);
    let r = await req('GET', '/api/save', { token: A.token }); assert.equal(r.j.state, null); assert.equal(r.j.version, 0);
    r = await push(A.token, 0, fresh({ coins: 1300, xp: 10 }), 2000); assert.equal(r.status, 200, JSON.stringify(r.j)); verA = r.j.version; assert.equal(verA, 1);
    r = await req('GET', '/api/save', { token: A.token }); assert.equal(r.j.state.coins, 1300); assert.equal(r.j.version, 1);
    assert.equal((await req('GET', '/api/save')).status, 401);
    assert.equal((await req('GET', '/api/save', { token: A.token + 'x' })).status, 401);
  });
  await t('version conflict returns 409 with the server copy', async () => {
    const r = await push(A.token, 0, fresh({ coins: 1 })); assert.equal(r.status, 409); assert.equal(r.j.conflict, 'version'); assert.equal(r.j.state.coins, 1300);
  });
  await t('anti-cheat clamps impossible jumps and flags the account', async () => {
    const r = await push(A.token, verA, fresh({ coins: 9_999_999, xp: 50_000, level: 12 }), 1e9); assert.equal(r.status, 200); verA = r.j.version;
    assert.ok(r.j.corrected); assert.ok(r.j.corrected.coins < 20000, 'coins clamped: ' + r.j.corrected.coins); assert.ok(r.j.corrected.xp <= 3100); assert.equal(r.j.corrected.level, rules.levelFromXp(r.j.corrected.xp));
    assert.ok(r.j.violations.length >= 2);
    const bad = await push(A.token, verA, { v: 1, coins: 'lots' }); assert.equal(bad.status, 400);
  });
  await t('honest progress passes without correction', async () => {
    const r0 = await req('GET', '/api/save', { token: A.token }); const s = r0.j.state;
    const r = await push(A.token, verA, { ...s, coins: s.coins + 200, xp: s.xp + 20 }); assert.equal(r.status, 200); assert.equal(r.j.corrected, undefined); verA = r.j.version;
  });
  await t('telegram initData HMAC validation', async () => {
    const user = { id: 777001, first_name: 'Uma', username: 'uma_tg' };
    const good = signInitData({ user, auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'AAE1' }, BOT);
    let r = await req('POST', '/api/auth/telegram', { body: { initData: good } }); assert.equal(r.status, 200, JSON.stringify(r.j)); assert.equal(r.j.user.telegram, true);
    const again = await req('POST', '/api/auth/telegram', { body: { initData: good } }); assert.equal(again.j.user.id, r.j.user.id, 'same account on re-login');
    const tampered = good.replace('Uma', 'Eve'); assert.equal((await req('POST', '/api/auth/telegram', { body: { initData: tampered } })).status, 401);
    const wrongBot = signInitData({ user, auth_date: String(Math.floor(Date.now() / 1000)) }, '999:OTHER'); assert.equal((await req('POST', '/api/auth/telegram', { body: { initData: wrongBot } })).status, 401);
    const dev = await device(); const tu2 = { id: 777002, first_name: 'Later' };
    const up = await req('POST', '/api/auth/telegram', { token: dev.token, body: { initData: signInitData({ user: tu2, auth_date: String(Math.floor(Date.now() / 1000)) }, BOT) } });
    assert.equal(up.j.user.id, dev.user.id, 'device account upgraded to Telegram'); assert.equal(up.j.user.telegram, true);
    const old = signInitData({ user, auth_date: String(Math.floor(Date.now() / 1000) - 86400 * 30) }, BOT); assert.equal((await req('POST', '/api/auth/telegram', { body: { initData: old } })).status, 401);
  });
  await t('referral: friend reaching level 3 rewards both players exactly once', async () => {
    B = await device({ ref: A.user.referralCode });
    let r = await push(B.token, 0, fresh({ name: 'Friend' })); assert.equal(r.status, 200); let vB = r.j.version;
    r = await push(B.token, vB, fresh({ name: 'Friend', xp: 75, level: 3, coins: 1250 + 150 + 250 })); assert.equal(r.status, 200); assert.equal(r.j.corrected, undefined, JSON.stringify(r.j.violations)); vB = r.j.version;
    assert.equal(r.j.grants.length, 1); assert.equal(r.j.grants[0].amount, 100);
    r = await push(B.token, vB, fresh({ name: 'Friend', xp: 80, level: 3, coins: 1750 })); vB = r.j.version; // second save: no duplicate reward
    const s = await req('GET', '/api/sync', { token: A.token }); assert.equal(s.j.invites, 1);
    assert.deepEqual(s.j.grants.map(g => [g.currency, g.amount]).sort(), [['coins', 100], ['mars', 5]]);
    // A applies the grants -> acknowledges them in its save -> delivered, and the extra coins are allowed
    const cur = (await req('GET', '/api/save', { token: A.token })).j.state;
    r = await push(A.token, verA, { ...cur, coins: cur.coins + 100 + 4000, mars: cur.mars + 5, srvApplied: s.j.grants.map(g => g.id) }); assert.equal(r.status, 200); assert.equal(r.j.corrected, undefined); verA = r.j.version;
    assert.equal(r.j.grants.length, 0);
    const refs = await req('GET', '/api/referrals', { token: A.token }); assert.equal(refs.j.rewarded, 1);
  });

  // ---------------- admin ----------------
  let cookie = '', csrf = '';
  await t('admin login: wrong password rejected, session cookie httpOnly+SameSite, CSRF enforced', async () => {
    assert.equal((await req('POST', '/admin/api/login', { body: { username: 'admin', password: 'nope' } })).status, 401);
    assert.equal((await req('GET', '/admin/api/stats')).status, 401);
    const r = await req('POST', '/admin/api/login', { body: { username: 'admin', password: 'correct horse battery' } }); assert.equal(r.status, 200);
    const sc = r.headers.get('set-cookie'); assert.match(sc, /HttpOnly/i); assert.match(sc, /SameSite=Strict/i); cookie = sc.split(';')[0]; csrf = r.j.csrf;
    assert.equal((await req('POST', `/admin/api/users/${A.user.id}/ban`, { cookie, body: { reason: 'x' } })).status, 403, 'no CSRF header -> 403');
    assert.equal((await req('POST', `/admin/api/users/${A.user.id}/ban`, { cookie, csrf: 'wrong', body: { reason: 'x' } })).status, 403);
  });
  await t('admin dashboard + user list/search/detail', async () => {
    const s = (await req('GET', '/admin/api/stats', { cookie })).j; assert.ok(s.totalUsers >= 3); assert.equal(s.levels.length, 12); assert.equal(s.signups.length, 14);
    const l = (await req('GET', '/admin/api/users?search=friend&sort=level&dir=desc', { cookie })).j; assert.equal(l.total, 1); assert.equal(l.rows[0].display_name, 'Friend');
    const d = (await req('GET', `/admin/api/users/${A.user.id}`, { cookie })).j; assert.ok(d.save.state); assert.ok(d.ledger.length >= 2); assert.equal(d.referrals.length, 1);
  });
  await t('admin grant reaches the player on the next sync and is audited', async () => {
    const g = await req('POST', `/admin/api/users/${A.user.id}/grant`, { cookie, csrf, body: { currency: 'coins', amount: 5000, reason: 'Thanks for testing' } }); assert.equal(g.status, 200);
    assert.equal((await req('POST', `/admin/api/users/${A.user.id}/grant`, { cookie, csrf, body: { currency: 'coins', amount: 5, reason: '' } })).status, 400, 'reason required');
    const s = await req('GET', '/api/sync', { token: A.token }); assert.equal(s.j.grants.length, 1); assert.equal(s.j.grants[0].amount, 5000); assert.match(s.j.grants[0].reason, /Thanks for testing/);
    const cur = (await req('GET', '/api/save', { token: A.token })).j.state;
    const r = await push(A.token, verA, { ...cur, coins: cur.coins + 5000 + 4900, srvApplied: [...cur.srvApplied, s.j.grants[0].id] }); assert.equal(r.j.corrected, undefined, 'grant raises allowance'); verA = r.j.version;
    const au = (await req('GET', '/admin/api/audit?action=grant', { cookie })).j; assert.ok(au.rows.some(a => a.action === 'user.grant' && a.details.amount === 5000));
  });

  // ---------------- top-ups (mocked RPC) ----------------
  const payer = Wallet.createRandom(); const HASH = '0x' + 'ab'.repeat(32);
  const T = keccak('Transfer(address,address,uint256)'); const usdt56 = chain.EVM_NETS[56].usdt;
  let receipt = null, head = 100;
  chain.deps.provider = () => ({ getTransactionReceipt: async h => (h === HASH ? receipt : null), getBlockNumber: async () => head });
  const log = (from, to, amount) => ({ address: usdt56, topics: [T, zeroPadValue(from, 32), zeroPadValue(to, 32)], data: AbiCoder.defaultAbiCoder().encode(['uint256'], [parseUnits(amount, 18)]) });
  await t('top-up: pending until mined + confirmed, then credited exactly once (idempotent on tx hash)', async () => {
    let r = await req('POST', '/api/topup/evm', { token: A.token, body: { chainId: 56, txHash: HASH, usdt: 25 } }); assert.equal(r.status, 202); assert.ok(r.j.pending);
    receipt = { status: 1, blockNumber: 99, logs: [log(payer.address, TREASURY, '25')] };
    r = await req('POST', '/api/topup/evm', { token: A.token, body: { chainId: 56, txHash: HASH, usdt: 25 } }); assert.equal(r.status, 202, 'only 2 confirmations, needs 3');
    head = 110;
    r = await req('POST', '/api/topup/evm', { token: A.token, body: { chainId: 56, txHash: HASH, usdt: 25 } }); assert.equal(r.status, 200, JSON.stringify(r.j)); assert.equal(r.j.coins, 3000); const gid = r.j.grantId;
    const again = await req('POST', '/api/topup/evm', { token: A.token, body: { chainId: 56, txHash: HASH.toUpperCase().replace('0X', '0x'), usdt: 25 } }); assert.equal(again.j.duplicate, true); assert.equal(again.j.grantId, gid);
    const thief = await req('POST', '/api/topup/evm', { token: B.token, body: { chainId: 56, txHash: HASH, usdt: 25 } }); assert.equal(thief.status, 409);
    const d = (await req('GET', `/admin/api/users/${A.user.id}`, { cookie })).j; assert.equal(d.ledger.filter(l => l.source === 'topup').length, 1); assert.equal(d.topups[0].status, 'verified');
    const st = (await req('GET', '/admin/api/stats', { cookie })).j; assert.equal(st.revenueUsdt, 25);
  });
  await t('top-up: wrong amount / wrong recipient rejected, no coins', async () => {
    const H2 = '0x' + 'cd'.repeat(32); receipt = null;
    chain.deps.provider = () => ({ getTransactionReceipt: async h => (h === H2 ? { status: 1, blockNumber: 1, logs: [log(payer.address, TREASURY, '5')] } : null), getBlockNumber: async () => 100 });
    const r = await req('POST', '/api/topup/evm', { token: B.token, body: { chainId: 56, txHash: H2, usdt: 50 } }); assert.equal(r.j.ok, false); assert.match(r.j.error, /no matching/);
    const r2 = await req('POST', '/api/topup/evm', { token: B.token, body: { chainId: 56, txHash: H2, usdt: 50 } }); assert.equal(r2.j.ok, false, 'stays rejected');
    assert.equal((await req('POST', '/api/topup/evm', { token: B.token, body: { chainId: 56, txHash: H2, usdt: 7 } })).status, 400, 'unknown package');
  });
  await t('wallet link (EIP-191) binds payments; other sender goes to manual review; admin approves once', async () => {
    const w = Wallet.createRandom();
    const n = await req('POST', '/api/auth/wallet/nonce', { token: B.token, body: { address: w.address } });
    const sig = await w.signMessage(n.j.message);
    assert.equal((await req('POST', '/api/auth/wallet', { token: B.token, body: { address: w.address, signature: sig, nonce: n.j.nonce } })).j.wallet, w.address);
    assert.equal((await req('POST', '/api/auth/wallet', { token: B.token, body: { address: w.address, signature: sig, nonce: n.j.nonce } })).status, 400, 'nonce single-use');
    const H3 = '0x' + 'ef'.repeat(32);
    chain.deps.provider = () => ({ getTransactionReceipt: async () => ({ status: 1, blockNumber: 1, logs: [log(payer.address, TREASURY, '10')] }), getBlockNumber: async () => 100 });
    const r = await req('POST', '/api/topup/evm', { token: B.token, body: { chainId: 56, txHash: H3, usdt: 10 } }); assert.equal(r.status, 202); assert.equal(r.j.review, true);
    const list = (await req('GET', '/admin/api/topups?status=review', { cookie })).j.rows; assert.equal(list.length, 1);
    assert.equal((await req('POST', `/admin/api/topups/${list[0].id}/verify`, { cookie, csrf, body: {} })).status, 400, 'note required');
    assert.equal((await req('POST', `/admin/api/topups/${list[0].id}/verify`, { cookie, csrf, body: { note: 'checked bscscan' } })).status, 200);
    assert.equal((await req('POST', `/admin/api/topups/${list[0].id}/verify`, { cookie, csrf, body: { note: 'again' } })).status, 400, 'cannot double-approve');
    const ok = await req('POST', '/api/topup/evm', { token: B.token, body: { chainId: 56, txHash: H3, usdt: 10 } }); assert.equal(ok.j.duplicate, true);
    const s = await req('GET', '/api/sync', { token: B.token }); assert.ok(s.j.grants.some(g => g.amount === 1100));
  });
  await t('TON top-up via mocked toncenter: pending -> verified once', async () => {
    process.env.TON_TREASURY_ADDRESS = '0:' + 'AA'.repeat(32);
    let transfers = [];
    chain.deps.fetch = async () => ({ ok: true, json: async () => ({ jetton_transfers: transfers }) });
    const body = { order: 'MCC-AB12C', queryId: '123456', player: '0:' + 'BB'.repeat(32), usdt: 5 };
    let r = await req('POST', '/api/topup/ton', { token: A.token, body }); assert.equal(r.status, 202);
    assert.equal((await req('POST', '/api/topup/ton', { token: B.token, body })).status, 409, 'order owned by first reporter');
    transfers = [{ transaction_aborted: false, amount: '5000000', query_id: '123456', decoded_forward_payload: { comment: 'MCC-AB12C' }, source: body.player, transaction_hash: 'tonhash1' }];
    r = await req('POST', '/api/topup/ton', { token: A.token, body }); assert.equal(r.status, 200); assert.equal(r.j.coins, 500);
    r = await req('POST', '/api/topup/ton', { token: A.token, body }); assert.equal(r.j.duplicate, true);
  });

  await t('leaderboard ranks colonies, hides banned / hidden players', async () => {
    let lb = (await req('GET', '/api/leaderboard', { token: A.token })).j; assert.ok(lb.rows.length >= 2); assert.ok(lb.me.rank >= 1);
    for (let i = 1; i < lb.rows.length; i++) assert.ok(lb.rows[i - 1].value >= lb.rows[i].value);
    assert.equal((await req('POST', `/admin/api/users/${B.user.id}/leaderboard`, { cookie, csrf, body: { hidden: true } })).status, 200);
    lb = (await req('GET', '/api/leaderboard')).j; assert.ok(!lb.rows.some(r => r.id === B.user.id));
  });
  await t('admin set level / rename / reset are forced onto the client', async () => {
    let r = await req('POST', `/admin/api/users/${A.user.id}/level`, { cookie, csrf, body: { level: 5 } }); assert.equal(r.status, 200);
    let p = await push(A.token, verA, fresh()); assert.equal(p.status, 409); assert.equal(p.j.conflict, 'forced'); assert.equal(p.j.state.level, 5); assert.equal(p.j.state.xp, rules.LEVEL_XP[4]);
    p = await push(A.token, p.j.version, { ...p.j.state, savedAt: Date.now() }); assert.equal(p.status, 200); assert.equal(p.j.corrected, undefined); verA = p.j.version;
    r = await req('POST', `/admin/api/users/${A.user.id}/reset`, { cookie, csrf, body: { reason: 'test' } }); assert.equal(r.status, 200);
    p = await push(A.token, verA, fresh({ coins: 99999 })); assert.equal(p.status, 409); assert.equal(p.j.state.__reset, true);
    p = await push(A.token, p.j.version, fresh({ coins: 400000, xp: 0 })); assert.ok(p.j.corrected && p.j.corrected.coins <= 1250 + 5000 + 10000, 'reset baseline is a new colony'); verA = p.j.version;
  });
  await t('ban blocks the API, unban restores it', async () => {
    await req('POST', `/admin/api/users/${B.user.id}/ban`, { cookie, csrf, body: { reason: 'cheating' } });
    const r = await req('GET', '/api/save', { token: B.token }); assert.equal(r.status, 403); assert.equal(r.j.reason, 'cheating');
    await req('POST', `/admin/api/users/${B.user.id}/unban`, { cookie, csrf }); assert.equal((await req('GET', '/api/save', { token: B.token })).status, 200);
  });
  await t('missions & events config CRUD is served to the game', async () => {
    const dup = await req('POST', '/admin/api/missions', { cookie, csrf, body: { key: 'harvest', name: 'Harvest 50', goal: 50, coins: 300, mars: 6 } }); assert.equal(dup.status, 400);
    const ms = (await req('GET', '/admin/api/missions', { cookie })).j.rows; const h = ms.find(m => m.key === 'harvest');
    assert.equal((await req('PUT', '/admin/api/missions/' + h.id, { cookie, csrf, body: { ...h, name: 'Harvest 25 crops', goal: 25 } })).status, 200);
    const ev = await req('POST', '/admin/api/events', { cookie, csrf, body: { kind: 'announcement', title: 'Double XP weekend', body: 'All weekend long' } }); assert.equal(ev.status, 200);
    const c = (await req('GET', '/api/config')).j; assert.equal(c.missions.find(m => m.key === 'harvest').goal, 25); assert.ok(c.events.some(e => e.title === 'Double XP weekend'));
    assert.equal(c.payments.evm, true);
  });
  await t('guilds', async () => {
    const g = await req('POST', '/api/guilds', { token: A.token, body: { name: 'Red Miners', tag: 'RED' } }); assert.equal(g.status, 200);
    assert.equal((await req('POST', `/api/guilds/${g.j.guild.id}/join`, { token: B.token })).status, 200);
    const mine = (await req('GET', '/api/guilds/mine', { token: B.token })).j; assert.equal(mine.members.length, 2);
    assert.equal((await req('POST', '/api/guilds', { token: B.token, body: { name: 'Red Miners' } })).status, 409);
  });
  await t('every admin action is in the audit log; logout ends the session', async () => {
    const a = (await req('GET', '/admin/api/audit', { cookie })).j.rows.map(r => r.action);
    for (const x of ['admin.login', 'user.grant', 'user.ban', 'user.unban', 'user.reset_save', 'user.set_level', 'topup.manual_verify', 'mission.update', 'announcement.broadcast', 'leaderboard.hide', 'anticheat.clamp', 'admin.login_failed']) assert.ok(a.includes(x), 'audited: ' + x);
    await req('POST', '/admin/api/logout', { cookie, csrf }); assert.equal((await req('GET', '/admin/api/me', { cookie })).status, 401);
  });
  await t('admin login is rate limited', async () => {
    let last; for (let i = 0; i < 10; i++) last = await req('POST', '/admin/api/login', { body: { username: 'admin', password: 'bad' + i } }); assert.equal(last.status, 429);
  });
  console.log(`\n${passed} passed`);
} catch (e) { console.error('\nFAILED:', e); process.exitCode = 1; }
finally {
  srv.close(); const { pool } = await import('../server/db.mjs'); await pool?.end();
  await root.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`).catch(() => {}); await root.end();
}
