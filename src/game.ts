import { A, BUILDINGS, BUILD_ORDER, CATALOG, CROPS, GUILDS, DEMO_NAMES, ITEMS, ItemKey, LEVELS, LEVEL_XP, MARKET_TABS, MAX_LEVEL, RARITY_COLORS, REGIONS, regionOf, CatItem } from './data';
import { S, save, on, emit, now, DEBUG, TIME_SCALE, Obj, addCoins, addMars, addXp, addItem, canStore, storageCap, storageUsed, population, count, colonyValue,
  hasItems, takeItems, missing, fillOrders, fmt, fmtTime, cropTimeMs, factorySpeed, deliveryMul, miningRate, effect, ensureDaily, bump, DAILY, isOwned, regionUnlocked,
  isRoad, onDeed, xpForCur, xpForNext, resetSave, makeOrder, Tx } from './state';
import { W, iso, objCenter, objAt, floatText, sparks, ring, dustPuff, launchDrone, confettiBurst, focusOn, placementValid, syncAgents, w2s } from './world';
import { WAL, connect, disconnect, hasWallet, refreshBalance, switchNetwork, payUsdt, shortAddr, treasuryOk, walletName, explorerTx } from './wallet';
import { NETWORKS, TOPUP_PACKAGES, netByKey, TREASURY_ADDRESS } from './config';
import { sfx } from './sound';

const $ = (s: string) => document.querySelector(s) as HTMLElement;
const ic = (n: string, cls = 'ic') => `<img class="${cls}" src="${A(n)}" alt="" draggable="false">`;
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const cur = (c: 'coins' | 'mars', n: number) => `${ic(c === 'coins' ? 'coin' : 'token', 'ic sm')}${fmt(n)}`;

// =============================== HUD ===============================
export function buildHud() {
  $('#hud').innerHTML = `
  <div class="hud-row">
    <div class="pill lvl" data-a="profile"><div class="star"><span id="h-lvl">1</span></div><div class="xpbar"><i id="h-xp"></i></div></div>
    <div class="pill" data-a="storage" id="h-coins-pill">${ic('coin')}<b id="h-coins">0</b><span class="plus" data-a="wallet">+</span></div>
    <div class="pill mars" data-a="mars-info" id="h-mars-pill">${ic('token')}<b id="h-mars">0</b><span class="plus" data-a="market">+</span></div>
  </div>
  <div class="hud-row r2">
    <div class="pill usdt" data-a="wallet">${ic('usdt')}<b id="h-usdt">--</b></div>
    <div class="chip" data-a="networks" id="h-net"></div>
    <div class="pill sm" data-a="storage" id="h-store-pill">📦 <b id="h-store">0/60</b></div>
    <div class="pill sm" data-a="profile">👩‍🚀 <b id="h-pop">2</b></div>
    <button class="btn-wallet" data-a="wallet" id="h-wallet">Connect Wallet</button>
  </div>`;
  $('#side').innerHTML = `
    <button class="round" data-a="map" title="Mars regions">🗺️</button>
    <button class="round" data-a="sound" id="b-sound" title="Sound">🔊</button>
    <button class="round" data-a="history" title="Transactions">🧾</button>
    ${DEBUG ? '<button class="round dbg" data-a="debug" title="Debug">🐞</button>' : ''}`;
  $('#nav').innerHTML = [['colony', '🏠', 'Colony'], ['market', '💎', 'Market'], ['missions', '🎯', 'Missions'], ['wallet', '👛', 'Wallet'], ['community', '🏆', 'Community']]
    .map(([k, e, l]) => `<button data-a="${k}" data-nav="${k}"><span class="e">${e}</span><span>${l}</span><i class="dot" id="dot-${k}"></i></button>`).join('');
  $('#buildBtn').innerHTML = `<span class="hammer">🔨</span><span>Build</span>`;
  updateHud();
}
let lastCoins = -1;
export function updateHud() {
  $('#h-lvl').textContent = String(S.level);
  const span = xpForNext() - xpForCur(); $('#h-xp').style.width = (S.level >= MAX_LEVEL ? 100 : Math.min(100, ((S.xp - xpForCur()) / span) * 100)) + '%';
  $('#h-coins').textContent = fmt(S.coins); $('#h-mars').textContent = fmt(S.mars);
  if (lastCoins >= 0 && S.coins !== lastCoins) bumpEl('#h-coins-pill'); lastCoins = S.coins;
  $('#h-store').textContent = `${storageUsed()}/${storageCap()}`;
  $('#h-store-pill').classList.toggle('full', storageUsed() >= storageCap());
  $('#h-pop').textContent = String(population());
  const n = netByKey(S.netKey);
  $('#h-net').innerHTML = `<i style="background:${n.color}"></i>${innerWidth < 500 ? n.short : n.name}${WAL.address && WAL.chainId !== n.chainId ? ' ⚠️' : ''}`;
  $('#h-usdt').textContent = WAL.address ? (WAL.loading ? '…' : WAL.usdt ?? '--') : '--';
  const wb = $('#h-wallet'); wb.textContent = WAL.address ? shortAddr(WAL.address) : (innerWidth < 500 ? 'Connect' : 'Connect Wallet'); wb.classList.toggle('on', !!WAL.address);
  $('#b-sound').textContent = S.sound ? '🔊' : '🔇';
  ensureDaily();
  $('#dot-missions').classList.toggle('show', DAILY.some(d => (S.daily.prog[d.key] || 0) >= d.goal && !S.daily.claimed[d.key]) || S.orders.some(o => hasItems(o.req)));
  renderQuests();
}
function bumpEl(sel: string) { const e = $(sel); if (!e) return; e.classList.remove('bump'); void e.offsetWidth; e.classList.add('bump'); }

function renderQuests() {
  const slots: string[] = [];
  const tut = TUT[S.tutorial]; if (tut) slots.push(`<div class="q tut" data-a="tut-focus">${ic(tut.icon)}<div><b>${tut.short}</b><small>Tutorial</small></div></div>`);
  for (const o of S.orders) { if (slots.length >= 3) break;
    const [k, v] = Object.entries(o.req)[0] as [ItemKey, number]; const have = Math.min(v, S.items[k]);
    const ready = hasItems(o.req);
    slots.push(`<div class="q ${ready ? 'ready' : ''}" data-a="missions">${ic(ITEMS[k].icon)}<div><b>${have}/${v}</b><small>${Object.keys(o.req).length > 1 ? '+' + (Object.keys(o.req).length - 1) + ' more' : o.from}</small></div>${ready ? '<em>✓</em>' : ''}</div>`); }
  const html = slots.join(''); const q = $('#quests'); if (q.innerHTML !== html) q.innerHTML = html;
}

// =============================== toasts / fx ===============================
export function toast(msg: string, kind = 'info') {
  const el = document.createElement('div'); el.className = 'toast ' + kind;
  const icon = ({ mars: ic('token'), mission: '🎯', usdt: ic('usdt'), built: '🏗️', coin: ic('coin'), sold: '💎' } as any)[kind] ?? '';
  el.innerHTML = `${icon}<span>${esc(msg)}</span>`; $('#toasts').appendChild(el);
  while ($('#toasts').children.length > 3) $('#toasts').firstElementChild!.remove();
  setTimeout(() => el.classList.add('out'), kind === 'need' ? 1600 : 2600); setTimeout(() => el.remove(), 3200);
}
on('toast', (m: string, k: string) => { toast(m, k); if (k === 'mars') sfx('mars'); if (k === 'mission') sfx('coin'); });
on('hud', () => updateHud()); on('quests', () => updateHud());
on('wallet', () => { updateHud(); if (openPanel === 'wallet') renderPanel(); });
on('txs', () => { if (openPanel === 'wallet' || openPanel === 'history') renderPanel(); });
on('coinburst', (n: number) => flyIcons('coin', W.vw / 2, W.vh / 2, '#h-coins-pill', Math.min(18, 6 + Math.floor(n / 300))));

/** Fly item icons from a screen point to a HUD element in an arc (like the reference video). */
export function flyIcons(icon: string, sx: number, sy: number, target: string, n = 6) {
  const t = $(target); if (!t) return; const r = t.getBoundingClientRect(); const tx = r.left + 18, ty = r.top + r.height / 2;
  for (let k = 0; k < n; k++) {
    const el = document.createElement('img'); el.src = A(icon); el.className = 'fly';
    const ox = sx + (Math.random() - 0.5) * 50, oy = sy + (Math.random() - 0.5) * 30; el.style.left = ox + 'px'; el.style.top = oy + 'px';
    document.body.appendChild(el); const mx = (ox + tx) / 2 + (Math.random() - 0.5) * 120, my = Math.min(oy, ty) - 80 - Math.random() * 60;
    el.animate([{ transform: 'translate(-50%,-50%) scale(.6)', offset: 0 }, { transform: `translate(${mx - ox - 20}px,${my - oy - 20}px) scale(1.15)`, offset: 0.45 }, { transform: `translate(${tx - ox - 20}px,${ty - oy - 20}px) scale(.7)`, offset: 1 }],
      { duration: 700 + k * 45, easing: 'cubic-bezier(.5,0,.6,1)', delay: k * 40, fill: 'forwards' }).onfinish = () => { el.remove(); bumpEl(target); };
  }
}
const objScreen = (o: Obj) => { const c = objCenter(o); return w2s(c.x, c.y - 40); };

// =============================== world interactions ===============================
on('tapObj', (o: Obj, viaBubble: boolean) => { sfx('tap'); handleObj(o, viaBubble); });
on('tapTile', (i: number, j: number) => {
  W.sel = null; if (i < 0 || j < 0 || i >= 18 || j >= 18) return; const r = regionOf(i, j);
  if (!regionUnlocked(r)) { toast(`🔒 ${REGIONS[r].name} unlocks at level ${REGIONS[r].level}`, 'need'); sfx('error'); return; }
  if (isRoad(i, j)) return;
  if (!isOwned(i, j)) { landPrompt(i, j); return; }
  W.highlight = { i, j, until: performance.now() + 600 };
});
on('placeMove', (i: number, j: number) => { if (!W.place) return; W.place.i = Math.max(0, Math.min(17, i)); W.place.j = Math.max(0, Math.min(17, j)); updatePlaceBar(); });

