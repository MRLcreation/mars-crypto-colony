import { tgUser, inTelegram, cloudSave } from './telegram';
import { BUILDINGS, CROPS, ITEMS, ItemKey, LEVEL_XP, MAX_LEVEL, LEVELS, CATALOG, REGIONS, regionOf, MAP, MAP_MIN, MAP_MAX, ZONES, zoneOf, TECH, LAB_TIERS, TechEffect } from './data';

/** ?debug=1 (cheat panel, 8x timers, test hooks) only works in dev builds or test builds made with VITE_ALLOW_DEBUG=1
 *  (`npm run build:test`); the production build that Railway runs (`npm run build`) ignores it. */
export const DEBUG_ALLOWED = !!import.meta.env.DEV || import.meta.env.VITE_ALLOW_DEBUG === '1';
export const DEBUG = DEBUG_ALLOWED && new URLSearchParams(location.search).has('debug');
export const TIME_SCALE = DEBUG ? 8 : 1; // debug: timers run 8x faster
export const now = () => Date.now();
// Saves are keyed per Telegram user inside Telegram (several accounts can share one device).
export const SAVE_KEY = tgUser ? `mcc_save_v1_tg_${tgUser.id}` : 'mcc_save_v1';

export interface Obj { id: number; t: string; x: number; y: number; w: number; h: number;
  crop?: string; plantedAt?: number; growMs?: number;          // plots
  fedAt?: number; milkAt?: number;                              // pens
  queue?: { endAt: number; dur: number }[];                     // factories
  lastCollect?: number;                                         // mining
  builtAt?: number; land?: string;
  tier?: number;                                                // research lab tier (1..3)
}
export interface Order { id: number; req: Partial<Record<ItemKey, number>>; coins: number; xp: number; mars: number; from: string; readyAt: number }
export interface InvItem { uid: number; cat: string; placed?: boolean; assigned?: boolean; listed?: { price: number; at: number; sellAt: number } }
export interface Tx { id: string; kind: 'topup' | 'game'; label: string; amount: string; at: number;
  status?: 'awaiting' | 'pending' | 'confirming' | 'success' | 'failed' | 'rejected'; hash?: string; net?: string; coins?: number; usdt?: number; from?: string; note?: string; order?: string; qid?: string }

export interface State {
  pendXp?: number; // delivery XP waiting for the drone to land (applied on the next boot if the page was closed)
  v: number; name: string; coins: number; mars: number; xp: number; level: number;
  items: Record<ItemKey, number>; objects: Obj[]; owned: string[]; nextId: number;
  orders: Order[]; daily: { date: string; prog: Record<string, number>; claimed: Record<string, boolean> };
  stats: Record<string, number>; inv: InvItem[]; sold: Record<string, number>;
  txs: Tx[]; credited: Record<string, boolean>; netKey: string;
  tutorial: number; sound: boolean; guild: string | null; guildChest: number; guildDonated: number;
  /** first-time guide: step id ('plant'..'done'), seen flags, optional replay */
  guide?: string; guideSeen?: string[]; guideAck?: string[]; guideReplay?: boolean; sawWallet?: boolean;
  refCode: string; refClaimed: Record<string, boolean>; invites: number; season: number;
  deeds: { x: number; y: number; cat: string }[];
  /** highest level whose map zone has been revealed (fog cleared) */
  revealed?: number;
  /** research: points, last accrual time, finished techs, the one active research (claimable once endAt passes) */
  rp: number; rpAt: number; research: { done: string[]; active: { id: string; endAt: number; dur: number } | null };
  lastSeed?: string; boughtListings?: string[]; guildName?: string; chestClaimed?: boolean; seasonClaimed?: number[];
  shuttle: boolean; startedAt: number; levelStartAt: number; seenLevel: number;
  savedAt?: number; tgId?: number;
}

