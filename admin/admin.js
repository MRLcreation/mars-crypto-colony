// Mars Crypto Colony admin panel (vanilla JS, no build step). Talks to /admin/api with an httpOnly session cookie + CSRF header.
const $ = (s, el = document) => el.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
const usd = n => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const when = d => d ? new Date(d).toLocaleString() : '—';
const ago = d => { if (!d) return '—'; const s = (Date.now() - new Date(d)) / 1000; if (s < 60) return 'just now'; if (s < 3600) return Math.floor(s / 60) + 'm ago'; if (s < 86400) return Math.floor(s / 3600) + 'h ago'; return Math.floor(s / 86400) + 'd ago'; };
const icon = n => `<img class="icon-sm" src="/assets/${esc(n)}.webp" alt="">`;
let CSRF = '';

async function api(path, opts = {}) {
  const r = await fetch('/admin/api' + path, { method: opts.method || 'GET', credentials: 'same-origin',
    headers: { ...(opts.body ? { 'content-type': 'application/json' } : {}), ...(CSRF ? { 'x-csrf-token': CSRF } : {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const j = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status }));
  if (r.status === 401 && path !== '/login') { showLogin(); throw new Error(j.error || 'login required'); }
  if (!r.ok || j.ok === false) throw new Error(j.error || 'HTTP ' + r.status);
  return j;
}
function toast(msg, bad = false) { const t = document.createElement('div'); t.className = 'toast' + (bad ? ' bad' : ''); t.textContent = msg; $('#toasts').appendChild(t); setTimeout(() => t.remove(), 3800); }
const run = async (fn, okMsg) => { try { const r = await fn(); if (okMsg) toast(okMsg); return r; } catch (e) { toast(e.message, true); throw e; } };

// ---------------- auth ----------------
function showLogin() { $('#app').classList.add('hidden'); $('#login').classList.remove('hidden'); CSRF = ''; }
function showApp(user) { $('#login').classList.add('hidden'); $('#app').classList.remove('hidden'); $('#who').textContent = 'Signed in as ' + user; route(); refreshPendingPill(); }
$('#login-form').addEventListener('submit', async e => {
  e.preventDefault(); const f = new FormData(e.target); $('#login-err').textContent = '';
  try { const j = await api('/login', { method: 'POST', body: { username: f.get('username'), password: f.get('password') } }); CSRF = j.csrf; e.target.reset(); showApp(j.username); }
  catch (x) { $('#login-err').textContent = x.message; }
});
$('#logout').addEventListener('click', async () => { await api('/logout', { method: 'POST' }).catch(() => {}); showLogin(); });
(async () => { try { const j = await api('/me'); CSRF = j.csrf; showApp(j.username); } catch { showLogin(); } })();

// ---------------- modal ----------------
function modal(html, onSubmit) {
  $('#modal-card').innerHTML = html; $('#modal').classList.remove('hidden');
  const close = () => $('#modal').classList.add('hidden');
  $('#modal-card').querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', close));
  const form = $('#modal-card form');
  if (form) form.addEventListener('submit', async e => { e.preventDefault(); const btn = form.querySelector('[type=submit]'); btn.disabled = true;
    try { await onSubmit(Object.fromEntries(new FormData(form).entries())); close(); } catch (x) { toast(x.message, true); } finally { btn.disabled = false; } });
  setTimeout(() => form?.querySelector('input,select,textarea')?.focus(), 30);
}
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') $('#modal').classList.add('hidden'); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') $('#modal').classList.add('hidden'); });

// ---------------- router ----------------
const routes = {};
window.addEventListener('hashchange', route);
async function route() {
  if ($('#app').classList.contains('hidden')) return;
  $('#modal').classList.add('hidden');
  const [, name = 'dashboard', arg] = (location.hash || '#/dashboard').split('/');
  document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('on', a.dataset.r === name));
  const main = $('#main'); main.innerHTML = '<div class="loading">Loading…</div>';
  try { await (routes[name] || routes.dashboard)(main, arg); } catch (e) { main.innerHTML = `<div class="card err">${esc(e.message)}</div>`; }
}
async function refreshPendingPill() { try { const s = await api('/stats'); const n = s.pendingTopups + s.reviewTopups; const p = $('#nav-pending'); p.textContent = n; p.classList.toggle('hidden', !n); } catch {} }

// ---------------- charts ----------------
function barChart(points, { key = 'n', color = '#ff7a3d', money = false } = {}) {
  const W = 560, H = 180, pad = 26, max = Math.max(1, ...points.map(p => Number(p[key]) || 0)); const bw = (W - pad * 2) / points.length;
  const bars = points.map((p, i) => { const v = Number(p[key]) || 0; const h = (v / max) * (H - pad * 2); const x = pad + i * bw + 3, y = H - pad - h;
    return `<rect x="${x}" y="${y}" width="${bw - 6}" height="${Math.max(h, 1)}" rx="4" fill="${color}" opacity="${v ? 1 : .25}"><title>${esc(p.day)}: ${money ? usd(v) : fmt(v)}</title></rect>
      ${i % 2 === 0 ? `<text x="${x + (bw - 6) / 2}" y="${H - 8}" text-anchor="middle">${esc(String(p.day).slice(5))}</text>` : ''}${v ? `<text x="${x + (bw - 6) / 2}" y="${y - 4}" text-anchor="middle">${money ? '$' + Math.round(v) : v}</text>` : ''}`; }).join('');
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}">${bars}<line x1="${pad}" x2="${W - pad}" y1="${H - pad}" y2="${H - pad}" stroke="#24304f"/></svg></div>`;
}

