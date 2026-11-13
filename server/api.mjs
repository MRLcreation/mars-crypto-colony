// Player-facing JSON API (/api/*). The game simulation stays in the client; the server is the source of truth for
// accounts, cloud saves, referrals, leaderboard and REAL payments (coins from USDT are only granted after on-chain checks).
import express from 'express';
import crypto from 'node:crypto';
import { q, tx, pool } from './db.mjs';
import { signToken, readToken, validateInitData, walletMessage, recoverWallet, newReferralCode } from './auth.mjs';
import { validateSave, colonyValueFor, pkgFor, LIMITS, REFERRAL_LEVEL, REFERRAL_REWARD, REFERRAL_TIERS, PACKAGES, MISSION_METRICS } from './rules.mjs';
import { verifyEvm, verifyTon, EVM_NETS, evmTreasury, tonTreasury } from './chain.mjs';
import { rateLimit, hit } from './ratelimit.mjs';

const api = express.Router();
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);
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
const pendingGrants = async (db, uid) => (await db.query('SELECT id, currency, amount, reason FROM ledger WHERE user_id = $1 AND delivered_at IS NULL ORDER BY id', [uid])).rows;
async function invitesOf(db, uid) { return (await db.query('SELECT count(*)::int AS n FROM referrals WHERE referrer_id = $1', [uid])).rows[0].n; }

api.get('/save', auth, async (req, res) => {
  const s = (await q('SELECT state, version, force_replace, updated_at FROM saves WHERE user_id = $1', [req.user.id])).rows[0];
  res.json({ ok: true, user: publicUser(req.user), version: s?.version || 0, state: s?.state || null, force: !!s?.force_replace,
    grants: await pendingGrants(pool, req.user.id), invites: await invitesOf(pool, req.user.id) });
});

// lightweight poll: pending grants / forced replace / invites without sending the whole save
api.get('/sync', auth, async (req, res) => {
  const s = (await q('SELECT version, force_replace FROM saves WHERE user_id = $1', [req.user.id])).rows[0];
  res.json({ ok: true, version: s?.version || 0, force: !!s?.force_replace, grants: await pendingGrants(pool, req.user.id), invites: await invitesOf(pool, req.user.id) });
});

const lastPush = new Map();
api.post('/save', auth, async (req, res) => {
  const uid = req.user.id; const t = Date.now();
  if (t - (lastPush.get(uid) || 0) < Number(process.env.SAVE_MIN_INTERVAL_MS || 1500)) return res.status(429).json({ ok: false, error: 'saving too often', retryMs: 2000 });
  lastPush.set(uid, t);
  const { baseVersion = 0, state, meta = {} } = req.body || {};
  if (JSON.stringify(state || null).length > LIMITS.maxSaveBytes) return res.status(413).json({ ok: false, error: 'save too large' });
  const out = await tx(async db => {
    const row = (await db.query('SELECT state, version, force_replace, extract(epoch from updated_at) AS ts FROM saves WHERE user_id = $1 FOR UPDATE', [uid])).rows[0];
    if (row && row.force_replace && Number(baseVersion) !== row.version) return { status: 409, body: { ok: false, conflict: 'forced', version: row.version, state: row.state } };
    if (row && Number(baseVersion) !== row.version && !row.force_replace) return { status: 409, body: { ok: false, conflict: 'version', version: row.version, state: row.state } };
    // grants the client says it applied (S.srvApplied) that are still undelivered
    const applied = Array.isArray(state?.srvApplied) ? state.srvApplied.map(Number).filter(Number.isFinite).slice(-500) : [];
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
        const n = (await db.query('SELECT count(*)::int AS n FROM referrals WHERE referrer_id = $1 AND rewarded_at IS NOT NULL', [r.referrer_id])).rows[0].n;
        for (const tier of REFERRAL_TIERS) if (n === tier.n) await g(r.referrer_id, 'mars', tier.mars, `Referral milestone: ${tier.n} friends`);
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
  const { rows } = await q(`SELECT u.display_name AS name, u.level, r.created_at, r.rewarded_at FROM referrals r JOIN users u ON u.id = r.referee_id WHERE r.referrer_id = $1 ORDER BY r.created_at DESC LIMIT 100`, [req.user.id]);
  res.json({ ok: true, code: req.user.referral_code, friends: rows, invites: rows.length, rewarded: rows.filter(r => r.rewarded_at).length });
});

// ---------- guilds ----------
api.get('/guilds', async (_req, res) => {
  const { rows } = await q(`SELECT g.id, g.name, g.tag, g.emblem, g.description, g.chest, count(m.user_id)::int AS members, COALESCE(sum(u.colony_value),0)::bigint AS power
    FROM guilds g LEFT JOIN guild_members m ON m.guild_id = g.id LEFT JOIN users u ON u.id = m.user_id GROUP BY g.id ORDER BY power DESC LIMIT 50`);
  res.json({ ok: true, guilds: rows });
});
api.get('/guilds/mine', auth, async (req, res) => {
  const g = (await q('SELECT g.*, m.role FROM guild_members m JOIN guilds g ON g.id = m.guild_id WHERE m.user_id = $1', [req.user.id])).rows[0];
  if (!g) return res.json({ ok: true, guild: null });
  const members = (await q('SELECT u.display_name AS name, u.level, u.colony_value AS value, m.role FROM guild_members m JOIN users u ON u.id = m.user_id WHERE m.guild_id = $1 ORDER BY u.colony_value DESC LIMIT 100', [g.id])).rows;
  res.json({ ok: true, guild: g, members });
});
api.post('/guilds', auth, rateLimit('guild-create', 5, 3_600_000, req => req.user.id), async (req, res) => {
  const name = clean(req.body?.name, 20); const tag = clean(req.body?.tag || name.slice(0, 4), 5).toUpperCase();
  if (name.length < 3) return res.status(400).json({ ok: false, error: 'name too short' });
  try {
    const g = await tx(async db => {
      await db.query('DELETE FROM guild_members WHERE user_id = $1', [req.user.id]);
      const g = (await db.query('INSERT INTO guilds (name, tag, owner_id, description) VALUES ($1,$2,$3,$4) RETURNING *', [name, tag, req.user.id, clean(req.body?.description, 120)])).rows[0];
      await db.query(`INSERT INTO guild_members (user_id, guild_id, role) VALUES ($1,$2,'owner')`, [req.user.id, g.id]); return g;
    });
    res.json({ ok: true, guild: g });
  } catch (e) { if (e.code === '23505') return res.status(409).json({ ok: false, error: 'name taken' }); throw e; }
});
api.post('/guilds/:id/join', auth, async (req, res) => {
  const g = (await q('SELECT id FROM guilds WHERE id = $1', [Number(req.params.id) || 0])).rows[0]; if (!g) return res.status(404).json({ ok: false, error: 'no such guild' });
  await q(`INSERT INTO guild_members (user_id, guild_id) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET guild_id = EXCLUDED.guild_id, role = 'member', joined_at = now(), donated = 0`, [req.user.id, g.id]);
  res.json({ ok: true });
});
api.post('/guilds/leave', auth, async (req, res) => { await q('DELETE FROM guild_members WHERE user_id = $1', [req.user.id]); res.json({ ok: true }); });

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

api.use((err, _req, res, _next) => { console.error('api error', err); res.status(500).json({ ok: false, error: 'server error' }); });
export default api;
