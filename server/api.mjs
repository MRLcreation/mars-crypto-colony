// Player-facing JSON API (/api/*). The game simulation stays in the client; the server is the source of truth for
// accounts, cloud saves, referrals, leaderboard and REAL payments (coins from USDT are only granted after on-chain checks).
import express from 'express';
import crypto from 'node:crypto';
import { q, tx, pool } from './db.mjs';
import { signToken, readToken, validateInitData, walletMessage, recoverWallet, newReferralCode } from './auth.mjs';
import { validateSave, colonyValueFor, pkgFor, LIMITS, REFERRAL_LEVEL, REFERRAL_REWARD, REFERRAL_TIERS, REFERRAL_MIN_AGE_MIN, GUILD, PACKAGES, MISSION_METRICS } from './rules.mjs';
import { verifyEvm, verifyTon, EVM_NETS, evmTreasury, tonTreasury } from './chain.mjs';
import { rateLimit, hit } from './ratelimit.mjs';

const api = express.Router();
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);
/** Positive safe integer id or 0 (rejects '1e30', '1.5', 'abc', values beyond bigint range). */
export const intId = v => { const n = typeof v === 'string' && /^\d{1,15}$/.test(v) ? Number(v) : typeof v === 'number' ? v : NaN; return Number.isSafeInteger(n) && n > 0 ? n : 0; };
const publicUser = u => ({ id: u.id, name: u.display_name, referralCode: u.referral_code, telegram: !!u.telegram_id, wallet: u.wallet_address, level: u.level, banned: u.banned });

api.use(rateLimit('api', 240, 60_000));
api.use((req, res, next) => {
  if (pool) return next();
  if (req.path === '/config') return res.json({ ok: false, offline: true }); // static-only deploy: the game quietly stays offline (no console errors)
  res.status(503).json({ ok: false, error: 'database not configured', offline: true });
});

api.get('/health', async (_req, res) => { try { await q('SELECT 1'); res.json({ ok: true, db: true }); } catch { res.status(503).json({ ok: false, db: false }); } });

// ---------- public config: missions, events, announcements, packages ----------
api.get('/config', async (_req, res) => {
  const [m, e] = await Promise.all([
    q('SELECT key, name, goal, coins, mars, icon FROM missions WHERE active ORDER BY sort, id'),
    q(`SELECT id, kind, title, body, starts_at, ends_at FROM events WHERE active AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now()) ORDER BY starts_at DESC LIMIT 20`),
  ]);
  res.set('cache-control', 'no-cache').json({ ok: true, missions: m.rows.filter(r => MISSION_METRICS.includes(r.key)), events: e.rows, packages: PACKAGES,
    payments: { evm: !!evmTreasury(), ton: !!tonTreasury() }, telegramAuth: !!process.env.TELEGRAM_BOT_TOKEN });
});

// ---------- auth ----------
async function findReferrer(code) {
  code = clean(code, 40); if (!code) return null;
  const variants = [code, 'ref_' + code.replace(/^ref_/, '')];
  const { rows } = await q('SELECT id FROM users WHERE referral_code = ANY($1) OR (telegram_id IS NOT NULL AND telegram_id::text = $2) LIMIT 1', [variants, code.replace(/^ref_/, '')]);
  return rows[0]?.id || null;
}
async function attachReferral(user, code) {
  if (!code || user.referred_by) return;
  if (Date.now() - new Date(user.created_at).getTime() > 48 * 3600_000 || user.level >= REFERRAL_LEVEL) return;
  const ref = await findReferrer(code); if (!ref || ref === user.id) return;
  await q('UPDATE users SET referred_by = $1 WHERE id = $2 AND referred_by IS NULL', [ref, user.id]);
  await q('INSERT INTO referrals (referrer_id, referee_id) VALUES ($1,$2) ON CONFLICT (referee_id) DO NOTHING', [ref, user.id]);
  user.referred_by = ref;
}
async function uniqueCode(preferred) {
  const want = clean(preferred, 24);
  if (/^(MRL-[A-Z0-9]{4,8}|ref_\d{1,20})$/.test(want)) { const { rows } = await q('SELECT 1 FROM users WHERE referral_code = $1', [want]); if (!rows.length) return want; }
  for (;;) { const c = newReferralCode(); const { rows } = await q('SELECT 1 FROM users WHERE referral_code = $1', [c]); if (!rows.length) return c; }
}

api.post('/auth/device', rateLimit('auth-device', 20, 3_600_000), async (req, res) => {
  const { name, ref, refCode } = req.body || {};
  const code = await uniqueCode(refCode);
  const { rows } = await q(`INSERT INTO users (display_name, referral_code, platform, device_id) VALUES ($1,$2,'web',$3) RETURNING *`,
    [clean(name, 18) || 'Commander', code, crypto.randomUUID()]);
  const u = rows[0]; await attachReferral(u, ref);
  res.json({ ok: true, token: signToken(u.id), user: publicUser(u) });
});