// ---------------- dashboard ----------------
routes.dashboard = async main => {
  const s = await api('/stats');
  const maxLv = Math.max(1, ...s.levels.map(l => l.n));
  main.innerHTML = `<div class="head"><h2>Dashboard</h2><span class="sp"></span><span class="muted">Live data · ${new Date().toLocaleTimeString()}</span><button class="btn sm" id="reload">Refresh</button></div>
  <div class="grid g4">
    <div class="card kpi"><img src="/assets/i_colonist.webp" alt=""><small>Total players</small><b>${fmt(s.totalUsers)}</b><div class="sub">${fmt(s.savedColonies)} with cloud saves</div></div>
    <div class="card kpi good"><img src="/assets/i_sparkle.webp" alt=""><small>New today</small><b>${fmt(s.newToday)}</b><div class="sub">sign-ups since midnight (server time)</div></div>
    <div class="card kpi"><img src="/assets/i_globe.webp" alt=""><small>Daily active</small><b>${fmt(s.dau)}</b><div class="sub">${fmt(s.wau)} active in the last 7 days</div></div>
    <div class="card kpi good"><img src="/assets/usdt.webp" alt=""><small>Verified revenue</small><b>${usd(s.revenueUsdt)}</b><div class="sub">${fmt(s.verifiedTopups)} on-chain top-ups · ${fmt(s.revenueCoins)} coins</div></div>
    <div class="card kpi ${s.pendingTopups + s.reviewTopups ? 'warn' : ''}"><img src="/assets/i_timer.webp" alt=""><small>Top-ups waiting</small><b>${fmt(s.pendingTopups + s.reviewTopups)}</b><div class="sub">${s.pendingTopups} confirming · ${s.reviewTopups} need review</div></div>
  </div>
  ${s.social ? `<div class="grid g4" style="margin-top:14px">
    <div class="card kpi"><img src="/assets/i_shield.webp" alt=""><small>Guilds</small><b>${fmt(s.social.guilds)}</b><div class="sub">${fmt(s.social.guild_members)} players in a guild</div></div>
    <div class="card kpi"><img src="/assets/i_friends.webp" alt=""><small>Referrals</small><b>${fmt(s.social.referrals)}</b><div class="sub">${fmt(s.social.rewarded)} reached level 3</div></div>
    <div class="card kpi good"><img src="/assets/i_gift.webp" alt=""><small>Referral tier rewards</small><b>${fmt(s.social.tier_rewards)}</b><div class="sub">${fmt(s.social.nft_grants)} NFTs granted by the server</div></div>
  </div>` : ''}
  <div class="grid g2" style="margin-top:14px">
    <div class="card"><h3>${icon('i_trophy')} Level distribution</h3><div class="bars">${s.levels.map(l => `<div class="bar"><span>Level ${l.level}</span><i style="width:${(l.n / maxLv) * 100}%"></i><b>${fmt(l.n)}</b></div>`).join('')}</div></div>
    <div class="card"><h3>${icon('i_sparkle')} New players · 14 days</h3>${barChart(s.signups, { color: '#3dd6ff' })}<h3 style="margin-top:14px">${icon('i_globe')} Daily active players · 14 days</h3>${barChart(s.activity, { color: '#a78bfa' })}</div>
    <div class="card"><h3>${icon('usdt')} Verified USDT revenue · 14 days</h3>${barChart(s.revenue, { key: 'usdt', color: '#34d399', money: true })}</div>
    <div class="card"><h3>${icon('i_phone')} Platforms</h3><div class="bars">${s.platforms.map(p => `<div class="bar"><span>${esc(p.platform)}</span><i style="width:${(p.n / Math.max(1, s.totalUsers)) * 100}%"></i><b>${fmt(p.n)}</b></div>`).join('') || '<div class="empty">No players yet</div>'}</div></div>
  </div>`;
  $('#reload').onclick = route; refreshPendingPill();
};