function handleObj(o: Obj, viaBubble: boolean) {
  const t = now();
  if (o.t === 'plot') {
    if (!o.crop) { W.sel = o; openPanel_('plant', o); return; }
    if (t >= (o.plantedAt || 0) + (o.growMs || 0)) { harvestWave(o); return; }
    W.sel = o; toast(`${ITEMS[CROPS[o.crop].item].name} ready in ${fmtTime((o.plantedAt || 0) + (o.growMs || 0) - t)}`); return;
  }
  W.sel = o;
  if (o.t === 'pen') {
    if (o.milkAt && t >= o.milkAt) { collectMilk(o); return; }
    if (!o.milkAt) { feedGoats(o); return; }
    toast(`🐐 Goats are making milk… ${fmtTime(o.milkAt - t)}`); return;
  }
  if (o.queue) {
    if (o.queue.some(q => q.endAt <= t) && viaBubble) { collectFactory(o); return; }
    openPanel_('factory', o); return;
  }
  if (o.t === 'mining') { collectMining(o); return; }
  if (o.t === 'hq') { openPanel_('missions'); return; }
  if (o.t === 'spaceport' && S.shuttle) { toast('🚀 The first interplanetary shuttle has landed here!'); return; }
  openPanel_('info', o);
}

function harvestWave(first: Obj) {
  const t = now(); const ready = S.objects.filter(o => o.t === 'plot' && o.crop === first.crop && o.plantedAt && t >= o.plantedAt + (o.growMs || 0));
  const c0 = objCenter(first); ready.sort((a, b) => { const A1 = objCenter(a), B1 = objCenter(b); return Math.hypot(A1.x - c0.x, A1.y - c0.y) - Math.hypot(B1.x - c0.x, B1.y - c0.y); });
  let k = 0, any = false;
  for (const o of ready) {
    const cd = CROPS[o.crop!]; let qty = cd.yield; if (Math.random() < effect('yield') / 100 + (onDeed(o.x, o.y) ? 0.1 : 0)) qty++;
    if (!canStore(qty)) { toast('Need more storage! Build a Warehouse or deliver goods.', 'need'); sfx('error'); break; }
    any = true; const item = cd.item; const oo = o;
    o.crop = undefined; o.plantedAt = undefined; addItem(item, qty); S.stats.harvested += qty;
    setTimeout(() => {
      const c = objCenter(oo); floatText(c.x, c.y - 40, `+${qty}`, '#fff'); sparks(c.x, c.y - 20, 10, '#ffe27a');
      const s = objScreen(oo); flyIcons(ITEMS[item].icon, s.x, s.y, '#h-store-pill', 2); sfx('harvest');
    }, k * 110);
    addXp(cd.xp); bump('harvest', qty); k++;
  }
  if (any) { if (S.tutorial === 1) tutNext(); save(); }
}
function plant(o: Obj, crop: string) {
  const cd = CROPS[crop]; if (S.level < cd.level || o.crop) return;
  if (S.coins < cd.seed) { toast(`Need more: ${cd.seed - S.coins} coins`, 'need'); sfx('error'); return; }
  addCoins(-cd.seed); o.crop = crop; o.plantedAt = now();
  o.growMs = S.tutorial <= 1 && crop === 'wheat' ? 6000 / TIME_SCALE : cropTimeMs(crop, onDeed(o.x, o.y));
  const c = objCenter(o); floatText(c.x, c.y - 30, `-${cd.seed}`, '#ffd54a', 18); sfx('plant');
  S.lastSeed = crop;
  if (S.tutorial === 0) tutNext(); save();
}
function plantAllEmpty(crop: string) {
  const empties = S.objects.filter(o => o.t === 'plot' && !o.crop); let n = 0;
  for (const o of empties) { if (S.coins < CROPS[crop].seed) break; plant(o, crop); n++; }
  if (n) toast(`Planted ${n} plots`); closePanel();
}
function feedGoats(o: Obj) {
  let cost: Partial<Record<ItemKey, number>> | null = null;
  if (S.items.corn >= 1) cost = { corn: 1 }; else if (S.items.wheat >= 2) cost = { wheat: 2 };
  if (!cost) { toast('Need more: 1 Corn (or 2 Wheat) to feed goats', 'need'); sfx('error'); return; }
  takeItems(cost); o.fedAt = now(); o.milkAt = now() + 40000 / TIME_SCALE / factorySpeed();
  const c = objCenter(o); floatText(c.x, c.y - 60, 'Yum!', '#bef264'); sparks(c.x, c.y - 30, 8, '#bef264'); sfx('plant'); save();
}
function collectMilk(o: Obj) {
  if (!canStore(2)) { toast('Need more storage!', 'need'); sfx('error'); return; }
  addItem('milk', 2); o.fedAt = undefined; o.milkAt = undefined; S.stats.milk++; bump('milk'); addXp(4);
  const c = objCenter(o); floatText(c.x, c.y - 60, '+2', '#fff'); const s = objScreen(o); flyIcons('milk', s.x, s.y, '#h-store-pill', 2); sfx('harvest'); save();
}
const qSlots = () => 3 + (S.level >= 8 ? 1 : 0);
function startJob(o: Obj) {
  const r = BUILDINGS[o.t].recipe!; const q = o.queue!;
  if (q.length >= qSlots()) { toast('Production queue is full', 'need'); sfx('error'); return; }
  if (!hasItems(r.in)) { toast('Need more: ' + missing(r.in), 'need'); sfx('error'); return; }
  takeItems(r.in); const dur = (r.time * 1000) / TIME_SCALE / factorySpeed(); const lastEnd = q.length ? q[q.length - 1].endAt : now();
  q.push({ endAt: Math.max(now(), lastEnd) + dur, dur }); sfx('plant'); save(); renderPanel();
}
function collectFactory(o: Obj) {
  const r = BUILDINGS[o.t].recipe!; const t = now(); const done = o.queue!.filter(q => q.endAt <= t).length;
  let n = 0; while (n < done && canStore(r.outQty * (n + 1))) n++;
  if (!n) { if (done) { toast('Need more storage!', 'need'); sfx('error'); } return; }
  o.queue!.splice(0, n); addItem(r.out, n * r.outQty); S.stats.produced += n; bump('produce', n); addXp(r.xp * n);
  const c = objCenter(o); floatText(c.x, c.y - 80, `+${n * r.outQty}`, '#fff'); sparks(c.x, c.y - 60, 12); const s = objScreen(o); flyIcons(ITEMS[r.out].icon, s.x, s.y, '#h-store-pill', Math.min(5, n + 1));
  sfx('harvest'); save(); if (openPanel === 'factory') renderPanel();
}
function collectMining(o: Obj) {
  const t = now(); const rate = miningRate() * TIME_SCALE; const amt = Math.min(20, (t - (o.lastCollect || t)) * rate); const whole = Math.floor(amt);
  if (whole < 1) { openPanel_('info', o); return; }
  o.lastCollect = t - (amt - whole) / rate; addMars(whole, 'Mining payout'); addXp(whole * 2);
  const c = objCenter(o); floatText(c.x, c.y - 90, `+${whole} MARS`, '#7ff3ff', 24); ring(c.x, c.y, '#22d3ee'); sparks(c.x, c.y - 80, 14, '#67e8f9');
  const s = objScreen(o); flyIcons('token', s.x, s.y, '#h-mars-pill', Math.min(8, whole + 2)); toast(`Mining payout: +${whole} MARS (in-game token)`, 'mars'); save();
}

// ---------- land ----------
const landCost = () => 120 + Math.max(0, S.owned.length - 36) * 18;
function landPrompt(i: number, j: number) {
  W.highlight = { i, j, until: performance.now() + 4000 };
  openSheet(`<h2>Expand farmland</h2><div class="center">${ic('land', 'art')}<p>Claim this Martian land tile in <b>${REGIONS[regionOf(i, j)].name}</b> to build and farm on it.</p>
   <button class="btn primary big" data-a="buy-land" data-i="${i}" data-j="${j}">Buy for ${cur('coins', landCost())}</button>
   <p class="muted tiny">Want premium land? Land deed collectibles in the Market give +25% crop speed.</p></div>`, 'land');
}
function buyLand(i: number, j: number) {
  const N = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const adj = N.some(([a, b]) => isOwned(i + a, j + b) || (isRoad(i + a, j + b) && N.some(([c, d]) => isOwned(i + a + c, j + b + d))));
  if (!adj) { toast('Land must connect to your colony', 'need'); sfx('error'); return; }
  const c = landCost(); if (S.coins < c) { toast(`Need more: ${fmt(c - S.coins)} coins`, 'need'); sfx('error'); return; }
  addCoins(-c, 'Bought land tile'); S.owned.push(i + ',' + j); const p = iso(i + 0.5, j + 0.5); ring(p.x, p.y, '#fde68a'); sparks(p.x, p.y, 12); sfx('build'); addXp(3); save(); closePanel();
}

