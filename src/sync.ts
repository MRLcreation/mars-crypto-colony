/**
 * Cloud backend client: account sign-in (Telegram initData or anonymous device account), cloud save sync with version
 * conflict resolution, server grants (admin gifts, referral rewards, server-verified top-ups), live leaderboard,
 * admin-configured daily missions, announcements/events and REAL top-up verification on the server.
 *
 * Everything is optional: when /api is unreachable (offline, static hosting, no database) the game keeps working on
 * its localStorage save exactly as before, and syncing resumes automatically when the server comes back.
 */
import { S, save, replaceState, freshState, SAVE_KEY, emit, addCoins, addMars, colonyValue, DAILY } from './state';
import { TG, inTelegram } from './telegram';
import { CATALOG } from './data';

const API = ((import.meta as any).env?.VITE_API_URL || '').replace(/\/$/, '') + '/api';
const K = { tok: 'mcc_api_tok_' + SAVE_KEY, ver: 'mcc_api_ver_' + SAVE_KEY, forced: 'mcc_api_forced_' + SAVE_KEY, adopt: 'mcc_api_adopt_' + SAVE_KEY, ann: 'mcc_seen_ann' };
const ls = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch {} }, del: (k: string) => { try { localStorage.removeItem(k); } catch {} } };

export interface Grant { id: number; currency: 'coins' | 'mars' | 'gems' | 'nft'; amount: number; reason: string; item?: string | null }
export interface LbRow { id: number; name: string; level: number; value: number; photo_url?: string; guild?: string; me?: boolean }
export const CLOUD = {
  online: false, uid: 0, wallet: '' as string | null, version: Number(ls.get(K.ver) || 0), lastSync: 0, banned: false, invites: -1,
  board: null as null | { rows: LbRow[]; total: number; me: { rank: number | null; value: number } | null; at: number },
  events: [] as { id: number; kind: string; title: string; body: string; ends_at?: string }[],
  payments: { evm: false, ton: false },
};
(window as any).__mccCloud = CLOUD;

let token = ls.get(K.tok) || '';
let tgAuth = false; // server has TELEGRAM_BOT_TOKEN (otherwise Telegram players get a device account)
let pushedSavedAt = 0, lastPushAt = 0, pushing = false, syncTimer: any = 0;