// ---------------- users ----------------
const U = { search: '', filter: '', sort: 'id', dir: 'desc', page: 1 };
const statusTags = u => [u.banned ? '<span class="tag red">banned</span>' : '', u.flags?.anticheat ? `<span class="tag yellow" title="${esc(u.flags.lastViolation || '')}">flagged ×${u.flags.anticheat}</span>` : '', u.lb_hidden ? '<span class="tag">hidden from LB</span>' : ''].join(' ');
routes.users = async (main, id) => {
  if (id) return userDetail(main, Number(id));
  main.innerHTML = `<div class="head"><h2>Players</h2><span class="sp"></span></div>
  <div class="card"><div class="toolbar"><input id="q" placeholder="Search name, @username, wallet, referral code, id, Telegram id" value="${esc(U.search)}">
    <select id="f">${[['', 'All players'], ['active', 'Active 24h'], ['telegram', 'Telegram'], ['web', 'Web'], ['wallet', 'Wallet linked'], ['payers', 'Paying'], ['flagged', 'Anti-cheat flagged'], ['banned', 'Banned']].map(([v, l]) => `<option value="${v}" ${U.filter === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <span class="sp" style="flex:1"></span><span id="count" class="muted"></span></div>
    <div class="tablewrap"><table><thead><tr>${[['id', 'ID'], ['name', 'Player'], [null, 'Platform'], ['level', 'Level'], ['coins', 'Coins'], [null, 'MARS'], ['value', 'Colony value'], [null, 'Paid'], ['created', 'Joined'], ['seen', 'Last seen'], [null, 'Status']]
      .map(([k, l]) => `<th ${k ? `data-s="${k}"` : ''} class="${['coins', 'value', 'level'].includes(k) || l === 'MARS' || l === 'Paid' ? 'num' : ''}">${l}${U.sort === k ? (U.dir === 'asc' ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr></thead><tbody id="rows"></tbody></table></div>
    <div class="pager"><button class="btn sm" id="prev">Previous</button><span id="pg"></span><button class="btn sm" id="next">Next</button></div></div>`;
  let timer; $('#q').oninput = e => { clearTimeout(timer); timer = setTimeout(() => { U.search = e.target.value; U.page = 1; load(); }, 250); };
  $('#f').onchange = e => { U.filter = e.target.value; U.page = 1; load(); };
  main.querySelectorAll('th[data-s]').forEach(th => th.onclick = () => { const k = th.dataset.s; U.dir = U.sort === k && U.dir === 'desc' ? 'asc' : 'desc'; U.sort = k; routes.users(main); });
  $('#prev').onclick = () => { if (U.page > 1) { U.page--; load(); } }; $('#next').onclick = () => { U.page++; load(); };
  async function load() {
    const j = await api(`/users?${new URLSearchParams({ search: U.search, filter: U.filter, sort: U.sort, dir: U.dir, page: U.page, size: 25 })}`);
    const pages = Math.max(1, Math.ceil(j.total / j.size)); if (U.page > pages) { U.page = pages; }
    $('#count').textContent = fmt(j.total) + ' players'; $('#pg').textContent = `Page ${j.page} of ${pages}`; $('#prev').disabled = j.page <= 1; $('#next').disabled = j.page >= pages;
    $('#rows').innerHTML = j.rows.map(u => `<tr><td>#${u.id}</td><td><a href="#/users/${u.id}"><b>${esc(u.display_name)}</b></a>${u.username ? ` <span class="muted">@${esc(u.username)}</span>` : ''}${u.wallet_address ? `<div class="muted" style="font-size:11px">${esc(u.wallet_address.slice(0, 8))}…${esc(u.wallet_address.slice(-6))}</div>` : ''}</td>
      <td><span class="tag ${u.platform === 'telegram' ? 'cyan' : ''}">${esc(u.platform)}</span></td><td class="num">${u.level}</td><td class="num">${fmt(u.coins)}</td><td class="num">${fmt(u.mars)}</td><td class="num">${fmt(u.colony_value)}</td>
      <td class="num">${Number(u.paid) ? usd(u.paid) : '—'}</td><td title="${esc(when(u.created_at))}">${ago(u.created_at)}</td><td title="${esc(when(u.last_seen))}">${ago(u.last_seen)}</td><td>${statusTags(u)}</td></tr>`).join('') || '<tr><td colspan="11" class="empty">No players match</td></tr>';
  }
  await load();
};

async function userDetail(main, id) {
  const d = await api('/users/' + id); const u = d.user; const st = d.save?.state;
  const summary = st && !st.__reset ? { name: st.name, level: st.level, xp: st.xp, coins: st.coins, mars: st.mars, buildings: (st.objects || []).length, land: (st.owned || []).length, nfts: (st.inv || []).length, items: st.items, stats: st.stats, guild: st.guildName || st.guild, tutorial: st.tutorial, savedAt: st.savedAt && new Date(st.savedAt).toISOString() } : null;
  main.innerHTML = `<div class="head"><a href="#/users" class="btn ghost sm">Back</a><h2>${esc(u.display_name)}</h2>${statusTags(u)}<span class="sp"></span><button class="btn sm" id="reload">Refresh</button></div>
  <div class="grid g2">
    <div class="card"><div class="player">${u.photo_url ? `<img class="av" src="${esc(u.photo_url)}" referrerpolicy="no-referrer" alt="">` : '<img class="av" src="/assets/hf_hero.webp" alt="">'}<div><b style="font-size:18px">${esc(u.display_name)}</b><div class="muted">#${u.id} · ${esc(u.platform)}${u.username ? ' · @' + esc(u.username) : ''}</div></div></div>
      <div class="kv" style="margin-top:14px">
        <span>Level / XP</span><b>${u.level} · ${fmt(u.xp)} XP</b><span>Coins</span><b>${fmt(u.coins)}</b><span>MARS</span><b>${fmt(u.mars)}</b><span>Colony value</span><b>${fmt(u.colony_value)}</b>
        <span>Telegram id</span><b>${u.telegram_id || '—'}</b><span>Wallet (verified)</span><b>${esc(u.wallet_address || '—')}</b><span>TON address</span><b>${esc(u.ton_address || '—')}</b>
        <span>Referral code</span><b>${esc(u.referral_code)}</b><span>Invited by</span><b>${d.referrer ? `<a href="#/users/${d.referrer.id}">${esc(d.referrer.display_name)} (#${d.referrer.id})</a>` : '—'}</b>
        <span>Referral tiers</span><b>${d.qualifiedReferrals ?? 0} qualified friend(s) · ${(d.tierRewards || []).length ? d.tierRewards.map(t => `<span class="tag violet">${t.tier} friends: ${esc(t.reward?.label || '')}</span>`).join(' ') : 'no tier rewards yet'}</b>
        <span>Guild</span><b>${d.guild ? esc(d.guild.name) + ' [' + esc(d.guild.tag) + '] · ' + esc(d.guild.role) : '—'}</b>
        <span>Joined</span><b>${when(u.created_at)}</b><span>Last seen</span><b>${when(u.last_seen)} (${ago(u.last_seen)})</b><span>Active days</span><b>${d.activeDays}</b>
        <span>Cloud save</span><b>${d.save ? `v${d.save.version} · ${when(d.save.updated_at)}${d.save.force_replace ? ' · <span class="tag yellow">admin change waiting for the game</span>' : ''}` : 'none yet'}</b>
        ${u.banned ? `<span>Ban reason</span><b>${esc(u.ban_reason || '')}</b>` : ''}${u.flags?.anticheat ? `<span>Anti-cheat</span><b>${u.flags.anticheat} correction(s) · last: ${esc(u.flags.lastViolation || '')}</b>` : ''}
      </div></div>
    <div class="card"><h3>Actions</h3><div class="actions">
      <button class="btn green" data-x="grant">Grant coins / MARS</button><button class="btn" data-x="deduct">Deduct coins / MARS</button>
      <button class="btn" data-x="level">Set level</button><button class="btn" data-x="rename">Rename</button><button class="btn" data-x="tiers">Re-check referral tiers</button>
      <button class="btn" data-x="lb">${u.lb_hidden ? 'Show on leaderboard' : 'Hide from leaderboard'}</button>
      ${u.flags?.anticheat ? '<button class="btn" data-x="clear">Clear anti-cheat flags</button>' : ''}
      <button class="btn red" data-x="reset">Reset save</button>${u.banned ? '<button class="btn green" data-x="unban">Unban</button>' : '<button class="btn red" data-x="ban">Ban</button>'}
    </div><p class="muted" style="font-size:12px;margin:12px 0 0">Grants arrive in the player's game on its next sync (within ~30 s while they play). Level, rename and reset are pushed to the game, which reloads with the change. All actions are recorded in the audit log.</p></div>
  </div>
  <div class="card" style="margin-top:14px"><div class="tabs">${['Save state', 'Ledger', 'Top-ups', 'Referrals', 'Audit'].map((t, i) => `<button data-t="${i}" class="${i ? '' : 'on'}">${t}</button>`).join('')}</div><div id="tab"></div></div>`;
  const tabs = [
    () => summary ? `<div class="grid g2"><div><h3>Summary</h3><pre class="json">${esc(JSON.stringify(summary, null, 2))}</pre></div><div><h3>Raw save (v${d.save.version})</h3><pre class="json">${esc(JSON.stringify(st, null, 2))}</pre></div></div>` : `<div class="empty">${st?.__reset ? 'Save was reset; waiting for the game to upload a new colony.' : 'No cloud save yet.'}</div>`,
    () => table(['When', 'Currency', 'Amount', 'Reason', 'Source', 'By', 'Delivered'], d.ledger.map(l => [when(l.created_at), l.currency, `<b style="color:${l.amount > 0 ? 'var(--green)' : 'var(--red)'}">${l.amount > 0 ? '+' : ''}${fmt(l.amount)}</b>`, esc(l.reason), `<span class="tag">${esc(l.source)}</span>`, esc(l.actor || ''), l.delivered_at ? ago(l.delivered_at) : '<span class="tag yellow">pending</span>'])),
    () => table(['When', 'Chain', 'USDT', 'Coins', 'Status', 'Tx / order', 'Note'], d.topups.map(t => [when(t.created_at), esc(t.chain), usd(t.amount_usdt), fmt(t.coins), topupTag(t.status), txLink(t), esc(t.error || '')])),
    () => table(['Friend', 'Level', 'Joined', 'Rewarded'], d.referrals.map(r => [`<a href="#/users/${r.referee_id}">${esc(r.display_name)}</a>`, r.level, when(r.created_at), r.rewarded_at ? when(r.rewarded_at) : '<span class="muted">not yet (level 3)</span>']))
      + `<h3 style="margin-top:14px">Tier rewards (server-granted)</h3>` + table(['Tier', 'Friends at grant', 'Reward', 'Ledger', 'When'], (d.tierRewards || []).map(t => [`${t.tier} friends`, t.friends, esc(t.reward?.label || ''), (t.ledger_ids || []).map(x => '#' + x).join(', '), when(t.created_at)])),
    () => table(['When', 'Actor', 'Action', 'Details'], d.audit.map(a => [when(a.created_at), esc(a.actor), `<span class="tag violet">${esc(a.action)}</span>`, `<code>${esc(JSON.stringify(a.details)).slice(0, 220)}</code>`])),
  ];
  const showTab = i => { main.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', Number(b.dataset.t) === i)); $('#tab').innerHTML = tabs[i](); };
  main.querySelectorAll('.tabs button').forEach(b => b.onclick = () => showTab(Number(b.dataset.t))); showTab(0);
  $('#reload').onclick = route;
  const done = msg => { toast(msg); route(); };
  const A = {
    grant: () => grantModal(1), deduct: () => grantModal(-1),
    level: () => modal(`<h3>Set level</h3><form><label>New level (1-12)<input name="level" type="number" min="1" max="12" value="${u.level}" required></label><p class="muted">Sets XP to the start of that level. Rewards for skipped levels are not paid.</p><div class="row"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary" type="submit">Apply</button></div></form>`,
      async f => { await api(`/users/${id}/level`, { method: 'POST', body: { level: Number(f.level) } }); done('Level updated'); }),
    rename: () => modal(`<h3>Rename player</h3><form><label>Display name<input name="name" maxlength="18" value="${esc(u.display_name)}" required></label><div class="row"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary" type="submit">Save</button></div></form>`,
      async f => { await api(`/users/${id}/rename`, { method: 'POST', body: { name: f.name } }); done('Renamed'); }),
    lb: async () => { await run(() => api(`/users/${id}/leaderboard`, { method: 'POST', body: { hidden: !u.lb_hidden } })); done('Leaderboard visibility updated'); },
    clear: async () => { await run(() => api(`/users/${id}/clear-flags`, { method: 'POST' })); done('Flags cleared'); },
    tiers: async () => { const r = await run(() => api(`/users/${id}/referral-tiers`, { method: 'POST' })); done(r.granted.length ? 'Granted tiers: ' + r.granted.join(', ') : `No new tiers (${r.qualified} qualified friends)`); },
    reset: () => modal(`<h3>Reset this player's colony?</h3><form><p>The player's game will restart from level 1 with a brand-new colony. Real top-up records and the ledger are kept. This cannot be undone.</p><label>Reason<input name="reason" required placeholder="e.g. requested by player"></label><div class="row"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn red" type="submit">Reset save</button></div></form>`,
      async f => { await api(`/users/${id}/reset`, { method: 'POST', body: f }); done('Save reset'); }),
    ban: () => modal(`<h3>Ban ${esc(u.display_name)}</h3><form><label>Reason (shown to the player)<input name="reason" required maxlength="140"></label><div class="row"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn red" type="submit">Ban player</button></div></form>`,
      async f => { await api(`/users/${id}/ban`, { method: 'POST', body: f }); done('Player banned'); }),
    unban: async () => { await run(() => api(`/users/${id}/unban`, { method: 'POST' })); done('Player unbanned'); },
  };
  function grantModal(sign) {
    modal(`<h3>${sign > 0 ? 'Grant' : 'Deduct'} currency</h3><form><div class="row"><label>Currency<select name="currency"><option value="coins">Coins</option><option value="mars">MARS</option></select></label><label>Amount<input name="amount" type="number" min="1" step="any" required></label></div>
      <label>Reason (shown to the player)<input name="reason" required maxlength="140" placeholder="${sign > 0 ? 'e.g. Compensation for downtime' : 'e.g. Exploit correction'}"></label><div class="row"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn ${sign > 0 ? 'green' : 'red'}" type="submit">${sign > 0 ? 'Grant' : 'Deduct'}</button></div></form>`,
      async f => { await api(`/users/${id}/grant`, { method: 'POST', body: { currency: f.currency, amount: sign * Math.abs(Number(f.amount)), reason: f.reason } }); done(sign > 0 ? 'Granted' : 'Deducted'); });
  }
  main.querySelectorAll('[data-x]').forEach(b => b.onclick = () => A[b.dataset.x]());
}
function table(heads, rows) { return rows.length ? `<div class="tablewrap"><table><thead><tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<div class="empty">Nothing here yet</div>'; }
const topupTag = s => `<span class="tag ${{ verified: 'green', rejected: 'red', review: 'yellow', pending: 'cyan' }[s] || ''}">${esc(s)}</span>`;
const EXPLORERS = { 'evm:56': 'https://bscscan.com/tx/', 'evm:137': 'https://polygonscan.com/tx/', 'evm:1': 'https://etherscan.io/tx/', 'evm:42161': 'https://arbiscan.io/tx/' };
function txLink(t) {
  if (t.chain === 'ton') return t.tx_hash ? `<a target="_blank" rel="noopener" href="https://tonviewer.com/transaction/${encodeURIComponent(t.tx_hash)}">${esc(t.order_ref)}</a>` : esc(t.order_ref || '');
  return t.tx_hash ? `<a target="_blank" rel="noopener" href="${EXPLORERS[t.chain] || '#'}${esc(t.tx_hash)}">${esc(t.tx_hash.slice(0, 10))}…${esc(t.tx_hash.slice(-6))}</a>` : '—';
}

// ---------------- top-ups ----------------
let TS = 'review';
routes.topups = async main => {
  const j = await api('/topups' + (TS ? '?status=' + TS : ''));
  main.innerHTML = `<div class="head"><h2>Top-ups</h2><span class="sp"></span><button class="btn sm" id="reload">Refresh</button></div>
  <div class="card"><div class="tabs">${[['review', 'Needs review'], ['pending', 'Confirming'], ['verified', 'Verified'], ['rejected', 'Rejected'], ['', 'All']].map(([v, l]) => `<button data-s="${v}" class="${TS === v ? 'on' : ''}">${l}</button>`).join('')}</div>
  <p class="muted" style="margin-top:0">Coins are credited automatically only after the server finds the USDT transfer to the treasury on-chain. Approve manually only after checking the transaction in the explorer.</p>
  ${table(['ID', 'When', 'Player', 'Chain', 'USDT', 'Coins', 'Status', 'Actions', 'Tx / order', 'From', 'Note'], j.rows.map(t => [`#${t.id}`, when(t.created_at), `<a href="#/users/${t.user_id}">${esc(t.display_name)}</a>`, esc(t.chain), usd(t.amount_usdt), fmt(t.coins), topupTag(t.status),
    ['pending', 'review'].includes(t.status) ? `<div class="actions"><button class="btn sm" data-re="${t.id}">Re-check</button><button class="btn sm green" data-ok="${t.id}">Approve</button><button class="btn sm red" data-no="${t.id}">Reject</button></div>` : '<span class="muted">—</span>',
    txLink(t), `<span class="muted">${esc((t.from_address || '').slice(0, 12))}${t.from_address ? '…' : ''}</span>`, `<span title="${esc(t.error || '')}">${esc(t.error || (t.reviewed_by ? 'by ' + t.reviewed_by : ''))}</span>`]))}</div>`;
  main.querySelectorAll('.tabs button').forEach(b => b.onclick = () => { TS = b.dataset.s; route(); });
  $('#reload').onclick = route;
  main.querySelectorAll('[data-re]').forEach(b => b.onclick = async () => { const r = await run(() => api(`/topups/${b.dataset.re}/recheck`, { method: 'POST' })); toast(`Chain says: ${r.result.status}${r.result.error ? ' · ' + r.result.error : ''}${r.result.from ? ' · from ' + r.result.from : ''}`); });
  main.querySelectorAll('[data-ok]').forEach(b => b.onclick = () => modal(`<h3>Approve top-up #${esc(b.dataset.ok)}</h3><form><p>This credits the coins to the player. Only approve after confirming the USDT arrived in the treasury.</p><label>What did you verify?<input name="note" required placeholder="e.g. checked on bscscan: 25 USDT received"></label><div class="row"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn green" type="submit">Approve &amp; credit</button></div></form>`,
    async f => { await api(`/topups/${b.dataset.ok}/verify`, { method: 'POST', body: f }); toast('Approved and credited'); route(); refreshPendingPill(); }));
  main.querySelectorAll('[data-no]').forEach(b => b.onclick = () => modal(`<h3>Reject top-up #${esc(b.dataset.no)}</h3><form><label>Reason<input name="reason" required></label><div class="row"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn red" type="submit">Reject</button></div></form>`,
    async f => { await api(`/topups/${b.dataset.no}/reject`, { method: 'POST', body: f }); toast('Rejected'); route(); refreshPendingPill(); }));
};