// ---------- placement ----------
export function startPlace(t: string, deed?: string, nftUid?: number) {
  closePanel(); const b = BUILDINGS[t]; const w = deed ? 2 : b.w, h = deed ? 2 : b.h;
  let best: [number, number] | null = null;
  outer: for (let r = 0; r < 12; r++) for (let i = 8 - r; i <= 8 + r; i++) for (let j = 8 - r; j <= 8 + r; j++) if (placementValid(t, i, j, w, h, !!deed)) { best = [i, j]; break outer; }
  const [i, j] = best || [6, 6];
  W.place = { t, i, j, w, h, deed }; (W.place as any).nft = nftUid;
  const c = iso(i + w / 2, j + h / 2); focusOn(c.x, c.y);
  $('#placebar').classList.add('show'); updatePlaceBar(); document.body.classList.add('placing');
  if (!best) toast(deed ? 'No free tiles in unlocked regions' : 'No free land — buy more land tiles first', 'need');
}
function updatePlaceBar() {
  const P = W.place!; const ok = placementValid(P.t, P.i, P.j, P.w, P.h, !!P.deed);
  const name = P.deed ? CATALOG.find(c => c.id === P.deed)!.name : BUILDINGS[P.t].name;
  $('#placebar').innerHTML = `<div class="pb-t">${esc(name)}<small>${ok ? 'Tap the map to move · ✓ to confirm' : P.deed ? 'Pick free tiles in an unlocked region' : 'Needs free land you own (tap elsewhere)'}</small></div>
   <button class="btn red" data-a="place-cancel">✕</button><button class="btn green" data-a="place-ok" ${ok ? '' : 'disabled'}>✓</button>`;
}
function confirmPlace() {
  const P = W.place as any; if (!P) return; if (!placementValid(P.t, P.i, P.j, P.w, P.h, !!P.deed)) return;
  if (P.deed) {
    S.deeds.push({ x: P.i, y: P.j, cat: P.deed }); for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) { const k = (P.i + a) + ',' + (P.j + b); if (!S.owned.includes(k)) S.owned.push(k); }
    const inv = S.inv.find(x => x.uid === P.nft); if (inv) inv.placed = true; toast('Land deed claimed! +25% crop speed on it', 'built');
  } else {
    const b = BUILDINGS[P.t];
    if (!P.nft) {
      if (S.coins < b.cost) { toast(`Need more: ${fmt(b.cost - S.coins)} coins`, 'need'); sfx('error'); return; }
      if ((b.costMars || 0) > S.mars) { toast(`Need more: ${b.costMars! - S.mars} MARS`, 'need'); sfx('error'); return; }
      addCoins(-b.cost, `Built ${b.name}`); if (b.costMars) addMars(-b.costMars);
    } else { const inv = S.inv.find(x => x.uid === P.nft); if (inv) inv.placed = true; }
    const o: Obj = { id: S.nextId++, t: P.t, x: P.i, y: P.j, w: b.w, h: b.h, builtAt: now() };
    if (b.recipe) o.queue = []; if (P.t === 'mining') o.lastCollect = now();
    S.objects.push(o); dustPuff(o); toast(`${b.name} built!`, 'built'); addXp(Math.max(5, Math.round(b.cost / 60)));
    syncAgents(); fillOrders();
    if (P.t === 'spaceport') setTimeout(() => startFinale(o), 900);
    if (P.t === 'plot' && b.cost && S.coins >= b.cost && !P.nft) { sfx('build'); save(); updateHud(); const keep = { ...P }; cancelPlace(); startPlace('plot'); void keep; return; }
  }
  sfx('build'); cancelPlace(); save(); updateHud();
}
function cancelPlace() { W.place = null; $('#placebar').classList.remove('show'); document.body.classList.remove('placing'); }

// =============================== panels ===============================
export let openPanel = ''; let panelArg: any = null; let panelTab = '';
export function openPanel_(name: string, arg?: any, tab?: string) {
  openPanel = name; panelArg = arg; panelTab = tab ?? defaultTab(name); renderPanel();
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', (b as HTMLElement).dataset.nav === name));
  if (name === 'market') bump('market');
}
function defaultTab(n: string) { return ({ market: 'Land', missions: 'deliveries', community: 'leaderboard', build: 'farm', wallet: 'wallet' } as any)[n] || ''; }
function openSheet(html: string, name: string, cls = '') {
  const root = $('#sheet'); const fresh = !root.classList.contains('show') || root.dataset.name !== name;
  const old = root.querySelector('.sheet-body') as HTMLElement | null; const st = old ? old.scrollTop : 0;
  root.dataset.name = name; root.className = 'sheet show ' + cls;
  root.innerHTML = `<div class="sheet-card ${fresh ? 'enter' : ''}"><button class="close" data-a="close">✕</button><div class="sheet-body">${html}</div></div>`;
  if (!fresh) (root.querySelector('.sheet-body') as HTMLElement).scrollTop = st;
  $('#scrim').classList.add('show'); openPanel = name;
}
export function closePanel() {
  const was = openPanel; $('#sheet').classList.remove('show'); $('#scrim').classList.remove('show'); openPanel = ''; W.sel = null;
  document.querySelectorAll('#nav button').forEach(b => b.classList.remove('on'));
  if (was === 'levelup') afterLevelModal();
}
export function renderPanel() {
  const f = (PANELS as any)[openPanel]; if (f) openSheet(f(panelArg), openPanel, openPanel === 'levelup' || openPanel === 'finale' ? 'modal' : '');
}
const tabs = (list: [string, string][], curr: string) => `<div class="tabs">${list.map(([k, l]) => `<button class="${k === curr ? 'on' : ''}" data-a="tab" data-t="${k}">${l}</button>`).join('')}</div>`;
const reqHtml = (req: Partial<Record<ItemKey, number>>) => Object.entries(req).map(([k, v]) => `<span class="req ${S.items[k as ItemKey] >= (v || 0) ? 'ok' : 'no'}">${ic(ITEMS[k as ItemKey].icon)}${S.items[k as ItemKey]}/${v}</span>`).join('');