api.post('/auth/telegram', rateLimit('auth-tg', 60, 600_000), async (req, res) => {
  let d; try { d = validateInitData(req.body?.initData, process.env.TELEGRAM_BOT_TOKEN); }
  catch (e) { const unconfigured = /not configured/.test(e.message); return res.status(unconfigured ? 503 : 401).json({ ok: false, error: e.message, unconfigured }); }
  const tu = d.user; const name = clean(tu.first_name || tu.username || 'Commander', 18);
  const existing = (await q('SELECT * FROM users WHERE telegram_id = $1', [tu.id])).rows[0];
  let u;
  // A Telegram player who started on an anonymous device account (before the bot token was configured) keeps that colony.
  const cur = !existing && readToken(req);
  if (cur) u = (await q(`UPDATE users SET telegram_id=$2, username=$3, photo_url=$4, platform='telegram', last_seen=now() WHERE id=$1 AND telegram_id IS NULL AND NOT banned RETURNING *`,
    [cur, tu.id, clean(tu.username, 40) || null, clean(tu.photo_url, 300) || null])).rows[0];
  if (u) { /* upgraded */ }
  else if (existing) u = (await q('UPDATE users SET username=$2, photo_url=$3, last_seen=now() WHERE id=$1 RETURNING *', [existing.id, clean(tu.username, 40) || null, clean(tu.photo_url, 300) || null])).rows[0];
  else u = (await q(`INSERT INTO users (telegram_id, display_name, username, photo_url, referral_code, platform) VALUES ($1,$2,$3,$4,$5,'telegram') RETURNING *`,
    [tu.id, name, clean(tu.username, 40) || null, clean(tu.photo_url, 300) || null, await uniqueCode('ref_' + tu.id)])).rows[0];
  await attachReferral(u, req.body?.ref || (String(d.start_param || '').startsWith('ref_') ? d.start_param.slice(4) : ''));
  res.json({ ok: true, token: signToken(u.id), user: publicUser(u) });
});

// Everything below requires a player session.
const seen = new Map();
async function auth(req, res, next) {
  const uid = readToken(req); if (!uid) return res.status(401).json({ ok: false, error: 'not signed in' });
  const u = (await q('SELECT * FROM users WHERE id = $1', [uid])).rows[0];
  if (!u) return res.status(401).json({ ok: false, error: 'account not found' });
  if (u.banned) return res.status(403).json({ ok: false, error: 'banned', reason: u.ban_reason || '' });
  req.user = u;
  const day = new Date().toISOString().slice(0, 10);
  if (seen.get(uid) !== day) { seen.set(uid, day); q('INSERT INTO daily_activity (user_id, day) VALUES ($1,$2) ON CONFLICT DO NOTHING', [uid, day]).catch(() => {}); }
  q('UPDATE users SET last_seen = now() WHERE id = $1', [uid]).catch(() => {});
  next();
}

api.get('/me', auth, async (req, res) => {
  const inv = (await q('SELECT count(*)::int AS n, count(rewarded_at)::int AS r FROM referrals WHERE referrer_id = $1', [req.user.id])).rows[0];
  res.json({ ok: true, user: publicUser(req.user), invites: inv.n, invitesRewarded: inv.r });
});
api.post('/referral', auth, async (req, res) => { await attachReferral(req.user, req.body?.code); res.json({ ok: true, referredBy: !!req.user.referred_by }); });

// ---------- wallet linking (EIP-191 personal_sign) ----------
api.post('/auth/wallet/nonce', auth, async (req, res) => {
  const address = String(req.body?.address || '');
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return res.status(400).json({ ok: false, error: 'bad address' });
  const nonce = crypto.randomBytes(12).toString('hex');
  await q('DELETE FROM wallet_nonces WHERE created_at < now() - interval \'15 minutes\'');
  await q('INSERT INTO wallet_nonces (nonce, user_id) VALUES ($1,$2)', [nonce, req.user.id]);
  res.json({ ok: true, nonce, message: walletMessage(address, nonce, req.headers['x-forwarded-host'] || req.headers.host) });
});
api.post('/auth/wallet', auth, rateLimit('wallet', 20, 600_000), async (req, res) => {
  const { address, signature, nonce } = req.body || {};
  if (typeof nonce !== 'string' || !/^[0-9a-f]{24}$/.test(nonce) || typeof address !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(address)) return res.status(400).json({ ok: false, error: 'bad request' });
  const n = (await q('DELETE FROM wallet_nonces WHERE nonce = $1 AND user_id = $2 AND created_at > now() - interval \'15 minutes\' RETURNING nonce', [String(nonce || ''), req.user.id])).rows[0];
  if (!n) return res.status(400).json({ ok: false, error: 'nonce expired' });
  let rec; try { rec = recoverWallet(walletMessage(address, nonce, req.headers['x-forwarded-host'] || req.headers.host), String(signature || '')); } catch { return res.status(400).json({ ok: false, error: 'bad signature' }); }
  if (rec.toLowerCase() !== String(address).toLowerCase()) return res.status(400).json({ ok: false, error: 'signature does not match wallet' });
  const owner = (await q('SELECT id, banned FROM users WHERE lower(wallet_address) = lower($1)', [rec])).rows[0];
  if (owner && owner.id !== req.user.id) {
    if (owner.banned) return res.status(403).json({ ok: false, error: 'banned' });
    return res.json({ ok: true, switched: true, token: signToken(owner.id), wallet: rec }); // wallet = login to the colony it already owns
  }
  await q('UPDATE users SET wallet_address = $1 WHERE id = $2', [rec, req.user.id]);
  res.json({ ok: true, wallet: rec });
});
api.post('/ton-address', auth, async (req, res) => {
  const a = clean(req.body?.address, 80); if (!/^(0:[0-9a-fA-F]{64}|[A-Za-z0-9_-]{48})$/.test(a)) return res.status(400).json({ ok: false, error: 'bad address' });
  await q('UPDATE users SET ton_address = $1 WHERE id = $2', [a, req.user.id]); res.json({ ok: true });
});