// ---------------- missions ----------------
routes.missions = async main => {
  const j = await api('/missions');
  main.innerHTML = `<div class="head"><h2>Daily missions</h2><span class="sp"></span><button class="btn primary" id="add">New mission</button></div>
  <div class="card"><p class="muted" style="margin-top:0">Active missions replace the game's daily mission list the next time a player opens the game. Each metric can have one active mission.</p>
  ${table(['', 'Order', 'Mission', 'Metric', 'Goal', 'Reward', 'Status', ''], j.rows.map(m => [icon(m.icon), m.sort, `<b>${esc(m.name)}</b>`, `<span class="tag cyan">${esc(m.key)}</span>`, m.goal, `${fmt(m.coins)} coins · ${fmt(m.mars)} MARS`, m.active ? '<span class="tag green">active</span>' : '<span class="tag">off</span>',
    `<div class="actions"><button class="btn sm" data-e="${m.id}">Edit</button><button class="btn sm red" data-d="${m.id}">Delete</button></div>`]))}</div>`;
  const form = (m = { key: j.metrics[0], name: '', goal: 1, coins: 100, mars: 2, icon: 'i_target', active: true, sort: 10 }) => `<h3>${m.id ? 'Edit' : 'New'} mission</h3><form>
    <label>Title<input name="name" required maxlength="60" value="${esc(m.name)}"></label>
    <div class="row"><label>Metric<select name="key">${j.metrics.map(k => `<option ${k === m.key ? 'selected' : ''}>${k}</option>`).join('')}</select></label><label>Goal<input name="goal" type="number" min="1" value="${m.goal}" required></label></div>
    <div class="row"><label>Coins<input name="coins" type="number" min="0" value="${m.coins}"></label><label>MARS<input name="mars" type="number" min="0" value="${m.mars}"></label></div>
    <div class="row"><label>Icon<select name="icon">${['wheat', 'corn', 'carrot', 'milk', 'bread', 'cheese', 'juice', 'hf_drone', 'token', 'colonist_sci', 'i_target', 'i_star', 'i_trophy', 'i_gift'].map(k => `<option ${k === m.icon ? 'selected' : ''}>${k}</option>`).join('')}</select></label><label>Order<input name="sort" type="number" value="${m.sort}"></label><label>Status<select name="active"><option value="1" ${m.active ? 'selected' : ''}>Active</option><option value="0" ${m.active ? '' : 'selected'}>Off</option></select></label></div>
    <div class="row"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary" type="submit">Save</button></div></form>`;
  const body = f => ({ ...f, goal: Number(f.goal), coins: Number(f.coins), mars: Number(f.mars), sort: Number(f.sort), active: f.active === '1' });
  $('#add').onclick = () => modal(form(), async f => { await api('/missions', { method: 'POST', body: body(f) }); toast('Mission created'); route(); });
  main.querySelectorAll('[data-e]').forEach(b => b.onclick = () => { const m = j.rows.find(x => String(x.id) === b.dataset.e); modal(form(m), async f => { await api('/missions/' + m.id, { method: 'PUT', body: body(f) }); toast('Mission saved'); route(); }); });
  main.querySelectorAll('[data-d]').forEach(b => b.onclick = () => modal(`<h3>Delete mission?</h3><form><div class="row"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn red" type="submit">Delete</button></div></form>`, async () => { await api('/missions/' + b.dataset.d, { method: 'DELETE' }); toast('Deleted'); route(); }));
};