const PANELS = {
  plant(o: Obj) {
    const last = S.lastSeed && S.level >= CROPS[S.lastSeed].level ? S.lastSeed : 'wheat';
    return `<h2>Plant a crop</h2><div class="seed-row">${Object.entries(CROPS).map(([k, c]) => {
      const lock = S.level < c.level; return `<button class="seed ${lock ? 'locked' : ''}" ${lock ? 'disabled' : `data-a="plant" data-c="${k}" data-o="${o.id}"`}>
      ${ic(k, 'ic xl')}<b>${ITEMS[c.item].name}</b><small>${lock ? '🔒 Level ' + c.level : `⏱ ${fmtTime(cropTimeMs(k, onDeed(o.x, o.y)))} · +${c.yield}`}</small><span class="price">${cur('coins', c.seed)}</span></button>`; }).join('')}</div>
      <button class="btn ghost" data-a="plant-all" data-c="${last}">🌱 Plant all empty plots with ${ITEMS[CROPS[last].item].name}</button>`;
  },
  factory(o: Obj) {
    const b = BUILDINGS[o.t], r = b.recipe!; const t = now(); const done = o.queue!.filter(q => q.endAt <= t).length;
    return `<div class="fac-head">${ic(b.sprite, 'art')}<div><h2>${b.name}</h2><p class="muted">Speed ×${factorySpeed().toFixed(2)} (habitats, colonists, NFTs)</p></div></div>
    <div class="recipe">${reqHtml(r.in)}<span class="arrow">➜</span><span class="req ok">${ic(ITEMS[r.out].icon)} ${r.outQty} ${ITEMS[r.out].name}</span><span class="muted">⏱ ${fmtTime(r.time * 1000 / TIME_SCALE / factorySpeed())}</span></div>
    <div class="queue">${Array.from({ length: qSlots() }, (_, k) => { const q = o.queue![k]; if (!q) return `<div class="slot empty">+</div>`;
      const d = q.endAt <= t; const started = k === 0 || o.queue![k - 1].endAt <= t; const p = started ? Math.max(0, Math.min(1, 1 - (q.endAt - t) / q.dur)) : 0;
      return `<div class="slot ${d ? 'done' : ''}">${ic(ITEMS[r.out].icon)}<i style="width:${(d ? 1 : p) * 100}%"></i><small>${d ? 'Ready' : started ? fmtTime(q.endAt - t) : 'Queued'}</small></div>`; }).join('')}</div>
    <div class="row"><button class="btn primary" data-a="job" data-o="${o.id}">Produce ${ITEMS[r.out].name}</button>
    <button class="btn green" data-a="collect" data-o="${o.id}" ${done ? '' : 'disabled'}>Collect${done ? ' (' + done + ')' : ''}</button></div>`;
  },
  info(o: Obj) {
    const b = BUILDINGS[o.t]; let extra = '';
    if (o.t === 'mining') { const amt = Math.min(20, (now() - (o.lastCollect || now())) * miningRate() * TIME_SCALE);
      extra = `<div class="mine"><div class="big-num">${ic('token')} ${amt.toFixed(2)} <small>/ 20 MARS</small></div><p>Rate: <b>${(miningRate() * 60000 * TIME_SCALE).toFixed(2)} MARS/min</b> · boosted by Data Centers & Robot Workers</p>
      <button class="btn cyan" data-a="mine" data-o="${o.id}" ${amt >= 1 ? '' : 'disabled'}>Collect MARS</button>
      <p class="muted tiny">MARS is this game's own in-game token (simulated, not on a blockchain yet).</p></div>`; }
    if (o.t === 'habitat' || o.t === 'biodome') extra = `<p>👩‍🚀 Population: <b>${population()}</b> · Production speed ×${factorySpeed().toFixed(2)}</p>`;
    if (o.t === 'warehouse' || o.t === 'hq') extra += `<p>📦 Storage: <b>${storageUsed()}/${storageCap()}</b></p><button class="btn ghost" data-a="storage">Open storage</button>`;
    if (o.t === 'dome') extra = `<p>🌱 Crop growth speed ×${(1 + 0.2 + effect('crop') / 100).toFixed(2)}</p>`;
    if (o.t === 'datacenter') extra = `<p>⛏️ MARS mining rate ${(miningRate() * 60000 * TIME_SCALE).toFixed(2)}/min per facility</p>`;
    return `<div class="fac-head">${ic(b.sprite, 'art')}<div><h2>${b.name}</h2><p>${b.desc}</p></div></div>${extra}`;
  },
  build() {
    const cats: [string, string][] = [['farm', '🌾 Farm'], ['production', '🏭 Factories'], ['colony', '🏠 Colony'], ['crypto', '⛏️ Crypto'], ['special', '✨ Special']];
    const list = BUILD_ORDER.map(k => BUILDINGS[k]).filter(b => b.cat === panelTab);
    return `<h2>Build</h2>${tabs(cats, panelTab)}<div class="grid">${list.map(b => {
      const lock = S.level < b.level, maxed = b.max != null && count(b.key) >= b.max;
      return `<div class="card ${lock ? 'locked' : ''}">${ic(b.sprite, 'art')}<b>${b.name}</b><small>${b.desc}</small>
       ${lock ? `<div class="lock">🔒 Level ${b.level}</div>` : maxed ? `<div class="lock">Max ${b.max} built</div>` :
       `<button class="btn primary sm" data-a="build" data-b="${b.key}">${cur('coins', b.cost)}${b.costMars ? ' + ' + cur('mars', b.costMars) : ''}</button>`}</div>`; }).join('')}</div>`;
  },
  storage() {
    return `<h2>Storage <small class="muted">${storageUsed()}/${storageCap()}</small></h2><div class="grid items">${(Object.keys(ITEMS) as ItemKey[]).map(k => `<div class="card item">${ic(ITEMS[k].icon, 'ic xl')}<b>${ITEMS[k].name}</b><span class="qty">×${S.items[k]}</span>
      <button class="btn ghost sm" data-a="sell" data-k="${k}" ${S.items[k] ? '' : 'disabled'}>Sell 1 · ${cur('coins', ITEMS[k].sell)}</button></div>`).join('')}</div>
      <p class="muted tiny">Tip: drone delivery orders pay much more than selling directly. Build Warehouses for more space.</p>`;
  },
  missions() {
    ensureDaily(); fillOrders();
    const t = [['deliveries', '🚁 Drone Orders'], ['daily', '📅 Daily Crypto'], ['season', '🏁 Season']] as [string, string][];
    let body = '';
    if (panelTab === 'deliveries') body = `<div class="orders">${S.orders.map(o => { const ready = hasItems(o.req); const waiting = o.readyAt > now();
      return `<div class="order ${ready ? 'ready' : ''}"><div class="o-from">📍 ${o.from}</div><div class="o-req">${reqHtml(o.req)}</div>
      <div class="o-rew">${cur('coins', Math.round(o.coins * deliveryMul()))} <span class="xp">+${o.xp} XP</span>${o.mars ? ' ' + cur('mars', o.mars) : ''}</div>
      <div class="row"><button class="btn primary sm" data-a="deliver" data-o="${o.id}" ${ready && !waiting ? '' : 'disabled'}>${waiting ? '⏳ Drone returning' : '🚁 Deliver'}</button><button class="btn ghost sm" data-a="skip-order" data-o="${o.id}" title="Replace order">↻</button></div></div>`; }).join('')}</div>
      <p class="muted tiny">Delivery bonus ×${deliveryMul().toFixed(2)} from Rocket Pad, spaceships and robot workers.</p>`;
    if (panelTab === 'daily') {
      const msLeft = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z').getTime() + 86400000 - now();
      body = `<div class="banner cyan">Daily crypto-community missions · reset in <b class="cd" data-to="${now() + msLeft}">${fmtTime(msLeft)}</b></div><div class="missions">${DAILY.map(d => { const p = Math.min(d.goal, S.daily.prog[d.key] || 0); const done = p >= d.goal, cl = S.daily.claimed[d.key];
        return `<div class="mission ${done ? 'done' : ''}">${ic(d.icon)}<div class="m-t"><b>${d.name}</b><div class="bar"><i style="width:${p / d.goal * 100}%"></i></div><small>${p}/${d.goal}</small></div>
        <div class="m-r">${cur('coins', d.coins)}<br>${cur('mars', d.mars)}</div>${cl ? '<span class="claimed">✓</span>' : `<button class="btn ${done ? 'green' : 'ghost'} sm" data-a="claim-daily" data-k="${d.key}" ${done ? '' : 'disabled'}>Claim</button>`}</div>`; }).join('')}</div>
        <button class="btn ghost" data-a="go-ref">👥 Invite a friend (referral link)</button>`;
    }
    if (panelTab === 'season') body = seasonHtml();
    return `<h2>Missions</h2>${tabs(t, panelTab)}${body}`;
  },
  market() {
    const items = CATALOG.filter(c => c.tab === panelTab); const listings = demoListings(panelTab);
    return `<div class="mk-head"><h2>NFT Marketplace</h2><button class="btn ghost sm" data-a="inventory">🎒 My Collection (${S.inv.length})</button></div>
    ${nftEventBanner()}
    <p class="disclaimer">In-game collectibles · not minted on-chain yet · priced in Coins or MARS (in-game token)</p>
    ${tabs(MARKET_TABS.map(t => [t, t]) as any, panelTab)}<div class="grid nft">${items.map(c => nftCard(c)).join('')}</div>
    <h3>Player listings <small class="muted">(demo players)</small></h3><div class="grid nft">${listings.map(l => nftCard(l.c, l)).join('') || '<p class="muted">No listings right now.</p>'}</div>`;
  },
  inventory() {
    if (!S.inv.length) return `<h2>My Collection</h2><p class="center muted">You don't own any collectibles yet.<br><br><button class="btn primary" data-a="market">Browse Marketplace</button></p>`;
    return `<h2>My Collection <small class="muted">${S.inv.length} items</small></h2><p class="disclaimer">In-game collectibles · not minted on-chain yet</p><div class="grid nft">${S.inv.map(it => { const c = CATALOG.find(x => x.id === it.cat)!;
      const canPlace = c.place && !it.placed; const canAssign = c.tab === 'Colonists' || c.tab === 'Robot Workers';
      return `<div class="nftc r-${c.rarity}" style="--rc:${RARITY_COLORS[c.rarity]}"><div class="rar">${c.rarity}</div>${ic(c.art, 'art')}<b>${c.name}</b><small>${c.desc}</small>
      ${it.listed ? `<div class="listed">Listed for ${cur(c.cur, it.listed.price)}</div><button class="btn ghost sm" data-a="unlist" data-u="${it.uid}">Cancel listing</button>` : `
      <div class="row wrap">${canPlace ? `<button class="btn primary sm" data-a="place-nft" data-u="${it.uid}">Place</button>` : ''}
      ${canAssign ? `<button class="btn ${it.assigned ? 'green' : 'cyan'} sm" data-a="assign" data-u="${it.uid}">${it.assigned ? '✓ Assigned' : 'Assign'}</button>` : ''}
      ${!c.place && !canAssign ? '<span class="tag">Bonus active</span>' : ''}${it.placed ? '<span class="tag">Placed</span>' : ''}
      ${!it.placed && !it.assigned ? `<button class="btn ghost sm" data-a="list" data-u="${it.uid}">List for sale</button>` : ''}</div>`}</div>`; }).join('')}</div>`;
  },
  list(uid: number) {
    const it = S.inv.find(i => i.uid === uid)!; const c = CATALOG.find(x => x.id === it.cat)!;
    return `<h2>List for sale</h2><div class="center">${ic(c.art, 'art')}<b>${c.name}</b><p class="muted">Set your price. Demo players may buy it if the price is fair (≤130% of floor). 2.5% market fee.</p>
     <div class="price-in">${ic(c.cur === 'coins' ? 'coin' : 'token')}<input id="list-price" type="number" min="1" value="${Math.round(c.price * 1.1)}"></div>
     <button class="btn primary big" data-a="list-ok" data-u="${uid}">List on Marketplace</button></div>`;
  },
  wallet() { return walletHtml(); },
  history() { return `<h2>Transaction history</h2>${historyHtml()}`; },
  networks() { return `<h2>Blockchain network</h2>${netPicker()}<p class="muted tiny">Used for your real USDT balance and top-ups. Your wallet will ask to switch networks.</p>`; },
  community() {
    const t = [['leaderboard', '🌍 Global'], ['colonies', '🏙️ Colonies'], ['profile', '👤 Profile'], ['guilds', '🛡️ Guilds'], ['referral', '🎁 Referral'], ['events', '🎉 Events']] as [string, string][];
    return `<h2>Community</h2>${tabs(t, panelTab)}${(COMM as any)[panelTab]()}`;
  },
  map() {
    return `<h2>Mars Regions</h2><div class="regions">${REGIONS.map((r, k) => { const u = regionUnlocked(k);
      return `<div class="region ${u ? '' : 'locked'}" style="--rc:${r.color}"><div class="r-t"><b>${u ? '' : '🔒 '}${r.name}</b><small>${r.desc}</small></div>${u ? `<button class="btn ghost sm" data-a="fly" data-r="${k}">Fly to</button>` : `<span class="tag">Level ${r.level}</span>`}</div>`; }).join('')}</div>
      <h3>Level roadmap</h3><div class="roadmap">${LEVELS.map((L, k) => `<div class="lv ${S.level > k + 1 ? 'done' : S.level === k + 1 ? 'cur' : ''}"><span>${k + 1}</span>${ic(L.icon)}<div><b>${L.title}</b><small>${L.unlock}</small></div></div>`).join('')}</div>`;
  },
  levelup(lv: number) {
    const L = LEVELS[lv - 1]; const secs = Math.max(1, Math.round((now() - S.levelStartAt) / 1000));
    return `<div class="lvl-modal"><div class="ribbon">LEVEL ${lv - 1} COMPLETE!</div><div class="stars"><span>⭐</span><span>⭐</span><span>⭐</span></div>
     <div class="kv"><span>⏱ Time</span><b>${fmtTime(secs * 1000)}</b></div><div class="kv"><span>🎁 Reward</span><b>${cur('coins', L.reward)} ${cur('mars', L.mars)}</b></div>
     <div class="unlock"><small>Level ${lv} · ${L.title}</small>${ic(L.icon, 'art')}<b>Unlocked: ${L.unlock}</b></div>
     <div class="row"><button class="btn ghost" data-a="map">🗺️ Map</button><button class="btn primary" data-a="lvl-next">Next ➜</button></div></div>`;
  },
  finale() {
    return `<div class="lvl-modal finale"><div class="ribbon gold">ACHIEVEMENT UNLOCKED</div><div class="badge">${ic('shuttle', 'art')}</div>
     <h2>First Interplanetary Shuttle Welcomed!</h2><p>Your colony grew from a tiny crypto outpost into a thriving interplanetary hub. The first shuttle has landed at your Spaceport!</p>
     <div class="kv"><span>🎁 Reward</span><b>${cur('coins', 5000)} ${cur('mars', 500)}</b></div><div class="kv"><span>🏆 Colony value</span><b>${fmt(colonyValue())}</b></div>
     <div class="row"><button class="btn primary big" data-a="close">Keep building 🚀</button></div></div>`;
  },
  debug() {
    return `<h2>Debug tools</h2><p class="muted">?debug=1 · timers ×${TIME_SCALE}</p><div class="row wrap">
     <button class="btn ghost" data-a="dbg" data-k="xp">+100 XP</button><button class="btn ghost" data-a="dbg" data-k="lvl">+1 Level</button><button class="btn ghost" data-a="dbg" data-k="coins">+5,000 coins</button>
     <button class="btn ghost" data-a="dbg" data-k="mars">+300 MARS</button><button class="btn ghost" data-a="dbg" data-k="items">Fill goods</button><button class="btn ghost" data-a="dbg" data-k="grow">Finish timers</button>
     <button class="btn ghost" data-a="dbg" data-k="l12">Jump to level 12</button><button class="btn primary" data-a="dbg" data-k="finale">Play shuttle finale</button><button class="btn red" data-a="dbg" data-k="reset">Reset save</button></div>`;
  },
};

