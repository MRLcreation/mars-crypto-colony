// API robustness audit: node tests/server_fuzz.mjs
// Bad input (invalid JSON, wrong types, huge values, missing fields), auth edge cases, races (concurrent double-credit /
// double-spend) and admin endpoints. Every response must be JSON, never a 5xx, never HTML, and balances must stay correct.
import assert from 'node:assert/strict';
import pg from 'pg';

const ADMIN_URL = process.env.TEST_DATABASE_URL || 'postgres://postgres@127.0.0.1:5433/postgres';
const dbName = 'mcc_fuzz_' + process.pid;
const root = new pg.Client({ connectionString: ADMIN_URL }); await root.connect(); await root.query(`CREATE DATABASE ${dbName}`);
const DB_URL = ADMIN_URL.replace(/\/[^/]*$/, '/' + dbName);
Object.assign(process.env, { JWT_SECRET: 'fuzz-secret', ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'fuzz horse battery', TELEGRAM_BOT_TOKEN: '1:FUZZ', TREASURY_ADDRESS: '0x1111111111111111111111111111111111111111', SAVE_MIN_INTERVAL_MS: '0', REFERRAL_MIN_AGE_MIN: '0' });
const { createApp } = await import('../server/index.mjs');
const app = await createApp({ databaseUrl: DB_URL });
const srv = app.listen(0); const BASE = `http://127.0.0.1:${srv.address().port}`;
let passed = 0; const t = async (name, fn) => { await fn(); passed++; console.log('  ok -', name); };
let ipn = 1; const ip = () => `10.9.${(ipn >> 8) & 255}.${ipn++ & 255}`;
const problems = [];
const raw = async (method, path, { body, rawBody, token, cookie, csrf, ctype } = {}) => {
  const headers = { 'x-forwarded-for': ip() };
  if (body !== undefined || rawBody !== undefined) headers['content-type'] = ctype || 'application/json';
  if (token) headers.authorization = 'Bearer ' + token; if (cookie) headers.cookie = cookie; if (csrf) headers['x-csrf-token'] = csrf;
  const r = await fetch(BASE + path, { method, headers, body: rawBody !== undefined ? rawBody : body !== undefined ? JSON.stringify(body) : undefined, redirect: 'manual' });
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
  if (r.status >= 500 && r.status !== 503) problems.push(`${method} ${path} -> ${r.status} ${text.slice(0, 120)}`);
  if (path.includes('/api') && !j && r.status !== 301 && r.status !== 302) problems.push(`${method} ${path} -> non-JSON ${r.status} ${text.slice(0, 80)}`);
  return { status: r.status, j, text };
};
const fresh = (over = {}) => ({ v: 1, name: 'Fuzz', coins: 1250, mars: 48, xp: 0, level: 1, items: {}, objects: [{ t: 'hq' }], owned: [], inv: [], savedAt: Date.now(), ...over });
const device = async () => (await raw('POST', '/api/auth/device', { body: { name: 'Fuzz' } })).j;
const dbc = new pg.Client({ connectionString: DB_URL }); await dbc.connect();
const WEIRD = [null, true, false, 0, -1, 1e308, -1e308, 2 ** 63, '1e400', 'abc', '', ' ', '<script>', '\u0000', [], [1, 2], {}, { a: 1 }, 'x'.repeat(5000), 123456789012345678901234567890, NaN];