// ---------------- events & broadcast ----------------
const localInput = d => { if (!d) return ''; const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };
routes.events = async main => {
  const j = await api('/events'); const nowT = Date.now();
  const live = e => e.active && new Date(e.starts_at) <= nowT && (!e.ends_at || new Date(e.ends_at) > nowT);
  main.innerHTML = `<div class="head"><h2>Events &amp; broadcast</h2><span class="sp"></span><button class="btn" id="add-ev">New seasonal event</button><button class="btn primary" id="add-an">Broadcast announcement</button></div>
  <div class="card"><p class="muted" style="margin-top:0">Live announcements and events appear as a banner in every player's game (once per player, dismissable).</p>
  ${table(['Type', 'Title', 'Message', 'Starts', 'Ends', 'Status', ''], j.rows.map(e => [`<span class="tag ${e.kind === 'event' ? 'violet' : 'cyan'}">${esc(e.kind)}</span>`, `<b>${esc(e.title)}</b>`, `<span class="muted">${esc(e.body.slice(0, 80))}${e.body.length > 80 ? '…' : ''}</span>`, when(e.starts_at), e.ends_at ? when(e.ends_at) : 'no end',
    live(e) ? '<span class="tag green">live</span>' : e.active ? '<span class="tag yellow">scheduled / ended</span>' : '<span class="tag">off</span>', `<div class="actions"><button class="btn sm" data-e="${e.id}">Edit</button><button class="btn sm red" data-d="${e.id}">Delete</button></div>`]))}</div>`;
  const form = (e) => `<h3>${e.id ? 'Edit' : e.kind === 'event' ? 'New seasonal event' : 'Broadcast announcement'}</h3><form>
    <input type="hidden" name="kind" value="${e.kind}"><label>Title<input name="title" required maxlength="80" value="${esc(e.title || '')}"></label>
    <label>Message<textarea name="body" maxlength="600">${esc(e.body || '')}</textarea></label>
    <div class="row"><label>Starts<input name="starts_at" type="datetime-local" value="${localInput(e.starts_at || new Date())}"></label><label>Ends (optional)<input name="ends_at" type="datetime-local" value="${localInput(e.ends_at)}"></label></div>
    <label>Status<select name="active"><option value="1" ${e.active !== false ? 'selected' : ''}>Active</option><option value="0" ${e.active === false ? 'selected' : ''}>Off</option></select></label>
    <div class="row"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary" type="submit">${e.id ? 'Save' : 'Publish'}</button></div></form>`;
  const body = f => ({ ...f, starts_at: f.starts_at ? new Date(f.starts_at).toISOString() : null, ends_at: f.ends_at ? new Date(f.ends_at).toISOString() : null, active: f.active === '1' });
  $('#add-an').onclick = () => modal(form({ kind: 'announcement' }), async f => { await api('/events', { method: 'POST', body: body(f) }); toast('Announcement published'); route(); });
  $('#add-ev').onclick = () => modal(form({ kind: 'event' }), async f => { await api('/events', { method: 'POST', body: body(f) }); toast('Event created'); route(); });
  main.querySelectorAll('[data-e]').forEach(b => b.onclick = () => { const e = j.rows.find(x => String(x.id) === b.dataset.e); modal(form(e), async f => { await api('/events/' + e.id, { method: 'PUT', body: body(f) }); toast('Saved'); route(); }); });
  main.querySelectorAll('[data-d]').forEach(b => b.onclick = () => modal(`<h3>Delete this ${'item'}?</h3><form><div class="row"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn red" type="submit">Delete</button></div></form>`, async () => { await api('/events/' + b.dataset.d, { method: 'DELETE' }); toast('Deleted'); route(); }));
};