export function freshState(): State {
  const owned: string[] = [];
  for (let i = 6; i <= 11; i++) for (let j = 6; j <= 11; j++) owned.push(i + ',' + j);
  const s: State = {
    v: 1, name: tgUser ? (tgUser.first_name || tgUser.username || 'Commander').slice(0, 18) : 'Commander', tgId: tgUser?.id, coins: 1250, mars: 48, xp: 0, level: 1,
    items: { wheat: 0, corn: 0, carrot: 0, milk: 0, bread: 0, cheese: 0, juice: 0, ore: 0, ice: 0 },
    rp: 0, rpAt: now(), research: { done: [], active: null },
    objects: [], owned, nextId: 1, orders: [], daily: { date: '', prog: {}, claimed: {} },
    stats: { harvested: 0, deliveries: 0, produced: 0, milk: 0, earned: 0 }, inv: [], sold: {},
    txs: [], credited: {}, netKey: inTelegram ? 'ton' : 'bsc', tutorial: 0, revealed: 1, sound: true, guild: null, guildChest: 0, guildDonated: 0,
    refCode: tgUser ? 'ref_' + tgUser.id : 'MRL-' + Math.random().toString(36).slice(2, 7).toUpperCase(), refClaimed: {}, invites: 0, season: 0,
    deeds: [], shuttle: false, startedAt: now(), levelStartAt: now(), seenLevel: 1,
  };
  const add = (t: string, x: number, y: number) => { const b = BUILDINGS[t]; s.objects.push({ id: s.nextId++, t, x, y, w: b.w, h: b.h, builtAt: 0 }); };
  add('hq', 10, 10);
  add('plot', 6, 6); add('plot', 7, 6); add('plot', 6, 7); add('plot', 7, 7);
  // decorative crystal rocks outside the starting land
  for (const [x, y] of [[4, 12], [13, 5], [2, 9], [15, 14], [9, 2], [12, 16], [1, 3], [16, 8], [5, 15], [14, 1]]) add('rocks', x, y);
  return s;
}

export let S: State = load();
function load(): State {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) { const d = JSON.parse(raw); if (d && d.v === 1) return migrate(d); }
  } catch (e) { console.warn('save load failed', e); }
  return freshState();
}
/** fills in fields added after a save was written (reveal progress, research, new item kinds) */
function migrate(d: any): State {
  if (d.revealed == null) d.revealed = d.level || 1;
  const f = freshState(); d.items = { ...f.items, ...(d.items || {}) };
  if (!d.research) d.research = { done: [], active: null }; if (d.rp == null) d.rp = 0; if (!d.rpAt) d.rpAt = now();
  if (!d.guide) {
    const map: Record<number, string> = { 0: 'plant', 1: 'harvest', 2: 'deliver-open', 3: 'done', 10: 'build-lab', 11: 'research-open', 12: 'done', 99: 'done' };
    d.guide = map[d.tutorial] || (d.tutorial >= 99 ? 'done' : 'plant');
  }
  if (!d.guideSeen) d.guideSeen = [];
  return Object.assign(f, d);
}
let lastBody = '';
/** Persist the save. Skipped when nothing changed since the last write (the 5 s autosave used to bump savedAt every
 *  time, which marked the save dirty and re-pushed an identical state to the server every ~10 s). */
