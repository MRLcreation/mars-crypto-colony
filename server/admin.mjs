// Admin backend (/admin/api/*): cookie session (httpOnly, SameSite=Strict) + CSRF header, bcrypt password check,
// rate-limited login. Every mutating action is written to audit_log.
import express from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { q, tx, pool, audit } from './db.mjs';
import { sha256 } from './auth.mjs';
import { hit } from './ratelimit.mjs';
import { LEVEL_XP, MAX_LEVEL, MISSION_METRICS, pkgFor } from './rules.mjs';
import { verifyEvm, verifyTon } from './chain.mjs';
import { creditTopup, removeFromGuild, grantReferralTiers, qualifiedReferrals, intId } from './api.mjs';

const admin = express.Router();
const COOKIE = 'mcc_admin';
const SESSION_HOURS = 12;
let pwHash = null;
function adminConfigured() {
  if (!process.env.ADMIN_USERNAME || !(process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD_HASH)) return false;
  pwHash ||= process.env.ADMIN_PASSWORD_HASH || bcrypt.hashSync(process.env.ADMIN_PASSWORD, 11);
  return true;
}
const safeEq = (a, b) => { const x = Buffer.from(sha256(String(a))), y = Buffer.from(sha256(String(b))); return crypto.timingSafeEqual(x, y); };
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const cookieOpts = req => ({ httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/admin', maxAge: SESSION_HOURS * 3600_000 });

admin.use(express.json({ limit: '200kb' }));
admin.use((req, res, next) => { res.set('cache-control', 'no-store'); if (!pool) return res.status(503).json({ ok: false, error: 'database not configured' }); next(); });

admin.post('/login', async (req, res) => {
  if (!adminConfigured()) return res.status(503).json({ ok: false, error: 'ADMIN_USERNAME / ADMIN_PASSWORD not configured' });
  if (!hit('admin-login:' + req.ip, 8, 15 * 60_000)) return res.status(429).json({ ok: false, error: 'Too many attempts. Try again in 15 minutes.' });
  const { username, password } = req.body || {};
  const ok = safeEq(username || '', process.env.ADMIN_USERNAME) & (await bcrypt.compare(String(password || ''), pwHash));
  if (!ok) { await audit(null, String(username || '?').slice(0, 40), 'admin.login_failed', null, {}, req.ip); return res.status(401).json({ ok: false, error: 'Wrong username or password' }); }
  const token = crypto.randomBytes(32).toString('base64url'); const csrf = crypto.randomBytes(24).toString('base64url');
  await q(`DELETE FROM admin_sessions WHERE expires_at < now()`);
  await q(`INSERT INTO admin_sessions (token_hash, username, csrf, ip, expires_at) VALUES ($1,$2,$3,$4, now() + ($5 || ' hours')::interval)`, [sha256(token), process.env.ADMIN_USERNAME, csrf, req.ip, String(SESSION_HOURS)]);
  await audit(null, process.env.ADMIN_USERNAME, 'admin.login', null, {}, req.ip);
  res.cookie(COOKIE, token, cookieOpts(req)).json({ ok: true, csrf, username: process.env.ADMIN_USERNAME });
});

async function session(req, res, next) {
  const t = req.cookies?.[COOKIE]; if (!t) return res.status(401).json({ ok: false, error: 'login required' });
  const s = (await q('SELECT * FROM admin_sessions WHERE token_hash = $1 AND expires_at > now()', [sha256(t)])).rows[0];
  if (!s) return res.status(401).json({ ok: false, error: 'session expired' });
  if (req.method !== 'GET' && !(req.get('x-csrf-token') && safeEq(req.get('x-csrf-token'), s.csrf))) return res.status(403).json({ ok: false, error: 'bad CSRF token' });
  req.admin = s.username; req.csrf = s.csrf; req.sessionHash = s.token_hash; next();
}
admin.use(session);
const act = (req, action, target, details) => audit(null, req.admin, action, target, details, req.ip);

admin.get('/me', (req, res) => res.json({ ok: true, username: req.admin, csrf: req.csrf }));
admin.post('/logout', async (req, res) => { await q('DELETE FROM admin_sessions WHERE token_hash = $1', [req.sessionHash]); await act(req, 'admin.logout'); res.clearCookie(COOKIE, { path: '/admin' }).json({ ok: true }); });

// ---------- dashboard ----------
admin.get('/stats', async (_req, res) => {
  const one = async (sql, p) => (await q(sql, p)).rows[0];
  const [tot, today, dau, wau, rev, pend, saves, lv, signups, actv, revDays, plat] = await Promise.all([
    one('SELECT count(*)::int AS n FROM users'),
    one(`SELECT count(*)::int AS n FROM users WHERE created_at >= date_trunc('day', now())`),
    one(`SELECT count(*)::int AS n FROM daily_activity WHERE day = current_date`),
    one(`SELECT count(DISTINCT user_id)::int AS n FROM daily_activity WHERE day > current_date - 7`),
    one(`SELECT COALESCE(sum(amount_usdt),0) AS usdt, COALESCE(sum(coins),0)::bigint AS coins, count(*)::int AS n FROM topups WHERE status='verified'`),
    one(`SELECT count(*) FILTER (WHERE status='pending')::int AS pending, count(*) FILTER (WHERE status='review')::int AS review FROM topups`),
    one('SELECT count(*)::int AS n FROM saves'),
    q('SELECT level, count(*)::int AS n FROM users GROUP BY level ORDER BY level'),
    q(`SELECT to_char(d, 'YYYY-MM-DD') AS day, (SELECT count(*)::int FROM users WHERE created_at::date = d) AS n FROM generate_series(current_date - 13, current_date, '1 day') d`),
    q(`SELECT to_char(d, 'YYYY-MM-DD') AS day, (SELECT count(*)::int FROM daily_activity WHERE day = d) AS n FROM generate_series(current_date - 13, current_date, '1 day') d`),
    q(`SELECT to_char(d, 'YYYY-MM-DD') AS day, (SELECT COALESCE(sum(amount_usdt),0) FROM topups WHERE status='verified' AND verified_at::date = d) AS usdt FROM generate_series(current_date - 13, current_date, '1 day') d`),
    q('SELECT platform, count(*)::int AS n FROM users GROUP BY platform'),
  ]);
  const soc = (await q(`SELECT (SELECT count(*)::int FROM guilds) AS guilds, (SELECT count(*)::int FROM guild_members) AS guild_members,
    (SELECT count(*)::int FROM referrals) AS referrals, (SELECT count(*)::int FROM referrals WHERE rewarded_at IS NOT NULL) AS rewarded,
    (SELECT count(*)::int FROM referral_tier_rewards) AS tier_rewards, (SELECT count(*)::int FROM ledger WHERE currency = 'nft') AS nft_grants`)).rows[0];
  const levels = Array.from({ length: MAX_LEVEL }, (_, i) => ({ level: i + 1, n: lv.rows.find(r => r.level === i + 1)?.n || 0 }));
  res.json({ ok: true, totalUsers: tot.n, newToday: today.n, dau: dau.n, wau: wau.n, savedColonies: saves.n, revenueUsdt: rev.usdt, revenueCoins: rev.coins, verifiedTopups: rev.n,
    pendingTopups: pend.pending, reviewTopups: pend.review, levels, signups: signups.rows, activity: actv.rows, revenue: revDays.rows, platforms: plat.rows, social: soc });
});

// ---------- users ----------
const SORTS = { id: 'u.id', created: 'u.created_at', seen: 'u.last_seen', level: 'u.level', coins: 'u.coins', value: 'u.colony_value', name: 'lower(u.display_name)' };
admin.get('/users', async (req, res) => {
  const page = Math.min(100000, Math.max(1, Math.floor(Number(req.query.page)) || 1)); const size = Math.min(100, Math.max(5, Number(req.query.size) || 25));
  const sort = SORTS[req.query.sort] || 'u.id'; const dir = req.query.dir === 'asc' ? 'ASC' : 'DESC';
  const w = []; const p = [];
  const s = clean(req.query.search, 80);
  if (s) { p.push('%' + s.toLowerCase() + '%', s); w.push(`(lower(u.display_name) LIKE $${p.length - 1} OR lower(COALESCE(u.username,'')) LIKE $${p.length - 1} OR lower(COALESCE(u.wallet_address,'')) LIKE $${p.length - 1} OR u.referral_code ILIKE $${p.length} OR u.id::text = $${p.length} OR u.telegram_id::text = $${p.length})`); }
  const f = req.query.filter;
  if (f === 'banned') w.push('u.banned'); if (f === 'flagged') w.push(`(u.flags ? 'anticheat')`); if (f === 'telegram') w.push('u.telegram_id IS NOT NULL');
  if (f === 'web') w.push('u.telegram_id IS NULL'); if (f === 'wallet') w.push('u.wallet_address IS NOT NULL'); if (f === 'payers') w.push(`EXISTS (SELECT 1 FROM topups t WHERE t.user_id = u.id AND t.status = 'verified')`);
  if (f === 'active') w.push(`u.last_seen > now() - interval '1 day'`);
  const where = w.length ? 'WHERE ' + w.join(' AND ') : '';
  const total = (await q(`SELECT count(*)::int AS n FROM users u ${where}`, p)).rows[0].n;
  p.push(size, (page - 1) * size);
  const { rows } = await q(`SELECT u.id, u.display_name, u.username, u.telegram_id, u.wallet_address, u.platform, u.level, u.xp, u.coins, u.mars, u.colony_value, u.banned, u.lb_hidden, u.flags,
     u.created_at, u.last_seen, u.referral_code, (SELECT COALESCE(sum(amount_usdt),0) FROM topups t WHERE t.user_id = u.id AND t.status = 'verified') AS paid
     FROM users u ${where} ORDER BY ${sort} ${dir} NULLS LAST, u.id DESC LIMIT $${p.length - 1} OFFSET $${p.length}`, p);
  res.json({ ok: true, total, page, size, rows });
});
const uid = req => intId(req.params.id);
admin.get('/users/:id', async (req, res) => {
  const id = uid(req); const u = (await q('SELECT * FROM users WHERE id = $1', [id])).rows[0]; if (!u) return res.status(404).json({ ok: false, error: 'not found' });
  const [save, ledger, topups, refs, referrer, guild, auditRows, days, tierRows] = await Promise.all([
    q('SELECT state, version, force_replace, updated_at, client_saved_at FROM saves WHERE user_id = $1', [id]),
    q('SELECT * FROM ledger WHERE user_id = $1 ORDER BY id DESC LIMIT 100', [id]),
    q('SELECT * FROM topups WHERE user_id = $1 ORDER BY id DESC LIMIT 100', [id]),
    q('SELECT r.*, u.display_name, u.level FROM referrals r JOIN users u ON u.id = r.referee_id WHERE r.referrer_id = $1 ORDER BY r.id DESC LIMIT 100', [id]),
    q('SELECT id, display_name FROM users WHERE id = $1', [u.referred_by || 0]),
    q('SELECT g.id, g.name, g.tag, m.role FROM guild_members m JOIN guilds g ON g.id = m.guild_id WHERE m.user_id = $1', [id]),
    q('SELECT * FROM audit_log WHERE target_user = $1 ORDER BY id DESC LIMIT 50', [id]),
    q('SELECT count(*)::int AS n FROM daily_activity WHERE user_id = $1', [id]),
    q('SELECT * FROM referral_tier_rewards WHERE user_id = $1 ORDER BY tier', [id]),
  ]);
  const qualified = await qualifiedReferrals(pool, id);
  res.json({ ok: true, user: u, save: save.rows[0] || null, ledger: ledger.rows, topups: topups.rows, referrals: refs.rows, referrer: referrer.rows[0] || null,
    guild: guild.rows[0] || null, audit: auditRows.rows, activeDays: days.rows[0].n, tierRewards: tierRows.rows, qualifiedReferrals: qualified });
});
admin.post('/users/:id/grant', async (req, res) => {
  const id = uid(req); const currency = req.body?.currency; const amount = Number(req.body?.amount); const reason = clean(req.body?.reason, 140);
  if (!['coins', 'mars'].includes(currency) || !Number.isFinite(amount) || amount === 0 || Math.abs(amount) > 10_000_000) return res.status(400).json({ ok: false, error: 'invalid amount' });
  if (!reason) return res.status(400).json({ ok: false, error: 'a reason is required' });
  const amt = currency === 'coins' ? Math.round(amount) : Math.round(amount * 100) / 100;
  const u = (await q('SELECT id FROM users WHERE id = $1', [id])).rows[0]; if (!u) return res.status(404).json({ ok: false, error: 'not found' });
  const g = (await q(`INSERT INTO ledger (user_id, currency, amount, reason, source, actor) VALUES ($1,$2,$3,$4,'admin',$5) RETURNING *`, [id, currency, amt, (amt > 0 ? 'Admin grant: ' : 'Admin deduction: ') + reason, req.admin])).rows[0];
  await act(req, amt > 0 ? 'user.grant' : 'user.deduct', id, { currency, amount: amt, reason, ledgerId: g.id });
  res.json({ ok: true, ledger: g });
});
async function forceState(id, mutate) {
  return tx(async db => {
    const s = (await db.query('SELECT state, version FROM saves WHERE user_id = $1 FOR UPDATE', [id])).rows[0];
    if (!s) return null;
    const st = mutate(s.state);
    await db.query('UPDATE saves SET state=$2, version=$3, force_replace=true, updated_at=now() WHERE user_id=$1', [id, st, s.version + 1]);
    return { state: st, version: s.version + 1 };
  });
}
admin.post('/users/:id/reset', async (req, res) => {
  const id = uid(req);
  const r = await forceState(id, () => ({ __reset: true, v: 0, at: Date.now() }));
  if (!r) return res.status(404).json({ ok: false, error: 'this player has no cloud save yet' });
  await q('UPDATE users SET level=1, xp=0, coins=1250, mars=48, colony_value=0 WHERE id=$1', [id]);
  await act(req, 'user.reset_save', id, { reason: clean(req.body?.reason, 140) });
  res.json({ ok: true });
});
admin.post('/users/:id/level', async (req, res) => {
  const id = uid(req); const level = Number(req.body?.level);
  if (!Number.isInteger(level) || level < 1 || level > MAX_LEVEL) return res.status(400).json({ ok: false, error: 'level must be 1-12' });
  let before = 0;
  const r = await forceState(id, st => { before = st.level; return { ...st, level, xp: LEVEL_XP[level - 1], seenLevel: level, revealed: Math.max(1, Math.min(level, st.revealed || level)), levelStartAt: Date.now(), savedAt: Date.now() }; });
  if (!r) return res.status(404).json({ ok: false, error: 'this player has no cloud save yet' });
  await q('UPDATE users SET level=$2, xp=$3 WHERE id=$1', [id, level, LEVEL_XP[level - 1]]);
  await act(req, 'user.set_level', id, { from: before, to: level });
  res.json({ ok: true });
});
admin.post('/users/:id/rename', async (req, res) => {
  const id = uid(req); const name = clean(req.body?.name, 18); if (!name) return res.status(400).json({ ok: false, error: 'name required' });
  await forceState(id, st => ({ ...st, name, savedAt: Date.now() }));
  const old = (await q('UPDATE users u SET display_name=$2 FROM users o WHERE u.id=o.id AND u.id=$1 RETURNING o.display_name', [id, name])).rows[0];
  await act(req, 'user.rename', id, { from: old?.display_name, to: name });
  res.json({ ok: true });
});
admin.post('/users/:id/ban', async (req, res) => {
  const id = uid(req); const reason = clean(req.body?.reason, 140) || 'Violation of game rules';
  await q('UPDATE users SET banned=true, ban_reason=$2 WHERE id=$1', [id, reason]); await act(req, 'user.ban', id, { reason }); res.json({ ok: true });
});
admin.post('/users/:id/unban', async (req, res) => { const id = uid(req); await q('UPDATE users SET banned=false, ban_reason=NULL WHERE id=$1', [id]); await act(req, 'user.unban', id); res.json({ ok: true }); });
admin.post('/users/:id/leaderboard', async (req, res) => {
  const id = uid(req); const hidden = !!req.body?.hidden; await q('UPDATE users SET lb_hidden=$2 WHERE id=$1', [id, hidden]);
  await act(req, hidden ? 'leaderboard.hide' : 'leaderboard.show', id); res.json({ ok: true });
});
admin.post('/users/:id/clear-flags', async (req, res) => { const id = uid(req); await q(`UPDATE users SET flags = flags - 'anticheat' - 'lastViolation' - 'lastViolationAt' WHERE id=$1`, [id]); await act(req, 'user.clear_flags', id); res.json({ ok: true }); });

// ---------- top-ups ----------
admin.get('/topups', async (req, res) => {
  const st = ['pending', 'review', 'verified', 'rejected'].includes(req.query.status) ? req.query.status : null;
  const { rows } = await q(`SELECT t.*, u.display_name FROM topups t JOIN users u ON u.id = t.user_id ${st ? 'WHERE t.status = $1' : ''} ORDER BY t.id DESC LIMIT 200`, st ? [st] : []);
  res.json({ ok: true, rows });
});
admin.post('/topups/:id/verify', async (req, res) => {
  const t = (await q('SELECT * FROM topups WHERE id = $1', [uid(req)])).rows[0]; if (!t) return res.status(404).json({ ok: false, error: 'not found' });
  if (!['pending', 'review'].includes(t.status)) return res.status(400).json({ ok: false, error: 'already ' + t.status });
  const note = clean(req.body?.note, 200); if (!note) return res.status(400).json({ ok: false, error: 'write what you checked (e.g. explorer link) before approving' });
  const grantId = await tx(db => creditTopup(db, t, null, null, req.admin));
  await act(req, 'topup.manual_verify', t.user_id, { topupId: t.id, coins: t.coins, usdt: t.amount_usdt, note, grantId });
  res.json({ ok: true, grantId });
});
admin.post('/topups/:id/reject', async (req, res) => {
  const t = (await q(`UPDATE topups SET status='rejected', error=$2, reviewed_by=$3, updated_at=now() WHERE id=$1 AND status IN ('pending','review') RETURNING *`, [uid(req), clean(req.body?.reason, 200) || 'rejected by admin', req.admin])).rows[0];
  if (!t) return res.status(400).json({ ok: false, error: 'not pending' });
  await act(req, 'topup.reject', t.user_id, { topupId: t.id, reason: t.error }); res.json({ ok: true });
});
admin.post('/topups/:id/recheck', async (req, res) => {
  const t = (await q('SELECT * FROM topups WHERE id = $1', [uid(req)])).rows[0]; if (!t) return res.status(404).json({ ok: false, error: 'not found' });
  let r;
  try { r = t.chain === 'ton' ? await verifyTon({ order: t.order_ref, queryId: null, player: null, usdt: t.amount_usdt }) : await verifyEvm(Number(t.chain.split(':')[1]), t.tx_hash, t.amount_usdt); }
  catch (e) { return res.json({ ok: true, result: { status: 'pending', error: 'RPC error: ' + e.message } }); }
  await act(req, 'topup.recheck', t.user_id, { topupId: t.id, result: r });
  res.json({ ok: true, result: r });
});

// ---------- missions ----------
admin.get('/missions', async (_req, res) => res.json({ ok: true, metrics: MISSION_METRICS, rows: (await q('SELECT * FROM missions ORDER BY sort, id')).rows }));
function missionBody(b) {
  const m = { key: String(b.key), name: clean(b.name, 60), goal: Math.round(Number(b.goal)), coins: Math.round(Number(b.coins) || 0), mars: Math.round(Number(b.mars) || 0), icon: clean(b.icon, 30) || 'i_target', active: b.active !== false, sort: Math.round(Number(b.sort) || 0) };
  if (!MISSION_METRICS.includes(m.key)) throw new Error('metric must be one of ' + MISSION_METRICS.join(', '));
  if (!m.name || !(m.goal > 0) || m.goal > 1_000_000 || Math.abs(m.sort) > 1_000_000 || m.coins < 0 || m.mars < 0 || m.coins > 100000 || m.mars > 10000) throw new Error('invalid mission values');
  return m;
}
async function dupActive(m, id = 0) { return m.active && (await q('SELECT 1 FROM missions WHERE active AND key = $1 AND id <> $2', [m.key, id])).rows.length > 0; }
const DUP = 'another active mission already uses this metric (the game shows one mission per metric) - deactivate it first';
admin.post('/missions', async (req, res) => {
  let m; try { m = missionBody(req.body || {}); } catch (e) { return res.status(400).json({ ok: false, error: e.message }); }
  if (await dupActive(m)) return res.status(400).json({ ok: false, error: DUP });
  const r = (await q('INSERT INTO missions (key,name,goal,coins,mars,icon,active,sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *', Object.values(m))).rows[0];
  await act(req, 'mission.create', null, r); res.json({ ok: true, row: r });
});
admin.put('/missions/:id', async (req, res) => {
  let m; try { m = missionBody(req.body || {}); } catch (e) { return res.status(400).json({ ok: false, error: e.message }); }
  if (await dupActive(m, uid(req))) return res.status(400).json({ ok: false, error: DUP });
  const r = (await q('UPDATE missions SET key=$2,name=$3,goal=$4,coins=$5,mars=$6,icon=$7,active=$8,sort=$9 WHERE id=$1 RETURNING *', [uid(req), ...Object.values(m)])).rows[0];
  if (!r) return res.status(404).json({ ok: false, error: 'not found' }); await act(req, 'mission.update', null, r); res.json({ ok: true, row: r });
});
admin.delete('/missions/:id', async (req, res) => { const r = (await q('DELETE FROM missions WHERE id=$1 RETURNING *', [uid(req)])).rows[0]; await act(req, 'mission.delete', null, r || { id: uid(req) }); res.json({ ok: true }); });

// ---------- events & announcements ----------
admin.get('/events', async (_req, res) => res.json({ ok: true, rows: (await q('SELECT * FROM events ORDER BY id DESC LIMIT 200')).rows }));
function eventBody(b) {
  const e = { kind: b.kind === 'announcement' ? 'announcement' : 'event', title: clean(b.title, 80), body: clean(b.body, 600),
    starts_at: b.starts_at ? new Date(b.starts_at) : new Date(), ends_at: b.ends_at ? new Date(b.ends_at) : null, active: b.active !== false };
  if (!e.title) throw new Error('title required');
  if (isNaN(e.starts_at) || (e.ends_at && isNaN(e.ends_at))) throw new Error('invalid date');
  if (e.ends_at && e.ends_at <= e.starts_at) throw new Error('end must be after start');
  return e;
}
admin.post('/events', async (req, res) => {
  let e; try { e = eventBody(req.body || {}); } catch (x) { return res.status(400).json({ ok: false, error: x.message }); }
  const r = (await q('INSERT INTO events (kind,title,body,starts_at,ends_at,active,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [...Object.values(e), req.admin])).rows[0];
  await act(req, e.kind === 'announcement' ? 'announcement.broadcast' : 'event.create', null, r); res.json({ ok: true, row: r });
});
admin.put('/events/:id', async (req, res) => {
  let e; try { e = eventBody(req.body || {}); } catch (x) { return res.status(400).json({ ok: false, error: x.message }); }
  const r = (await q('UPDATE events SET kind=$2,title=$3,body=$4,starts_at=$5,ends_at=$6,active=$7 WHERE id=$1 RETURNING *', [uid(req), ...Object.values(e)])).rows[0];
  if (!r) return res.status(404).json({ ok: false, error: 'not found' }); await act(req, 'event.update', null, r); res.json({ ok: true, row: r });
});
admin.delete('/events/:id', async (req, res) => { const r = (await q('DELETE FROM events WHERE id=$1 RETURNING *', [uid(req)])).rows[0]; await act(req, 'event.delete', null, r || { id: uid(req) }); res.json({ ok: true }); });

// ---------- leaderboard moderation, guilds, audit ----------
admin.get('/leaderboard', async (_req, res) => {
  const { rows } = await q(`SELECT u.id, u.display_name, u.level, u.xp, u.colony_value, u.lb_hidden, u.banned, u.flags, u.last_seen FROM users u WHERE EXISTS (SELECT 1 FROM saves s WHERE s.user_id = u.id) ORDER BY u.colony_value DESC, u.xp DESC LIMIT 200`);
  res.json({ ok: true, rows });
});
admin.get('/guilds', async (req, res) => {
  const search = clean(req.query.q, 30);
  const { rows } = await q(`SELECT x.*, rank() OVER (ORDER BY x.power DESC, x.members DESC, x.id)::int AS rank FROM (
      SELECT g.*, o.display_name AS owner, count(m.user_id)::int AS members, COALESCE(sum(u.colony_value) FILTER (WHERE NOT u.banned), 0)::bigint AS power,
        COALESCE(sum(m.donated), 0)::bigint AS donated, (SELECT count(*)::int FROM guild_chest_claims c WHERE c.guild_id = g.id) AS chest_claims
      FROM guilds g LEFT JOIN guild_members m ON m.guild_id = g.id LEFT JOIN users u ON u.id = m.user_id LEFT JOIN users o ON o.id = g.owner_id
      ${search ? 'WHERE g.name ILIKE $1 OR g.tag ILIKE $1' : ''} GROUP BY g.id, o.display_name) x ORDER BY rank, x.id LIMIT 500`, search ? ['%' + search + '%'] : []);
  const tot = (await q('SELECT count(*)::int AS guilds, (SELECT count(*)::int FROM guild_members) AS members FROM guilds')).rows[0];
  res.json({ ok: true, rows, totals: tot });
});
admin.get('/guilds/:id', async (req, res) => {
  const g = (await q('SELECT g.*, o.display_name AS owner FROM guilds g LEFT JOIN users o ON o.id = g.owner_id WHERE g.id = $1', [uid(req)])).rows[0];
  if (!g) return res.status(404).json({ ok: false, error: 'not found' });
  const members = (await q(`SELECT u.id, u.display_name AS name, u.level, u.colony_value AS value, u.banned, m.role, m.donated, m.joined_at FROM guild_members m JOIN users u ON u.id = m.user_id
    WHERE m.guild_id = $1 ORDER BY u.colony_value DESC, u.id`, [g.id])).rows;
  res.json({ ok: true, guild: g, members });
});
admin.post('/guilds/:id/kick', async (req, res) => {
  const gid = uid(req); const user = intId(req.body?.userId);
  const m = (await q('SELECT 1 FROM guild_members WHERE user_id = $1 AND guild_id = $2', [user, gid])).rows[0]; if (!m) return res.status(404).json({ ok: false, error: 'not a member' });
  const r = await tx(db => removeFromGuild(db, user)); await act(req, 'guild.kick', user, { guild: gid, ...r }); res.json({ ok: true, ...r });
});
admin.delete('/guilds/:id', async (req, res) => { const r = (await q('DELETE FROM guilds WHERE id=$1 RETURNING id, name, tag', [uid(req)])).rows[0]; await act(req, 'guild.delete', null, r || { id: uid(req) }); res.json({ ok: true }); });

// ---------- referral tier rewards (MARS + NFTs, granted by the server) ----------
admin.get('/referral-rewards', async (_req, res) => {
  const { rows } = await q(`SELECT t.*, u.display_name AS name, u.banned FROM referral_tier_rewards t JOIN users u ON u.id = t.user_id ORDER BY t.created_at DESC LIMIT 300`);
  const top = (await q(`SELECT r.referrer_id AS id, u.display_name AS name, count(*)::int AS invites, count(r.rewarded_at)::int AS rewarded FROM referrals r JOIN users u ON u.id = r.referrer_id
    GROUP BY r.referrer_id, u.display_name ORDER BY rewarded DESC, invites DESC LIMIT 50`)).rows;
  res.json({ ok: true, rows, top });
});
admin.post('/users/:id/referral-tiers', async (req, res) => {
  const id = uid(req); const granted = await tx(db => grantReferralTiers(db, id));
  await act(req, 'referral.recheck', id, { granted }); res.json({ ok: true, granted, qualified: await qualifiedReferrals(pool, id) });
});
admin.get('/audit', async (req, res) => {
  const page = Math.min(100000, Math.max(1, Math.floor(Number(req.query.page)) || 1)); const size = 50; const a = clean(req.query.action, 40);
  const p = a ? ['%' + a + '%'] : []; const where = a ? 'WHERE a.action ILIKE $1' : '';
  const total = (await q(`SELECT count(*)::int AS n FROM audit_log a ${where}`, p)).rows[0].n;
  const { rows } = await q(`SELECT a.*, u.display_name AS target_name FROM audit_log a LEFT JOIN users u ON u.id = a.target_user ${where} ORDER BY a.id DESC LIMIT ${size} OFFSET ${(page - 1) * size}`, p);
  res.json({ ok: true, total, page, size, rows });
});

admin.use((err, _req, res, _next) => {
  const st = Number(err?.status || err?.statusCode) || 500;
  if (st < 500) return res.status(st).json({ ok: false, error: err?.type === 'entity.parse.failed' ? 'invalid JSON' : 'bad request' });
  if (['22003', '22P02', '22007', '22008', '22021', '22P05', '54000'].includes(err?.code)) return res.status(400).json({ ok: false, error: 'invalid value' });
  console.error('admin error', err); res.status(500).json({ ok: false, error: 'server error' });
});
export default admin;