// ---------------- leaderboard moderation ----------------
routes.leaderboard = async main => {
  const j = await api('/leaderboard'); let rank = 0;
  main.innerHTML = `<div class="head"><h2>Leaderboard moderation</h2><span class="sp"></span><button class="btn sm" id="reload">Refresh</button></div>
  <div class="card"><p class="muted" style="margin-top:0">Ranked by colony value (bounded server-side by what the save could be worth). Hidden and banned players are excluded from the public ranking.</p>
  ${table(['Rank', 'Player', 'Level', 'XP', 'Colony value', 'Last seen', 'Status', ''], j.rows.map(u => { const shown = !u.lb_hidden && !u.banned; if (shown) rank++;
    return [shown ? `<b>#${rank}</b>` : '<span class="muted">—</span>', `<a href="#/users/${u.id}">${esc(u.display_name)}</a>`, u.level, fmt(u.xp), fmt(u.colony_value), ago(u.last_seen), statusTags(u), `<button class="btn sm" data-h="${u.id}" data-v="${u.lb_hidden ? 0 : 1}">${u.lb_hidden ? 'Show' : 'Hide'}</button>`]; }))}</div>`;
  $('#reload').onclick = route;
  main.querySelectorAll('[data-h]').forEach(b => b.onclick = async () => { await run(() => api(`/users/${b.dataset.h}/leaderboard`, { method: 'POST', body: { hidden: b.dataset.v === '1' } }), 'Updated'); route(); });
};