export function save() {
  const prev = S.savedAt; S.savedAt = 0; const body = JSON.stringify(S); S.savedAt = prev;
  if (body === lastBody) return; lastBody = body;
  S.savedAt = now(); const json = JSON.stringify(S);
  try { localStorage.setItem(SAVE_KEY, json); } catch {}
  cloudSave(json); // Telegram CloudStorage sync (no-op outside Telegram)
}
/** Replace the in-memory save (used when Telegram CloudStorage holds a newer save than this device). */
export function replaceState(d: any) { if (d && d.v === 1) { lastBody = ''; S = migrate(d); try { localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch {} } }
/** Fog-of-war zones: tile is revealed once its zone level <= S.revealed */
export const isRevealed = (i: number, j: number) => { const z = zoneOf(i, j); return z >= 0 && ZONES[z].level <= (S.revealed || 1); };
export function resetSave() { localStorage.removeItem(SAVE_KEY); S = freshState(); save(); location.reload(); }

// ---------- tiny event bus ----------
type Fn = (...a: any[]) => void;
const subs: Record<string, Fn[]> = {};
export const on = (e: string, f: Fn) => ((subs[e] ||= []).push(f));
export const emit = (e: string, ...a: any[]) => (subs[e] || []).forEach(f => f(...a));

// ---------- derived ----------
export const ROADS = new Set<string>();
for (let k = MAP_MIN; k < MAP_MAX; k++) { ROADS.add('9,' + k); ROADS.add(k + ',9'); }
export const isRoad = (i: number, j: number) => ROADS.has(i + ',' + j);
export const count = (t: string) => S.objects.filter(o => o.t === t).length;
export const storageCap = () => S.objects.reduce((a, o) => a + (BUILDINGS[o.t].storage || 0), 0);
export const storageUsed = () => Object.values(S.items).reduce((a, b) => a + b, 0);
export const population = () => S.objects.reduce((a, o) => a + (BUILDINGS[o.t].pop || 0), 0) + S.inv.filter(i => i.assigned && CATALOG.find(c => c.id === i.cat)?.tab === 'Colonists').length;
export const regionUnlocked = (r: number) => S.level >= REGIONS[r].level;
let ownSet = new Set<string>(), ownSrc: string[] | null = null, ownLen = -1;
/** owned-tile test through a Set (rebuilt when tiles are bought); was a linear scan per call */
export const isOwned = (i: number, j: number) => { if (ownSrc !== S.owned || ownLen !== S.owned.length) { ownSet = new Set(S.owned); ownSrc = S.owned; ownLen = S.owned.length; } return ownSet.has(i + ',' + j); };
export const onDeed = (i: number, j: number) => S.deeds.some(d => i >= d.x && i < d.x + 2 && j >= d.y && j < d.y + 2);
export function effect(kind: string) {
  let v = 0;
  for (const it of S.inv) { const c = CATALOG.find(c => c.id === it.cat); if (!c?.effect || c.effect.kind !== kind) continue;
    const needsAssign = c.tab === 'Colonists' || c.tab === 'Robot Workers';
    if (!needsAssign || it.assigned) v += c.effect.v; }
  return v;
}
// ---------- research effects (summed over finished techs) ----------
export function rs(kind: TechEffect) { let v = 0; for (const id of S.research.done) { const t = TECH.find(x => x.id === id); if (t) for (const [k, n] of t.fx) if (k === kind) v += n; } return v; }
export const hasTech = (id: string) => S.research.done.includes(id);
export const labObj = () => S.objects.find(o => o.t === 'lab');
/** Research Points per real minute from the lab tier (+50% with a Tech Hub) */
export const rpPerMin = () => { const l = labObj(); if (!l) return 0; return LAB_TIERS[(l.tier || 1) - 1].rp * (count('techhub') ? 1.5 : 1); };
export const researchSpeed = () => 1 + (count('techhub') ? 0.15 : 0);
export const researchMs = (id: string) => TECH.find(t => t.id === id)!.time * 1000 / TIME_SCALE / researchSpeed();
let rpFrac = 0;
/** passive RP from the lab (also while away, capped at 8 hours) */
export function accrueRP() {
  const t = now(); const dt = Math.min(8 * 3600e3, Math.max(0, t - (S.rpAt || t))); S.rpAt = t; const r = rpPerMin(); if (!r) return;
  rpFrac += dt / 60000 * r * TIME_SCALE; const whole = Math.floor(rpFrac); if (whole >= 1) { rpFrac -= whole; S.rp += whole; bump('rp', whole); emit('hud'); }
}
export const penMax = () => (BUILDINGS.pen.max || 3) + rs('pens');
export const factorySpeed = () => 1 + 0.05 * count('habitat') + 0.1 * count('biodome') + effect('factory') / 100 + rs('factory') / 100;
export const cropSpeed = () => 1 + (count('dome') ? 0.2 : 0) + effect('crop') / 100 + rs('crop') / 100;
export const deliveryMul = () => 1 + (count('rocketpad') ? 0.2 : 0) + effect('delivery') / 100 + rs('delivery') / 100;
export const miningRate = () => (2 * (1 + 0.5 * count('datacenter') + effect('mining') / 100 + rs('mining') / 100)) / 60000; // MARS per ms per facility
export const colonyValue = () => {
  let v = S.coins * 0.2 + S.mars * 25 + S.level * 800 + S.owned.length * 120;
  for (const o of S.objects) v += (BUILDINGS[o.t].cost || 0) * 0.8 + (BUILDINGS[o.t].costMars || 0) * 20;
  for (const it of S.inv) { const c = CATALOG.find(c => c.id === it.cat)!; v += c.cur === 'mars' ? c.price * 25 : c.price; }
  return Math.round(v * (1 + effect('value') / 100 + 0.05 * count('defense') + 0.01 * (count('lamp') + count('beacon') + count('shrub')) + 0.02 * count('crystals')));
};
export const xpForNext = () => (S.level >= MAX_LEVEL ? LEVEL_XP[MAX_LEVEL - 1] : LEVEL_XP[S.level]);
export const xpForCur = () => LEVEL_XP[S.level - 1];

// ---------- economy ops ----------
export function addCoins(n: number, label?: string) {
  S.coins = Math.max(0, Math.round(S.coins + n)); if (n > 0) S.stats.earned += n;
  if (label) logGame(label, `${n > 0 ? '+' : ''}${n} coins`);
  emit('hud');
}
export function addMars(n: number, label?: string) {
  S.mars = Math.round((S.mars + n) * 100) / 100;
  if (label) logGame(label, `${n > 0 ? '+' : ''}${n} MARS`);
  emit('hud');
}
export function logGame(label: string, amount: string) {
  S.txs.unshift({ id: 'g' + now() + Math.random().toString(36).slice(2, 5), kind: 'game', label, amount, at: now() });
  if (S.txs.length > 120) {
    // never drop real top-up records
    const top = S.txs.filter(t => t.kind === 'topup'); const game = S.txs.filter(t => t.kind === 'game').slice(0, 100);
    S.txs = [...top, ...game].sort((a, b) => b.at - a.at);
  }
}
export function addXp(n: number) {
  if (S.level >= MAX_LEVEL) { S.xp += n; emit('hud'); return; }
  S.xp += n;
  while (S.level < MAX_LEVEL && S.xp >= LEVEL_XP[S.level]) {
    S.level++;
    const L = LEVELS[S.level - 1];
    S.coins += L.reward; S.mars += L.mars;
    logGame(`Level ${S.level} reward`, `+${L.reward} coins, +${L.mars} MARS`);
    emit('levelup', S.level);
  }
  emit('hud');
}
export function canStore(n: number) { return storageUsed() + n <= storageCap(); }
export function addItem(k: ItemKey, n: number) { S.items[k] = Math.max(0, (S.items[k] || 0) + n); emit('hud'); }
export function hasItems(req: Partial<Record<ItemKey, number>>) { return Object.entries(req).every(([k, v]) => (S.items[k as ItemKey] || 0) >= (v || 0)); }
export function takeItems(req: Partial<Record<ItemKey, number>>) { for (const [k, v] of Object.entries(req)) addItem(k as ItemKey, -(v || 0)); }
export function missing(req: Partial<Record<ItemKey, number>>) {
  const m: string[] = []; for (const [k, v] of Object.entries(req)) { const d = (v || 0) - (S.items[k as ItemKey] || 0); if (d > 0) m.push(`${d} ${ITEMS[k as ItemKey].name}`); } return m.join(', ');
}

// ---------- daily missions ----------
export const DAILY = [
  { key: 'harvest', name: 'Harvest 10 crops', goal: 10, coins: 120, mars: 3, icon: 'wheat' },
  { key: 'deliver', name: 'Complete 3 drone deliveries', goal: 3, coins: 200, mars: 5, icon: 'hf_drone' },
  { key: 'produce', name: 'Produce 4 factory goods', goal: 4, coins: 150, mars: 4, icon: 'bread' },
  { key: 'market', name: 'Visit the NFT Marketplace', goal: 1, coins: 50, mars: 2, icon: 'token' },
  { key: 'invite', name: 'Invite a friend (share referral link)', goal: 1, coins: 100, mars: 5, icon: 'colonist_sci' },
  { key: 'milk', name: 'Collect milk 2 times', goal: 2, coins: 90, mars: 2, icon: 'milk' },
  { key: 'research', name: 'Complete a research project', goal: 1, coins: 150, mars: 4, icon: 'i_rp', level: 2 },
  { key: 'rp', name: 'Earn 30 Research Points', goal: 30, coins: 80, mars: 2, icon: 'i_rp', level: 2 },
];
export const todayKey = () => new Date().toISOString().slice(0, 10);
export function ensureDaily() { if (S.daily.date !== todayKey()) S.daily = { date: todayKey(), prog: {}, claimed: {} }; }
export function bump(key: string, n = 1) {
  ensureDaily(); const d = DAILY.find(d => d.key === key);
  const before = S.daily.prog[key] || 0; S.daily.prog[key] = before + n;
  if (d && before < d.goal && before + n >= d.goal) emit('toast', `Daily mission complete: ${d.name}`, 'mission');
  if (key === 'harvest') S.season += n;
  emit('quests');
}

// ---------- orders ----------
const FROM = ['Phobos Station', 'Olympus Base', 'Deimos Market', 'Valles Hub', 'Polar Lab', 'Crater Café', 'Rover Depot', 'DAO Kitchen'];
export function availableItems(): ItemKey[] {
  const a: ItemKey[] = ['wheat'];
  if (S.level >= 2) a.push('corn');
  if (S.level >= 3) a.push('carrot');
  if (count('pen')) a.push('milk');
  if (count('bakery')) a.push('bread');
  if (count('dairy')) a.push('cheese');
  if (count('juicer')) a.push('juice');
  if (hasTech('min2') && count('mining')) a.push('ore');
  if (hasTech('min4') && count('mining')) a.push('ice');
  return a;
}
export function makeOrder(): Order {
  // balance: an item already asked for by 2+ open orders is left out of new ones (when there is a choice), so a slow
  // item (milk from one goat pen, say) cannot slowly take over the whole order board
  const all = availableItems(); const busy = (k: ItemKey) => S.orders.filter(o => o.req[k]).length >= 2;
  const av = all.filter(k => !busy(k)).length ? all.filter(k => !busy(k)) : all; const req: Partial<Record<ItemKey, number>> = {};
  const kinds = Math.min(av.length, 1 + Math.floor(Math.random() * Math.min(3, av.length)));
  const pool = [...av].sort(() => Math.random() - 0.5).slice(0, kinds);
  let val = 0;
  for (const k of pool) { const base = ITEMS[k].sell; const q = Math.max(1, Math.round((2 + Math.random() * 4) * (12 / (base + 6)))); req[k] = q; val += q * base; }
  const coins = Math.round(val * 1.6 + 10);
  return { id: S.nextId++, req, coins, xp: Math.max(3, Math.round(val / 6)), mars: Math.random() < 0.35 ? Math.max(1, Math.round(val / 40)) : 0, from: FROM[Math.floor(Math.random() * FROM.length)], readyAt: 0 };
}
export const orderSlots = () => 3 + (count('rocketpad') ? 1 : 0) + rs('orders');
export const mineCap = () => 20 + rs('minecap');
export function fillOrders() {
  while (S.orders.length < orderSlots()) S.orders.push(makeOrder());
}
export const fmtTime = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000)); if (s < 60) return s + 's';
  const m = Math.floor(s / 60); if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60); if (h < 24) return `${h}h ${m % 60}m`; return `${Math.floor(h / 24)}d ${h % 24}h`;
};
export const fmt = (n: number) => Math.floor(n).toLocaleString('en-US');
export const cropTimeMs = (crop: string, land?: boolean) => (CROPS[crop].time * 1000) / TIME_SCALE / (cropSpeed() + (land ? 0.25 : 0));
export const regionAt = regionOf;