// ---------- wallet panel (REAL chain data only) ----------
function walletHtml() {
  const n = netByKey(S.netKey); const t = [['wallet', '👛 Wallet'], ['topup', '💵 Top-up'], ['history', '🧾 History']] as [string, string][];
  let body = '';
  if (panelTab === 'wallet') {
    if (!WAL.address) body = hasWallet() ? `<div class="wal-card"><div class="wal-logo">${ic('usdt', 'ic xl')}</div><h3>Connect your Web3 wallet</h3><p>Detected: <b>${walletName()}</b>. Connect to see your real USDT balance and top up coins.</p>
      <button class="btn primary big" data-a="connect">🔗 Connect Wallet</button><p class="muted tiny">MetaMask, Trust Wallet, OKX, Coinbase Wallet & other EIP-1193 wallets.</p></div>`
      : `<div class="wal-card nowallet"><div class="wal-logo">🦊</div><h3>No wallet detected</h3><p>Install a Web3 wallet, or open this game inside your wallet app's browser (MetaMask, Trust Wallet, OKX, Coinbase Wallet).</p>
      <div class="row wrap"><a class="btn ghost sm" href="https://metamask.io/download/" target="_blank" rel="noopener">MetaMask</a><a class="btn ghost sm" href="https://trustwallet.com/download" target="_blank" rel="noopener">Trust Wallet</a><a class="btn ghost sm" href="https://www.okx.com/web3" target="_blank" rel="noopener">OKX Wallet</a><a class="btn ghost sm" href="https://www.coinbase.com/wallet/downloads" target="_blank" rel="noopener">Coinbase</a></div>
      <a class="btn primary" href="https://metamask.app.link/dapp/${location.host}${location.pathname}" target="_blank" rel="noopener">📱 Open in MetaMask mobile</a>
      <p class="muted tiny">USDT balance shows "--" until a wallet is connected — we never display fake balances. WalletConnect (QR) coming soon.</p></div>`;
    else {
      const chainName = n.chainId === WAL.chainId ? n.name : (NETWORKS.find(x => x.chainId === WAL.chainId)?.name || 'Chain ' + WAL.chainId) + ' — switch to ' + n.name;
      body = `<div class="wal-card on"><div class="addr">${ic('token', 'ic')} <b>${shortAddr(WAL.address)}</b> <button class="btn ghost xs" data-a="copy-addr">Copy</button></div>
      <div class="kv"><span>Wallet</span><b>${walletName()}</b></div><div class="kv"><span>Connected chain</span><b>${chainName}</b></div>
      <div class="usdt-big">${ic('usdt', 'ic xl')}<div><small>Real on-chain USDT · ${n.name}</small><b>${WAL.loading ? 'Loading…' : WAL.usdt ?? '--'}</b></div><button class="btn ghost xs" data-a="refresh-bal">↻</button></div>
      ${WAL.error ? `<p class="err">${esc(WAL.error)}</p>` : ''}
      <div class="row"><button class="btn primary" data-a="tab" data-t="topup">Top up coins</button><button class="btn ghost" data-a="disconnect">Disconnect</button></div></div>`;
    }
    body += `<h3>Network</h3>${netPicker()}
      <h3>In-game balances <small class="muted">(game economy)</small></h3><div class="bal3"><div>${ic('coin')}<b>${fmt(S.coins)}</b><small>Coins</small></div><div>${ic('token')}<b>${fmt(S.mars)}</b><small>MARS token</small></div><div>💎<b>${S.inv.length}</b><small>Collectibles</small></div></div>`;
  }
  if (panelTab === 'topup') {
    const sel = panelArg?.pkg ?? 2; const tOk = treasuryOk(); const P = TOPUP_PACKAGES[sel];
    body = `<div class="banner">${ic('usdt')} Buy game coins with <b>real USDT</b> on ${n.name}</div>${netPicker()}
    <div class="pkgs">${TOPUP_PACKAGES.map((p, k) => `<button class="pkg ${k === sel ? 'on' : ''}" data-a="pkg" data-k="${k}">${p.tag ? `<em>${p.tag}</em>` : ''}${ic('coin', 'ic xl')}<b>${fmt(p.coins)}</b><small>coins</small><span>${p.usdt} USDT</span></button>`).join('')}</div>
    ${tOk ? '' : `<div class="notice">⚠️ <b>Treasury address not configured.</b> Payments are disabled until the game owner sets <code>TREASURY_ADDRESS</code> (src/config.ts or <code>VITE_TREASURY_ADDRESS</code>).</div>`}
    ${n.disabled ? `<div class="notice">${n.note}</div>` : ''}
    <div class="confirm-box"><div class="kv"><span>You pay</span><b>${P.usdt} USDT · ${n.name}</b></div><div class="kv"><span>You receive</span><b>${fmt(P.coins)} coins</b></div>
    <div class="kv"><span>Credited after</span><b>${n.minConfirmations} confirmations + verification</b></div>${tOk ? `<div class="kv"><span>Treasury</span><b>${shortAddr(TREASURY_ADDRESS)}</b></div>` : ''}
    <div class="kv"><span>Your USDT</span><b>${WAL.address ? WAL.usdt ?? '--' : '-- (not connected)'}</b></div></div>
    <button class="btn primary big" data-a="pay" data-k="${sel}" ${tOk && !n.disabled ? '' : 'disabled'}>${!tOk ? 'Treasury address not configured' : !WAL.address ? '🔗 Connect wallet & pay' : `Pay ${P.usdt} USDT`}</button>
    <p class="muted tiny">Coins are credited only after the transfer is confirmed on-chain and its Transfer log matches token, treasury and amount. Gas fees apply. Real payments are kept separate from the game simulation.</p>
    ${txList(S.txs.filter(x => x.kind === 'topup').slice(0, 5), 'Recent top-ups')}`;
  }
  if (panelTab === 'history') body = historyHtml();
  return `<h2>Crypto Wallet</h2>${tabs(t, panelTab)}${body}`;
}
function netPicker() {
  return `<div class="nets">${NETWORKS.map(n => `<button class="net ${n.key === S.netKey ? 'on' : ''} ${n.disabled ? 'dis' : ''}" data-a="net" data-k="${n.key}" style="--nc:${n.color}"><i></i>${n.name}${n.disabled ? '<small>soon</small>' : ''}</button>`).join('')}</div>`;
}
const ST: Record<string, string> = { awaiting: 'Awaiting wallet', pending: 'Pending', confirming: 'Confirming', success: 'Verified ✓', failed: 'Failed', rejected: 'Rejected' };
function txList(list: Tx[], title: string) {
  if (!list.length) return `<h3>${title}</h3><p class="muted tiny">No transactions yet.</p>`;
  return `<h3>${title}</h3><div class="txs">${list.map(t => t.kind === 'topup' ? `<div class="tx real"><span class="tag real">ON-CHAIN</span><div class="tx-m"><b>${esc(t.label)}</b><small>${netByKey(t.net!).name} · ${new Date(t.at).toLocaleString()}${t.note ? ' · ' + esc(t.note) : ''}</small>
     ${t.hash ? `<a href="${explorerTx(t.net!, t.hash)}" target="_blank" rel="noopener" class="hash">${t.hash.slice(0, 10)}…${t.hash.slice(-6)} ↗</a>` : ''}</div><span class="st st-${t.status}">${ST[t.status!]}</span></div>`
    : `<div class="tx"><span class="tag">IN-GAME</span><div class="tx-m"><b>${esc(t.label)}</b><small>${new Date(t.at).toLocaleString()}</small></div><span class="amt">${esc(t.amount)}</span></div>`).join('')}</div>`;
}
function historyHtml() {
  return txList(S.txs.filter(t => t.kind === 'topup'), 'Real USDT top-ups (blockchain)') + txList(S.txs.filter(t => t.kind === 'game').slice(0, 40), 'In-game economy events (simulated, not on-chain)');
}