// ---------------- guilds ----------------
routes.guilds = async (main, id) => {
  if (id) {
    const d = await api('/guilds/' + id); const g = d.guild;
    main.innerHTML = `<div class="head"><a href="#/guilds" class="btn ghost sm">Back</a><h2>${esc(g.name)} <span class="tag">${esc(g.tag)}</span></h2><span class="sp"></span><button class="btn sm red" id="disband">Disband</button></div>
      <div class="grid g4"><div class="card kpi"><img src="/assets/${esc(g.emblem)}.webp" alt=""><small>Members</small><b>${d.members.length} / ${g.member_cap}</b><div class="sub">owner ${g.owner_id ? `<a href="#/users/${g.owner_id}">${esc(g.owner || '')}</a>` : '—'}</div></div>
      <div class="card kpi"><img src="/assets/i_trophy.webp" alt=""><small>Guild power</small><b>${fmt(d.members.filter(m => !m.banned).reduce((a, m) => a + Number(m.value), 0))}</b><div class="sub">sum of member colony value</div></div>
      <div class="card kpi"><img src="/assets/i_crate.webp" alt=""><small>Chest</small><b>${fmt(g.chest)} / ${fmt(g.chest_goal)}</b><div class="sub">coins donated</div></div>
      <div class="card kpi"><img src="/assets/i_timer.webp" alt=""><small>Founded</small><b style="font-size:16px">${when(g.created_at)}</b><div class="sub">${esc(g.description || '')}</div></div></div>
      <div class="card" style="margin-top:14px"><h3>Members</h3>${table(['Player', 'Role', 'Level', 'Colony value', 'Donated', 'Joined', ''], d.members.map(m => [`<a href="#/users/${m.id}">${esc(m.name)}</a>${m.banned ? ' <span class="tag red">banned</span>' : ''}`, `<span class="tag ${m.role === 'owner' ? 'violet' : ''}">${esc(m.role)}</span>`, m.level, fmt(m.value), fmt(m.donated), when(m.joined_at), `<button class="btn sm" data-k="${m.id}">Remove</button>`]))}</div>`;
    main.querySelectorAll('[data-k]').forEach(b => b.onclick = () => modal(`<h3>Remove player #${esc(b.dataset.k)} from the guild?</h3><form><p>If they own the guild, ownership passes to the strongest member.</p><div class="row"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn red" type="submit">Remove</button></div></form>`, async () => { await api(`/guilds/${g.id}/kick`, { method: 'POST', body: { userId: Number(b.dataset.k) } }); toast('Member removed'); route(); }));
    $('#disband').onclick = () => modal(`<h3>Disband ${esc(g.name)}?</h3><form><p>All members are removed from the guild.</p><div class="row"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn red" type="submit">Disband</button></div></form>`, async () => { await api('/guilds/' + g.id, { method: 'DELETE' }); toast('Guild disbanded'); location.hash = '#/guilds'; });
    return;
  }
  const j = await api('/guilds');
  main.innerHTML = `<div class="head"><h2>Guilds</h2><span class="muted">${fmt(j.totals.guilds)} guilds · ${fmt(j.totals.members)} members</span><span class="sp"></span><button class="btn sm" id="reload">Refresh</button></div><div class="card">${table(['Rank', 'Name', 'Tag', 'Members', 'Power', 'Chest', 'Owner', 'Created', ''], j.rows.map(g => [`#${g.rank}`, `<a href="#/guilds/${g.id}"><b>${esc(g.name)}</b></a>`, `<span class="tag">${esc(g.tag)}</span>`, `${g.members} / ${g.member_cap}`, fmt(g.power), `${fmt(g.chest)} / ${fmt(g.chest_goal)}${g.chest_claims ? ` · ${g.chest_claims} claimed` : ''}`, g.owner_id ? `<a href="#/users/${g.owner_id}">${esc(g.owner || '')}</a>` : '—', when(g.created_at), `<a class="btn sm" href="#/guilds/${g.id}">Open</a> <button class="btn sm red" data-d="${g.id}">Disband</button>`]))}</div>`;
  $('#reload').onclick = route;
  main.querySelectorAll('[data-d]').forEach(b => b.onclick = () => modal(`<h3>Disband guild #${esc(b.dataset.d)}?</h3><form><p>All members are removed from the guild.</p><div class="row"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn red" type="submit">Disband</button></div></form>`, async () => { await api('/guilds/' + b.dataset.d, { method: 'DELETE' }); toast('Guild disbanded'); route(); }));
};