async function call(method: string, path: string, body?: any, opts: { timeout?: number; keepalive?: boolean } = {}): Promise<{ status: number; j: any }> {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), opts.timeout ?? 8000);
  try {
    const r = await fetch(API + path, { method, signal: ctl.signal, keepalive: opts.keepalive, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (r.status === 503 && j.offline) CLOUD.online = false;
    if (r.status === 403 && j.error === 'banned') showBanned(j.reason);
    return { status: r.status, j };
  } finally { clearTimeout(t); }
}
const setVersion = (v: number) => { CLOUD.version = v; ls.set(K.ver, String(v)); };

// ---------------------------------------------------------------- auth
async function signIn(): Promise<boolean> {
  if (token) { const r = await call('GET', '/me'); if (r.status === 200) { CLOUD.uid = r.j.user.id; CLOUD.wallet = r.j.user.wallet; CLOUD.invites = r.j.invites;
      if (inTelegram && TG?.initData && tgAuth && !r.j.user.telegram) { // attach Telegram identity to this colony (or switch to the existing Telegram colony)
        const t = await call('POST', '/auth/telegram', { initData: TG.initData }); if (t.status === 200 && t.j.user.id !== CLOUD.uid) { token = t.j.token; ls.set(K.tok, token); CLOUD.uid = t.j.user.id; setVersion(0); ls.set(K.adopt, '1'); }
      }
      return true; } if (r.status === 403) return false; if (r.status !== 401) throw new Error('me ' + r.status); token = ''; ls.del(K.tok); }
  const ref = ls.get('mcc_ref_from') || '';
  if (inTelegram && TG?.initData && tgAuth) {
    const r = await call('POST', '/auth/telegram', { initData: TG.initData, ref });
    if (r.status === 200) { token = r.j.token; ls.set(K.tok, token); CLOUD.uid = r.j.user.id; CLOUD.wallet = r.j.user.wallet; return true; }
    if (r.status !== 503) throw new Error('telegram auth ' + r.status); // 503 = bot token not configured on the server -> device account
  }
  const r = await call('POST', '/auth/device', { name: S.name, ref, refCode: S.refCode });
  if (r.status !== 200) throw new Error('device auth ' + r.status);
  token = r.j.token; ls.set(K.tok, token); CLOUD.uid = r.j.user.id; return true;
}

// ---------------------------------------------------------------- config (missions/events)
async function loadConfig() {
  const r = await call('GET', '/config', undefined, { timeout: 4000 });
  if (r.status !== 200 || !r.j.ok) { CLOUD.online = false; return; }
  CLOUD.online = true; tgAuth = !!r.j.telegramAuth; CLOUD.payments = r.j.payments || CLOUD.payments; CLOUD.events = r.j.events || [];
  const m = (r.j.missions || []).filter((x: any) => x && x.key && x.goal > 0);
  if (m.length) DAILY.splice(0, DAILY.length, ...m.map((x: any) => ({ key: x.key, name: x.name, goal: x.goal, coins: x.coins, mars: x.mars, icon: x.icon })));
}

// ---------------------------------------------------------------- boot (before the world is created)
const progressed = (a: any, b: any) => (a.xp || 0) > (b.xp || 0) || ((a.xp || 0) === (b.xp || 0) && (a.savedAt || 0) > (b.savedAt || 0));
let bootGrants: Grant[] = [];
/** Call once before the world is created. Never throws; resolves within ~4 s even when the server is down. */
export async function cloudBoot() {
  const work = (async () => {
    await loadConfig(); if (!CLOUD.online) return;
    if (!(await signIn())) return;
    const r = await call('GET', '/save'); if (r.status !== 200) return;
    const { version, state, force } = r.j; CLOUD.invites = r.j.invites ?? CLOUD.invites; bootGrants = r.j.grants || [];
    const adopt = ls.get(K.adopt) === '1'; ls.del(K.adopt);
    if (state && force && ls.get(K.forced) !== String(version)) {
      ls.set(K.forced, String(version));
      if (state.__reset) { const f = freshState(); replaceState({ ...f, srvApplied: (S as any).srvApplied || [] }); console.info('Cloud: colony reset by admin'); }
      else replaceState(state);
      setVersion(version); pushedSavedAt = -1; return;
    }
    if (!state || state.__reset) { setVersion(version || 0); pushedSavedAt = -1; return; }       // nothing on the server yet: upload local
    if (CLOUD.version === version && !adopt) { if ((S.savedAt || 0) !== (state.savedAt || 0)) pushedSavedAt = -1; return; }
    if (adopt || progressed(state, S)) { replaceState(state); console.info('Cloud: loaded newer save v' + version); } else pushedSavedAt = -1;
    setVersion(version);
  })().catch(e => { console.warn('cloud boot failed (playing offline)', e?.message || e); });
  await Promise.race([work, new Promise(r => setTimeout(r, 4000))]);
}

// ---------------------------------------------------------------- grants
const applied = (): number[] => ((S as any).srvApplied ||= []);
/** Records a server grant as applied. Returns false if it was already applied (caller must not credit again). */
export function markGrantApplied(id: number) { const a = applied(); if (a.includes(id)) return false; a.push(id); if (a.length > 300) a.splice(0, a.length - 300); return true; }
export function applyGrants(list: Grant[]) {
  let n = 0;
  for (const g of list || []) {
    if (!markGrantApplied(g.id)) continue; n++;
    const amt = Number(g.amount);
    if (g.currency === 'nft') { // server-granted NFT (referral milestone): add it to the collection once
      const c = CATALOG.find(x => x.id === g.item); if (!c) continue;
      for (let k = 0; k < Math.max(1, Math.min(5, amt)); k++) S.inv.push({ uid: S.nextId++, cat: c.id });
      emit('toast', `${g.reason}: ${c.name} NFT added to your collection`, 'sold'); emit('nft-grant', c.id); continue;
    }
    if (g.currency === 'coins') { addCoins(amt, g.reason); if (amt > 0) emit('coinburst', amt); }
    else if (g.currency === 'mars') addMars(amt, g.reason);
    emit('toast', `${g.reason}: ${amt > 0 ? '+' : ''}${amt.toLocaleString('en-US')} ${g.currency === 'mars' ? 'MARS' : 'coins'}`, g.currency === 'mars' ? 'mars' : 'coin');
  }
  if (n) save();
}
const setInvites = (n: any) => { if (typeof n === 'number' && n >= 0) { CLOUD.invites = n; if (S.invites !== n) { S.invites = n; emit('hud'); } } };

// ---------------------------------------------------------------- push / pull
async function push(keepalive = false): Promise<void> {
  if (!token || pushing || CLOUD.banned) return;
  pushing = true; const snap = S.savedAt || 0;
  try {
    const body = { baseVersion: CLOUD.version, state: S, meta: { colonyValue: colonyValue() } };
    const ka = keepalive && JSON.stringify(body).length < 60000;
    const r = await call('POST', '/save', body, { keepalive: ka, timeout: 10000 });
    lastPushAt = Date.now();
    if (r.status === 200) {
      CLOUD.online = true; CLOUD.lastSync = Date.now(); setVersion(r.j.version); pushedSavedAt = snap;
      if (r.j.corrected) { // server anti-cheat clamped impossible values: adopt them
        const c = r.j.corrected; S.coins = c.coins; S.mars = c.mars; S.xp = c.xp; S.level = c.level; if (c.revealed != null) S.revealed = c.revealed;
        console.warn('Cloud: save corrected by server', r.j.violations); save(); emit('hud'); pushedSavedAt = -1;
      }
      applyGrants(r.j.grants); setInvites(r.j.invites);
    } else if (r.status === 409) {
      const { version, state, conflict } = r.j;
      if (conflict === 'forced') {
        ls.set(K.forced, String(version));
        if (state?.__reset) { ls.del(SAVE_KEY); replaceState({ ...freshState(), srvApplied: applied() }); }
        else replaceState(state);
        setVersion(version); ls.set(K.forced, String(version)); location.reload(); return;
      }
      if (state && !state.__reset && progressed(state, S)) { replaceState(state); setVersion(version); location.reload(); return; } // another device is ahead
      setVersion(version); pushedSavedAt = -1;                                                                 // we are ahead: overwrite next round
    } else if (r.status === 401) { token = ''; ls.del(K.tok); signIn().catch(() => {}); }
  } catch { CLOUD.online = false; }
  finally { pushing = false; }
}
async function poll() {
  if (!token) { try { await loadConfig(); if (CLOUD.online) await signIn(); } catch {} return; }
  const r = await call('GET', '/sync').catch(() => null); if (!r) { CLOUD.online = false; return; }
  if (r.status !== 200) return;
  CLOUD.online = true;
  if (r.j.force && ls.get(K.forced) !== String(r.j.version)) { pushedSavedAt = -1; await push(); return; } // push -> 409 forced -> adopt
  applyGrants(r.j.grants); setInvites(r.j.invites);
}
export async function refreshBoard() {
  try { const r = await call('GET', '/leaderboard?limit=50', undefined, { timeout: 6000 }); if (r.status === 200) CLOUD.board = { rows: r.j.rows, total: r.j.total, me: r.j.me, at: Date.now() }; } catch {}
}
/** Live leaderboard for the Community panel, or null (offline) so the caller can fall back to its local list. */
export function remoteLeaderboard() { return CLOUD.online && CLOUD.board && CLOUD.board.rows.length ? CLOUD.board : null; }

/** Start background sync. Call after the HUD exists (grants show toasts). */
export function startSync() {
  if (syncTimer) return;
  applyGrants(bootGrants); bootGrants = []; setInvites(CLOUD.invites);
  if (CLOUD.online) { renderNotices(); refreshBoard(); }
  let ticks = 0;
  syncTimer = setInterval(() => {
    ticks++;
    const dirty = (S.savedAt || 0) !== pushedSavedAt;
    if (dirty && Date.now() - lastPushAt > 8000) push();
    else if (ticks % 6 === 0) poll();                                           // every ~30 s when idle
    if (ticks % 12 === 0) { refreshBoard(); loadConfig().then(renderNotices).catch(() => {}); } // every ~60 s
  }, 5000);
  const flush = () => { if ((S.savedAt || 0) !== pushedSavedAt) push(true); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); else poll(); });
  window.addEventListener('pagehide', flush);
}