try {
  console.log('server fuzz');
  const A = await device(); const B = await device(); assert.ok(A.token && B.token);
  await t('invalid JSON / wrong content types return JSON 4xx, never 5xx or HTML', async () => {
    for (const p of ['/api/auth/device', '/api/save', '/api/guilds', '/api/topup/evm', '/api/topup/ton', '/api/auth/telegram', '/admin/api/login'])
      for (const rb of ['{', '{"a":', 'null', '[]', '"str"', '123', '\u0000\u0001', '{"__proto__":{"x":1}}']) {
        const r = await raw('POST', p, { rawBody: rb, token: A.token });
        assert.ok(r.status < 500 || r.status === 503, `${p} ${JSON.stringify(rb)} -> ${r.status}`); assert.ok(r.j, `${p} ${JSON.stringify(rb)} non-JSON: ${r.text.slice(0, 60)}`);
      }
    const big = await raw('POST', '/api/save', { rawBody: JSON.stringify({ state: { v: 1, junk: 'x'.repeat(1_100_000) } }), token: A.token });
    assert.equal(big.status, 413); assert.ok(big.j);
    const txt = await raw('POST', '/api/save', { rawBody: 'hello', ctype: 'text/plain', token: A.token }); assert.ok(txt.status < 500 && txt.j);
  });
  await t('auth edge cases: missing, malformed, forged, expired-user tokens', async () => {
    for (const tok of ['', 'x', 'Bearer', 'eyJhbGciOiJub25lIn0.eyJ1aWQiOjF9.', A.token.slice(0, -3) + 'abc', 'a.b.c'])
      assert.equal((await raw('GET', '/api/me', { token: tok })).status, 401);
    const jwt = (await import('jsonwebtoken')).default;
    for (const uid of [999999999, '1e30', -5, 2 ** 70, 'abc', null]) {
      const r = await raw('GET', '/api/me', { token: jwt.sign({ uid }, 'fuzz-secret') }); assert.equal(r.status, 401, `uid ${uid} -> ${r.status}`);
    }
    assert.equal((await raw('POST', '/api/auth/telegram', { body: { initData: 'user=%7B%22id%22%3A1%7D&hash=' + 'a'.repeat(64) } })).status, 401);
    for (const v of WEIRD) assert.ok((await raw('POST', '/api/auth/telegram', { body: { initData: v } })).status < 500);
  });
  await t('every player endpoint survives weird field values', async () => {
    const posts = ['/api/auth/device', '/api/referral', '/api/auth/wallet/nonce', '/api/auth/wallet', '/api/ton-address', '/api/save', '/api/guilds', '/api/guilds/leave', '/api/guilds/donate', '/api/guilds/chest', '/api/topup/evm', '/api/topup/ton', '/api/guilds/1/join'];
    const keys = ['name', 'ref', 'refCode', 'code', 'address', 'signature', 'nonce', 'baseVersion', 'state', 'meta', 'tag', 'emblem', 'description', 'amount', 'chainId', 'txHash', 'usdt', 'order', 'queryId', 'player'];
    for (const p of posts) for (const v of WEIRD) {
      const body = Object.fromEntries(keys.map(k => [k, v]));
      const r = await raw('POST', p, { body, token: B.token }); assert.ok(r.status < 500 || r.status === 503, `${p} ${JSON.stringify(v)?.slice(0, 30)} -> ${r.status}`);
    }
    for (const id of ['abc', '-1', '0', '1e30', '99999999999999999999', '1.5', '%00', 'NaN', '9007199254740993']) {
      assert.ok((await raw('POST', `/api/guilds/${encodeURIComponent(id)}/join`, { body: {}, token: B.token })).status < 500, 'join ' + id);
    }
    for (const qs of ['limit=abc', 'limit=1e30', 'limit=-5', 'q=%25%5F%5C', 'q=' + 'x'.repeat(500), 'limit[]=1'])
      for (const p of ['/api/leaderboard', '/api/guilds', '/api/guilds/leaderboard']) assert.ok((await raw('GET', `${p}?${qs}`, { token: B.token })).status < 500, p + qs);
  });
  await t('save: weird states are rejected or clamped, never stored as NaN/negative', async () => {
    const C = await device();
    const bad = [null, 'x', [], { v: 2 }, { v: 1 }, fresh({ coins: 'lots' }), fresh({ coins: NaN }), fresh({ coins: Infinity }), fresh({ xp: -1e9 }), fresh({ level: 99 }), fresh({ level: 1.5 }), fresh({ level: -3 })];
    let ver = 0;
    for (const s of bad) {
      const r = await raw('POST', '/api/save', { body: { baseVersion: ver, state: s, meta: { colonyValue: 'x' } }, token: C.token });
      assert.ok(r.status < 500, JSON.stringify(s)?.slice(0, 40) + ' -> ' + r.status); if (r.j?.version) ver = r.j.version;
    }
    for (const meta of [null, 'x', 5, [], { colonyValue: 1e308 }, { colonyValue: -5 }]) {
      const r = await raw('POST', '/api/save', { body: { baseVersion: ver, state: fresh(), meta }, token: C.token }); assert.ok(r.status < 500, 'meta ' + JSON.stringify(meta)); if (r.j?.version) ver = r.j.version;
    }
    for (const srvApplied of [[1e300], ['1e30'], [-1], [null], 'x', [2 ** 63], Array(2000).fill(1)]) {
      const r = await raw('POST', '/api/save', { body: { baseVersion: ver, state: fresh({ srvApplied }) }, token: C.token }); assert.ok(r.status < 500, 'srvApplied ' + JSON.stringify(srvApplied).slice(0, 30)); if (r.j?.version) ver = r.j.version;
    }
    for (const bv of ['abc', null, -1, 1e30, {}]) assert.ok((await raw('POST', '/api/save', { body: { baseVersion: bv, state: fresh() }, token: C.token })).status < 500);
    const u = (await dbc.query('SELECT coins, mars, xp, level, colony_value FROM users WHERE id=$1', [C.user.id])).rows[0];
    for (const k of Object.keys(u)) assert.ok(Number.isFinite(Number(u[k])) && Number(u[k]) >= 0, `user.${k}=${u[k]}`);
    assert.ok(u.level >= 1 && u.level <= 12);
  });
  await t('race: concurrent first saves do not 500', async () => {
    const D = await device();
    const rs = await Promise.all(Array.from({ length: 6 }, () => raw('POST', '/api/save', { body: { baseVersion: 0, state: fresh() }, token: D.token })));
    assert.ok(rs.every(r => r.status < 500), rs.map(r => r.status).join(',')); assert.equal(rs.filter(r => r.status === 200).length, 1);
  });
  await t('race: concurrent saves with the same baseVersion only accept one', async () => {
    const D = await device(); const v1 = (await raw('POST', '/api/save', { body: { baseVersion: 0, state: fresh() }, token: D.token })).j.version;
    const rs = await Promise.all(Array.from({ length: 6 }, () => raw('POST', '/api/save', { body: { baseVersion: v1, state: fresh({ coins: 1300 }) }, token: D.token })));
    assert.equal(rs.filter(r => r.status === 200).length, 1, rs.map(r => r.status).join(','));
  });
  await t('race: guild donate cannot overspend coins (double-spend)', async () => {
    const E = await device(); await raw('POST', '/api/save', { body: { baseVersion: 0, state: fresh({ xp: 30, level: 2, coins: 1250 }) }, token: E.token });
    const g = await raw('POST', '/api/guilds', { body: { name: 'Fuzz Raiders', tag: 'FZR' }, token: E.token }); assert.equal(g.status, 200, JSON.stringify(g.j));
    const before = Number((await dbc.query('SELECT coins FROM users WHERE id=$1', [E.user.id])).rows[0].coins);
    await dbc.query('UPDATE users SET coins = 250 WHERE id=$1', [E.user.id]);
    const rs = await Promise.all(Array.from({ length: 12 }, () => raw('POST', '/api/guilds/donate', { body: { amount: 100 }, token: E.token })));
    const ok = rs.filter(r => r.status === 200).length; assert.ok(rs.every(r => r.status < 500));
    assert.equal(ok, 2, `donations accepted with 250 coins: ${ok}`);
    const chest = Number((await dbc.query('SELECT chest FROM guilds WHERE id=$1', [g.j.guild.id])).rows[0].chest); assert.equal(chest, 200);
    assert.ok(before >= 0);
  });
  await t('guild creation requires the coins it costs and one guild per player under races', async () => {
    const F = await device(); await raw('POST', '/api/save', { body: { baseVersion: 0, state: fresh({ xp: 30, level: 2, coins: 100 }) }, token: F.token });
    assert.equal((await raw('POST', '/api/guilds', { body: { name: 'Broke Guild', tag: 'BRK' }, token: F.token })).status, 400);
    const G = await device(); await raw('POST', '/api/save', { body: { baseVersion: 0, state: fresh({ xp: 30, level: 2, coins: 5000 }) }, token: G.token });
    const rs = await Promise.all(['Alpha Base', 'Beta Base', 'Gamma Base', 'Delta Base'].map(n => raw('POST', '/api/guilds', { body: { name: n }, token: G.token })));
    assert.ok(rs.every(r => r.status < 500), rs.map(r => r.status).join(',')); assert.equal(rs.filter(r => r.status === 200).length, 1);
    const n = (await dbc.query('SELECT count(*)::int n FROM guild_members WHERE user_id=$1', [G.user.id])).rows[0].n; assert.equal(n, 1);
    // concurrent joins to different guilds
    const H = await device(); const ids = (await dbc.query('SELECT id FROM guilds')).rows.map(r => r.id);
    const js = await Promise.all(ids.map(id => raw('POST', `/api/guilds/${id}/join`, { body: {}, token: H.token })));
    assert.ok(js.every(r => r.status < 500), js.map(r => r.status).join(',')); assert.equal((await dbc.query('SELECT count(*)::int n FROM guild_members WHERE user_id=$1', [H.user.id])).rows[0].n, 1);
  });
  await t('race: guild chest claimed once under concurrency', async () => {
    const gid = (await dbc.query(`SELECT id FROM guilds WHERE name='Fuzz Raiders'`)).rows[0].id; await dbc.query('UPDATE guilds SET chest = chest_goal WHERE id=$1', [gid]);
    const owner = (await dbc.query('SELECT user_id FROM guild_members WHERE guild_id=$1', [gid])).rows[0].user_id;
    const tok = (await import('jsonwebtoken')).default.sign({ uid: owner }, 'fuzz-secret');
    const rs = await Promise.all(Array.from({ length: 8 }, () => raw('POST', '/api/guilds/chest', { body: {}, token: tok })));
    assert.ok(rs.every(r => r.status < 500)); assert.equal(rs.filter(r => r.status === 200).length, 1);
    assert.equal((await dbc.query(`SELECT count(*)::int n FROM ledger WHERE user_id=$1 AND reason='Guild chest reward'`, [owner])).rows[0].n, 1);
  });
  await t('race: concurrent referral attach + referee level-up rewards once', async () => {
    const R = await device(); const K = await device();
    await Promise.all(Array.from({ length: 5 }, () => raw('POST', '/api/referral', { body: { code: R.user.referralCode }, token: K.token })));
    assert.equal((await dbc.query('SELECT count(*)::int n FROM referrals WHERE referee_id=$1', [K.user.id])).rows[0].n, 1);
    const v = (await raw('POST', '/api/save', { body: { baseVersion: 0, state: fresh() }, token: K.token })).j.version;
    const rs = await Promise.all(Array.from({ length: 5 }, () => raw('POST', '/api/save', { body: { baseVersion: v, state: fresh({ xp: 80, level: 3 }) }, token: K.token })));
    assert.ok(rs.every(r => r.status < 500));
    assert.equal((await dbc.query(`SELECT count(*)::int n FROM ledger WHERE user_id=$1 AND source='referral' AND currency='coins'`, [R.user.id])).rows[0].n, 1);
    // self referral is ignored
    await raw('POST', '/api/referral', { body: { code: K.user.referralCode }, token: K.token });
  });
  await t('top-ups: bad input rejected; nothing is credited without the chain', async () => {
    for (const body of [{}, { chainId: 56 }, { chainId: 56, txHash: '0x12', usdt: 5 }, { chainId: 99999, txHash: '0x' + 'a'.repeat(64), usdt: 5 }, { chainId: 56, txHash: '0x' + 'a'.repeat(64), usdt: 7 }, { chainId: '56', txHash: ['0x'], usdt: '5' }])
      assert.ok((await raw('POST', '/api/topup/evm', { body, token: A.token })).status < 500);
    for (const body of [{}, { order: 'MCC-AAAAA' }, { order: 'MCC-AAAAA', queryId: 'x', usdt: 5, player: 'p' }, { order: 'MCC-AAAAA', queryId: 1, usdt: 5, player: { a: 1 } }])
      assert.ok((await raw('POST', '/api/topup/ton', { body, token: A.token })).status < 500);
    const led = (await dbc.query(`SELECT count(*)::int n FROM ledger WHERE source='topup'`)).rows[0].n; assert.equal(led, 0, 'no topup credit without on-chain verification');
  });
  let cookie, csrf;
  await t('admin: auth required, CSRF enforced, weird ids/bodies never 5xx', async () => {
    assert.equal((await raw('GET', '/admin/api/users')).status, 401);
    for (const v of WEIRD) assert.ok((await raw('POST', '/admin/api/login', { body: { username: v, password: v } })).status < 500);
    const l = await fetch(BASE + '/admin/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip() }, body: JSON.stringify({ username: 'admin', password: 'fuzz horse battery' }) });
    cookie = l.headers.get('set-cookie').split(';')[0]; csrf = (await l.json()).csrf;
    assert.equal((await raw('POST', `/admin/api/users/${A.user.id}/ban`, { body: {}, cookie })).status, 403, 'no CSRF -> 403');
    assert.equal((await raw('POST', `/admin/api/users/${A.user.id}/ban`, { body: {}, cookie, csrf: 'wrong' })).status, 403);
    const ids = ['abc', '0', '-1', '1e30', '99999999999999999999', '9007199254740993', '1.5'];
    const ops = ['grant', 'reset', 'level', 'rename', 'ban', 'unban', 'leaderboard', 'clear-flags', 'referral-tiers'];
    for (const id of ids) {
      assert.ok((await raw('GET', `/admin/api/users/${id}`, { cookie })).status < 500, 'get user ' + id);
      for (const op of ops) assert.ok((await raw('POST', `/admin/api/users/${id}/${op}`, { body: { currency: 'coins', amount: 5, reason: 'x', level: 3, name: 'x' }, cookie, csrf })).status < 500, `${op} ${id}`);
      for (const op of ['verify', 'reject', 'recheck']) assert.ok((await raw('POST', `/admin/api/topups/${id}/${op}`, { body: { note: 'x' }, cookie, csrf })).status < 500, `topup ${op} ${id}`);
      assert.ok((await raw('GET', `/admin/api/guilds/${id}`, { cookie })).status < 500, 'guild ' + id);
      assert.ok((await raw('DELETE', `/admin/api/missions/${id}`, { cookie, csrf })).status < 500, 'mission del ' + id);
      assert.ok((await raw('PUT', `/admin/api/events/${id}`, { body: { title: 'x' }, cookie, csrf })).status < 500, 'event put ' + id);
    }
    for (const v of WEIRD) {
      assert.ok((await raw('POST', `/admin/api/users/${A.user.id}/grant`, { body: { currency: v, amount: v, reason: v }, cookie, csrf })).status < 500, 'grant ' + JSON.stringify(v)?.slice(0, 20));
      assert.ok((await raw('POST', `/admin/api/users/${A.user.id}/level`, { body: { level: v }, cookie, csrf })).status < 500);
      assert.ok((await raw('POST', '/admin/api/missions', { body: { key: 'harvest', name: 'x', goal: v, coins: v, mars: v, sort: v, active: false }, cookie, csrf })).status < 500, 'mission ' + JSON.stringify(v)?.slice(0, 20));
      assert.ok((await raw('POST', '/admin/api/events', { body: { title: 'E', starts_at: v, ends_at: v }, cookie, csrf })).status < 500, 'event ' + JSON.stringify(v)?.slice(0, 20));
    }
    for (const qs of ['page=abc', 'page=1e30', 'size=-1', 'sort=;DROP', 'dir=x', 'search=%27%3B', 'filter[]=x', 'page=99999999999'])
      for (const p of ['/admin/api/users', '/admin/api/audit', '/admin/api/guilds', '/admin/api/topups']) assert.ok((await raw('GET', `${p}?${qs}`, { cookie })).status < 500, p + '?' + qs);
    for (const rb of ['{', 'null', '[]']) assert.ok((await raw('POST', `/admin/api/users/${A.user.id}/grant`, { rawBody: rb, cookie, csrf })).j, 'admin bad json -> JSON');
  });
  await t('admin: concurrent manual verify credits a top-up once', async () => {
    const tp = (await dbc.query(`INSERT INTO topups (user_id, chain, tx_hash, amount_usdt, coins, status) VALUES ($1,'evm:56',$2,10,1100,'review') RETURNING id`, [A.user.id, '0x' + 'b'.repeat(64)])).rows[0].id;
    const rs = await Promise.all(Array.from({ length: 6 }, () => raw('POST', `/admin/api/topups/${tp}/verify`, { body: { note: 'checked bscscan' }, cookie, csrf })));
    assert.ok(rs.every(r => r.status < 500));
    assert.equal((await dbc.query('SELECT count(*)::int n FROM ledger WHERE topup_id=$1', [tp])).rows[0].n, 1);
  });
  await t('no 5xx / non-JSON responses anywhere', () => { assert.deepEqual(problems, []); });
  console.log(`\n${passed} passed`);
} catch (e) { console.error('\nFAILED:', e.message); if (problems.length) console.error('problems:\n ' + [...new Set(problems)].slice(0, 40).join('\n ')); process.exitCode = 1; }
finally {
  srv.close(); await dbc.end().catch(() => {}); const { pool } = await import('../server/db.mjs'); await pool?.end();
  await root.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`).catch(() => {}); await root.end();
}