// ---------------- referral rewards ----------------
routes.referrals = async main => {
  const j = await api('/referral-rewards');
  main.innerHTML = `<div class="head"><h2>Referral rewards</h2><span class="sp"></span><button class="btn sm" id="reload">Refresh</button></div>
    <p class="muted">Tier rewards (MARS and NFTs) are granted by the server once per player per tier, when enough invited friends reach level 3. Friends that are banned, flagged by anti-cheat or younger than the minimum account age do not count.</p>
    <div class="grid g2"><div class="card"><h3>${icon('i_gift')} Granted tier rewards</h3>${table(['When', 'Player', 'Tier', 'Reward', 'Friends', 'Ledger'], j.rows.map(r => [when(r.created_at), `<a href="#/users/${r.user_id}">${esc(r.name)}</a>${r.banned ? ' <span class="tag red">banned</span>' : ''}`, `${r.tier} friends`, esc(r.reward?.label || ''), r.friends, (r.ledger_ids || []).map(x => '#' + x).join(', ')]))}</div>
    <div class="card"><h3>${icon('i_friends')} Top referrers</h3>${table(['Player', 'Invited', 'Reached level 3'], j.top.map(r => [`<a href="#/users/${r.id}">${esc(r.name)}</a>`, r.invites, r.rewarded]))}</div></div>`;
  $('#reload').onclick = route;
};


// ---------------- audit ----------------
let AP = 1, AQ = '';
routes.audit = async main => {
  const j = await api(`/audit?page=${AP}&action=${encodeURIComponent(AQ)}`); const pages = Math.max(1, Math.ceil(j.total / j.size));
  main.innerHTML = `<div class="head"><h2>Audit log</h2><span class="sp"></span><span class="muted">${fmt(j.total)} entries</span></div>
  <div class="card"><div class="toolbar"><input id="aq" placeholder="Filter by action (e.g. grant, ban, topup, anticheat, login)" value="${esc(AQ)}"></div>
  ${table(['When', 'Actor', 'Action', 'Player', 'Details', 'IP'], j.rows.map(a => [when(a.created_at), esc(a.actor), `<span class="tag ${/ban|reset|deduct|reject|failed|anticheat/.test(a.action) ? 'red' : /grant|verify|unban/.test(a.action) ? 'green' : 'violet'}">${esc(a.action)}</span>`,
    a.target_user ? `<a href="#/users/${a.target_user}">${esc(a.target_name || '#' + a.target_user)}</a>` : '—', `<code style="font-size:11px">${esc(JSON.stringify(a.details)).slice(0, 160)}</code>`, `<span class="muted">${esc(a.ip || '')}</span>`]))}
  <div class="pager"><button class="btn sm" id="prev" ${AP <= 1 ? 'disabled' : ''}>Previous</button><span>Page ${AP} of ${pages}</span><button class="btn sm" id="next" ${AP >= pages ? 'disabled' : ''}>Next</button></div></div>`;
  if (AQ) { const i = $('#aq'); i.focus(); i.setSelectionRange(AQ.length, AQ.length); }
  let t; $('#aq').oninput = e => { clearTimeout(t); t = setTimeout(() => { AQ = e.target.value; AP = 1; route(); }, 350); };
  $('#prev').onclick = () => { AP--; route(); }; $('#next').onclick = () => { AP++; route(); };
};