// ---------- cloud save ----------
const pendingGrants = async (db, uid) => (await db.query('SELECT id, currency, amount, reason, item FROM ledger WHERE user_id = $1 AND delivered_at IS NULL ORDER BY id', [uid])).rows;
async function invitesOf(db, uid) { return (await db.query('SELECT count(*)::int AS n FROM referrals WHERE referrer_id = $1', [uid])).rows[0].n; }

/**
 * Referral milestone rewards (MARS + NFTs), granted server-side. Idempotent: the (user, tier) primary key means a tier can
 * only ever be inserted once, even with concurrent saves. Anti-cheat: a friend only counts once they were rewarded
 * (reached level 3 under the save rate limits), are not banned, have no anti-cheat flags and their account is at least
 * REFERRAL_MIN_AGE_MIN minutes old. Banned referrers get nothing.
 */
export async function qualifiedReferrals(db, uid) {
  return (await db.query(`SELECT count(*)::int AS n FROM referrals r JOIN users u ON u.id = r.referee_id
    WHERE r.referrer_id = $1 AND r.rewarded_at IS NOT NULL AND NOT u.banned AND COALESCE((u.flags->>'anticheat')::int, 0) = 0
      AND u.created_at <= now() - make_interval(mins => $2)`, [uid, REFERRAL_MIN_AGE_MIN()])).rows[0].n;
}
export async function grantReferralTiers(db, uid) {
  const ref = (await db.query('SELECT banned FROM users WHERE id = $1', [uid])).rows[0]; if (!ref || ref.banned) return [];
  const n = await qualifiedReferrals(db, uid); const out = [];
  for (const tier of REFERRAL_TIERS) {
    if (n < tier.n) continue;
    const ins = (await db.query(`INSERT INTO referral_tier_rewards (user_id, tier, friends, reward) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING tier`,
      [uid, tier.n, n, { mars: tier.mars || 0, nft: tier.nft || null, label: tier.label }])).rows[0];
    if (!ins) continue;
    const ids = []; const why = `Referral milestone: ${tier.n} friends`;
    if (tier.mars) ids.push((await db.query(`INSERT INTO ledger (user_id, currency, amount, reason, source, actor) VALUES ($1,'mars',$2,$3,'referral','system') RETURNING id`, [uid, tier.mars, why])).rows[0].id);
    if (tier.nft) ids.push((await db.query(`INSERT INTO ledger (user_id, currency, amount, reason, source, actor, item) VALUES ($1,'nft',1,$2,'referral','system',$3) RETURNING id`, [uid, why, tier.nft])).rows[0].id);
    await db.query('UPDATE referral_tier_rewards SET ledger_ids = $3 WHERE user_id = $1 AND tier = $2', [uid, tier.n, ids]);
    await db.query('INSERT INTO audit_log (actor, action, target_user, details) VALUES ($1,$2,$3,$4)', ['system', 'referral.tier_reward', uid, { tier: tier.n, friends: n, mars: tier.mars || 0, nft: tier.nft || null, ledger: ids }]);
    out.push(tier.n);
  }
  return out;
}
const catchUpTiers = uid => tx(db => grantReferralTiers(db, uid)).catch(e => console.error('tier grant', e.message));

api.get('/save', auth, async (req, res) => {
  const s = (await q('SELECT state, version, force_replace, updated_at FROM saves WHERE user_id = $1', [req.user.id])).rows[0];
  res.json({ ok: true, user: publicUser(req.user), version: s?.version || 0, state: s?.state || null, force: !!s?.force_replace,
    grants: await pendingGrants(pool, req.user.id), invites: await invitesOf(pool, req.user.id) });
});

// lightweight poll: pending grants / forced replace / invites without sending the whole save
api.get('/sync', auth, async (req, res) => {
  await catchUpTiers(req.user.id); // friends that just became old enough to count
  const s = (await q('SELECT version, force_replace FROM saves WHERE user_id = $1', [req.user.id])).rows[0];
  res.json({ ok: true, version: s?.version || 0, force: !!s?.force_replace, grants: await pendingGrants(pool, req.user.id), invites: await invitesOf(pool, req.user.id) });
});