// ---------- marketplace ----------
function nftCard(c: CatItem, listing?: { seller: string; price: number; id: string }) {
  const sold = S.sold[c.id] || 0; const left = c.supply ? Math.max(0, c.supply - Math.floor(c.supply * 0.62) - sold) : null;
  const lock = c.level && S.level < c.level; const price = listing ? listing.price : c.price;
  return `<div class="nftc r-${c.rarity}" style="--rc:${RARITY_COLORS[c.rarity]}"><div class="rar">${c.rarity}</div>${c.supply && !listing ? `<div class="supply">${left}/${c.supply} left</div>` : ''}${ic(c.art, 'art')}<b>${c.name}</b><small>${listing ? 'Seller: ' + listing.seller + ' <span class="tag">demo</span>' : c.desc}</small>
   ${lock ? `<div class="lock">🔒 Level ${c.level}</div>` : `<button class="btn ${c.cur === 'mars' ? 'cyan' : 'primary'} sm" data-a="${listing ? 'buy-listing' : 'buy-nft'}" data-c="${c.id}" ${listing ? `data-l="${listing.id}" data-p="${price}"` : ''} ${left === 0 ? 'disabled' : ''}>${left === 0 ? 'Sold out' : 'Buy · ' + cur(c.cur, price)}</button>`}</div>`;
}
function demoListings(tab: string) {
  const seed = Math.floor(now() / 600000); const out: { c: CatItem; seller: string; price: number; id: string }[] = [];
  CATALOG.filter(c => c.tab === tab).forEach((c, k) => { const r = ((seed * 9301 + k * 49297) % 233280) / 233280; const lid = seed + c.id;
    if (r < 0.6 && !(S.boughtListings || []).includes(lid)) out.push({ c, seller: DEMO_NAMES[(seed + k * 3) % DEMO_NAMES.length], price: Math.round(c.price * (0.85 + r * 0.5)), id: lid }); });
  return out;
}
function nextSat() { const d = new Date(); d.setDate(d.getDate() + (((6 - d.getDay() + 7) % 7) || 7)); d.setHours(18, 0, 0, 0); return d.getTime(); }
function nftEventBanner() {
  return `<div class="event-banner">${ic('golden', 'ev-art')}<div><small>SPECIAL NFT EVENT</small><b>Golden Shuttle Drop</b><span>Limited Legendary collectibles in <b class="cd" data-to="${nextSat()}">${fmtTime(nextSat() - now())}</b></span></div></div>`;
}
function buyNft(id: string, price?: number, listingId?: string) {
  const c = CATALOG.find(x => x.id === id)!; const p = price ?? c.price; const have = c.cur === 'coins' ? S.coins : S.mars;
  if (have < p) { toast(`Need more: ${fmt(p - have)} ${c.cur === 'coins' ? 'coins' : 'MARS'}`, 'need'); sfx('error'); return; }
  if (c.cur === 'coins') addCoins(-p, `Bought collectible: ${c.name}`); else addMars(-p, `Bought collectible: ${c.name}`);
  S.inv.push({ uid: S.nextId++, cat: c.id }); if (!listingId) S.sold[c.id] = (S.sold[c.id] || 0) + 1; else (S.boughtListings ||= []).push(listingId);
  sfx('mars'); confettiBurst(50); toast(`${c.name} added to your collection!`, 'sold'); save(); renderPanel();
}
function checkListings() {
  const t = now(); for (const it of [...S.inv]) if (it.listed && t >= it.listed.sellAt) {
    const c = CATALOG.find(x => x.id === it.cat)!; if (it.listed.price > c.price * 1.3) { it.listed.sellAt = t + 3600e3; continue; }
    const net = Math.floor(it.listed.price * 0.975); const buyer = DEMO_NAMES[it.uid % DEMO_NAMES.length]; S.inv = S.inv.filter(x => x !== it);
    if (c.cur === 'coins') addCoins(net, `Sold ${c.name} to ${buyer} (demo player)`); else addMars(net, `Sold ${c.name} to ${buyer} (demo player)`);
    toast(`${buyer} bought your ${c.name}! +${net} ${c.cur === 'coins' ? 'coins' : 'MARS'}`, 'sold'); sfx('coin'); save(); if (openPanel === 'inventory') renderPanel();
  }
}

// ---------- community ----------
function demoPlayers() {
  return DEMO_NAMES.map((n, k) => { const v = Math.round(420000 / (1 + k * 0.42) + ((k * 7919) % 5000)); const lvl = Math.max(2, 12 - Math.floor(k / 2));
    return { name: n, value: v, level: lvl, guild: GUILDS[k % 4].tag, colony: ['Nova Prime', 'Red Haven', 'Satoshi City', 'Olympus Keep', 'Hodl Harbor', 'Crater Town', 'Luna Ranch'][k % 7] + (k > 6 ? ' ' + (k - 5) : ''), demo: true }; });
}
const myGuild = () => GUILDS.find(x => x.id === S.guild) || (S.guild ? { id: S.guild, name: S.guildName || 'My Guild', tag: 'NEW', members: 0, emblem: '⭐', power: 0, desc: 'Your own alliance.' } : null);
const COMM = {
  leaderboard() {
    const me = { name: S.name + ' (you)', value: colonyValue(), level: S.level, guild: myGuild()?.tag || '—', demo: false } as any;
    const list = [...demoPlayers(), me].sort((a, b) => b.value - a.value); const rank = list.indexOf(me) + 1;
    return `<div class="banner">Your global rank: <b>#${rank}</b> of ${list.length} · Colony value ${fmt(me.value)}</div><div class="lb">${list.map((p, k) => `<div class="lb-r ${p.demo ? '' : 'me'}"><span class="rk ${k < 3 ? 'top' + k : ''}">${k + 1}</span><b>${esc(p.name)}</b>${p.demo ? '<span class="tag">demo</span>' : ''}<small>Lv ${p.level} · ${p.guild}</small><span class="v">${fmt(p.value)}</span></div>`).join('')}</div>
    <p class="muted tiny">Other players are seeded demo players until the multiplayer backend is connected.</p>`;
  },
  colonies() {
    const me = { colony: S.name + "'s Colony", value: colonyValue(), pop: population(), lvl: S.level, me: true };
    const list = [...demoPlayers().map(p => ({ colony: p.colony, value: p.value, pop: 4 + p.level * 5, lvl: p.level, me: false })), me].sort((a, b) => b.value - a.value);
    return `<div class="lb">${list.map((p, k) => `<div class="lb-r ${p.me ? 'me' : ''}"><span class="rk ${k < 3 ? 'top' + k : ''}">${k + 1}</span><b>${esc(p.colony)}</b>${p.me ? '' : '<span class="tag">demo</span>'}<small>👩‍🚀 ${p.pop} · Lv ${p.lvl}</small><span class="v">${fmt(p.value)}</span></div>`).join('')}</div>`;
  },
  profile() {
    const ach: [string, string, boolean][] = [['🌾', 'First Harvest', S.stats.harvested > 0], ['🚁', '10 Deliveries', S.stats.deliveries >= 10], ['⛏️', 'Crypto Miner', count('mining') > 0], ['💎', 'Collector', S.inv.length >= 3], ['🏗️', 'Spaceport', count('spaceport') > 0], ['🚀', 'First Shuttle', S.shuttle]];
    return `<div class="profile">${ic('hf_hero', 'avatar')}<div><div class="row"><input id="pname" value="${esc(S.name)}" maxlength="18"><button class="btn ghost xs" data-a="save-name">Save</button></div>
     <p>Level <b>${S.level}</b> · ${LEVELS[S.level - 1].title}</p><p>${WAL.address ? '👛 ' + shortAddr(WAL.address) : '<a data-a="wallet" class="link">Connect wallet</a>'} · ${myGuild() ? '🛡️ ' + esc(myGuild()!.name) : 'No guild'}</p></div></div>
     <div class="bal3"><div>🏙️<b>${fmt(colonyValue())}</b><small>Colony value</small></div><div>💎<b>${S.inv.length}</b><small>NFTs owned</small></div><div>👩‍🚀<b>${population()}</b><small>Population</small></div></div>
     <div class="bal3"><div>🌾<b>${fmt(S.stats.harvested)}</b><small>Harvested</small></div><div>🚁<b>${S.stats.deliveries}</b><small>Deliveries</small></div><div>🏭<b>${S.stats.produced}</b><small>Goods made</small></div></div>
     <h3>Achievements</h3><div class="ach">${ach.map(([e, n, ok]) => `<div class="${ok ? 'ok' : ''}"><span>${e}</span><small>${n}</small></div>`).join('')}</div>
     ${S.inv.length ? `<h3>Collection</h3><div class="mini-col">${S.inv.slice(0, 12).map(i => ic(CATALOG.find(c => c.id === i.cat)!.art)).join('')}</div>` : ''}`;
  },
  guilds() {
    const g = myGuild();
    if (!g) return `<p>Join an alliance to share a guild chest, compete in guild wars and unlock co-op rewards.</p><div class="guilds">${GUILDS.map(x => `<div class="guild"><span class="em">${x.emblem}</span><div><b>${x.name} [${x.tag}]</b><small>${x.members} members · power ${fmt(x.power)} · demo guild</small><small>${x.desc}</small></div><button class="btn primary sm" data-a="join-guild" data-g="${x.id}">Join</button></div>`).join('')}</div>
      <h3>Create a guild</h3><div class="row"><input id="gname" placeholder="Guild name" maxlength="20"><button class="btn cyan sm" data-a="create-guild">Create · ${cur('coins', 500)}</button></div>`;
    const goal = 5000; const mates = g.members ? Math.floor(((now() / 1000) % 86400) / 25) : 0; const chest = Math.min(goal, S.guildChest + mates);
    return `<div class="guild me"><span class="em">${g.emblem}</span><div><b>${esc(g.name)} [${g.tag}]</b><small>${g.members + 1} members · you are a member</small></div><button class="btn ghost xs" data-a="leave-guild">Leave</button></div>
      <h3>Guild chest</h3><div class="chest"><span>🧰</span><div><div class="bar"><i style="width:${chest / goal * 100}%"></i></div><small>${fmt(chest)} / ${fmt(goal)} coins · you donated ${fmt(S.guildDonated)}${g.members ? ' · guildmates are demo players' : ''}</small></div></div>
      <div class="row"><button class="btn primary sm" data-a="donate">Donate ${cur('coins', 100)}</button><button class="btn green sm" data-a="chest" ${chest >= goal && !S.chestClaimed ? '' : 'disabled'}>Open chest (+25 MARS)</button></div>
      ${g.members ? `<h3>Members</h3><div class="lb">${demoPlayers().slice(0, 6).map((p, k) => `<div class="lb-r"><span class="rk">${k + 1}</span><b>${p.name}</b><span class="tag">demo</span><small>Lv ${p.level}</small><span class="v">${fmt(Math.round(p.value / 50))}</span></div>`).join('')}</div>` : ''}`;
  },
  referral() {
    const link = `${location.origin}${location.pathname}?ref=${S.refCode}`;
    return `<div class="ref">${ic('colonist_sci', 'art')}<h3>Invite friends, earn MARS</h3><p>Share your referral link. When friends join and reach level 3, you both earn rewards.</p>
     <div class="copy"><input readonly value="${link}" id="reflink"><button class="btn primary sm" data-a="copy-ref">Copy</button></div>
     ${'share' in navigator ? '<button class="btn cyan" data-a="share-ref">📤 Share link</button>' : ''}</div>
     <h3>Reward tiers</h3><div class="tiers">${([[1, '100 coins'], [3, '10 MARS'], [5, 'Rare colonist NFT'], [10, 'Epic Nebula Racer']] as [number, string][]).map(([n, r]) => `<div class="tier"><b>${n} friend${n > 1 ? 's' : ''}</b><span>${r}</span><small>${S.invites}/${n}</small></div>`).join('')}</div>
     <p class="muted tiny">Friends joined: ${S.invites} — referral tracking activates once the game backend is connected. Copying/sharing your link completes today's "Invite a friend" mission.</p>`;
  },
  events() { return seasonHtml() + nftEventBanner() + `<div class="comp"><h3>🧀 Community competition: Cheese Championship</h3><p>Produce the most goods this week. Top 100 colonies win the <b>Golden Rocket Trophy</b> collectible.</p><div class="bar"><i style="width:${Math.min(100, S.stats.produced * 3)}%"></i></div><small class="muted">Your goods produced: ${S.stats.produced}</small></div>`; },
};
const SEASON_TIERS: [number, number, number][] = [[25, 150, 0], [100, 0, 15], [250, 600, 30]];
function seasonHtml() {
  const end = new Date(); end.setMonth(end.getMonth() + 1, 1); end.setHours(0, 0, 0, 0);
  const goal = 100000; const community = Math.min(goal, 61240 + (Math.floor((now() - 1.79e12) / 60000) % 30000) + S.season);
  return `<div class="season"><small>SEASON 1 · RED HARVEST</small><b>Harvest 100,000 crops together</b><span>Ends in <b class="cd" data-to="${end.getTime()}">${fmtTime(end.getTime() - now())}</b></span>
   <div class="bar big"><i style="width:${community / goal * 100}%"></i></div><small>${fmt(community)} / ${fmt(goal)} community harvest (includes simulated demo players)</small></div>
   <h3>Your contribution: ${fmt(S.season)} crops</h3><div class="tiers">${SEASON_TIERS.map(([n, c, m], k) => { const got = (S.seasonClaimed || []).includes(k);
   return `<div class="tier"><b>${n} crops</b><span>${c ? cur('coins', c) : ''} ${m ? cur('mars', m) : ''}</span>${got ? '<small>✓</small>' : `<button class="btn green xs" data-a="season-claim" data-k="${k}" ${S.season >= n ? '' : 'disabled'}>Claim</button>`}</div>`; }).join('')}</div>`;
}