// ---------------------------------------------------------------- wallet link (EIP-191) + REAL top-up verification
/** Links the connected EVM wallet to this cloud account with a free signature. Returns true if linked. */
export async function linkWallet(eth: any, address: string): Promise<boolean> {
  if (!token || !eth || !address) return false;
  if (CLOUD.wallet && CLOUD.wallet.toLowerCase() === address.toLowerCase()) return true;
  const n = await call('POST', '/auth/wallet/nonce', { address }); if (n.status !== 200) return false;
  const signature = await eth.request({ method: 'personal_sign', params: [n.j.message, address] });
  const r = await call('POST', '/auth/wallet', { address, signature, nonce: n.j.nonce }); if (r.status !== 200) return false;
  if (r.j.switched) { // this wallet already owns a colony: sign in to it and load its save
    token = r.j.token; ls.set(K.tok, token); ls.set(K.adopt, '1'); setVersion(0); emit('toast', 'Wallet recognised: loading your colony from the cloud…', 'info'); setTimeout(() => location.reload(), 1200); return true;
  }
  CLOUD.wallet = r.j.wallet; return true;
}
/**
 * Asks the server to verify a REAL USDT payment on-chain and credit it. Returns null when the backend is unavailable or
 * payments are not configured on it (the caller then keeps its existing behaviour). Never fakes a confirmation.
 */