const lastPush = new Map();
api.post('/save', auth, async (req, res) => {
  const uid = req.user.id; const t = Date.now();
  if (t - (lastPush.get(uid) || 0) < Number(process.env.SAVE_MIN_INTERVAL_MS || 1500)) return res.status(429).json({ ok: false, error: 'saving too often', retryMs: 2000 });
  lastPush.set(uid, t);
  const { baseVersion = 0, state } = req.body || {}; const meta = req.body?.meta && typeof req.body.meta === 'object' ? req.body.meta : {};
  if (JSON.stringify(state || null).length > LIMITS.maxSaveBytes) return res.status(413).json({ ok: false, error: 'save too large' });
  const out = await tx(async db => {
    await db.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [uid]); // serialises saves of one account (also the very first save, which has no saves row to lock)
    const row = (await db.query('SELECT state, version, force_replace, extract(epoch from updated_at) AS ts FROM saves WHERE user_id = $1 FOR UPDATE', [uid])).rows[0];
    if (row && row.force_replace && Number(baseVersion) !== row.version) return { status: 409, body: { ok: false, conflict: 'forced', version: row.version, state: row.state } };
    if (row && Number(baseVersion) !== row.version && !row.force_replace) return { status: 409, body: { ok: false, conflict: 'version', version: row.version, state: row.state } };
    // grants the client says it applied (S.srvApplied) that are still undelivered
    const applied = Array.isArray(state?.srvApplied) ? state.srvApplied.map(intId).filter(Boolean).slice(-500) : [];
    const acked = applied.length ? (await db.query('SELECT id, currency, amount FROM ledger WHERE user_id = $1 AND delivered_at IS NULL AND id = ANY($2)', [uid, applied])).rows : [];
    const extraCoins = acked.filter(g => g.currency === 'coins').reduce((a, g) => a + g.amount, 0);
    const extraMars = acked.filter(g => g.currency === 'mars').reduce((a, g) => a + g.amount, 0);
    const elapsedSec = row ? t / 1000 - Number(row.ts) : (t - new Date(req.user.created_at).getTime()) / 1000;
    const v = validateSave(row?.state, state, { elapsedSec, extraCoins, extraMars });
    if (v.error) return { status: 400, body: { ok: false, error: v.error } };
    const s = v.state; const version = (row?.version || 0) + 1;
    if (row) await db.query('UPDATE saves SET state=$2, version=$3, client_saved_at=$4, force_replace=false, updated_at=now() WHERE user_id=$1', [uid, s, version, Number(s.savedAt) || null]);
    else await db.query('INSERT INTO saves (user_id, state, version, client_saved_at) VALUES ($1,$2,$3,$4)', [uid, s, version, Number(s.savedAt) || null]);
    if (acked.length) await db.query('UPDATE ledger SET delivered_at = now() WHERE id = ANY($1)', [acked.map(g => g.id)]);
    const flags = { ...(req.user.flags || {}) };
    if (v.violations.length) {
      flags.anticheat = (flags.anticheat || 0) + 1; flags.lastViolation = v.violations.join('; ').slice(0, 300); flags.lastViolationAt = new Date().toISOString();
      await db.query('INSERT INTO audit_log (actor, action, target_user, details) VALUES ($1,$2,$3,$4)', ['system', 'anticheat.clamp', uid, { violations: v.violations, version }]);
    }
    await db.query('UPDATE users SET level=$2, xp=$3, coins=$4, mars=$5, colony_value=$6, display_name=$7, flags=$8 WHERE id=$1',
      [uid, s.level, Math.floor(s.xp), Math.floor(s.coins), s.mars, colonyValueFor(s, meta.colonyValue), clean(s.name, 18) || req.user.display_name, flags]);
    // referral reward once the referee reaches level 3
    if (s.level >= REFERRAL_LEVEL) {
      const r = (await db.query('UPDATE referrals SET rewarded_at = now() WHERE referee_id = $1 AND rewarded_at IS NULL RETURNING referrer_id', [uid])).rows[0];
      if (r) {
        const g = (who, cur, amt, why) => amt > 0 && db.query(`INSERT INTO ledger (user_id, currency, amount, reason, source, actor) VALUES ($1,$2,$3,$4,'referral','system')`, [who, cur, amt, why]);
        await g(r.referrer_id, 'coins', REFERRAL_REWARD.referrer.coins, `Referral reward: ${clean(s.name, 18)} reached level ${REFERRAL_LEVEL}`);
        await g(r.referrer_id, 'mars', REFERRAL_REWARD.referrer.mars, 'Referral reward');
        await g(uid, 'coins', REFERRAL_REWARD.referee.coins, 'Welcome bonus: you were invited by a friend');
        await grantReferralTiers(db, r.referrer_id);
      }
    }
    return { status: 200, body: { ok: true, version, corrected: v.violations.length ? s : undefined, violations: v.violations.length ? v.violations : undefined,
      grants: await pendingGrants(db, uid), invites: await invitesOf(db, uid) } };
  });
  res.status(out.status).json(out.body);
});

// ---------- leaderboard ----------
api.get('/leaderboard', async (req, res) => {
  const limit = Math.min(100, Math.max(5, Number(req.query.limit) || 50));
  const { rows } = await q(`SELECT u.id, u.display_name AS name, u.level, u.colony_value AS value, u.photo_url, g.tag AS guild
    FROM users u LEFT JOIN guild_members gm ON gm.user_id = u.id LEFT JOIN guilds g ON g.id = gm.guild_id
    WHERE NOT u.banned AND NOT u.lb_hidden AND EXISTS (SELECT 1 FROM saves s WHERE s.user_id = u.id)
    ORDER BY u.colony_value DESC, u.xp DESC, u.id LIMIT $1`, [limit]);
  const uid = readToken(req); let me = null;
  if (uid) {
    const r = (await q(`SELECT u.colony_value AS value, (SELECT count(*)::int + 1 FROM users o WHERE NOT o.banned AND NOT o.lb_hidden AND EXISTS (SELECT 1 FROM saves s WHERE s.user_id = o.id)
      AND (o.colony_value > u.colony_value OR (o.colony_value = u.colony_value AND (o.xp > u.xp OR (o.xp = u.xp AND o.id < u.id))))) AS rank, u.lb_hidden FROM users u WHERE u.id = $1`, [uid])).rows[0];
    if (r) me = { id: uid, rank: r.lb_hidden ? null : r.rank, value: r.value };
  }
  const total = (await q('SELECT count(*)::int AS n FROM users u WHERE NOT banned AND NOT lb_hidden AND EXISTS (SELECT 1 FROM saves s WHERE s.user_id = u.id)')).rows[0].n;
  res.set('cache-control', 'no-cache').json({ ok: true, total, me, rows: rows.map(r => ({ ...r, me: r.id === uid })) });
});