// =============================== actions ===============================
document.addEventListener('click', async e => {
  const el = (e.target as HTMLElement).closest('[data-a]') as HTMLElement | null; if (!el) return;
  if ((el as HTMLButtonElement).disabled) return;
  if (el.tagName === 'A' && el.getAttribute('href')) return;
  const a = el.dataset.a!; const d = el.dataset; e.stopPropagation(); sfx('tap');
  const obj = (id?: string) => S.objects.find(o => o.id === Number(id))!;
  switch (a) {
    case 'close': closePanel(); break;
    case 'tab': panelTab = d.t!; renderPanel(); break;
    case 'colony': closePanel(); { const p = iso(9, 9); focusOn(p.x, p.y); } break;
    case 'build': if (d.b) startPlace(d.b); else openPanel_('build'); break;
    case 'market': case 'missions': case 'community': case 'storage': case 'inventory': case 'map': case 'history': case 'networks': case 'debug': openPanel_(a); break;
    case 'wallet': openPanel_('wallet'); if (WAL.address) refreshBalance(); break;
    case 'profile': openPanel_('community', null, 'profile'); break;
    case 'go-ref': openPanel_('community', null, 'referral'); break;
    case 'mars-info': toast('MARS is the in-game token: earn it from mining, missions & deliveries', 'mars'); break;
    case 'sound': S.sound = !S.sound; save(); updateHud(); break;
    case 'plant': { const o = obj(d.o); closePanel(); plant(o, d.c!); break; }
    case 'plant-all': plantAllEmpty(d.c!); break;
    case 'job': startJob(obj(d.o)); break;
    case 'collect': collectFactory(obj(d.o)); break;
    case 'mine': collectMining(obj(d.o)); renderPanel(); break;
    case 'sell': { const k = d.k as ItemKey; if (S.items[k] > 0) { addItem(k, -1); addCoins(ITEMS[k].sell, `Sold 1 ${ITEMS[k].name}`); sfx('coin'); save(); renderPanel(); } break; }
    case 'buy-land': buyLand(Number(d.i), Number(d.j)); break;
    case 'place-ok': confirmPlace(); break;
    case 'place-cancel': cancelPlace(); break;
    case 'deliver': deliver(Number(d.o)); break;
    case 'skip-order': S.orders = S.orders.filter(o => o.id !== Number(d.o)); S.orders.push(makeOrder()); save(); renderPanel(); break;
    case 'claim-daily': { const m = DAILY.find(x => x.key === d.k)!; if (S.daily.claimed[m.key]) break; S.daily.claimed[m.key] = true; addCoins(m.coins, `Daily mission: ${m.name}`); addMars(m.mars, 'Daily mission reward'); toast(`Mission reward: +${m.coins} coins, +${m.mars} MARS`, 'mars'); flyIcons('token', el.getBoundingClientRect().left, el.getBoundingClientRect().top, '#h-mars-pill', 5); save(); renderPanel(); break; }
    case 'buy-nft': buyNft(d.c!); break;
    case 'buy-listing': buyNft(d.c!, Number(d.p), d.l); break;
    case 'place-nft': { const it = S.inv.find(i => i.uid === Number(d.u))!; const c = CATALOG.find(x => x.id === it.cat)!;
      if (c.place === 'land') startPlace('plot', c.id, it.uid); else startPlace(c.place!, undefined, it.uid); break; }
    case 'assign': { const it = S.inv.find(i => i.uid === Number(d.u))!; it.assigned = !it.assigned; toast(it.assigned ? 'Assigned to your colony — bonus active!' : 'Unassigned'); syncAgents(); save(); renderPanel(); break; }
    case 'list': openPanel_('list', Number(d.u)); break;
    case 'list-ok': { const it = S.inv.find(i => i.uid === Number(d.u))!; const p = Math.max(1, Math.round(Number(($('#list-price') as HTMLInputElement).value) || 0));
      it.listed = { price: p, at: now(), sellAt: now() + (30 + Math.random() * 60) * 1000 / Math.max(1, TIME_SCALE / 2) }; toast('Listed on the marketplace!', 'sold'); save(); openPanel_('inventory'); break; }
    case 'unlist': { const it = S.inv.find(i => i.uid === Number(d.u))!; it.listed = undefined; save(); renderPanel(); break; }
    case 'connect': doConnect(); break;
    case 'disconnect': disconnect(); break;
    case 'refresh-bal': refreshBalance(); break;
    case 'copy-addr': navigator.clipboard?.writeText(WAL.address).catch(() => {}); toast('Address copied'); break;
    case 'net': { const n = netByKey(d.k!); if (n.disabled) { toast(n.note!, 'need'); break; }
      try { await switchNetwork(n); toast(`Network: ${n.name}`); await refreshBalance(); } catch (err: any) { toast((err?.message || 'Network switch failed').slice(0, 80), 'need'); } updateHud(); renderPanel(); break; }
    case 'pkg': panelArg = { pkg: Number(d.k) }; renderPanel(); break;
    case 'pay': doPay(Number(d.k)); break;
    case 'fly': { const c = [[9, 9], [9, 2], [15.5, 9], [2.5, 15]][Number(d.r)]; closePanel(); const p = iso(c[0], c[1]); focusOn(p.x, p.y, 0.6, 1.1); break; }
    case 'lvl-next': closePanel(); break;
    case 'save-name': S.name = ((($('#pname') as HTMLInputElement).value || 'Commander').trim() || 'Commander').slice(0, 18); save(); toast('Profile saved'); renderPanel(); break;
    case 'join-guild': S.guild = d.g!; toast('Welcome to the guild!'); save(); renderPanel(); break;
    case 'create-guild': { const nm = (($('#gname') as HTMLInputElement).value || '').trim(); if (!nm) { toast('Enter a guild name', 'need'); break; } if (S.coins < 500) { toast('Need more: coins', 'need'); break; }
      addCoins(-500, 'Created guild ' + nm); S.guild = 'own'; S.guildName = nm; save(); renderPanel(); break; }
    case 'leave-guild': S.guild = null; save(); renderPanel(); break;
    case 'donate': if (S.coins < 100) { toast('Need more: coins', 'need'); break; } addCoins(-100, 'Guild chest donation'); S.guildChest += 100; S.guildDonated += 100; addXp(2); save(); renderPanel(); break;
    case 'chest': S.chestClaimed = true; addMars(25, 'Guild chest reward'); toast('Guild chest opened! +25 MARS', 'mars'); save(); renderPanel(); break;
    case 'copy-ref': { const v = ($('#reflink') as HTMLInputElement).value; navigator.clipboard?.writeText(v).catch(() => {}); toast('Referral link copied!'); bump('invite'); save(); break; }
    case 'share-ref': navigator.share?.({ title: 'Mars Crypto Colony', text: 'Build a crypto colony on Mars with me!', url: ($('#reflink') as HTMLInputElement).value }).then(() => bump('invite')).catch(() => {}); break;
    case 'season-claim': { const k = Number(d.k); const [, c, m] = SEASON_TIERS[k]; (S.seasonClaimed ||= []).push(k); if (c) addCoins(c, 'Season reward'); if (m) addMars(m, 'Season reward'); toast('Season reward claimed!', 'mars'); save(); renderPanel(); break; }
    case 'tut-focus': tutFocus(); break;
    case 'tut-skip': S.tutorial = 99; save(); tutRender(); updateHud(); break;
    case 'dbg': debugAct(d.k!); break;
  }
});
$('#scrim')?.addEventListener('click', () => { if (openPanel !== 'finale') closePanel(); });