export async function serverVerifyTopup(kind: 'evm' | 'ton', body: any, wallet?: { eth: any; address: string }): Promise<null | { ok: boolean; pending?: boolean; review?: boolean; error?: string; coins?: number; grantId?: number; duplicate?: boolean }> {
  if (!token || !CLOUD.online) return null;
  if (kind === 'evm' && wallet && !CLOUD.wallet) { try { await linkWallet(wallet.eth, wallet.address); } catch { /* signature declined: server still binds by first claim */ } }
  try {
    const r = await call('POST', '/topup/' + kind, body, { timeout: 20000 });
    if (r.status === 503 || r.status === 401) return null;
    if (r.status === 429) return { ok: false, pending: true, error: 'rate limited' };
    return { ...r.j, pending: r.status === 202 || r.j.pending };
  } catch { return { ok: false, pending: true, error: 'server unreachable, retrying' }; }
}

// ---------------------------------------------------------------- in-game notices (announcements / events / ban)
let css = false;
function injectCss() {
  if (css) return; css = true;
  const s = document.createElement('style');
  s.textContent = `
  #mcc-notices{position:fixed;left:50%;transform:translateX(-50%);top:calc(var(--tg-safe-t,0px) + 132px);z-index:60;display:flex;flex-direction:column;gap:8px;width:min(440px,calc(100vw - 24px));pointer-events:none}
  .mcc-note{pointer-events:auto;display:flex;gap:10px;align-items:flex-start;padding:10px 12px 10px 14px;border-radius:16px;background:linear-gradient(180deg,#24396f,#172a57);color:#fff;
    border:2px solid rgba(255,255,255,.18);box-shadow:0 8px 24px rgba(10,16,40,.45);font-family:'Baloo 2',system-ui,sans-serif;animation:mccIn .35s cubic-bezier(.2,1.4,.4,1)}
  .mcc-note.event{background:linear-gradient(180deg,#7a3bd1,#4d2196)}
  .mcc-note b{font-family:'Lilita One','Baloo 2',sans-serif;font-weight:400;font-size:15px;letter-spacing:.3px;display:block}
  .mcc-note small{display:block;font-size:13px;line-height:1.3;opacity:.92;white-space:pre-line}
  .mcc-note .k{font-size:10px;letter-spacing:1.2px;opacity:.7;text-transform:uppercase}
  .mcc-note button{margin-left:auto;flex:none;border:0;background:rgba(255,255,255,.16);color:#fff;border-radius:12px;width:34px;height:34px;font-size:18px;cursor:pointer;position:relative}
  .mcc-note button::before{content:'';position:absolute;inset:-6px}
  body:has(.sheet.show) #mcc-notices{opacity:0;pointer-events:none;transition:opacity .2s}
  #mcc-notices .mcc-note:nth-child(n+2){display:none}
  @media (max-width:480px){#mcc-notices{top:calc(var(--tg-safe-t,0px) + 60px);width:calc(100vw - 24px)} .mcc-note small{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}}
  @media (orientation:landscape) and (max-height:520px){#mcc-notices{top:calc(var(--tg-safe-t,0px) + 56px);width:min(440px,calc(100vw - 300px))}}
  @keyframes mccIn{from{opacity:0;transform:translateY(-10px) scale(.96)}}
  #mcc-ban{position:fixed;inset:0;z-index:999;display:grid;place-items:center;background:rgba(8,12,30,.88);color:#fff;font-family:'Baloo 2',system-ui,sans-serif;text-align:center;padding:24px}
  #mcc-ban div{max-width:360px;background:#172a57;border:2px solid rgba(255,255,255,.15);border-radius:20px;padding:24px}
  #mcc-ban b{font-family:'Lilita One',sans-serif;font-weight:400;font-size:22px;display:block;margin-bottom:6px}`;
  document.head.appendChild(s);
}
const escH = (s: string) => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
function renderNotices() {
  if (!CLOUD.events.length || !document.body.classList.contains('playing') && !document.getElementById('hud')) return;
  const seen: number[] = JSON.parse(ls.get(K.ann) || '[]');
  const fresh = CLOUD.events.filter(e => !seen.includes(e.id)).slice(0, 2); if (!fresh.length) return;
  injectCss();
  let box = document.getElementById('mcc-notices'); if (!box) { box = document.createElement('div'); box.id = 'mcc-notices'; document.body.appendChild(box); }
  for (const e of fresh) {
    if (box.querySelector(`[data-id="${e.id}"]`)) continue;
    const el = document.createElement('div'); el.className = 'mcc-note ' + (e.kind === 'event' ? 'event' : ''); el.dataset.id = String(e.id);
    el.innerHTML = `<div><span class="k">${e.kind === 'event' ? 'Colony event' : 'Announcement'}</span><b>${escH(e.title)}</b>${e.body ? `<small>${escH(e.body)}</small>` : ''}</div><button aria-label="Dismiss">×</button>`;
    const dismiss = () => { if (!el.isConnected) return; const s: number[] = JSON.parse(ls.get(K.ann) || '[]'); if (!s.includes(e.id)) s.push(e.id); ls.set(K.ann, JSON.stringify(s.slice(-100))); el.style.transition = 'opacity .3s, transform .3s'; el.style.opacity = '0'; el.style.transform = 'translateY(-8px)'; setTimeout(() => el.remove(), 300); };
    el.querySelector('button')!.addEventListener('click', dismiss); setTimeout(dismiss, 20000); // auto-hide after 20 s (counts as seen)
    box.appendChild(el);
  }
}
function showBanned(reason?: string) {
  if (CLOUD.banned) return; CLOUD.banned = true; injectCss();
  const d = document.createElement('div'); d.id = 'mcc-ban';
  d.innerHTML = `<div><b>Account suspended</b><p>This colony account has been suspended${reason ? ': ' + escH(reason) : ''}.</p><p style="opacity:.7;font-size:13px">If you think this is a mistake, contact support.</p></div>`;
  document.body.appendChild(d);
}