api.get('/referrals', auth, async (req, res) => {
  await catchUpTiers(req.user.id);
  const [tiers, qualified] = await Promise.all([q('SELECT tier, friends, reward, created_at FROM referral_tier_rewards WHERE user_id = $1 ORDER BY tier', [req.user.id]), qualifiedReferrals(pool, req.user.id)]);
  const { rows } = await q(`SELECT u.display_name AS name, u.level, r.created_at, r.rewarded_at FROM referrals r JOIN users u ON u.id = r.referee_id WHERE r.referrer_id = $1 ORDER BY r.created_at DESC LIMIT 100`, [req.user.id]);
  res.json({ ok: true, code: req.user.referral_code, friends: rows, invites: rows.length, rewarded: rows.filter(r => r.rewarded_at).length, qualified,
    tiers: REFERRAL_TIERS.map(t => ({ n: t.n, label: t.label, mars: t.mars || 0, nft: t.nft || null, claimed: tiers.rows.find(r => r.tier === t.n)?.created_at || null })) });
});

// ---------- guilds (server-backed) ----------
// Guild score/power = sum of members' colony value (non-banned). One guild per player. Chest = members' coin donations;
// when it reaches the goal every member can claim the chest MARS once (ledger grant, one claim per account ever).
const GUILD_LIST = `SELECT g.id, g.name, g.tag, g.emblem, g.description, g.chest, g.chest_goal, g.member_cap, g.created_at,
    count(u.id)::int AS members, COALESCE(sum(u.colony_value), 0)::bigint AS power, COALESCE(max(u.level), 0)::int AS top_level
  FROM guilds g LEFT JOIN guild_members m ON m.guild_id = g.id LEFT JOIN users u ON u.id = m.user_id AND NOT u.banned
  GROUP BY g.id`;
const rankedGuilds = (extra = '', params = [], limit = 50) => q(`SELECT * FROM (SELECT x.*, rank() OVER (ORDER BY x.power DESC, x.members DESC, x.id) ::int AS rank FROM (${GUILD_LIST}) x) r ${extra} ORDER BY rank, id LIMIT ${limit}`, params);
const guildName = s => clean(s, 20).replace(/\s+/g, ' ');
async function myGuildId(uid) { return (await q('SELECT guild_id FROM guild_members WHERE user_id = $1', [uid])).rows[0]?.guild_id || null; }