async function doConnect() {
  try { await connect(); toast(`Wallet connected: ${shortAddr(WAL.address)}`, 'usdt'); renderPanel(); }
  catch (e: any) { if (e?.message === 'NO_WALLET') { openPanel_('wallet'); toast('No wallet found — install one or open in your wallet app browser', 'need'); } else toast((e?.shortMessage || e?.message || 'Connection rejected').slice(0, 90), 'need'); }
}
async function doPay(k: number) {
  if (!treasuryOk()) { toast('Treasury address not configured', 'need'); return; }
  if (!WAL.address) { await doConnect(); if (!WAL.address) return; }
  try { const tx = await payUsdt(TOPUP_PACKAGES[k]); toast(`Payment sent! Waiting for ${netByKey(tx.net!).name} confirmations…`, 'usdt'); panelTab = 'topup'; renderPanel(); }
  catch (e: any) { toast((e?.shortMessage || e?.message || 'Payment failed').slice(0, 90), 'need'); renderPanel(); }
}

function deliver(id: number) {
  const o = S.orders.find(x => x.id === id); if (!o) return;
  if (!hasItems(o.req)) { toast('Need more: ' + missing(o.req), 'need'); sfx('error'); return; }
  takeItems(o.req); S.orders = S.orders.filter(x => x !== o);
  const coins = Math.round(o.coins * deliveryMul()); closePanel(); sfx('whoosh');
  const hq = S.objects.find(x => x.t === 'hq')!; const c = objCenter(hq); focusOn(c.x, c.y - 100);
  launchDrone(); toast(`🚁 Drone launched to ${o.from}!`);
  setTimeout(() => {
    addCoins(coins, `Drone delivery to ${o.from}`); addXp(o.xp); if (o.mars) { addMars(o.mars, 'Delivery bonus'); toast(`Delivery bonus: +${o.mars} MARS`, 'mars'); }
    S.stats.deliveries++; bump('deliver'); floatText(c.x, c.y - 160, `+${coins}`, '#ffd54a', 30); sparks(c.x, c.y - 140, 18);
    const s = w2s(c.x, c.y - 140); flyIcons('coin', s.x, s.y, '#h-coins-pill', 8); sfx('coin'); toast(`Delivery complete! +${coins} coins`, 'coin');
    const n = makeOrder(); n.readyAt = now() + 4000; S.orders.push(n); if (S.tutorial === 2) tutNext(); save(); updateHud();
  }, 1900);
  save();
}

// =============================== level-up / finale ===============================
const lvQueue: number[] = [];
on('levelup', (lv: number) => { lvQueue.push(lv); if (openPanel !== 'levelup' && openPanel !== 'finale' && !document.body.classList.contains('cinematic')) setTimeout(showNextLevel, 500); });
function showNextLevel() {
  const lv = lvQueue.shift(); if (!lv) return; sfx('level'); confettiBurst(120); openPanel_('levelup', lv); S.levelStartAt = now(); fillOrders(); syncAgents(); save();
}
function afterLevelModal() {
  if (lvQueue.length) { setTimeout(showNextLevel, 250); return; }
  if (S.level >= 12 && !count('spaceport')) setTimeout(() => toast('🚀 Build the Interplanetary Spaceport to welcome the first shuttle!', 'mission'), 400);
}
export function startFinale(port: Obj) {
  closePanel(); document.body.classList.add('cinematic'); const c = iso(port.x + 1.5, port.y + 1.5); focusOn(c.x, c.y - 120, 0.7, 1.4);
  $('#cine').innerHTML = `<div class="cine-t">INCOMING TRANSMISSION</div><div class="cine-s">The first interplanetary shuttle is approaching Mars…</div>`; $('#cine').classList.add('show');
  sfx('whoosh'); setTimeout(() => { W.shuttle = { t: 0, x: c.x, y: c.y + 20 }; sfx('fanfare'); }, 1500);
}
on('shuttleLanded', () => {
  confettiBurst(260); setTimeout(() => confettiBurst(180), 600); sfx('fanfare');
  $('#cine').innerHTML = `<div class="cine-t big">WELCOME TO MARS!</div><div class="cine-s">The first interplanetary shuttle has landed</div>`;
  setTimeout(() => {
    $('#cine').classList.remove('show'); document.body.classList.remove('cinematic');
    if (!S.shuttle) { S.shuttle = true; addCoins(5000, 'Achievement: First interplanetary shuttle'); addMars(500, 'Achievement reward'); save(); }
    openPanel_('finale');
  }, 2800);
});

function debugAct(k: string) {
  if (k === 'xp') addXp(100);
  if (k === 'lvl') addXp(Math.max(1, (LEVEL_XP[S.level] ?? S.xp) - S.xp));
  if (k === 'coins') addCoins(5000, 'Debug grant');
  if (k === 'mars') addMars(300, 'Debug grant');
  if (k === 'items') { for (const i of Object.keys(ITEMS) as ItemKey[]) S.items[i] += 6; emit('hud'); }
  if (k === 'grow') for (const o of S.objects) { if (o.plantedAt) o.plantedAt -= 1e9; if (o.milkAt) o.milkAt = 1; if (o.queue) o.queue.forEach(q => q.endAt = 1); if (o.t === 'mining') o.lastCollect = (o.lastCollect || now()) - 600000; }
  if (k === 'l12') { addCoins(12000); addMars(400); addXp(LEVEL_XP[11] - S.xp); }
  if (k === 'finale') { let p = S.objects.find(o => o.t === 'spaceport'); if (!p) { const sp = findSpot(3); if (!sp) { toast('No space for spaceport', 'need'); return; } p = { id: S.nextId++, t: 'spaceport', x: sp[0], y: sp[1], w: 3, h: 3, builtAt: now() }; S.objects.push(p); } S.shuttle = false; save(); startFinale(p); return; }
  if (k === 'reset') { resetSave(); return; }
  save(); if (openPanel === 'debug') renderPanel();
}
function findSpot(n: number): [number, number] | null {
  for (let r = 0; r < 9; r++) for (let i = 9 - r; i <= 9 + r; i++) for (let j = 9 - r; j <= 9 + r; j++) {
    let ok = i >= 0 && j >= 0; for (let a = 0; a < n && ok; a++) for (let b = 0; b < n; b++) { const x = i + a, y = j + b; if (x > 17 || y > 17 || isRoad(x, y) || objAt(x, y) || !regionUnlocked(regionOf(x, y))) { ok = false; break; } }
    if (ok) { for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) { const kk = (i + a) + ',' + (j + b); if (!S.owned.includes(kk)) S.owned.push(kk); } return [i, j]; } }
  return null;
}

// =============================== tutorial ===============================
const TUT: Record<number, { short: string; text: string; icon: string }> = {
  0: { short: 'Plant wheat', text: 'Welcome, Commander! Tap an empty <b>farm plot</b> and plant <b>wheat</b>.', icon: 'sprout' },
  1: { short: 'Harvest wheat', text: 'Your wheat is growing! When it turns golden, <b>tap it to harvest</b>.', icon: 'wheat' },
  2: { short: 'Drone delivery', text: 'Open <b>🎯 Missions</b> and send a <b>drone delivery</b> to earn coins & XP.', icon: 'hf_drone' },
};
export function tutRender() {
  const t = TUT[S.tutorial]; const el = $('#tutorial');
  if (!t) { el.classList.remove('show'); W.pointerHint = null; document.querySelector('[data-nav="missions"]')?.classList.remove('pulse'); return; }
  el.innerHTML = `${ic('hf_hero', 'tut-av')}<div class="tut-b"><p>${t.text}</p><button class="skip" data-a="tut-skip">Skip tutorial</button></div>`; el.classList.add('show');
  tutFocus();
}
function tutFocus() {
  const t = S.tutorial; document.querySelector('[data-nav="missions"]')?.classList.toggle('pulse', t === 2);
  if (t === 0) { const p = S.objects.find(o => o.t === 'plot' && !o.crop); if (p) { W.pointerHint = { i: p.x, j: p.y }; const c = iso(p.x + 0.5, p.y + 0.5); focusOn(c.x, c.y - 40); } }
  else if (t === 1) { const p = S.objects.find(o => o.t === 'plot' && o.crop); if (p) W.pointerHint = { i: p.x, j: p.y }; }
  else W.pointerHint = null;
}
function tutNext() {
  S.tutorial++;
  if (S.tutorial === 2) { if (!S.orders.some(o => Object.keys(o.req).length === 1 && o.req.wheat && o.req.wheat <= 2)) { S.orders.unshift({ id: S.nextId++, req: { wheat: 2 }, coins: 60, xp: 10, mars: 2, from: 'Phobos Station', readyAt: 0 }); S.orders = S.orders.slice(0, 3); } }
  if (S.tutorial === 3) { S.tutorial = 99; setTimeout(() => { toast('Tutorial complete! +100 coins. Now grow your colony! 🚀', 'mission'); addCoins(100, 'Tutorial reward'); }, 2400); }
  save(); tutRender(); updateHud();
}

// =============================== ticking ===============================
export function tick() {
  checkListings();
  document.querySelectorAll('.cd').forEach(e => { const t = Number((e as HTMLElement).dataset.to); e.textContent = fmtTime(t - now()); });
  if (openPanel === 'factory' || openPanel === 'info') renderPanel();
  if (openPanel === 'missions' && panelTab === 'deliveries' && S.orders.some(o => o.readyAt > now() - 1500)) renderPanel();
  updateHud();
}
setInterval(() => save(), 5000);
addEventListener('visibilitychange', () => { if (document.hidden) save(); });
addEventListener('pagehide', () => save());