// ---------------------------------------------------------------- guilds + referral info (server-backed, online only)
export interface GuildRow { id: number; name: string; tag: string; emblem: string; description: string; chest: number; chest_goal: number; member_cap: number; members: number; power: number; rank: number; me?: boolean; role?: string; donated?: number }
export interface GuildMember { id: number; name: string; level: number; value: number; role: string; donated: number; me?: boolean }
export const GUILD = {
  at: 0, loading: false, error: '',
  list: [] as GuildRow[], total: 0,
  mine: null as null | GuildRow, members: [] as GuildMember[], chestClaimed: false, chestMars: 25,
  settings: { createCost: 500, donate: 100, cap: 50, chestMars: 25, emblems: [] as string[] },
};
export const REFS = { at: 0, qualified: 0, rewarded: 0, invites: 0, tiers: [] as { n: number; label: string; claimed: string | null }[] };
export const cloudReady = () => CLOUD.online && !!token;
/** Generic authenticated call for game features (returns null when offline). */
export async function cloudCall(method: string, path: string, body?: any) {
  if (!CLOUD.online) return null;
  try { return await call(method, path, body, { timeout: 8000 }); } catch { return null; }
}
/** Refreshes guild list + my guild. Resolves true if anything changed. */
export async function refreshGuilds(): Promise<boolean> {
  if (!CLOUD.online || GUILD.loading) return false;
  GUILD.loading = true;
  try {
    const [l, m] = await Promise.all([call('GET', '/guilds/leaderboard?limit=30'), token ? call('GET', '/guilds/mine') : Promise.resolve(null as any)]);
    const g = await call('GET', '/guilds').catch(() => null);
    if (l.status !== 200) { GUILD.error = 'Guild server unavailable'; return true; }
    GUILD.list = l.j.rows || []; GUILD.error = '';
    if (g && g.status === 200) { GUILD.total = g.j.total; GUILD.settings = { ...GUILD.settings, ...(g.j.settings || {}) }; }
    if (m && m.status === 200) {
      GUILD.mine = m.j.guild || null; GUILD.members = m.j.members || []; GUILD.chestClaimed = !!m.j.chestClaimed; GUILD.chestMars = m.j.chestMars || 25;
      const want = GUILD.mine ? String(GUILD.mine.id) : null;
      if (S.guild !== want || (GUILD.mine && S.guildName !== GUILD.mine.name)) { S.guild = want; S.guildName = GUILD.mine?.name; if (GUILD.mine) { S.guildChest = GUILD.mine.chest; S.guildDonated = GUILD.mine.donated || 0; } save(); }
    }
    GUILD.at = Date.now(); return true;
  } catch { GUILD.error = 'Guild server unavailable'; return true; }
  finally { GUILD.loading = false; }
}
export async function refreshRefs(): Promise<boolean> {
  if (!cloudReady()) return false;
  const r = await cloudCall('GET', '/referrals'); if (!r || r.status !== 200) return false;
  Object.assign(REFS, { at: Date.now(), qualified: r.j.qualified || 0, rewarded: r.j.rewarded || 0, invites: r.j.invites || 0, tiers: r.j.tiers || [] });
  poll().catch(() => {}); // pick up any tier grant the server just issued
  return true;
}