api.get('/guilds', async (req, res) => {
  const search = clean(req.query.q, 20);
  const { rows } = search ? await rankedGuilds('WHERE r.name ILIKE $1 OR r.tag ILIKE $1', ['%' + search.replace(/[%_\\]/g, '') + '%']) : await rankedGuilds();
  const total = (await q('SELECT count(*)::int AS n FROM guilds')).rows[0].n;
  const uid = readToken(req); const mine = uid ? await myGuildId(uid) : null;
  res.set('cache-control', 'no-cache').json({ ok: true, total, mine, guilds: rows, settings: { createCost: GUILD.createCost, donate: GUILD.donate, cap: GUILD.cap, emblems: GUILD.emblems, chestMars: GUILD.chestMars } });
});
api.get('/guilds/leaderboard', async (req, res) => {
  const limit = Math.min(100, Math.max(5, Number(req.query.limit) || 50));
  const { rows } = await rankedGuilds('', [], limit); const uid = readToken(req); const mine = uid ? await myGuildId(uid) : null;
  const me = mine ? (await rankedGuilds('WHERE r.id = $1', [mine], 1)).rows[0] || null : null;
  res.set('cache-control', 'no-cache').json({ ok: true, rows: rows.map(r => ({ ...r, me: r.id === mine })), me });
});
api.get('/guilds/mine', auth, async (req, res) => {
  const gid = await myGuildId(req.user.id); if (!gid) return res.json({ ok: true, guild: null });
  const g = (await rankedGuilds('WHERE r.id = $1', [gid], 1)).rows[0];
  const role = (await q('SELECT role, donated FROM guild_members WHERE user_id = $1', [req.user.id])).rows[0];
  const members = (await q(`SELECT u.id, u.display_name AS name, u.level, u.colony_value AS value, m.role, m.donated FROM guild_members m JOIN users u ON u.id = m.user_id
    WHERE m.guild_id = $1 AND NOT u.banned ORDER BY u.colony_value DESC, u.id LIMIT 100`, [gid])).rows;
  const claimed = !!(await q('SELECT 1 FROM guild_chest_claims WHERE user_id = $1', [req.user.id])).rows[0];
  res.json({ ok: true, guild: { ...g, role: role?.role, donated: role?.donated || 0 }, members: members.map(m => ({ ...m, me: m.id === req.user.id })), chestClaimed: claimed, chestMars: GUILD.chestMars });
});
api.post('/guilds', auth, rateLimit('guild-create', 5, 3_600_000, req => req.user.id), async (req, res) => {
  const name = guildName(req.body?.name); const tag = clean(req.body?.tag || name.replace(/[^A-Za-z0-9]/g, '').slice(0, 4), 5).toUpperCase();
  const emblem = GUILD.emblems.includes(req.body?.emblem) ? req.body.emblem : 'i_shield';
  if (name.length < 3 || !/^[A-Za-z0-9][A-Za-z0-9 '\-]*$/.test(name)) return res.status(400).json({ ok: false, error: 'Name must be 3-20 letters, numbers or spaces' });
  if (!/^[A-Z0-9]{2,5}$/.test(tag)) return res.status(400).json({ ok: false, error: 'Tag must be 2-5 letters or numbers' });
  if (req.user.level < 2) return res.status(403).json({ ok: false, error: 'Reach level 2 to found a guild' });
  try {
    const g = await tx(async db => {
      const me = (await db.query('SELECT coins FROM users WHERE id = $1 FOR UPDATE', [req.user.id])).rows[0]; // one join/create at a time per player
      if ((await db.query('SELECT 1 FROM guild_members WHERE user_id = $1', [req.user.id])).rows[0]) { const e = new Error('in guild'); e.code = 'INGUILD'; throw e; }
      // anti-cheat: founding costs coins that must exist in the last accepted cloud save
      if (Number(me?.coins) < GUILD.createCost) { const e = new Error('coins'); e.code = 'NOCOINS'; throw e; }
      await db.query('UPDATE users SET coins = coins - $2 WHERE id = $1', [req.user.id, GUILD.createCost]);
      const g = (await db.query('INSERT INTO guilds (name, tag, emblem, owner_id, description, member_cap, chest_goal) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',
        [name, tag, emblem, req.user.id, clean(req.body?.description, 120), GUILD.cap, GUILD.chestGoal])).rows[0];
      await db.query(`INSERT INTO guild_members (user_id, guild_id, role) VALUES ($1,$2,'owner')`, [req.user.id, g.id]); return g;
    });
    res.json({ ok: true, guild: g, cost: GUILD.createCost });
  } catch (e) {
    if (e.code === 'INGUILD') return res.status(409).json({ ok: false, error: 'Leave your current guild first' });
    if (e.code === 'NOCOINS') return res.status(400).json({ ok: false, error: 'Not enough coins (sync your colony first)' });
    if (e.code === '23505') return res.status(409).json({ ok: false, error: 'That guild name is taken' }); throw e;
  }
});
api.post('/guilds/:id/join', auth, rateLimit('guild-join', 20, 3_600_000, req => req.user.id), async (req, res) => {
  const id = intId(req.params.id); if (!id) return res.status(404).json({ ok: false, error: 'No such guild' });
  const r = await tx(async db => {
    await db.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [req.user.id]); // one join/create at a time per player
    const g = (await db.query('SELECT id, member_cap FROM guilds WHERE id = $1 FOR UPDATE', [id])).rows[0]; if (!g) return [404, 'No such guild'];
    const cur = (await db.query('SELECT guild_id FROM guild_members WHERE user_id = $1', [req.user.id])).rows[0];
    if (cur) return cur.guild_id === id ? [200] : [409, 'Leave your current guild first'];
    const n = (await db.query('SELECT count(*)::int AS n FROM guild_members WHERE guild_id = $1', [id])).rows[0].n; if (n >= g.member_cap) return [409, 'This guild is full'];
    await db.query(`INSERT INTO guild_members (user_id, guild_id) VALUES ($1,$2)`, [req.user.id, id]); return [200];
  });
  if (r[0] !== 200) return res.status(r[0]).json({ ok: false, error: r[1] });
  res.json({ ok: true });
});
/** Removes a member; an owner who leaves hands the guild to the strongest remaining member, an empty guild is disbanded. */
export async function removeFromGuild(db, uid) {
  const m = (await db.query('DELETE FROM guild_members WHERE user_id = $1 RETURNING guild_id, role', [uid])).rows[0]; if (!m) return null;
  const left = (await db.query('SELECT m.user_id FROM guild_members m JOIN users u ON u.id = m.user_id WHERE m.guild_id = $1 ORDER BY u.banned, u.colony_value DESC, m.joined_at LIMIT 1', [m.guild_id])).rows[0];
  if (!left) { await db.query('DELETE FROM guilds WHERE id = $1', [m.guild_id]); return { guildId: m.guild_id, disbanded: true }; }
  if (m.role === 'owner') { await db.query(`UPDATE guild_members SET role='owner' WHERE user_id = $1`, [left.user_id]); await db.query('UPDATE guilds SET owner_id = $2 WHERE id = $1', [m.guild_id, left.user_id]); }
  return { guildId: m.guild_id, newOwner: m.role === 'owner' ? left.user_id : null };
}
api.post('/guilds/leave', auth, async (req, res) => { const r = await tx(db => removeFromGuild(db, req.user.id)); res.json({ ok: true, ...(r || {}) }); });
api.post('/guilds/donate', auth, rateLimit('guild-donate', 60, 3_600_000, req => req.user.id), async (req, res) => {
  if (Number(req.body?.amount) !== GUILD.donate) return res.status(400).json({ ok: false, error: 'bad amount' });
  // anti-cheat: a donation must be covered by the coins in the last accepted cloud save
  // (atomic check-and-spend, so parallel requests cannot donate more than the player has)
  const r = await tx(async db => {
    const paid = (await db.query('UPDATE users SET coins = coins - $2 WHERE id = $1 AND coins >= $2 RETURNING coins', [req.user.id, GUILD.donate])).rows[0];
    if (!paid) return 'coins';
    const m = (await db.query('UPDATE guild_members SET donated = donated + $2 WHERE user_id = $1 RETURNING guild_id, donated', [req.user.id, GUILD.donate])).rows[0];
    if (!m) { const e = new Error('rollback'); e.code = 'NOGUILD'; throw e; }
    const g = (await db.query('UPDATE guilds SET chest = LEAST(chest + $2, chest_goal * 4) WHERE id = $1 RETURNING chest, chest_goal', [m.guild_id, GUILD.donate])).rows[0];
    return { ...g, donated: m.donated };
  }).catch(e => { if (e.code === 'NOGUILD') return null; throw e; });
  if (r === 'coins') return res.status(400).json({ ok: false, error: 'Not enough coins (sync your colony first)' });
  if (!r) return res.status(409).json({ ok: false, error: 'Join a guild first' });
  res.json({ ok: true, ...r });
});
api.post('/guilds/chest', auth, async (req, res) => {
  const r = await tx(async db => {
    const g = (await db.query('SELECT g.id, g.chest, g.chest_goal FROM guild_members m JOIN guilds g ON g.id = m.guild_id WHERE m.user_id = $1', [req.user.id])).rows[0];
    if (!g) return [409, 'Join a guild first']; if (g.chest < g.chest_goal) return [409, 'The guild chest is not full yet'];
    const ins = (await db.query('INSERT INTO guild_chest_claims (user_id, guild_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING user_id', [req.user.id, g.id])).rows[0];
    if (!ins) return [409, 'You already opened a guild chest'];
    const l = (await db.query(`INSERT INTO ledger (user_id, currency, amount, reason, source, actor) VALUES ($1,'mars',$2,'Guild chest reward','system','system') RETURNING id`, [req.user.id, GUILD.chestMars])).rows[0];
    await db.query('UPDATE guild_chest_claims SET ledger_id = $2 WHERE user_id = $1', [req.user.id, l.id]); return [200, l.id];
  });
  if (r[0] !== 200) return res.status(r[0]).json({ ok: false, error: r[1] });
  res.json({ ok: true, grantId: r[1], grants: await pendingGrants(pool, req.user.id) });
});

// ---------- REAL USDT top-ups ----------
async function creditTopup(db, topup, from, confirmations, actor = 'chain') {
  // idempotent: only the transition pending/review -> verified credits coins
  const up = (await db.query(`UPDATE topups SET status='verified', from_address=COALESCE($2, from_address), confirmations=$3, verified_at=now(), updated_at=now(), reviewed_by=$4, error=NULL
    WHERE id=$1 AND status IN ('pending','review') RETURNING *`, [topup.id, from || null, confirmations ?? null, actor === 'chain' ? null : actor])).rows[0];
  if (!up) return (await db.query('SELECT l.id FROM ledger l WHERE l.topup_id = $1', [topup.id])).rows[0]?.id || null;
  const g = (await db.query(`INSERT INTO ledger (user_id, currency, amount, reason, source, actor, topup_id) VALUES ($1,'coins',$2,$3,'topup',$4,$5) RETURNING id`,
    [up.user_id, up.coins, `USDT top-up verified (${up.chain}) ${up.amount_usdt} USDT`, actor, up.id])).rows[0];
  return g.id;
}
export { creditTopup };

api.post('/topup/evm', auth, rateLimit('topup', 200, 600_000, req => req.user.id), async (req, res) => {
  const chainId = Number(req.body?.chainId); const txHash = String(req.body?.txHash || '').toLowerCase(); const pkg = pkgFor(req.body?.usdt);
  if (!EVM_NETS[chainId] || !pkg || !/^0x[0-9a-f]{64}$/.test(txHash)) return res.status(400).json({ ok: false, error: 'bad request' });
  if (!evmTreasury()) return res.status(503).json({ ok: false, error: 'payments not configured', unconfigured: true });
  const chain = 'evm:' + chainId;
  let t = (await q(`INSERT INTO topups (user_id, chain, tx_hash, amount_usdt, coins, status) VALUES ($1,$2,$3,$4,$5,'pending') ON CONFLICT (chain, tx_hash) DO NOTHING RETURNING *`,
    [req.user.id, chain, txHash, pkg.usdt, pkg.coins])).rows[0] || (await q('SELECT * FROM topups WHERE chain = $1 AND tx_hash = $2', [chain, txHash])).rows[0];
  if (t.user_id !== req.user.id) return res.status(409).json({ ok: false, error: 'this transaction was already claimed by another account' });
  if (t.status === 'verified') { const gid = (await q('SELECT id FROM ledger WHERE topup_id = $1', [t.id])).rows[0]?.id; return res.json({ ok: true, duplicate: true, coins: t.coins, grantId: gid }); }
  if (t.status === 'rejected') return res.json({ ok: false, error: t.error || 'rejected' });
  if (t.status === 'review') return res.status(202).json({ ok: false, pending: true, review: true, error: t.error || 'waiting for manual review' });
  if (Number(t.amount_usdt) !== pkg.usdt) return res.status(400).json({ ok: false, error: 'package mismatch' });
  let r; try { r = await verifyEvm(chainId, txHash, pkg.usdt); } catch (e) { return res.status(202).json({ ok: false, pending: true, error: 'RPC unavailable, retrying' }); }
  if (r.status === 'pending') { await q('UPDATE topups SET error=$2, confirmations=$3, updated_at=now() WHERE id=$1', [t.id, r.error, r.confirmations ?? null]); return res.status(202).json({ ok: false, pending: true, confirmations: r.confirmations, error: r.error }); }
  if (r.status === 'rejected') { await q(`UPDATE topups SET status='rejected', error=$2, updated_at=now() WHERE id=$1 AND status='pending'`, [t.id, r.error]); return res.json({ ok: false, error: r.error }); }
  // Bind the payment to the account: a linked wallet must be the sender; a different sender goes to manual review.
  const linked = req.user.wallet_address;
  if (linked && linked.toLowerCase() !== r.from.toLowerCase()) {
    await q(`UPDATE topups SET status='review', from_address=$2, error=$3, updated_at=now() WHERE id=$1`, [t.id, r.from, 'sender is not the wallet linked to this account']);
    return res.status(202).json({ ok: false, pending: true, review: true, error: 'sent from a different wallet than the one linked to your account - an admin will review it' });
  }
  const other = (await q('SELECT id FROM users WHERE lower(wallet_address) = lower($1) AND id <> $2', [r.from, req.user.id])).rows[0];
  if (other) {
    await q(`UPDATE topups SET status='review', from_address=$2, error=$3, updated_at=now() WHERE id=$1`, [t.id, r.from, `sender wallet is linked to user #${other.id}`]);
    return res.status(202).json({ ok: false, pending: true, review: true, error: 'this wallet belongs to another colony account - an admin will review it' });
  }
  const grantId = await tx(db => creditTopup(db, t, r.from, r.confirmations));
  res.json({ ok: true, coins: pkg.coins, grantId, from: r.from, confirmations: r.confirmations });
});

api.post('/topup/ton', auth, rateLimit('topup', 200, 600_000, req => req.user.id), async (req, res) => {
  const { order, queryId, player } = req.body || {}; const pkg = pkgFor(req.body?.usdt);
  if (!pkg || !/^MCC-[A-Z0-9]{5}$/.test(order || '') || !/^\d{1,20}$/.test(String(queryId || '')) || typeof player !== 'string' || player.length > 80) return res.status(400).json({ ok: false, error: 'bad request' });
  if (!tonTreasury()) return res.status(503).json({ ok: false, error: 'payments not configured', unconfigured: true });
  // The first account to report an order owns it (orders are random and reported right after sending, before they are public on-chain).
  let t = (await q(`INSERT INTO topups (user_id, chain, order_ref, from_address, amount_usdt, coins, status) VALUES ($1,'ton',$2,$3,$4,$5,'pending') ON CONFLICT (chain, order_ref) DO NOTHING RETURNING *`,
    [req.user.id, order, player, pkg.usdt, pkg.coins])).rows[0] || (await q(`SELECT * FROM topups WHERE chain='ton' AND order_ref=$1`, [order])).rows[0];
  if (t.user_id !== req.user.id) return res.status(409).json({ ok: false, error: 'order claimed by another account' });
  if (t.status === 'verified') { const gid = (await q('SELECT id FROM ledger WHERE topup_id = $1', [t.id])).rows[0]?.id; return res.json({ ok: true, duplicate: true, coins: t.coins, grantId: gid }); }
  if (t.status === 'rejected') return res.json({ ok: false, error: t.error || 'rejected' });
  if (Number(t.amount_usdt) !== pkg.usdt) return res.status(400).json({ ok: false, error: 'package mismatch' });
  let r; try { r = await verifyTon({ order, queryId, player, usdt: pkg.usdt }); } catch { return res.status(202).json({ ok: false, pending: true, error: 'indexer unavailable, retrying' }); }
  if (r.status !== 'verified') {
    await q('UPDATE topups SET error=$2, updated_at=now() WHERE id=$1', [t.id, r.error]);
    // after 30 minutes without a match, hand it to an admin instead of leaving the player in limbo
    if (Date.now() - new Date(t.created_at).getTime() > 30 * 60_000 && t.status === 'pending') await q(`UPDATE topups SET status='review', error='not found on-chain after 30 min' WHERE id=$1 AND status='pending'`, [t.id]);
    return res.status(202).json({ ok: false, pending: true, error: r.error });
  }
  try { await q('UPDATE topups SET tx_hash = $2 WHERE id = $1', [t.id, r.txHash]); }
  catch (e) { if (e.code === '23505') { await q(`UPDATE topups SET status='rejected', error='transaction already credited' WHERE id=$1`, [t.id]); return res.json({ ok: false, error: 'transaction already credited' }); } throw e; }
  const grantId = await tx(db => creditTopup(db, t, r.from, null));
  res.json({ ok: true, coins: pkg.coins, grantId });
});
api.get('/topups', auth, async (req, res) => {
  const { rows } = await q('SELECT id, chain, tx_hash, order_ref, amount_usdt, coins, status, error, created_at, verified_at FROM topups WHERE user_id = $1 ORDER BY id DESC LIMIT 50', [req.user.id]);
  res.json({ ok: true, topups: rows });
});

api.use((err, _req, res, _next) => {
  const st = Number(err?.status || err?.statusCode) || 500; if (st < 500) return res.status(st).json({ ok: false, error: 'bad request' });
  if (['22003', '22P02', '22021', '22P05', '54000'].includes(err?.code)) return res.status(400).json({ ok: false, error: 'bad request' }); // out-of-range / malformed value
  console.error('api error', err); res.status(500).json({ ok: false, error: 'server error' });
});
export default api;
