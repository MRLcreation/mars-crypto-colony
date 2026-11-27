import { TECH, BRANCHES, LAB_TIERS, Tech, ZONES, zoneOf, inMap, MAP_MIN, MAP_MAX, A, BUILDINGS, BUILD_ORDER, CATALOG, CROPS, REF_TIERS, GUILD_EMBLEMS, DEMO_NAMES, ITEMS, ItemKey, LEVELS, LEVEL_XP, MARKET_TABS, MAX_LEVEL, RARITY_COLORS, REGIONS, regionOf, CatItem } from './data';
import { remoteLeaderboard, GUILD, REFS, refreshGuilds, refreshRefs, cloudCall, cloudReady, applyGrants, CLOUD } from './sync'; // [cloud]
import { S, save, on, emit, now, DEBUG, TIME_SCALE, Obj, addCoins, addMars, addXp, addItem, canStore, storageCap, storageUsed, population, count, colonyValue,
  hasItems, takeItems, missing, fillOrders, fmt, fmtTime, cropTimeMs, factorySpeed, deliveryMul, miningRate, effect, ensureDaily, bump, DAILY, isOwned, regionUnlocked,
  isRoad, isRevealed, onDeed, xpForCur, xpForNext, resetSave, makeOrder, Tx, rs, hasTech, labObj, rpPerMin, researchMs, accrueRP, penMax, mineCap } from './state';
import { W, iso, objCenter, objAt, floatText, sparks, ring, dustPuff, launchDrone, confettiBurst, focusOn, placementValid, syncAgents, w2s, s2tile, startReveal, reveal, bubbleIcon } from './world';
import { WAL, connect, disconnect, hasWallet, refreshBalance, switchNetwork, payUsdt, shortAddr, treasuryOk, walletName, explorerTx } from './wallet';
import { NETWORKS, TOPUP_PACKAGES, netByKey, TREASURY_ADDRESS, TON_TREASURY_ADDRESS, tgAppLink, tgConfigured } from './config';
import { inTelegram, tgUser, showBack, hideBack, shareLink, openLink } from './telegram';
import { TONW, initTon, tonConnect, tonDisconnect, refreshTonBalance, tonPay, tonTreasuryOk, mountTonButton } from './ton';
import { sfx } from './sound';
import { renderGuide as tutRenderImpl, guideTick, skipGuide, replayGuide, guideNext, guideSpeed, guideFast, guideFastMs, isGuiding, guideDone, guideApi, markGuide, focusGoal, migrateGuide } from './guide';
export function tutRender() { tutRenderImpl(); }

const $ = (s: string) => document.querySelector(s) as HTMLElement;
const NET_COIN: Record<string, string> = { bsc: 'c_bnb', polygon: 'c_pol', ethereum: 'c_eth', arbitrum: 'c_arb', ton: 'c_ton', tron: 'c_trx' };
const netCoin = (k: string) => NET_COIN[k] || 'coin';
/** Short "what you get" line + corner tag for build cards (e.g. Habitat: +4 colonists). */
function benefit(b: (typeof BUILDINGS)[string]): { tag: string; text: string } {
  if (b.pop) return { tag: `+${b.pop} ${ic('i_colonist', 'ic sm')}`, text: `+${b.pop} colonists` };
  if (b.storage) return { tag: `+${b.storage} ${ic('i_crate', 'ic sm')}`, text: `+${b.storage} storage` };
  if (b.key === 'lab') return { tag: `+RP ${ic('i_rp', 'ic sm')}`, text: 'Research Points over time · Tech Tree' };
  if (b.key === 'techhub') return { tag: `+50% ${ic('i_rp', 'ic sm')}`, text: b.desc };
  if (b.recipe) return { tag: '', text: `${Object.keys(b.recipe.in).map(k => ITEMS[k as ItemKey].name).join(' + ')} → ${ITEMS[b.recipe.out].name}` };
  return { tag: '', text: b.desc };
}
const ic = (n: string, cls = 'ic') => `<img class="${cls}" src="${A(n)}" alt="" draggable="false">`;
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const isTon = () => netByKey(S.netKey).kind === 'ton';
const shortTon = (a: string) => a ? a.slice(0, 4) + '…' + a.slice(-4) : '';
const cur = (c: 'coins' | 'mars', n: number) => `${ic(c === 'coins' ? 'coin' : 'token', 'ic sm')}${fmt(n)}`;

// =============================== HUD ===============================
export function buildHud() {
  for (const k in hudCache) delete hudCache[k]; // HUD markup is recreated below
  setupTool();
  migrateGuide();
  $('#hud').innerHTML = `
  <div class="hud-bar">
    <div class="pill lvl" data-a="profile" title="Profile and settings">
      <div class="xp-ring"><svg viewBox="0 0 36 36" aria-hidden="true"><circle class="xr-bg" cx="18" cy="18" r="15.5" fill="none" stroke-width="3"/><circle class="xr-fg" id="h-xp-ring" cx="18" cy="18" r="15.5" fill="none" stroke-width="3" pathLength="100" stroke-dasharray="0 100" transform="rotate(-90 18 18)"/></svg>
        <span id="h-lvl">1</span>
      </div>
      <div class="lvl-meta"><small>LEVEL</small><div class="xpbar"><i id="h-xp"></i></div></div>
    </div>
    <div class="pill res" data-a="storage" id="h-coins-pill">${ic('coin')}<b id="h-coins">0</b><span class="plus" data-a="wallet" title="Top up">${ic('i_plus', 'ic sm')}</span></div>
    <div class="pill res mars" data-a="mars-info" id="h-mars-pill">${ic('token')}<b id="h-mars">0</b></div>
    <div class="pill res rp" data-a="research" id="h-rp-top">${ic('i_rp')}<b id="h-rp-top-n">0</b></div>
    <div class="pill sm store" data-a="storage" id="h-store-pill">${ic('i_crate')}<b id="h-store">0/60</b></div>
    <div class="pill sm pop" data-a="profile" id="h-pop-pill">${ic('i_colonist')}<b id="h-pop">2</b></div>
    <div class="hud-crypto" id="h-crypto">
      <div class="pill usdt" data-a="wallet">${ic('usdt')}<b id="h-usdt">--</b></div>
      <div class="chip" data-a="networks" id="h-net"></div>
      <button class="btn-wallet" data-a="wallet" id="h-wallet">Connect Wallet</button>
    </div>
  </div>`;
  $('#side').innerHTML = `
    <button class="round rp" data-a="research" id="h-rp-pill" title="Research Points · Tech Tree">${ic('i_rp', 'ic r')}<b id="h-rp">0</b></button>
    <button class="round" data-a="map" title="Mars regions">${ic('i_map', 'ic r')}</button>
    <button class="round" data-a="sound" id="b-sound" title="Sound">${ic('i_sound', 'ic r')}</button>
    <button class="round" data-a="history" title="Transactions">${ic('i_log', 'ic r')}</button>
    ${DEBUG ? '<button class="round dbg" data-a="debug" title="Debug">' + ic('i_bug', 'ic r') + '</button>' : ''}`;
  $('#nav').innerHTML = [['colony', 'i_home', 'Colony'], ['market', 'i_gem', 'Market'], ['missions', 'i_target', 'Missions'], ['wallet', 'i_wallet', 'Wallet'], ['community', 'i_trophy', 'Community']]
    .map(([k, e, l]) => `<button data-a="${k}" data-nav="${k}">${ic(e, 'ic e')}<span>${l}</span><i class="dot" id="dot-${k}"></i></button>`).join('');
  $('#buildBtn').innerHTML = `${ic('i_hammer', 'ic hammer')}<span>Build</span>`;
  updateHud();
}
let lastCoins = -1;
/* HUD writes only touch the DOM when the value changed (updateHud runs every second and on every event). */
const hudCache: Record<string, string> = {};
function setText(sel: string, v: string) { if (hudCache[sel] === v) return; const e = $(sel); if (!e) return; hudCache[sel] = v; e.textContent = v; }
function setHtml(sel: string, v: string) { if (hudCache['h:' + sel] === v) return; const e = $(sel); if (!e) return; hudCache['h:' + sel] = v; e.innerHTML = v; }
function setStyle(sel: string, prop: string, v: string) { const k = 's:' + sel + prop; if (hudCache[k] === v) return; const e = $(sel) as HTMLElement; if (!e) return; hudCache[k] = v; (e.style as any)[prop] = v; }
export function updateHud() {
  setText('#h-lvl', String(S.level));
  const span = xpForNext() - xpForCur(); const pct = S.level >= MAX_LEVEL ? 100 : Math.min(100, ((S.xp - xpForCur()) / span) * 100);
  setStyle('#h-xp', 'width', pct + '%');
  const ring = $('#h-xp-ring'); if (ring) ring.setAttribute('stroke-dasharray', `${pct.toFixed(1)} 100`);
  setText('#h-coins', fmt(S.coins)); setText('#h-mars', fmt(S.mars));
  if (lastCoins >= 0 && S.coins !== lastCoins) bumpEl('#h-coins-pill'); lastCoins = S.coins;
  setText('#h-store', `${storageUsed()}/${storageCap()}`);
  $('#h-store-pill').classList.toggle('full', storageUsed() >= storageCap());
  setText('#h-pop', String(population()));
  setText('#h-rp', fmt(S.rp)); $('#h-rp-pill').classList.toggle('on', !!labObj() || S.rp > 0);
  const rpTop = $('#h-rp-top'); if (rpTop) { rpTop.classList.toggle('on', !!labObj() || S.rp > 0); setText('#h-rp-top-n', fmt(S.rp)); }
  const n = netByKey(S.netKey);
  setHtml('#h-net', `${ic(netCoin(n.key), 'ic coin')}${innerWidth < 500 ? n.short : n.name}${!isTon() && WAL.address && WAL.chainId !== n.chainId ? ic('i_warn', 'ic sm') : ''}`);
  const ton = isTon(); const addr = ton ? TONW.address : WAL.address;
  setText('#h-usdt', ton ? (TONW.address ? (TONW.loading ? '…' : TONW.usdt ?? '--') : '--') : (WAL.address ? (WAL.loading ? '…' : WAL.usdt ?? '--') : '--'));
  const wb = $('#h-wallet'); if (wb) { setText('#h-wallet', addr ? (ton ? shortTon(addr) : shortAddr(addr)) : (innerWidth < 500 ? 'Connect' : 'Connect Wallet')); wb.classList.toggle('on', !!addr); }
  // hide USDT / network / connect until a wallet is used, or after the guide (level 3+)
  const cryptoOn = !!addr || !!S.sawWallet || (guideDone() && S.level >= 3);
  document.body.classList.toggle('crypto-show', cryptoOn);
  { const im = $('#b-sound img') as HTMLImageElement; const src = A(S.sound ? 'i_sound' : 'i_mute'); if (im.getAttribute('src') !== src) im.src = src; }
  ensureDaily();
  $('#dot-missions').classList.toggle('show', dailyList().some(d => (S.daily.prog[d.key] || 0) >= d.goal && !S.daily.claimed[d.key]) || S.orders.some(o => hasItems(o.req)));
  renderQuests();
}
const dailyList = () => DAILY.filter(d => !d.level || S.level >= d.level);
function bumpEl(sel: string) { const e = $(sel); if (!e) return; e.classList.remove('bump'); void e.offsetWidth; e.classList.add('bump'); }

function renderQuests() {
  const slots: string[] = [];
  
  for (const o of S.orders) { if (slots.length >= 3) break;
    const [k, v] = Object.entries(o.req)[0] as [ItemKey, number]; const have = Math.min(v, S.items[k]);
    const ready = hasItems(o.req);
    slots.push(`<div class="q ${ready ? 'ready' : ''}" data-a="missions">${ic(ITEMS[k].icon)}<div><b>${have}/${v}</b><small>${Object.keys(o.req).length > 1 ? '+' + (Object.keys(o.req).length - 1) + ' more' : o.from}</small></div>${ready ? '<em>' + ic('i_check', 'ic sm') + '</em>' : ''}</div>`); }
  const html = slots.join(''); const q = $('#quests'); if (q.innerHTML !== html) q.innerHTML = html;
}

// =============================== toasts / fx ===============================
export function toast(msg: string, kind = 'info') {
  const el = document.createElement('div'); el.className = 'toast ' + kind;
  const icon = ({ mars: ic('token'), mission: ic('i_target'), usdt: ic('usdt'), built: ic('i_hammer'), coin: ic('coin'), sold: ic('i_gem'), need: ic('i_warn'), lock: ic('i_lock'), goat: ic('goat'), plant: ic('i_sprout'), rocket: ic('i_rocket'), research: ic('i_rp'), drone: ic('hf_drone'), share: ic('i_share'), info: ic('i_sparkle') } as any)[kind] ?? '';
  el.innerHTML = `${icon}<span>${esc(msg)}</span>`;
  // the same message tapped repeatedly replaces itself instead of stacking copies
  const key = msg.replace(/\d+/g, '#'); // "Wheat ready in 5s" and "... 4s" are the same toast
  for (const old of [...$('#toasts').children]) if ((old as HTMLElement).dataset.msg === key) old.remove();
  el.dataset.msg = key; $('#toasts').appendChild(el);
  while ($('#toasts').children.length > 3) $('#toasts').firstElementChild!.remove();
  setTimeout(() => el.classList.add('out'), kind === 'need' ? 1600 : 2600); setTimeout(() => el.remove(), 3200);
}
on('toast', (m: string, k: string) => { toast(m, k); if (k === 'mars') sfx('mars'); if (k === 'mission') sfx('coin'); });
on('hud', () => updateHud()); on('sfx', (k: string) => sfx(k as any)); on('quests', () => updateHud());
on('wallet', () => { updateHud(); if (openPanel === 'wallet') renderPanel(); });
on('txs', () => { if (openPanel === 'wallet' || openPanel === 'history') renderPanel(); });
on('coinburst', (n: number) => flyIcons('coin', W.vw / 2, W.vh / 2, '#h-coins-pill', Math.min(18, 6 + Math.floor(n / 300))));
on('goal-act', (name: string) => { if (name === 'missions') openPanel_('missions'); else if (name === 'build') openPanel_('build'); else if (name === 'research') { const l = labObj(); if (l) openPanel_('research', l); else openPanel_('build'); } });
on('guide-close', () => { if (openPanel && openPanel !== 'levelup' && openPanel !== 'finale') closePanel(); });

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
on('tapObj', (o: Obj, viaBubble: boolean) => { sfx('tap'); poke(o); if (TOOL.kind && TOOL.anchor !== o) hideTool(); handleObj(o, viaBubble); });
on('tapTile', (i: number, j: number) => {
  W.sel = null; if (!inMap(i, j)) { toast('Uncharted wilderness beyond the colony map', 'lock'); return; } const r = regionOf(i, j);
  if (!isRevealed(i, j)) { const z = ZONES[zoneOf(i, j)]; toast(`${z.name} is hidden in the dust. Reveals at level ${z.level}`, 'lock'); sfx('error'); return; }
  if (!regionUnlocked(r)) { toast(`${REGIONS[r].name} unlocks at level ${REGIONS[r].level}`, 'lock'); sfx('error'); return; }
  if (isRoad(i, j)) return;
  if (!isOwned(i, j)) { landPrompt(i, j); return; }
  W.highlight = { i, j, until: performance.now() + 600 };
});
on('placeMove', (i: number, j: number) => { if (!W.place) return; W.place.i = Math.max(MAP_MIN, Math.min(MAP_MAX - 1, i)); W.place.j = Math.max(MAP_MIN, Math.min(MAP_MAX - 1, j)); updatePlaceBar(); });

function handleObj(o: Obj, viaBubble: boolean) {
  const t = now();
  if (o.t === 'plot') {
    // Empty field: replant instantly with the remembered crop (first time: pick a crop once).
    // Empty: plant this plot with the remembered crop and offer the seed bag to swipe over more plots (tap the bag = plant the whole field).
    if (!o.crop) { if (S.lastSeed && S.level >= CROPS[S.lastSeed].level && S.guide !== 'plant' && S.guide !== 'pick-wheat') { if (plantPlot(o, S.lastSeed)) { save(); } showTool('seed', o); return; } W.sel = o; openPanel_('plant', o); return; }
    // Ripe: harvest it and show the sickle; drag it across plots to harvest them, or tap it to harvest everything ripe.
    if (t >= (o.plantedAt || 0) + (o.growMs || 0)) { if (harvestPlot(o)) { save(); } showTool('sickle', o); return; }
    W.sel = o; toast(`${ITEMS[CROPS[o.crop].item].name} ready in ${fmtTime((o.plantedAt || 0) + (o.growMs || 0) - t)}`); return;
  }
  W.sel = o;
  if (o.t === 'pen') {
    if (o.milkAt && t >= o.milkAt) { collectAllMilk(o); return; }
    if (!o.milkAt) { feedAllGoats(o); return; }
    toast(`Goats are making milk… ${fmtTime(o.milkAt - t)}`, 'goat'); return;
  }
  if (o.queue) {
    if (o.queue.some(q => q.endAt <= t) && viaBubble) { collectAllFactories(o); return; }
    openPanel_('factory', o); return;
  }
  if (o.t === 'mining') { collectMining(o); return; }
  if (o.t === 'lab') { if (researchReady()) { claimResearch(); return; } openPanel_('research', o); guideTick(); return; }
  if (o.t === 'hq') { openPanel_('missions'); return; }
  if (o.t === 'spaceport' && S.shuttle) { toast('The first interplanetary shuttle has landed here!', 'rocket'); return; }
  if (o.t === 'spaceport' && !document.body.classList.contains('cinematic')) { startFinale(o); return; } // finale interrupted by a reload: replay it
  openPanel_('info', o);
}

const isRipe = (o: Obj, t = now()) => o.t === 'plot' && !!o.crop && !!o.plantedAt && t >= o.plantedAt + (o.growMs || 0);
/** Harvests one ripe plot (pop + floater + icons arcing into storage). Returns false if storage is full. */
function harvestPlot(o: Obj, delay = 0, quiet = false) {
  const cd = CROPS[o.crop!]; let qty = cd.yield; if (Math.random() < effect('yield') / 100 + rs('yield') / 100 + (onDeed(o.x, o.y) ? 0.1 : 0)) qty++;
  if (!canStore(qty)) { if (!quiet) { toast('Need more storage! Build a Warehouse or deliver goods.', 'need'); sfx('error'); } return false; }
  const item = cd.item; o.crop = undefined; o.plantedAt = undefined; addItem(item, qty); S.stats.harvested += qty; poke(o);
  const fx = () => { const c = objCenter(o); floatText(c.x, c.y - 40, `+${qty}`, '#fff'); sparks(c.x, c.y - 20, 10, '#ffe27a');
    const s = objScreen(o); flyIcons(ITEMS[item].icon, s.x, s.y, '#h-store-pill', 2); sfx('harvest'); };
  if (delay) setTimeout(fx, delay); else fx();
  addXp(cd.xp); bump('harvest', qty);
  guideTick();
  return true;
}
/** One-tap batch: every ripe plot, in a wave outward from the tapped one. */
function harvestWave(first: Obj) {
  const t = now(); const ready = byDist(S.objects.filter(o => isRipe(o, t)), first);
  let k = 0, any = false;
  for (const o of ready) { if (!harvestPlot(o, k * 110, any)) { if (any) toast('Need more storage! Build a Warehouse or deliver goods.', 'need'); break; } any = true; k++; }
  if (any) { save(); }
  return any;
}
const byDist = (list: Obj[], from: Obj) => { const c0 = objCenter(from); return list.sort((a, b) => { const A1 = objCenter(a), B1 = objCenter(b); return Math.hypot(A1.x - c0.x, A1.y - c0.y) - Math.hypot(B1.x - c0.x, B1.y - c0.y); }); };
/** Empty plots of the tapped field: the connected group of adjacent plots, plus empty plots within 2 tiles. */
function fieldEmpties(o: Obj) {
  const plots = S.objects.filter(x => x.t === 'plot'); const key = (x: Obj) => x.x + ',' + x.y; const at = new Map(plots.map(x => [key(x), x]));
  const seen = new Set<Obj>([o]); const stack = [o];
  while (stack.length) { const c = stack.pop()!; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const n = at.get((c.x + dx) + ',' + (c.y + dy)); if (n && !seen.has(n)) { seen.add(n); stack.push(n); } } }
  for (const x of plots) if (Math.max(Math.abs(x.x - o.x), Math.abs(x.y - o.y)) <= 2) seen.add(x);
  return byDist([...seen].filter(x => !x.crop), o);
}
/** Plants a crop on many plots at once (cost per plot, as many as affordable) with a staggered planting wave. */
function plantWave(plots: Obj[], crop: string, from?: Obj) {
  const cd = CROPS[crop]; if (S.level < cd.level) return 0;
  const list = from ? byDist(plots.filter(x => !x.crop), from) : plots.filter(x => !x.crop);
  if (!list.length) { toast('No empty plots here', 'need'); return 0; }
  const n = Math.min(list.length, Math.floor(S.coins / cd.seed));
  if (!n) { toast(`Need more: ${cd.seed - S.coins} coins`, 'need'); sfx('error'); return 0; }
  S.lastSeed = crop;
  list.slice(0, n).forEach((o, k) => {
    o.crop = crop; o.plantedAt = now();
    o.growMs = guideFast() ? guideFastMs(cropTimeMs(crop, onDeed(o.x, o.y))) : cropTimeMs(crop, onDeed(o.x, o.y));
    setTimeout(() => { const c = objCenter(o); floatText(c.x, c.y - 30, `-${cd.seed}`, '#ffd54a', 18); sparks(c.x, c.y - 10, 8, '#a3e635'); sfx('plant'); }, k * 90);
  });
  addCoins(-cd.seed * n, n > 1 ? `Planted ${n} ${ITEMS[cd.item].name}` : undefined);
  toast(n < list.length ? `Planted ${n} of ${list.length} plots — need more coins for the rest` : `Planted ${n} ${ITEMS[cd.item].name} plot${n > 1 ? 's' : ''}`, n < list.length ? 'need' : 'plant');
  guideTick(); save();
  return n;
}
function plant(o: Obj, crop: string) {
  const cd = CROPS[crop]; if (S.level < cd.level || o.crop) return;
  if (S.coins < cd.seed) { toast(`Need more: ${cd.seed - S.coins} coins`, 'need'); sfx('error'); return; }
  addCoins(-cd.seed); o.crop = crop; o.plantedAt = now();
  o.growMs = guideFast() ? guideFastMs(cropTimeMs(crop, onDeed(o.x, o.y))) : cropTimeMs(crop, onDeed(o.x, o.y));
  const c = objCenter(o); floatText(c.x, c.y - 30, `-${cd.seed}`, '#ffd54a', 18); sfx('plant');
  S.lastSeed = crop;
  guideTick(); save();
}
/** Plants one plot (used by the swipe seed bag). */
function plantPlot(o: Obj, crop: string) {
  const cd = CROPS[crop]; if (S.level < cd.level || o.crop || o.t !== 'plot') return false;
  if (S.coins < cd.seed) { toast(`Need more: ${cd.seed - S.coins} coins`, 'need'); sfx('error'); return false; }
  addCoins(-cd.seed); o.crop = crop; o.plantedAt = now(); poke(o);
  o.growMs = guideFast() ? guideFastMs(cropTimeMs(crop, onDeed(o.x, o.y))) : cropTimeMs(crop, onDeed(o.x, o.y));
  const c = objCenter(o); floatText(c.x, c.y - 30, `-${cd.seed}`, '#ffd54a', 18); sparks(c.x, c.y - 10, 8, '#a3e635'); sfx('plant');
  S.lastSeed = crop; guideTick();
  return true;
}
function plantAllEmpty(crop: string) { closePanel(); const hq = S.objects.find(o => o.t === 'hq'); plantWave(S.objects.filter(o => o.t === 'plot' && !o.crop), crop, hq); }
/** Feeds every hungry goat pen (as far as feed lasts). */
function feedAllGoats(first: Obj) {
  const pens = byDist(S.objects.filter(o => o.t === 'pen' && !o.milkAt), first); let n = 0;
  for (const o of pens) { if (!(S.items.corn >= 1 || S.items.wheat >= 2)) break; feedGoats(o, n * 120); n++; }
  if (!n) { toast('Need more: 1 Corn (or 2 Wheat) to feed goats', 'need'); sfx('error'); return false; }
  if (n < pens.length) toast(`Fed ${n} of ${pens.length} pens — need more corn or wheat`, 'need'); else if (n > 1) toast(`Fed ${n} goat pens`, 'goat');
  return true;
}
function collectAllMilk(first: Obj) {
  const t = now(); const pens = byDist(S.objects.filter(o => o.t === 'pen' && o.milkAt && t >= o.milkAt), first); let n = 0;
  for (const o of pens) { if (!collectMilk(o, n * 120)) break; n++; }
  return n > 0;
}
function collectAllFactories(first: Obj) {
  const t = now(); const facs = byDist(S.objects.filter(o => o.queue && o.queue.some(q => q.endAt <= t)), first); let n = 0;
  for (const o of facs) { if (!collectFactory(o, n * 140)) break; n++; }
  return n > 0;
}
function feedGoats(o: Obj, delay = 0) {
  let cost: Partial<Record<ItemKey, number>> | null = null;
  if (S.items.corn >= 1) cost = { corn: 1 }; else if (S.items.wheat >= 2) cost = { wheat: 2 };
  if (!cost) { toast('Need more: 1 Corn (or 2 Wheat) to feed goats', 'need'); sfx('error'); return; }
  takeItems(cost); o.fedAt = now(); o.milkAt = now() + (guideFast() && (S.stats.milk || 0) === 0 ? 8000 : 40000) / TIME_SCALE / factorySpeed() / (1 + rs('milkspeed') / 100);
  setTimeout(() => { const c = objCenter(o); floatText(c.x, c.y - 60, 'Yum!', '#bef264'); sparks(c.x, c.y - 30, 8, '#bef264'); sfx('plant'); }, delay); save(); guideTick();
}
function collectMilk(o: Obj, delay = 0) {
  const mq = 2 + rs('milk'); if (!canStore(mq)) { toast('Need more storage!', 'need'); sfx('error'); return false; }
  addItem('milk', mq); o.fedAt = undefined; o.milkAt = undefined; S.stats.milk++; bump('milk'); addXp(4);
  setTimeout(() => { const c = objCenter(o); floatText(c.x, c.y - 60, '+' + mq, '#fff'); const s = objScreen(o); flyIcons('milk', s.x, s.y, '#h-store-pill', 2); sfx('harvest'); }, delay); save(); guideTick();
  return true;
}
const qSlots = () => 3 + (S.level >= 8 ? 1 : 0) + rs('queue');
function startJob(o: Obj) {
  const r = BUILDINGS[o.t].recipe!; const q = o.queue!;
  if (q.length >= qSlots()) { toast('Production queue is full', 'need'); sfx('error'); return; }
  if (!hasItems(r.in)) { toast('Need more: ' + missing(r.in), 'need'); sfx('error'); return; }
  takeItems(r.in); const dur = (guideFast() && S.stats.produced === 0 ? 8000 : r.time * 1000) / TIME_SCALE / factorySpeed(); const lastEnd = q.length ? q[q.length - 1].endAt : now();
  q.push({ endAt: Math.max(now(), lastEnd) + dur, dur }); sfx('plant'); save(); renderPanel(); guideTick();
}
function collectFactory(o: Obj, delay = 0) {
  const r = BUILDINGS[o.t].recipe!; const t = now(); const done = o.queue!.filter(q => q.endAt <= t).length;
  let n = 0; while (n < done && canStore(r.outQty * (n + 1))) n++;
  if (!n) { if (done) { toast('Need more storage!', 'need'); sfx('error'); } return false; }
  o.queue!.splice(0, n); addItem(r.out, n * r.outQty); S.stats.produced += n; bump('produce', n); addXp(r.xp * n);
  setTimeout(() => { const c = objCenter(o); floatText(c.x, c.y - 80, `+${n * r.outQty}`, '#fff'); sparks(c.x, c.y - 60, 12); const s = objScreen(o); flyIcons(ITEMS[r.out].icon, s.x, s.y, '#h-store-pill', Math.min(5, n + 1)); sfx('harvest'); }, delay);
  save(); if (openPanel === 'factory') renderPanel();
  return true;
}
function collectMining(o: Obj) {
  const t = now(); const rate = miningRate() * TIME_SCALE; const amt = Math.min(mineCap(), (t - (o.lastCollect || t)) * rate); const whole = Math.floor(amt);
  if (whole < 1) { openPanel_('info', o); return; }
  o.lastCollect = t - (amt - whole) / rate; addMars(whole, 'Mining payout'); addXp(whole * 2);
  // research: new ore types come up with each payout
  const ores: [ItemKey, number][] = []; if (hasTech('min2')) ores.push(['ore', 1 + Math.floor(whole / 5)]); if (hasTech('min4')) ores.push(['ice', 1 + Math.floor(whole / 8)]);
  for (const [k, n] of ores) if (canStore(n)) { addItem(k, n); setTimeout(() => { const s = objScreen(o); flyIcons(ITEMS[k].icon, s.x, s.y, '#h-store-pill', 2); }, 300); toast(`+${n} ${ITEMS[k].name} from the mine`, 'research'); }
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
  if (!Number.isInteger(i) || !Number.isInteger(j) || isOwned(i, j)) { closePanel(); return; }
  if (!inMap(i, j) || !isRevealed(i, j) || !regionUnlocked(regionOf(i, j)) || isRoad(i, j) || objAt(i, j)) { toast('This tile cannot be claimed yet', 'need'); sfx('error'); closePanel(); return; }
  const N = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const adj = N.some(([a, b]) => isOwned(i + a, j + b) || (isRoad(i + a, j + b) && N.some(([c, d]) => isOwned(i + a + c, j + b + d))));
  if (!adj) { toast('Land must connect to your colony', 'need'); sfx('error'); return; }
  const c = landCost(); if (S.coins < c) { toast(`Need more: ${fmt(c - S.coins)} coins`, 'need'); sfx('error'); return; }
  addCoins(-c, 'Bought land tile'); S.owned.push(i + ',' + j); const p = iso(i + 0.5, j + 0.5); ring(p.x, p.y, '#fde68a'); sparks(p.x, p.y, 12); sfx('build'); addXp(3); save(); closePanel();
}

// ---------- placement ----------
export function landCostAt(owned: number) { return 120 + Math.max(0, owned - 36) * 18; }
/** Cheapest  w×h  footprint we can make valid by buying the fewest revealed, connected tiles. */
function expandSpot(w: number, h: number, reserve: number): { i: number; j: number; buy: [number, number][] } | null {
  let best: { i: number; j: number; buy: [number, number][]; score: number } | null = null;
  for (let i = MAP_MIN; i <= MAP_MAX - w; i++) for (let j = MAP_MIN; j <= MAP_MAX - h; j++) {
    const buy: [number, number][] = []; let ok = true, touch = false;
    for (let a = 0; a < w && ok; a++) for (let b = 0; b < h; b++) {
      const x = i + a, y = j + b;
      if (!inMap(x, y) || isRoad(x, y) || objAt(x, y) || !isRevealed(x, y) || !regionUnlocked(regionOf(x, y))) { ok = false; break; }
      if (isOwned(x, y)) touch = true; else buy.push([x, y]);
    }
    if (!ok || !buy.length) continue;
    if (!touch) {
      const N = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      touch = buy.some(([x, y]) => N.some(([dx, dy]) => isOwned(x + dx, y + dy) || isRoad(x + dx, y + dy)));
    }
    if (!touch) continue;
    let cost = 0, n = S.owned.length;
    for (let k = 0; k < buy.length; k++) cost += landCostAt(n + k);
    if (S.coins < cost + reserve) continue;
    const score = buy.length * 200 + cost + Math.hypot(i - 9, j - 9);
    if (!best || score < best.score) best = { i, j, buy, score };
  }
  return best;
}
function startPlace(t: string, deed?: string, nftUid?: number) {
  closePanel(); const b = BUILDINGS[t]; const w = deed ? 2 : b.w, h = deed ? 2 : b.h;
  let best: [number, number] | null = null; let short = '';
  outer: for (let r = 0; r < 20; r++) for (let i = 8 - r; i <= 8 + r; i++) for (let j = 8 - r; j <= 8 + r; j++) if (placementValid(t, i, j, w, h, !!deed)) { best = [i, j]; break outer; }
  if (!best && !deed) {
    const exp = expandSpot(w, h, 0);
    if (exp) {
      let land = 0, n0 = S.owned.length;
      for (let k = 0; k < exp.buy.length; k++) land += landCostAt(n0 + k);
      let need = land + (nftUid ? 0 : b.cost) - S.coins;
      if (need > 0 && isGuiding() && need <= 500) { addCoins(need, 'Colony fund: land for ' + b.name); need = 0; }
      const affordable = need <= 0 && (nftUid || (b.costMars || 0) <= S.mars);
      if (!affordable) { exp.buy.length = 0; short = need > 0 ? `Need more: ${fmt(need)} coins for land + ${b.name}` : `Need more: ${(b.costMars || 0) - S.mars} MARS`; }
      // buy in an order that stays connected to the colony
      let left = [...exp.buy], guard = 0;
      while (left.length && guard++ < 16) {
        const next = left.find(([x, y]) => {
          const N = [[1, 0], [-1, 0], [0, 1], [0, -1]];
          return N.some(([dx, dy]) => isOwned(x + dx, y + dy) || (isRoad(x + dx, y + dy) && N.some(([cx, cy]) => isOwned(x + dx + cx, y + dy + cy))));
        });
        if (!next) break;
        const c = landCost(); if (S.coins < c) break;
        addCoins(-c, 'Bought land tile'); S.owned.push(next[0] + ',' + next[1]);
        left = left.filter(p => p !== next);
      }
      if (placementValid(t, exp.i, exp.j, w, h, false)) {
        best = [exp.i, exp.j];
        const n = exp.buy.length - left.length;
        if (n) toast(`Claimed ${n} land tile${n > 1 ? 's' : ''} so ${b.name} can be placed`, 'built');
      }
    }
  }
  const [i, j] = best || [6, 6];
  W.place = { t, i, j, w, h, deed }; (W.place as any).nft = nftUid;
  const c = iso(i + w / 2, j + h / 2); focusOn(c.x, c.y);
  $('#placebar').classList.add('show'); updatePlaceBar(); document.body.classList.add('placing');
  if (!best) toast(deed ? 'No free tiles in unlocked regions' : short || 'No free land — buy more land tiles first', 'need');
}
function updatePlaceBar() {
  const P = W.place!; const ok = placementValid(P.t, P.i, P.j, P.w, P.h, !!P.deed);
  const name = P.deed ? CATALOG.find(c => c.id === P.deed)!.name : BUILDINGS[P.t].name;
  $('#placebar').innerHTML = `<div class="pb-t">${esc(name)}<small>${ok ? 'Tap the map to move, then confirm' : P.deed ? 'Pick free tiles in an unlocked region' : 'Needs free land you own (tap elsewhere)'}</small></div>
   <button class="btn red" data-a="place-cancel">${ic('i_close', 'ic bt')}</button><button class="btn green" data-a="place-ok" ${ok ? '' : 'disabled'}>${ic('i_check', 'ic bt')}</button>`;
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
    if (b.recipe) o.queue = []; if (P.t === 'mining') o.lastCollect = now(); if (P.t === 'lab') { o.tier = 1; S.rpAt = now(); }
    S.objects.push(o); dustPuff(o); toast(`${b.name} built!`, 'built'); addXp(Math.max(5, Math.round(b.cost / 60)));
    syncAgents(); fillOrders();
    if (P.t === 'spaceport') setTimeout(() => startFinale(o), 900);
    if (P.t === 'lab' && isGuiding() && (S.rp || 0) < 25) S.rp = 25; setTimeout(guideTick, 400);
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
  if (name === 'map') markGuide('map');
  if (name === 'wallet') S.sawWallet = true;
  setTimeout(() => guideTick(), 50);
}
function defaultTab(n: string) { return ({ market: 'Land', missions: 'deliveries', community: 'leaderboard', build: 'farm', wallet: 'wallet' } as any)[n] || ''; }
function openSheet(html: string, name: string, cls = '') {
  const root = $('#sheet'); const fresh = !root.classList.contains('show') || root.dataset.name !== name;
  const old = root.querySelector('.sheet-body') as HTMLElement | null; const st = old ? old.scrollTop : 0;
  hideTool(); root.dataset.name = name; root.className = 'sheet show ' + cls;
  root.innerHTML = `<div class="sheet-card ${fresh ? 'enter' : ''}"><button class="close" data-a="close">${ic('i_close', 'ic x')}</button><div class="sheet-body">${html}</div></div>`;
  if (!fresh) (root.querySelector('.sheet-body') as HTMLElement).scrollTop = st;
  $('#scrim').classList.add('show'); openPanel = name;
  showBack(() => { if (!document.body.classList.contains('cinematic')) closePanel(); }); // Telegram BackButton closes modals
  mountTonButton();
}
export function closePanel() {
  hideBack(); mountTonButton();
  const was = openPanel; $('#sheet').classList.remove('show'); $('#scrim').classList.remove('show'); openPanel = ''; W.sel = null;
  document.querySelectorAll('#nav button').forEach(b => b.classList.remove('on'));
  if (was === 'levelup') {
    if (S.level >= 2) markGuide('lvl-2');
    if (S.level >= 3) markGuide('lvl-3');
    afterLevelModal();
  }
  if (was === 'finale' && lvQueue.length) setTimeout(showNextLevel, 250);
  setTimeout(() => guideTick(), 80);
}
export function renderPanel() {
  const f = (PANELS as any)[openPanel]; if (f) openSheet(f(panelArg), openPanel, openPanel === 'levelup' || openPanel === 'finale' ? 'modal' : '');
}
const tabs = (list: [string, string][], curr: string) => `<div class="tabs">${list.map(([k, l]) => `<button class="${k === curr ? 'on' : ''}" data-a="tab" data-t="${k}">${l}</button>`).join('')}</div>`;
const reqHtml = (req: Partial<Record<ItemKey, number>>) => Object.entries(req).map(([k, v]) => `<span class="req ${S.items[k as ItemKey] >= (v || 0) ? 'ok' : 'no'}">${ic(ITEMS[k as ItemKey].icon)}${S.items[k as ItemKey]}/${v}</span>`).join('');

const PANELS = {
  plant(o: Obj | null) {
    // o = tapped plot → plants its whole field; o = null → plants every empty plot. The choice is remembered.
    const all = S.objects.filter(x => x.t === 'plot' && !x.crop); const field = o ? fieldEmpties(o) : all; const n = field.length;
    return `<h2>Plant a crop</h2><p class="muted tiny">${o ? `Plants all <b>${n}</b> empty plot${n > 1 ? 's' : ''} in this field at once` : `Plants all <b>${n}</b> empty plots in your colony`} · cost per plot. Your choice is remembered: next time just tap an empty field.</p>
      <div class="seed-row">${Object.entries(CROPS).map(([k, c]) => {
      const lock = S.level < c.level; return `<button class="seed ${lock ? 'locked' : ''} ${S.lastSeed === k ? 'on' : ''}" ${lock ? 'disabled' : `data-a="plant" data-c="${k}" data-o="${o ? o.id : 'all'}"`}>
      ${ic(k, 'ic xl')}<b>${ITEMS[c.item].name}</b><small>${lock ? ic('i_lock', 'ic sm') + ' Level ' + c.level : `${ic('i_timer', 'ic sm')} ${fmtTime(cropTimeMs(k, o ? onDeed(o.x, o.y) : false))} · +${c.yield}`}</small><span class="price">${cur('coins', c.seed)}${n > 1 && !lock ? ` ×${n}` : ''}</span></button>`; }).join('')}</div>
      <p class="muted tiny">Tip: next time just tap an empty field, or drag the seed bag across plots.</p>`;
  },
  factory(o: Obj) {
    const b = BUILDINGS[o.t], r = b.recipe!; const t = now(); const done = o.queue!.filter(q => q.endAt <= t).length;
    return `<div class="fac-head">${ic(b.sprite, 'art')}<div><h2>${b.name}</h2><p class="muted">Speed ×${factorySpeed().toFixed(2)} (habitats, colonists, NFTs)</p></div></div>
    <div class="recipe">${reqHtml(r.in)}<span class="arrow">→</span><span class="req ok">${ic(ITEMS[r.out].icon)} ${r.outQty} ${ITEMS[r.out].name}</span><span class="muted">${ic('i_timer', 'ic sm')} ${fmtTime(r.time * 1000 / TIME_SCALE / factorySpeed())}</span></div>
    <div class="queue">${Array.from({ length: qSlots() }, (_, k) => { const q = o.queue![k]; if (!q) return `<div class="slot empty">+</div>`;
      const d = q.endAt <= t; const started = k === 0 || o.queue![k - 1].endAt <= t; const p = started ? Math.max(0, Math.min(1, 1 - (q.endAt - t) / q.dur)) : 0;
      return `<div class="slot ${d ? 'done' : ''}">${ic(ITEMS[r.out].icon)}<i style="width:${(d ? 1 : p) * 100}%"></i><small>${d ? 'Ready' : started ? fmtTime(q.endAt - t) : 'Queued'}</small></div>`; }).join('')}</div>
    <div class="row"><button class="btn primary" data-a="job" data-o="${o.id}">Produce ${ITEMS[r.out].name}</button>
    <button class="btn green" data-a="collect" data-o="${o.id}" ${done ? '' : 'disabled'}>Collect${done ? ' (' + done + ')' : ''}</button></div>`;
  },
  info(o: Obj) {
    const b = BUILDINGS[o.t]; let extra = '';
    if (o.t === 'mining') { const amt = Math.min(mineCap(), (now() - (o.lastCollect || now())) * miningRate() * TIME_SCALE);
      extra = `<div class="mine"><div class="big-num">${ic('token')} ${amt.toFixed(2)} <small>/ ${mineCap()} MARS</small></div><p>Rate: <b>${(miningRate() * 60000 * TIME_SCALE).toFixed(2)} MARS/min</b> · boosted by Data Centers & Robot Workers</p>
      <button class="btn cyan" data-a="mine" data-o="${o.id}" ${amt >= 1 ? '' : 'disabled'}>Collect MARS</button>
      <p class="muted tiny">MARS is this game's own in-game token (simulated, not on a blockchain yet).</p></div>`; }
    if (o.t === 'habitat' || o.t === 'biodome') extra = `<p>${ic('i_colonist', 'ic sm')} Population: <b>${population()}</b> · Production speed ×${factorySpeed().toFixed(2)}</p>`;
    if (o.t === 'warehouse' || o.t === 'hq') extra += `<p>${ic('i_crate', 'ic sm')} Storage: <b>${storageUsed()}/${storageCap()}</b></p><button class="btn ghost" data-a="storage">Open storage</button>`;
    if (o.t === 'dome') extra = `<p>${ic('i_sprout', 'ic sm')} Crop growth speed ×${(1 + 0.2 + effect('crop') / 100).toFixed(2)}</p>`;
    if (o.t === 'techhub') extra = `<p>${ic('i_rp', 'ic sm')} Research: <b>${rpPerMin().toFixed(1)} RP/min</b> · research timers 15% faster</p><button class="btn primary" data-a="research">Open Tech Tree</button>`;
    if (o.t === 'datacenter') extra = `<p>${ic('i_pick', 'ic sm')} MARS mining rate ${(miningRate() * 60000 * TIME_SCALE).toFixed(2)}/min per facility</p>`;
    return `<div class="fac-head">${ic(b.sprite, 'art')}<div><h2>${b.name}</h2><p>${b.desc}</p></div></div>${extra}`;
  },
  build() {
    const cats: [string, string][] = [['colony', 'Houses'], ['farm', 'Farm'], ['production', 'Factories'], ['tech', 'Tech'], ['crypto', 'Crypto'], ['special', 'Decor']];
    const list = BUILD_ORDER.map(k => BUILDINGS[k]).filter(b => b.cat === panelTab).sort((a, b) => a.level - b.level);
    return `<div class="bs-title"><span>Build</span></div>${tabs(cats, panelTab)}<div class="bgrid">${list.map(b => {
      const mx = b.key === 'pen' ? penMax() : b.max; const lock = S.level < b.level, maxed = mx != null && count(b.key) >= mx; const ben = benefit(b);
      return `<button class="bcard ${lock ? 'locked' : ''} ${maxed ? 'maxed' : ''}" ${lock || maxed ? 'data-a="build-locked"' : `data-a="build" data-b="${b.key}"`} data-lv="${b.level}">
        ${ben.tag ? `<span class="ben">${ben.tag}</span>` : ''}${ic(b.sprite, 'art')}<b>${b.name}</b><small class="bdesc">${ben.text}</small>
        ${lock ? `<span class="lk">${ic('i_lock', 'ic sm')} Lv ${b.level}</span>` : maxed ? `<span class="lk">Max ${mx} built</span>` :
        `<span class="cost">${cur('coins', b.cost)}${b.costMars ? ' ' + cur('mars', b.costMars) : ''}</span>`}</button>`; }).join('')}</div>`;
  },
  storage() {
    return `<h2>Storage <small class="muted">${storageUsed()}/${storageCap()}</small></h2><div class="grid items">${(Object.keys(ITEMS) as ItemKey[]).map(k => `<div class="card item">${ic(ITEMS[k].icon, 'ic xl')}<b>${ITEMS[k].name}</b><span class="qty">×${S.items[k]}</span>
      <button class="btn ghost sm" data-a="sell" data-k="${k}" ${S.items[k] ? '' : 'disabled'}>Sell 1 · ${cur('coins', ITEMS[k].sell)}</button></div>`).join('')}</div>
      <p class="muted tiny">Tip: drone delivery orders pay much more than selling directly. Build Warehouses for more space.</p>`;
  },
  missions() {
    ensureDaily(); fillOrders();
    const t = [['deliveries', ic('hf_drone', 'ic sm') + ' Drone Orders'], ['daily', ic('i_calendar', 'ic sm') + ' Daily Crypto'], ['season', ic('i_flag', 'ic sm') + ' Season']] as [string, string][];
    let body = '';
    if (panelTab === 'deliveries') body = `<div class="orders">${S.orders.map(o => { const ready = hasItems(o.req); const waiting = o.readyAt > now();
      return `<div class="order ${ready ? 'ready' : ''}"><div class="o-from">${ic('i_pin', 'ic sm')} ${o.from}</div><div class="o-req">${reqHtml(o.req)}</div>
      <div class="o-rew">${cur('coins', Math.round(o.coins * deliveryMul()))} <span class="xp">+${o.xp} XP</span>${o.mars ? ' ' + cur('mars', o.mars) : ''}</div>
      <div class="row"><button class="btn primary sm" data-a="deliver" data-o="${o.id}" ${ready && !waiting ? '' : 'disabled'}>${waiting ? ic('i_timer', 'ic sm') + ' Drone returning' : ic('hf_drone', 'ic sm') + ' Deliver'}</button><button class="btn ghost sm" data-a="skip-order" data-o="${o.id}" title="Replace order">${ic('i_refresh', 'ic sm')}</button></div></div>`; }).join('')}</div>
      <p class="muted tiny">Delivery bonus ×${deliveryMul().toFixed(2)} from Rocket Pad, spaceships and robot workers.</p>`;
    if (panelTab === 'daily') {
      const msLeft = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z').getTime() + 86400000 - now();
      body = `<div class="banner cyan">Daily crypto-community missions · reset in <b class="cd" data-to="${now() + msLeft}">${fmtTime(msLeft)}</b></div><div class="missions">${dailyList().map(d => { const p = Math.min(d.goal, S.daily.prog[d.key] || 0); const done = p >= d.goal, cl = S.daily.claimed[d.key];
        return `<div class="mission ${done ? 'done' : ''}">${ic(d.icon)}<div class="m-t"><b>${d.name}</b><div class="bar"><i style="width:${p / d.goal * 100}%"></i></div><small>${p}/${d.goal}</small></div>
        <div class="m-r">${cur('coins', d.coins)}<br>${cur('mars', d.mars)}</div>${cl ? '<span class="claimed">' + ic('i_check', 'ic sm') + '</span>' : `<button class="btn ${done ? 'green' : 'ghost'} sm" data-a="claim-daily" data-k="${d.key}" ${done ? '' : 'disabled'}>Claim</button>`}</div>`; }).join('')}</div>
        <button class="btn ghost" data-a="go-ref">${ic('i_friends', 'ic sm')} Invite a friend (referral link)</button>`;
    }
    if (panelTab === 'season') body = seasonHtml();
    return `<h2>Missions</h2>${tabs(t, panelTab)}${body}`;
  },
  market() {
    const items = CATALOG.filter(c => c.tab === panelTab); const listings = demoListings(panelTab);
    return `<div class="mk-head"><h2>NFT Marketplace</h2><button class="btn ghost sm" data-a="inventory">${ic('i_backpack', 'ic sm')} My Collection (${S.inv.length})</button></div>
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
      ${canAssign ? `<button class="btn ${it.assigned ? 'green' : 'cyan'} sm" data-a="assign" data-u="${it.uid}">${it.assigned ? ic('i_check', 'ic sm') + ' Assigned' : 'Assign'}</button>` : ''}
      ${!c.place && !canAssign ? '<span class="tag">Bonus active</span>' : ''}${it.placed ? '<span class="tag">Placed</span>' : ''}
      ${!it.placed && !it.assigned ? `<button class="btn ghost sm" data-a="list" data-u="${it.uid}">List for sale</button>` : ''}</div>`}</div>`; }).join('')}</div>`;
  },
  list(uid: number) {
    const it = S.inv.find(i => i.uid === uid); if (!it) return PANELS.inventory(); const c = CATALOG.find(x => x.id === it.cat)!;
    return `<h2>List for sale</h2><div class="center">${ic(c.art, 'art')}<b>${c.name}</b><p class="muted">Set your price. Demo players may buy it if the price is fair (≤130% of floor). 2.5% market fee.</p>
     <div class="price-in">${ic(c.cur === 'coins' ? 'coin' : 'token')}<input id="list-price" type="number" min="1" value="${Math.round(c.price * 1.1)}"></div>
     <button class="btn primary big" data-a="list-ok" data-u="${uid}">List on Marketplace</button></div>`;
  },
  wallet() { return walletHtml(); },
  history() { return `<h2>Transaction history</h2>${historyHtml()}`; },
  networks() { return `<h2>Blockchain network</h2>${netPicker()}<p class="muted tiny">Used for your real USDT balance and top-ups. Your wallet will ask to switch networks.</p>`; },
  community() {
    const t = [['leaderboard', ic('i_globe', 'ic sm') + ' Global'], ['colonies', ic('i_city', 'ic sm') + ' Colonies'], ['profile', ic('i_colonist', 'ic sm') + ' Profile'], ['guilds', ic('i_shield', 'ic sm') + ' Guilds'], ['referral', ic('i_gift', 'ic sm') + ' Referral'], ['events', ic('i_party', 'ic sm') + ' Events']] as [string, string][];
    return `<h2>Community</h2>${tabs(t, panelTab)}${(COMM as any)[panelTab]()}`;
  },
  map() {
    return `<h2>Mars Regions</h2><div class="regions">${REGIONS.map((r, k) => { const u = regionUnlocked(k);
      return `<div class="region ${u ? '' : 'locked'}" style="--rc:${r.color}"><div class="r-t"><b>${u ? '' : ic('i_lock', 'ic sm') + ' '}${r.name}</b><small>${r.desc}</small></div>${u ? `<button class="btn ghost sm" data-a="fly" data-r="${k}">Fly to</button>` : `<span class="tag">Level ${r.level}</span>`}</div>`; }).join('')}</div>
      <h3>Level roadmap</h3><div class="roadmap">${LEVELS.map((L, k) => `<div class="lv ${S.level > k + 1 ? 'done' : S.level === k + 1 ? 'cur' : ''}"><span>${k + 1}</span>${ic(L.icon)}<div><b>${L.title}</b><small>${L.unlock}</small></div></div>`).join('')}</div>`;
  },
  levelup(lv: number) {
    const L = LEVELS[lv - 1]; const secs = Math.max(1, Math.round((now() - S.levelStartAt) / 1000));
    return `<div class="lvl-modal"><div class="ribbon">LEVEL ${lv - 1} COMPLETE!</div><div class="stars"><span>${ic('i_star', 'ic st')}</span><span>${ic('i_star', 'ic st')}</span><span>${ic('i_star', 'ic st')}</span></div>
     <div class="kv"><span>${ic('i_timer', 'ic sm')} Time</span><b>${fmtTime(secs * 1000)}</b></div><div class="kv"><span>${ic('i_gift', 'ic sm')} Reward</span><b>${cur('coins', L.reward)} ${cur('mars', L.mars)}</b></div>
     <div class="unlock"><small>Level ${lv} · ${L.title}</small>${ic(L.icon, 'art')}<b>Unlocked: ${L.unlock}</b></div>
     <div class="row"><button class="btn ghost" data-a="map">${ic('i_map', 'ic sm')} Map</button><button class="btn primary" data-a="lvl-next">Next →</button></div></div>`;
  },
  finale() {
    return `<div class="lvl-modal finale"><div class="ribbon gold">ACHIEVEMENT UNLOCKED</div><div class="badge">${ic('shuttle', 'art')}</div>
     <h2>First Interplanetary Shuttle Welcomed!</h2><p>Your colony grew from a tiny crypto outpost into a thriving interplanetary hub. The first shuttle has landed at your Spaceport!</p>
     <div class="kv"><span>${ic('i_gift', 'ic sm')} Reward</span><b>${cur('coins', 5000)} ${cur('mars', 500)}</b></div><div class="kv"><span>${ic('i_trophy', 'ic sm')} Colony value</span><b>${fmt(colonyValue())}</b></div>
     <div class="row"><button class="btn primary big" data-a="close">Keep building ${ic('i_rocket', 'ic sm')}</button></div></div>`;
  },
  research() { return researchHtml(); },
  debug() {
    return `<h2>Debug tools</h2><p class="muted">?debug=1 · timers ×${TIME_SCALE}</p><div class="row wrap">
     <button class="btn ghost" data-a="dbg" data-k="xp">+100 XP</button><button class="btn ghost" data-a="dbg" data-k="lvl">+1 Level</button><button class="btn ghost" data-a="dbg" data-k="coins">+5,000 coins</button>
     <button class="btn ghost" data-a="dbg" data-k="mars">+300 MARS</button><button class="btn ghost" data-a="dbg" data-k="items">Fill goods</button><button class="btn ghost" data-a="dbg" data-k="grow">Finish timers</button><button class="btn ghost" data-a="dbg" data-k="rp">+300 RP</button>
     <button class="btn ghost" data-a="dbg" data-k="l12">Jump to level 12</button><button class="btn primary" data-a="dbg" data-k="finale">Play shuttle finale</button><button class="btn red" data-a="dbg" data-k="reset">Reset save</button></div>`;
  },
};

// ---------- wallet panel (REAL chain data only) ----------
function walletHtml() {
  const n = netByKey(S.netKey); const t = [['wallet', ic('i_wallet', 'ic sm') + ' Wallet'], ['topup', ic('usdt', 'ic sm') + ' Top-up'], ['history', ic('i_log', 'ic sm') + ' History']] as [string, string][];
  let body = '';
  if (panelTab === 'wallet' && isTon()) body = tonWalletHtml();
  else if (panelTab === 'wallet') {
    if (!WAL.address) body = hasWallet() ? `<div class="wal-card"><div class="wal-logo">${ic('usdt', 'ic xl')}</div><h3>Connect your Web3 wallet</h3><p>Detected: <b>${walletName()}</b>. Connect to see your real USDT balance and top up coins.</p>
      <button class="btn primary big" data-a="connect">${ic('i_link', 'ic sm')} Connect Wallet</button><p class="muted tiny">MetaMask, Trust Wallet, OKX, Coinbase Wallet & other EIP-1193 wallets.</p></div>`
      : `<div class="wal-card nowallet"><div class="wal-logo">${ic('i_wallet', 'ic xl')}</div><h3>No wallet detected</h3><p>Install a Web3 wallet, or open this game inside your wallet app's browser (MetaMask, Trust Wallet, OKX, Coinbase Wallet).</p>
      <div class="row wrap"><a class="btn ghost sm" href="https://metamask.io/download/" target="_blank" rel="noopener">MetaMask</a><a class="btn ghost sm" href="https://trustwallet.com/download" target="_blank" rel="noopener">Trust Wallet</a><a class="btn ghost sm" href="https://www.okx.com/web3" target="_blank" rel="noopener">OKX Wallet</a><a class="btn ghost sm" href="https://www.coinbase.com/wallet/downloads" target="_blank" rel="noopener">Coinbase</a></div>
      <a class="btn primary" href="https://metamask.app.link/dapp/${location.host}${location.pathname}" target="_blank" rel="noopener">${ic('i_phone', 'ic sm')} Open in MetaMask mobile</a>
      <p class="muted tiny">USDT balance shows "--" until a wallet is connected — we never display fake balances. WalletConnect (QR) coming soon.</p>
      ${inTelegram ? '<button class="btn cyan" data-a="net" data-k="ton">' + ic('c_ton', 'ic sm') + ' Use a TON wallet (Telegram Wallet, Tonkeeper)</button><p class="muted tiny">Browser extension wallets are not available inside Telegram — use TON, or open the game in a normal browser for EVM wallets.</p>' : ''}</div>`;
    else {
      const chainName = n.chainId === WAL.chainId ? n.name : (NETWORKS.find(x => x.chainId === WAL.chainId)?.name || 'Chain ' + WAL.chainId) + ' — switch to ' + n.name;
      body = `<div class="wal-card on"><div class="addr">${ic('token', 'ic')} <b>${shortAddr(WAL.address)}</b> <button class="btn ghost xs" data-a="copy-addr">Copy</button></div>
      <div class="kv"><span>Wallet</span><b>${walletName()}</b></div><div class="kv"><span>Connected chain</span><b>${chainName}</b></div>
      <div class="usdt-big">${ic('usdt', 'ic xl')}<div><small>Real on-chain USDT · ${n.name}</small><b>${WAL.loading ? 'Loading…' : WAL.usdt ?? '--'}</b></div><button class="btn ghost xs" data-a="refresh-bal">${ic('i_refresh', 'ic sm')}</button></div>
      ${WAL.error ? `<p class="err">${esc(WAL.error)}</p>` : ''}
      <div class="row"><button class="btn primary" data-a="tab" data-t="topup">Top up coins</button><button class="btn ghost" data-a="disconnect">Disconnect</button></div></div>`;
    }
  }
  if (panelTab === 'wallet') body += `<h3>Network</h3>${netPicker()}
      <h3>In-game balances <small class="muted">(game economy)</small></h3><div class="bal3"><div>${ic('coin')}<b>${fmt(S.coins)}</b><small>Coins</small></div><div>${ic('token')}<b>${fmt(S.mars)}</b><small>MARS token</small></div><div>${ic('i_rarity')}<b>${S.inv.length}</b><small>Collectibles</small></div></div>`;
  if (panelTab === 'topup' && isTon()) body = tonTopupHtml();
  else if (panelTab === 'topup') {
    const sel = panelArg?.pkg ?? 2; const tOk = treasuryOk(); const P = TOPUP_PACKAGES[sel];
    body = `<div class="banner">${ic('usdt')} Buy game coins with <b>real USDT</b> on ${n.name}</div>${netPicker()}
    <div class="pkgs">${TOPUP_PACKAGES.map((p, k) => `<button class="pkg ${k === sel ? 'on' : ''}" data-a="pkg" data-k="${k}">${p.tag ? `<em>${p.tag}</em>` : ''}${ic('coin', 'ic xl')}<b>${fmt(p.coins)}</b><small>coins</small><span>${p.usdt} USDT</span></button>`).join('')}</div>
    ${tOk ? '' : `<div class="notice">${ic('i_warn', 'ic sm')} <b>Treasury address not configured.</b> Payments are disabled until the game owner sets <code>TREASURY_ADDRESS</code> (src/config.ts or <code>VITE_TREASURY_ADDRESS</code>).</div>`}
    ${n.disabled ? `<div class="notice">${n.note}</div>` : ''}
    <div class="confirm-box"><div class="kv"><span>You pay</span><b>${P.usdt} USDT · ${n.name}</b></div><div class="kv"><span>You receive</span><b>${fmt(P.coins)} coins</b></div>
    <div class="kv"><span>Credited after</span><b>${n.minConfirmations} confirmations + verification</b></div>${tOk ? `<div class="kv"><span>Treasury</span><b>${shortAddr(TREASURY_ADDRESS)}</b></div>` : ''}
    <div class="kv"><span>Your USDT</span><b>${WAL.address ? WAL.usdt ?? '--' : '-- (not connected)'}</b></div></div>
    <button class="btn primary big" data-a="pay" data-k="${sel}" ${tOk && !n.disabled ? '' : 'disabled'}>${!tOk ? 'Treasury address not configured' : !WAL.address ? ic('i_link', 'ic sm') + ' Connect wallet & pay' : `Pay ${P.usdt} USDT`}</button>
    <p class="muted tiny">Coins are credited only after the transfer is confirmed on-chain and its Transfer log matches token, treasury and amount. Gas fees apply. Real payments are kept separate from the game simulation.</p>
    ${txList(S.txs.filter(x => x.kind === 'topup').slice(0, 5), 'Recent top-ups')}`;
  }
  if (panelTab === 'history') body = historyHtml();
  return `<h2>Crypto Wallet</h2>${tabs(t, panelTab)}${body}`;
}
// ---------- TON (Telegram Wallet / Tonkeeper via TON Connect) — REAL chain data only ----------
function tonWalletHtml() {
  if (!TONW.ui) initTon().catch(e => console.warn('TON Connect init failed', e));
  if (!TONW.address) return `<div class="wal-card ton"><div class="wal-logo">${ic('c_ton', 'ic xl')}</div><h3>Connect your TON wallet</h3>
    <p>Use <b>Telegram Wallet</b>, <b>Tonkeeper</b> or any TON Connect wallet to see your real <b>USD₮ on TON</b> balance and top up coins.</p>
    <div class="ton-slot"></div>${TONW.ready ? '' : '<p class="muted tiny">Loading TON Connect…</p>'}
    <button class="btn primary big" data-a="ton-connect">${ic('c_ton', 'ic sm')} Connect TON wallet</button>
    <p class="muted tiny">USD₮ balance shows "--" until a wallet is connected — we never display fake balances.</p></div>`;
  return `<div class="wal-card on ton"><div class="addr">${ic('c_ton', 'ic sm')} <b>${shortTon(TONW.address)}</b> <button class="btn ghost xs" data-a="copy-addr">Copy</button></div>
    <div class="ton-slot"></div>
    <div class="kv"><span>Wallet</span><b>${esc(TONW.wallet || 'TON wallet')}</b></div><div class="kv"><span>Network</span><b>TON mainnet</b></div>
    <div class="usdt-big">${ic('usdt', 'ic xl')}<div><small>Real on-chain USD₮ · TON (jetton)</small><b>${TONW.loading ? 'Loading…' : TONW.usdt ?? '--'}</b></div><button class="btn ghost xs" data-a="refresh-bal">${ic('i_refresh', 'ic sm')}</button></div>
    ${TONW.error ? `<p class="err">${esc(TONW.error)}</p>` : ''}
    <div class="row"><button class="btn primary" data-a="tab" data-t="topup">Top up coins</button><button class="btn ghost" data-a="disconnect">Disconnect</button></div></div>`;
}
function tonTopupHtml() {
  const sel = panelArg?.pkg ?? 2; const tOk = tonTreasuryOk(); const P = TOPUP_PACKAGES[sel];
  return `<div class="banner">${ic('usdt')} Buy game coins with <b>real USD₮</b> on TON</div>${netPicker()}
    <div class="pkgs">${TOPUP_PACKAGES.map((p, k) => `<button class="pkg ${k === sel ? 'on' : ''}" data-a="pkg" data-k="${k}">${p.tag ? `<em>${p.tag}</em>` : ''}${ic('coin', 'ic xl')}<b>${fmt(p.coins)}</b><small>coins</small><span>${p.usdt} USD₮</span></button>`).join('')}</div>
    ${tOk ? '' : `<div class="notice">${ic('i_warn', 'ic sm')} <b>TON treasury address not configured.</b> TON payments are disabled until the game owner sets <code>VITE_TON_TREASURY_ADDRESS</code> (or <code>TON_TREASURY_ADDRESS</code> in src/config.ts).</div>`}
    <div class="confirm-box"><div class="kv"><span>You pay</span><b>${P.usdt} USD₮ · TON</b></div><div class="kv"><span>You receive</span><b>${fmt(P.coins)} coins</b></div>
    <div class="kv"><span>Network fee</span><b>~0.05 TON attached (excess refunded)</b></div>
    <div class="kv"><span>Credited after</span><b>transfer seen on-chain + order code match</b></div>${tOk ? `<div class="kv"><span>Treasury</span><b>${shortTon(TON_TREASURY_ADDRESS)}</b></div>` : ''}
    <div class="kv"><span>Your USD₮</span><b>${TONW.address ? TONW.usdt ?? '--' : '-- (not connected)'}</b></div></div>
    <button class="btn primary big" data-a="pay" data-k="${sel}" ${tOk ? '' : 'disabled'}>${!tOk ? 'TON treasury address not configured' : !TONW.address ? ic('c_ton', 'ic sm') + ' Connect TON wallet & pay' : `Pay ${P.usdt} USD₮`}</button>
    <p class="muted tiny">Each payment carries a unique order code. Coins are credited only after the TON indexer shows your USD₮ transfer to the treasury with the exact amount and order code. Real payments are kept separate from the game simulation.</p>
    ${txList(S.txs.filter(x => x.kind === 'topup').slice(0, 5), 'Recent top-ups')}`;
}
function netPicker() {
  return `<div class="nets">${NETWORKS.map(n => `<button class="net ${n.key === S.netKey ? 'on' : ''} ${n.disabled ? 'dis' : ''}" data-a="net" data-k="${n.key}" style="--nc:${n.color}">${ic(netCoin(n.key), 'ic coin')}${n.name}${n.disabled ? '<small>soon</small>' : ''}</button>`).join('')}</div>`;
}
const ST: Record<string, string> = { awaiting: 'Awaiting wallet', pending: 'Pending', confirming: 'Confirming', success: 'Verified', failed: 'Failed', rejected: 'Rejected' };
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
   ${lock ? `<div class="lock">${ic('i_lock', 'ic sm')} Level ${c.level}</div>` : `<button class="btn ${c.cur === 'mars' ? 'cyan' : 'primary'} sm" data-a="${listing ? 'buy-listing' : 'buy-nft'}" data-c="${c.id}" ${listing ? `data-l="${listing.id}" data-p="${price}"` : ''} ${left === 0 ? 'disabled' : ''}>${left === 0 ? 'Sold out' : 'Buy · ' + cur(c.cur, price)}</button>`}</div>`;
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
    return { name: n, value: v, level: lvl, guild: '—', colony: ['Nova Prime', 'Red Haven', 'Satoshi City', 'Olympus Keep', 'Hodl Harbor', 'Crater Town', 'Luna Ranch'][k % 7] + (k > 6 ? ' ' + (k - 5) : ''), demo: true }; });
}
/** Telegram profile photo when available (photo_url is only sent for some clients/privacy settings). */
const avatarHtml = (cls: string) => tgUser?.photo_url ? `<img class="${cls} tg-photo" src="${esc(tgUser.photo_url)}" alt="" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('img'),{className:'${cls}',src:'${A('hf_hero')}'}))">` : ic('hf_hero', cls);
/** Referral link: Telegram deep link (startapp=ref_<telegram id>) inside Telegram, web link (?ref=) elsewhere. */
export const refLink = () => inTelegram && tgUser ? tgAppLink('ref_' + tgUser.id) : tgConfigured() ? tgAppLink('ref_' + S.refCode.replace(/^ref_/, '')) : `${location.origin}${location.pathname}?ref=${S.refCode}`;
const myGuild = () => GUILD.mine ? { name: GUILD.mine.name, tag: GUILD.mine.tag } : S.guild && S.guildName && /^\d+$/.test(S.guild) ? { name: S.guildName, tag: '' } : null;
/** Re-renders the guild/referral tab once fresh server data arrives (only if the player is still looking at it). */
function liveTab(tab: string, fetcher: () => Promise<boolean>, at: number, maxAge = 15000) {
  if (Date.now() - at < maxAge) return;
  fetcher().then(ch => { if (ch && openPanel === 'community' && panelTab === tab) renderPanel(); }).catch(() => {});
}
let guildEmblem = 'i_shield'; let guildBusy = false;
const guildRow = (g: any, join: boolean) => `<div class="guild ${g.me ? 'me' : ''}"><span class="g-rank ${g.rank <= 3 ? 'top' + (g.rank - 1) : ''}">${g.rank}</span><span class="em">${ic(g.emblem || 'i_shield', 'ic em')}</span><div><b>${esc(g.name)} <span class="g-tag">${esc(g.tag)}</span></b><small>${g.members}/${g.member_cap} members · power ${fmt(g.power)}</small>${g.description ? `<small>${esc(g.description)}</small>` : ''}</div>${join ? `<button class="btn primary sm" data-a="join-guild" data-g="${g.id}" ${g.members >= g.member_cap ? 'disabled' : ''}>${g.members >= g.member_cap ? 'Full' : 'Join'}</button>` : g.me ? '<span class="tag">yours</span>' : ''}</div>`;
/** Runs a guild server action, then refreshes guild data and the panel. Coins are only spent after the server agrees. */
async function guildAct(method: string, path: string, body: any, ok: (j: any) => void) {
  if (guildBusy) return; if (!cloudReady()) { toast('Guilds need a connection to the colony server', 'need'); return; }
  guildBusy = true; renderPanel();
  try {
    const r = await cloudCall(method, path, body);
    if (!r) toast('Colony server unreachable, try again', 'need');
    else if (r.status === 200 && r.j.ok !== false) { ok(r.j); save(); }
    else toast(String(r.j?.error || 'Could not do that right now').slice(0, 90), 'need');
  } finally { guildBusy = false; GUILD.at = 0; await refreshGuilds(); if (openPanel === 'community') renderPanel(); }
}
const COMM = {
  leaderboard() {
    // [cloud] live global leaderboard from the backend (src/sync.ts); falls back to the local list below when offline
    const rb = remoteLeaderboard();
    if (rb) return `<div class="banner">Your global rank: <b>${rb.me?.rank ? '#' + rb.me.rank : '—'}</b> of ${fmt(rb.total)} · Colony value ${fmt(colonyValue())}</div><div class="lb">${rb.rows.map((p, k) => `<div class="lb-r ${p.me ? 'me' : ''}"><span class="rk ${k < 3 ? 'top' + k : ''}">${k + 1}</span>${p.me ? avatarHtml('lb-av') : ''}<b>${esc(p.name)}${p.me ? ' (you)' : ''}</b><small>Lv ${p.level} · ${esc(p.guild || '—')}</small><span class="v">${fmt(p.value)}</span></div>`).join('')}</div><p class="muted tiny">Live ranking of every colony on the server.</p>`;
    const me = { name: S.name + ' (you)', value: colonyValue(), level: S.level, guild: myGuild()?.tag || '—', demo: false } as any;
    const list = [...demoPlayers(), me].sort((a, b) => b.value - a.value); const rank = list.indexOf(me) + 1;
    return `<div class="banner">Your global rank: <b>#${rank}</b> of ${list.length} · Colony value ${fmt(me.value)}</div><div class="lb">${list.map((p, k) => `<div class="lb-r ${p.demo ? '' : 'me'}"><span class="rk ${k < 3 ? 'top' + k : ''}">${k + 1}</span>${p.demo ? '' : avatarHtml('lb-av')}<b>${esc(p.name)}</b>${p.demo ? '<span class="tag">demo</span>' : ''}<small>Lv ${p.level} · ${p.guild}</small><span class="v">${fmt(p.value)}</span></div>`).join('')}</div>
    <p class="muted tiny">Other players are seeded demo players until the multiplayer backend is connected.</p>`;
  },
  colonies() {
    const me = { colony: S.name + "'s Colony", value: colonyValue(), pop: population(), lvl: S.level, me: true };
    const list = [...demoPlayers().map(p => ({ colony: p.colony, value: p.value, pop: 4 + p.level * 5, lvl: p.level, me: false })), me].sort((a, b) => b.value - a.value);
    return `<div class="lb">${list.map((p, k) => `<div class="lb-r ${p.me ? 'me' : ''}"><span class="rk ${k < 3 ? 'top' + k : ''}">${k + 1}</span><b>${esc(p.colony)}</b>${p.me ? '' : '<span class="tag">demo</span>'}<small>${ic('i_colonist', 'ic sm')} ${p.pop} · Lv ${p.lvl}</small><span class="v">${fmt(p.value)}</span></div>`).join('')}</div>`;
  },
  profile() {
    const ach: [string, string, boolean][] = [['wheat', 'First Harvest', S.stats.harvested > 0], ['hf_drone', '10 Deliveries', S.stats.deliveries >= 10], ['i_pick', 'Crypto Miner', count('mining') > 0], ['i_rarity', 'Collector', S.inv.length >= 3], ['i_hammer', 'Spaceport', count('spaceport') > 0], ['i_rocket', 'First Shuttle', S.shuttle]];
    return `<div class="profile">${avatarHtml('avatar')}<div><div class="row"><input id="pname" value="${esc(S.name)}" maxlength="18"><button class="btn ghost xs" data-a="save-name">Save</button></div>
     ${tgUser ? `<p class="tg-id">${ic('i_plane', 'ic sm')} Telegram${tgUser.username ? ' · @' + esc(tgUser.username) : ''}</p>` : ''}<p>Level <b>${S.level}</b> · ${LEVELS[S.level - 1].title}</p><p>${WAL.address ? ic('i_wallet', 'ic sm') + ' ' + shortAddr(WAL.address) : '<a data-a="wallet" class="link">Connect wallet</a>'} · ${myGuild() ? ic('i_shield', 'ic sm') + ' ' + esc(myGuild()!.name) : 'No guild'}</p></div></div>
     <div class="bal3"><div>${ic('i_city')}<b>${fmt(colonyValue())}</b><small>Colony value</small></div><div>${ic('i_rarity')}<b>${S.inv.length}</b><small>NFTs owned</small></div><div>${ic('i_colonist')}<b>${population()}</b><small>Population</small></div></div>
     <div class="bal3"><div>${ic('wheat')}<b>${fmt(S.stats.harvested)}</b><small>Harvested</small></div><div>${ic('hf_drone')}<b>${S.stats.deliveries}</b><small>Deliveries</small></div><div>${ic('i_factory')}<b>${S.stats.produced}</b><small>Goods made</small></div></div>
     <h3>Achievements</h3><div class="ach">${ach.map(([e, n, ok]) => `<div class="${ok ? 'ok' : ''}"><span>${ic(e, 'ic xl')}</span><small>${n}</small></div>`).join('')}</div>
     ${S.inv.length ? `<h3>Collection</h3><div class="mini-col">${S.inv.slice(0, 12).map(i => ic(CATALOG.find(c => c.id === i.cat)!.art)).join('')}</div>` : ''}
     <h3>Settings</h3>
     <div class="row wrap settings-row">
       <button class="btn ghost sm" data-a="sound">${ic(S.sound ? 'i_sound' : 'i_mute', 'ic sm')} Sound: ${S.sound ? 'On' : 'Off'}</button>
       <button class="btn cyan sm" data-a="guide-replay">${ic('i_hand', 'ic sm')} Replay guide</button>
     </div>
     <p class="muted tiny">The play guide walks you through planting, harvesting, deliveries, goats, the Research Lab and the Bakery (levels 1 to 3).</p>`;
  },
  guilds() {
    liveTab('guilds', refreshGuilds, GUILD.at);
    if (!CLOUD.online) return `<div class="empty-state">${ic('i_shield', 'ic xl')}<b>Guilds are online</b><p class="muted">Guilds are shared with real players on the colony server. Reconnect to the internet to browse, join or found a guild.</p></div>`;
    if (!GUILD.at) return `<div class="empty-state">${ic('i_shield', 'ic xl')}<b>Loading guilds…</b></div>`;
    if (GUILD.error && !GUILD.list.length) return `<div class="empty-state">${ic('i_shield', 'ic xl')}<b>${esc(GUILD.error)}</b><button class="btn ghost sm" data-a="guild-refresh">Try again</button></div>`;
    const g = GUILD.mine; const st = GUILD.settings;
    const ranking = GUILD.list.length ? `<h3>Guild ranking</h3><p class="muted tiny">Ranked by guild power: the total colony value of every member.</p><div class="guilds">${GUILD.list.slice(0, 15).map(x => guildRow(x, !g)).join('')}</div>` : '';
    if (!g) {
      const lock = S.level < 2; const cost = st.createCost;
      return `<p class="muted">Team up with real players: pool coins into a shared guild chest, climb the guild ranking together and open the chest for MARS.</p>
        ${GUILD.list.length ? ranking : `<div class="empty-state">${ic('i_shield', 'ic xl')}<b>No guilds yet</b><p class="muted">Be the first to found one.</p></div>`}
        <h3>Found a guild</h3>
        <div class="guild-form">
          <label>Name<input id="gname" placeholder="e.g. Olympus Farmers" maxlength="20" autocomplete="off"></label>
          <label class="tag-in">Tag<input id="gtag" placeholder="OLY" maxlength="5" autocomplete="off"></label>
        </div>
        <div class="emblems">${GUILD_EMBLEMS.map(e => `<button class="emb ${e === guildEmblem ? 'on' : ''}" data-a="guild-emblem" data-e="${e}" aria-label="Emblem">${ic(e, 'ic')}</button>`).join('')}</div>
        <button class="btn cyan wide" data-a="create-guild" ${lock || guildBusy ? 'disabled' : ''}>${lock ? ic('i_lock', 'ic sm') + ' Reach level 2 to found a guild' : 'Found guild · ' + cur('coins', cost)}</button>`;
    }
    const chest = Math.min(g.chest, g.chest_goal); const full = g.chest >= g.chest_goal; const total = Math.max(GUILD.total, GUILD.list.length);
    return `<div class="guild me head"><span class="em">${ic(g.emblem, 'ic em')}</span><div><b>${esc(g.name)} <span class="g-tag">${esc(g.tag)}</span></b><small>Rank #${g.rank} of ${total} · ${g.members}/${g.member_cap} members · power ${fmt(g.power)}</small><small>You are ${g.role === 'owner' ? 'the founder' : 'a member'}</small></div><button class="btn ghost xs" data-a="leave-guild">Leave</button></div>
      <h3>Guild chest</h3><div class="chest">${ic('i_crate', 'ic xl')}<div><div class="bar"><i style="width:${chest / g.chest_goal * 100}%"></i></div><small>${fmt(chest)} / ${fmt(g.chest_goal)} coins · you donated ${fmt(g.donated || 0)}</small></div></div>
      <div class="row two"><button class="btn primary sm" data-a="donate" ${guildBusy ? 'disabled' : ''}>Donate ${cur('coins', st.donate)}</button><button class="btn green sm" data-a="chest" ${full && !GUILD.chestClaimed && !guildBusy ? '' : 'disabled'}>${GUILD.chestClaimed ? 'Chest opened' : `Open chest · ${cur('mars', GUILD.chestMars)}`}</button></div>
      <h3>Members</h3><div class="lb">${GUILD.members.map((m, k) => `<div class="lb-r ${m.me ? 'me' : ''}"><span class="rk ${k < 3 ? 'top' + k : ''}">${k + 1}</span><b>${esc(m.name)}${m.me ? ' (you)' : ''}</b>${m.role === 'owner' ? '<span class="tag">founder</span>' : ''}<small>Lv ${m.level} · donated ${fmt(m.donated)}</small><span class="v">${fmt(m.value)}</span></div>`).join('')}</div>
      ${ranking}`;
  },
  referral() {
    const link = refLink(); const online = cloudReady(); if (online) liveTab('referral', refreshRefs, REFS.at, 30000); const qual = REFS.qualified;
    return `<div class="ref">${ic('colonist_sci', 'art')}<h3>Invite friends, earn MARS</h3><p>Share your referral link. When friends join and reach level 3, you both earn rewards.</p>
     <div class="copy"><input readonly value="${link}" id="reflink"><button class="btn primary sm" data-a="copy-ref">Copy</button></div>
     ${inTelegram || 'share' in navigator ? `<button class="btn cyan" data-a="share-ref">${inTelegram ? ic('i_plane', 'ic sm') + ' Invite friends on Telegram' : ic('i_share', 'ic sm') + ' Share link'}</button>` : ''}
     ${inTelegram && !tgConfigured() ? '<p class="notice tiny">Bot username not configured yet (<code>VITE_TG_BOT_USERNAME</code>) — links will work once it is set.</p>' : ''}</div>
     <h3>Reward tiers</h3><div class="tiers"><div class="tier ${REFS.rewarded >= 1 ? 'done' : ''}"><b>Every friend</b><span>100 coins + 5 MARS</span><small>at level 3</small></div>${REF_TIERS.map(t => { const got = REFS.tiers.find(x => x.n === t.n)?.claimed; return `<div class="tier ${got ? 'done' : ''}">${t.nft ? ic(CATALOG.find(c => c.id === t.nft)?.art || 'i_gift', 'ic') : ''}<b>${t.n} friends</b><span>${t.label}</span><small>${got ? 'Granted' : `${Math.min(qual, t.n)}/${t.n}`}</small></div>`; }).join('')}</div>
     <p class="muted tiny">${online ? `Friends joined: ${REFS.invites || S.invites} · reached level 3: ${REFS.rewarded} · counted for tiers: ${qual}. Tier rewards are granted by the server and arrive automatically.` : 'Referral rewards are tracked on the colony server; reconnect to see your progress.'} Copying or sharing your link completes today's "Invite a friend" mission.</p>`;
  },
  events() { return seasonHtml() + nftEventBanner() + `<div class="comp"><h3>${ic('cheese', 'ic sm')} Community competition: Cheese Championship</h3><p>Produce the most goods this week. Top 100 colonies win the <b>Golden Rocket Trophy</b> collectible.</p><div class="bar"><i style="width:${Math.min(100, S.stats.produced * 3)}%"></i></div><small class="muted">Your goods produced: ${S.stats.produced}</small></div>`; },
};
const SEASON_TIERS: [number, number, number][] = [[25, 150, 0], [100, 0, 15], [250, 600, 30]];
function seasonHtml() {
  const end = new Date(); end.setMonth(end.getMonth() + 1, 1); end.setHours(0, 0, 0, 0);
  const goal = 100000; const community = Math.min(goal, 61240 + (Math.floor((now() - 1.79e12) / 60000) % 30000) + S.season);
  return `<div class="season"><small>SEASON 1 · RED HARVEST</small><b>Harvest 100,000 crops together</b><span>Ends in <b class="cd" data-to="${end.getTime()}">${fmtTime(end.getTime() - now())}</b></span>
   <div class="bar big"><i style="width:${community / goal * 100}%"></i></div><small>${fmt(community)} / ${fmt(goal)} community harvest (includes simulated demo players)</small></div>
   <h3>Your contribution: ${fmt(S.season)} crops</h3><div class="tiers">${SEASON_TIERS.map(([n, c, m], k) => { const got = (S.seasonClaimed || []).includes(k);
   return `<div class="tier"><b>${n} crops</b><span>${c ? cur('coins', c) : ''} ${m ? cur('mars', m) : ''}</span>${got ? '<small>' + ic('i_check', 'ic sm') + '</small>' : `<button class="btn green xs" data-a="season-claim" data-k="${k}" ${S.season >= n ? '' : 'disabled'}>Claim</button>`}</div>`; }).join('')}</div>`;
}

// =============================== actions ===============================
document.addEventListener('click', async e => {
  const el = (e.target as HTMLElement).closest('[data-a]') as HTMLElement | null; if (!el) return;
  if ((el as HTMLButtonElement).disabled) return;
  if (el.tagName === 'A' && el.getAttribute('href')) { if (inTelegram && /^https?:/.test(el.getAttribute('href')!)) { e.preventDefault(); openLink(el.getAttribute('href')!); } return; }
  const a = el.dataset.a!; const d = el.dataset; e.stopPropagation(); sfx('tap');
  const obj = (id?: string) => S.objects.find(o => o.id === Number(id))!;
  switch (a) {
    case 'close': closePanel(); break;
    case 'tab': panelTab = d.t!; renderPanel(); break;
    case 'colony': closePanel(); { const p = iso(9, 9); focusOn(p.x, p.y); } break;
    case 'build': if (d.b) startPlace(d.b); else openPanel_('build'); break;
    case 'market': case 'missions': case 'community': case 'storage': case 'inventory': case 'map': case 'history': case 'networks': case 'debug': openPanel_(a); break;
    case 'wallet': openPanel_('wallet'); if (isTon()) { if (TONW.address) refreshTonBalance(); } else if (WAL.address) refreshBalance(); break;
    case 'profile': openPanel_('community', null, 'profile'); break;
    case 'go-ref': openPanel_('community', null, 'referral'); break;
    case 'mars-info': toast('MARS is the in-game token: earn it from mining, missions & deliveries', 'mars'); break;
    case 'sound': S.sound = !S.sound; save(); updateHud(); break;
    case 'plant': { closePanel(); if (d.o === 'all') plantAllEmpty(d.c!); else { const o = obj(d.o); plantWave(fieldEmpties(o), d.c!, o); if (S.objects.some(x => x.t === 'plot' && !x.crop)) showTool('seed', o); } break; }
    case 'build-locked': { const lv = Number(d.lv); if (S.level < lv) { toast(`Unlocks at level ${lv}`, 'lock'); sfx('error'); } else toast('Maximum number already built', 'need'); break; }
    case 'tool-swap': { const a = TOOL.anchor; hideTool(); openPanel_('plant', a); break; }
    case 'job': startJob(obj(d.o)); break;
    case 'collect': collectFactory(obj(d.o)); break;
    case 'mine': collectMining(obj(d.o)); renderPanel(); break;
    case 'sell': { const k = d.k as ItemKey; if (S.items[k] > 0) { addItem(k, -1); addCoins(ITEMS[k].sell, `Sold 1 ${ITEMS[k].name}`); sfx('coin'); save(); renderPanel(); } break; }
    case 'buy-land': buyLand(Number(d.i), Number(d.j)); break;
    case 'place-ok': confirmPlace(); break;
    case 'place-cancel': cancelPlace(); break;
    case 'deliver': deliver(Number(d.o)); break;
    case 'skip-order': S.orders = S.orders.filter(o => o.id !== Number(d.o)); S.orders.push(makeOrder()); save(); renderPanel(); break;
    case 'claim-daily': { const m = DAILY.find(x => x.key === d.k)!; if (S.daily.claimed[m.key]) break; S.daily.claimed[m.key] = true; addCoins(m.coins, `Daily mission: ${m.name}`); addMars(m.mars, 'Daily mission reward'); toast(`Mission reward: +${m.coins} coins, +${m.mars} MARS`, 'mars'); flyIcons('token', el.getBoundingClientRect().left, el.getBoundingClientRect().top, '#h-mars-pill', 5); save(); renderPanel(); guideTick(); break; }
    case 'buy-nft': buyNft(d.c!); break;
    case 'buy-listing': buyNft(d.c!, Number(d.p), d.l); break;
    case 'place-nft': { const it = S.inv.find(i => i.uid === Number(d.u)); if (!it || it.placed || it.listed) { renderPanel(); break; } const c = CATALOG.find(x => x.id === it.cat)!;
      if (c.place === 'land') startPlace('plot', c.id, it.uid); else startPlace(c.place!, undefined, it.uid); break; }
    case 'assign': { const it = S.inv.find(i => i.uid === Number(d.u)); if (!it || it.listed) { renderPanel(); break; } it.assigned = !it.assigned; toast(it.assigned ? 'Assigned to your colony — bonus active!' : 'Unassigned'); syncAgents(); save(); renderPanel(); break; }
    case 'list': openPanel_('list', Number(d.u)); break;
    case 'list-ok': { const it = S.inv.find(i => i.uid === Number(d.u)); if (!it || it.placed || it.assigned || it.listed) { openPanel_('inventory'); break; } const p = Math.max(1, Math.round(Number(($('#list-price') as HTMLInputElement).value) || 0));
      it.listed = { price: p, at: now(), sellAt: now() + (30 + Math.random() * 60) * 1000 / Math.max(1, TIME_SCALE / 2) }; toast('Listed on the marketplace!', 'sold'); save(); openPanel_('inventory'); break; }
    case 'unlist': { const it = S.inv.find(i => i.uid === Number(d.u)); if (!it) { renderPanel(); break; } it.listed = undefined; save(); renderPanel(); break; }
    case 'connect': doConnect(); break;
    case 'disconnect': if (isTon()) await tonDisconnect(); else disconnect(); break;
    case 'refresh-bal': if (isTon()) refreshTonBalance(); else refreshBalance(); break;
    case 'copy-addr': navigator.clipboard?.writeText(isTon() ? TONW.address : WAL.address).catch(() => {}); toast('Address copied'); break;
    case 'ton-connect': tonConnect().catch(err => toast(String(err?.message || 'TON Connect unavailable').slice(0, 80), 'need')); break;
    case 'net': { const n = netByKey(d.k!); if (n.disabled) { toast(n.note!, 'need'); break; }
      try { await switchNetwork(n); toast(`Network: ${n.name}`); if (n.kind === 'ton') { await initTon(); await refreshTonBalance(); } else await refreshBalance(); } catch (err: any) { toast((err?.message || 'Network switch failed').slice(0, 80), 'need'); } updateHud(); renderPanel(); break; }
    case 'pkg': panelArg = { pkg: Number(d.k) }; renderPanel(); break;
    case 'pay': doPay(Number(d.k)); break;
    case 'fly': { const c = REGIONS[Number(d.r)].center; closePanel(); const p = iso(c[0], c[1]); focusOn(p.x, p.y, 0.6, 1.1); break; }
    case 'lvl-next': closePanel(); break;
    case 'save-name': S.name = ((($('#pname') as HTMLInputElement).value || 'Commander').trim() || 'Commander').slice(0, 18); save(); toast('Profile saved'); renderPanel(); break;
    case 'guild-refresh': GUILD.at = 0; refreshGuilds().then(() => renderPanel()); break;
    case 'guild-emblem': guildEmblem = d.e || 'i_shield'; document.querySelectorAll('.emblems .emb').forEach(b => b.classList.toggle('on', (b as HTMLElement).dataset.e === guildEmblem)); break;
    case 'join-guild': guildAct('POST', `/guilds/${d.g}/join`, undefined, () => { toast('Welcome to the guild!'); sfx('level'); }); break;
    case 'create-guild': { const nm = (($('#gname') as HTMLInputElement).value || '').trim().replace(/\s+/g, ' '); const tg = (($('#gtag') as HTMLInputElement).value || '').trim().toUpperCase();
      if (nm.length < 3) { toast('Guild name needs 3+ letters', 'need'); break; } const cost = GUILD.settings.createCost; if (S.coins < cost) { toast('Need more: coins', 'need'); break; }
      guildAct('POST', '/guilds', { name: nm, tag: tg || undefined, emblem: guildEmblem }, () => { addCoins(-cost, 'Founded guild ' + nm); toast('Guild founded!'); sfx('level'); confettiBurst(60); }); break; }
    case 'leave-guild': if (!confirm('Leave your guild?')) break; guildAct('POST', '/guilds/leave', undefined, () => toast('You left the guild')); break;
    case 'donate': { const amt = GUILD.settings.donate; if (S.coins < amt) { toast('Need more: coins', 'need'); break; }
      guildAct('POST', '/guilds/donate', { amount: amt }, () => { addCoins(-amt, 'Guild chest donation'); S.guildDonated += amt; addXp(2); toast(`Donated ${amt} coins`, 'coin'); }); break; }
    case 'chest': guildAct('POST', '/guilds/chest', undefined, j => { S.chestClaimed = true; applyGrants(j.grants || []); confettiBurst(60); }); break;
    case 'copy-ref': { const v = ($('#reflink') as HTMLInputElement).value; navigator.clipboard?.writeText(v).catch(() => {}); toast('Referral link copied!'); bump('invite'); save(); break; }
    case 'share-ref': { const how = shareLink(($('#reflink') as HTMLInputElement).value, 'Build a crypto colony on Mars with me! Farm, mine MARS and collect NFTs in Mars Crypto Colony.'); if (how === 'copied') toast('Referral link copied!'); bump('invite'); save(); break; }
    case 'season-claim': { const k = Number(d.k); const tier = SEASON_TIERS[k]; if (!tier || (S.seasonClaimed || []).includes(k) || S.season < tier[0]) break; const [, c, m] = tier; (S.seasonClaimed ||= []).push(k); if (c) addCoins(c, 'Season reward'); if (m) addMars(m, 'Season reward'); toast('Season reward claimed!', 'mars'); save(); renderPanel(); break; }
    case 'research': { const l = labObj(); if (!l) { toast(S.level < 2 ? 'Research unlocks at level 2' : 'Build a Research Lab (Build > Tech) to make Research Points', S.level < 2 ? 'lock' : 'research'); break; } if (researchReady()) claimResearch(); openPanel_('research', l); break; }
    case 'tech-sel': techSel = d.t!; renderPanel(); break;
    case 'tech-start': startResearch(d.t!); break;
    case 'tech-speed': speedResearch(); break;
    case 'tech-claim': claimResearch(); break;
    case 'lab-upgrade': upgradeLab(); break;
    case 'tut-focus': guideTick(); break;
    case 'tut-skip': skipGuide(); updateHud(); break;
    case 'guide-next': guideNext(); break;
    case 'guide-speed': guideSpeed(); break;
    case 'guide-replay': closePanel(); replayGuide(); updateHud(); break;
    case 'goal-focus': { const g = (document.getElementById('goal') as HTMLElement); focusGoal(); break; }
    case 'dbg': debugAct(d.k!); break;
  }
});
$('#scrim')?.addEventListener('click', () => { if (openPanel !== 'finale') closePanel(); });

async function doConnect() {
  try { await connect(); toast(`Wallet connected: ${shortAddr(WAL.address)}`, 'usdt'); renderPanel(); }
  catch (e: any) { if (e?.message === 'NO_WALLET') { openPanel_('wallet'); toast('No wallet found — install one or open in your wallet app browser', 'need'); } else toast((e?.shortMessage || e?.message || 'Connection rejected').slice(0, 90), 'need'); }
}
async function doPay(k: number) {
  if (isTon()) {
    if (!tonTreasuryOk()) { toast('TON treasury address not configured', 'need'); return; }
    if (!TONW.address) { await tonConnect().catch(() => {}); return; }
    try { await tonPay(TOPUP_PACKAGES[k]); toast('Payment sent! Waiting for the transfer on TON…', 'usdt'); panelTab = 'topup'; renderPanel(); }
    catch (e: any) { toast(String(e?.message || 'Payment failed').slice(0, 90), 'need'); renderPanel(); }
    return;
  }
  if (!treasuryOk()) { toast('Treasury address not configured', 'need'); return; }
  if (!WAL.address) { await doConnect(); if (!WAL.address) return; }
  try { const tx = await payUsdt(TOPUP_PACKAGES[k]); toast(`Payment sent! Waiting for ${netByKey(tx.net!).name} confirmations…`, 'usdt'); panelTab = 'topup'; renderPanel(); }
  catch (e: any) { toast((e?.shortMessage || e?.message || 'Payment failed').slice(0, 90), 'need'); renderPanel(); }
}

function deliver(id: number) {
  const o = S.orders.find(x => x.id === id); if (!o) return;
  if (!hasItems(o.req)) { toast('Need more: ' + missing(o.req), 'need'); sfx('error'); return; }
  takeItems(o.req); S.orders = S.orders.filter(x => x !== o);
  markGuide('drone-sent');
  // Rewards are banked immediately (a reload during the drone flight used to lose them); XP is held in S.pendXp and
  // applied when the drone lands so the level-up modal does not cover the flight (and on the next boot if reloaded).
  const coins = Math.round(o.coins * deliveryMul()); closePanel(); sfx('whoosh');
  addCoins(coins, `Drone delivery to ${o.from}`); if (o.mars) addMars(o.mars, 'Delivery bonus');
  S.stats.deliveries++; bump('deliver'); S.pendXp = (S.pendXp || 0) + o.xp;
  const n = makeOrder(); n.readyAt = now() + 4000 * (1 - rs('drone') / 100); S.orders.push(n);
  const hq = S.objects.find(x => x.t === 'hq')!; const c = objCenter(hq); focusOn(c.x, c.y - 100);
  launchDrone(); toast(`Drone launched to ${o.from}!`, 'drone');
  setTimeout(() => {
    drainPendXp(); if (o.mars) toast(`Delivery bonus: +${o.mars} MARS`, 'mars');
    floatText(c.x, c.y - 160, `+${coins}`, '#ffd54a', 30); sparks(c.x, c.y - 140, 18);
    const s = w2s(c.x, c.y - 140); flyIcons('coin', s.x, s.y, '#h-coins-pill', 8); sfx('coin'); toast(`Delivery complete! +${coins} coins`, 'coin');
    guideTick(); save(); updateHud();
  }, 1900);
  save(); updateHud();
}
export function drainPendXp() { const x = S.pendXp || 0; if (x > 0) { S.pendXp = 0; addXp(x); save(); } }

// =============================== level-up / finale ===============================
const lvQueue: number[] = [];
on('levelup', (lv: number) => { lvQueue.push(lv); if (openPanel !== 'levelup' && openPanel !== 'finale' && !document.body.classList.contains('cinematic')) setTimeout(showNextLevel, 500); });
function showNextLevel() {
  const lv = lvQueue.shift(); if (!lv) return; sfx('level'); confettiBurst(120); openPanel_('levelup', lv); S.levelStartAt = now(); fillOrders(); syncAgents(); save();
}
function afterLevelModal() {
  if (lvQueue.length) { setTimeout(showNextLevel, 250); return; }
  if (S.level >= 12 && !count('spaceport')) setTimeout(() => toast('Build the Interplanetary Spaceport to welcome the first shuttle!', 'rocket'), 400);
}
/** The shuttle finale is not saved mid-animation: if the page closed before it landed, replay it on the next start. */
export function resumeFinale() { const p = S.objects.find(o => o.t === 'spaceport'); if (p && !S.shuttle && !document.body.classList.contains('cinematic')) startFinale(p); }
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
    setTimeout(() => openPanel_('finale'), 450); // after the caption has faded out
  }, 2800);
});

function debugAct(k: string) {
  if (k === 'xp') addXp(100);
  if (k === 'lvl') addXp(Math.max(1, (LEVEL_XP[S.level] ?? S.xp) - S.xp));
  if (k === 'coins') addCoins(5000, 'Debug grant');
  if (k === 'mars') addMars(300, 'Debug grant');
  if (k === 'items') { for (const i of Object.keys(ITEMS) as ItemKey[]) S.items[i] += 6; emit('hud'); }
  if (k === 'rp') { S.rp += 300; emit('hud'); }
  if (k === 'grow' && S.research.active) S.research.active.endAt = 1;
  if (k === 'grow') for (const o of S.objects) { if (o.plantedAt) o.plantedAt -= 1e9; if (o.milkAt) o.milkAt = 1; if (o.queue) o.queue.forEach(q => q.endAt = 1); if (o.t === 'mining') o.lastCollect = (o.lastCollect || now()) - 600000; }
  if (k === 'l12') { addCoins(12000); addMars(400); addXp(LEVEL_XP[11] - S.xp); }
  if (k === 'finale') { let p = S.objects.find(o => o.t === 'spaceport'); if (!p) { const sp = findSpot(3); if (!sp) { toast('No space for spaceport', 'need'); return; } p = { id: S.nextId++, t: 'spaceport', x: sp[0], y: sp[1], w: 3, h: 3, builtAt: now() }; S.objects.push(p); } S.shuttle = false; save(); startFinale(p); return; }
  if (k === 'reset') { resetSave(); return; }
  save(); if (openPanel === 'debug') renderPanel();
}
function findSpot(n: number): [number, number] | null {
  for (let r = 0; r < 9; r++) for (let i = 9 - r; i <= 9 + r; i++) for (let j = 9 - r; j <= 9 + r; j++) {
    let ok = true; for (let a = 0; a < n && ok; a++) for (let b = 0; b < n; b++) { const x = i + a, y = j + b; if (!inMap(x, y) || !isRevealed(x, y) || isRoad(x, y) || objAt(x, y) || !regionUnlocked(regionOf(x, y))) { ok = false; break; } }
    if (ok) { for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) { const kk = (i + a) + ',' + (j + b); if (!S.owned.includes(kk)) S.owned.push(kk); } return [i, j]; } }
  return null;
}

// =============================== swipe-to-farm tool ===============================
/** Floating tool bubble (sickle / seed bag) above a field. Dragging it paints over plots; the DOM element captures the pointer so the camera never pans. */
const toolBounds = { top: 0, bottom: 0, at: 0 };
const TOOL = { kind: null as null | 'sickle' | 'seed', anchor: null as Obj | null, crop: '', drag: false, idle: 0, raf: 0, sx: 0, sy: 0, moved: false, n: 0 };
export const toolActive = () => TOOL.kind != null;
export function showTool(kind: 'sickle' | 'seed', anchor: Obj) {
  const el = $('#tool'); TOOL.kind = kind; TOOL.anchor = anchor; TOOL.crop = S.lastSeed || 'wheat'; TOOL.idle = performance.now();
  el.className = 'show ' + kind;
  el.innerHTML = `<div class="tool-b" data-tool>${ic(kind === 'sickle' ? 'i_sickle' : 'i_seedbag', 'ic tl')}${kind === 'seed' ? `<span class="tool-crop">${ic(ITEMS[CROPS[TOOL.crop].item].icon, 'ic sm')}</span>` : ''}</div>
    <small>${kind === 'sickle' ? 'Drag over crops' : 'Drag to plant'}</small>${kind === 'seed' ? `<button class="tool-sw" data-a="tool-swap" title="Change crop">${ic('i_refresh', 'ic sm')}</button>` : ''}`;
  W.toolTarget = { i: anchor.x, j: anchor.y };
  cancelAnimationFrame(TOOL.raf); const loop = () => { positionTool(); if (TOOL.kind) TOOL.raf = requestAnimationFrame(loop); }; loop();
}
export function hideTool() { if (!TOOL.kind) return; TOOL.kind = null; TOOL.drag = false; W.toolTarget = null; const el = $('#tool'); el.classList.remove('show', 'drag'); el.classList.add('hide'); cancelAnimationFrame(TOOL.raf); }
function positionTool() {
  const el = $('#tool'); if (!TOOL.kind || !TOOL.anchor) return;
  if (TOOL.drag) { el.style.transform = `translate(${TOOL.sx - 36}px, ${TOOL.sy - 96}px)`; return; }
  const c = objCenter(TOOL.anchor); const p = w2s(c.x, c.y - 70);
  // keep the bubble on screen and clear of the HUD bar / dock (phones: fields near the top edge)
  if (!toolBounds.at || performance.now() - toolBounds.at > 1000) { toolBounds.top = ($('#hud .hud-bar')?.getBoundingClientRect().bottom || 50) + 8; toolBounds.bottom = ($('#nav')?.getBoundingClientRect().top || innerHeight) - 8; toolBounds.at = performance.now(); }
  const x = Math.min(innerWidth - 112, Math.max(8, p.x - 36)), y = Math.min(toolBounds.bottom - 96, Math.max(toolBounds.top, p.y - 110));
  el.style.transform = `translate(${x}px, ${y}px)`;
  if (performance.now() - TOOL.idle > 6000) hideTool();
}
function toolApply(x: number, y: number) {
  const t = s2tile(x, y + 24); const o = objAt(t.i, t.j); if (!o || o.t !== 'plot') return;
  if (TOOL.kind === 'sickle' && isRipe(o)) { if (harvestPlot(o, 0, TOOL.n > 0)) { TOOL.n++; TOOL.anchor = o; } else hideTool(); }
  else if (TOOL.kind === 'seed' && !o.crop) { if (plantPlot(o, TOOL.crop)) { TOOL.n++; TOOL.anchor = o; } else { TOOL.drag = false; hideTool(); } }
}
function setupTool() {
  const el = $('#tool');
  el.addEventListener('pointerdown', e => { if (!(e.target as HTMLElement).closest('[data-tool]') || !TOOL.kind) return; e.preventDefault(); e.stopPropagation();
    el.setPointerCapture(e.pointerId); TOOL.drag = true; TOOL.moved = false; TOOL.n = 0; TOOL.sx = e.clientX; TOOL.sy = e.clientY; el.classList.add('drag'); sfx('tap'); W.toolTarget = null; });
  el.addEventListener('pointermove', e => { if (!TOOL.drag) return; e.preventDefault();
    const dx = e.clientX - TOOL.sx, dy = e.clientY - TOOL.sy, d = Math.hypot(dx, dy); if (d > 6) TOOL.moved = true;
    // sample along the segment so a fast swipe doesn't skip plots
    const steps = Math.max(1, Math.ceil(d / 14)); for (let k = 1; k <= steps && TOOL.kind; k++) toolApply(TOOL.sx + dx * k / steps, TOOL.sy + dy * k / steps);
    TOOL.sx = e.clientX; TOOL.sy = e.clientY; TOOL.idle = performance.now(); });
  const end = () => { if (!TOOL.drag) return; TOOL.drag = false; el.classList.remove('drag'); const a = TOOL.anchor;
    if (!TOOL.moved && a) { // tap on the tool = one-tap batch
      if (TOOL.kind === 'sickle') harvestWave(a); else if (TOOL.kind === 'seed') plantWave(fieldEmpties(a), TOOL.crop, a);
      hideTool(); save(); return; }
    if (TOOL.n) { save(); if (TOOL.n > 2) toast(TOOL.kind === 'sickle' ? `Harvested ${TOOL.n} plots` : `Planted ${TOOL.n} plots`, TOOL.kind === 'sickle' ? 'info' : 'plant'); }
    TOOL.idle = performance.now(); if (TOOL.kind === 'sickle' && !S.objects.some(o => isRipe(o))) hideTool(); if (TOOL.kind === 'seed' && !S.objects.some(o => o.t === 'plot' && !o.crop)) hideTool(); };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
}
on('tapTile', () => hideTool());
function poke(o: Obj) { W.pokes.set(o.id, performance.now()); }

// =============================== research / tech tree ===============================
let techSel = '';
const researchReady = () => !!S.research.active && S.research.active.endAt <= now();
type TState = 'done' | 'active' | 'avail' | 'locked';
function techState(t: Tech): TState {
  if (hasTech(t.id)) return 'done'; if (S.research.active?.id === t.id) return 'active';
  return S.level >= t.level && t.req.every(hasTech) ? 'avail' : 'locked';
}
const speedCost = () => { const a = S.research.active; if (!a) return 0; return Math.max(10, Math.ceil((a.endAt - now()) * TIME_SCALE / 60000 * 30)); };
function startResearch(id: string) {
  const t = TECH.find(x => x.id === id)!; const st = techState(t);
  if (S.research.active) { toast(researchReady() ? 'Claim the finished research first' : 'One research at a time: wait or speed it up', 'need'); sfx('error'); return; }
  if (st !== 'avail') { toast(S.level < t.level ? `Unlocks at level ${t.level}` : 'Research the connected technology first', 'lock'); sfx('error'); return; }
  if (S.rp < t.rp) { toast(`Need more: ${t.rp - S.rp} Research Points`, 'need'); sfx('error'); return; }
  if (S.coins < t.coins) { toast(`Need more: ${fmt(t.coins - S.coins)} coins`, 'need'); sfx('error'); return; }
  S.rp -= t.rp; addCoins(-t.coins, `Research: ${t.name}`); const dur = (isGuiding() && S.research.done.length === 0) ? 8000 / TIME_SCALE : researchMs(id); S.research.active = { id, endAt: now() + dur, dur };
  const l = labObj(); if (l) { const c = objCenter(l); ring(c.x, c.y, '#a78bfa'); sparks(c.x, c.y - 80, 14, '#c4b5fd'); }
  sfx('whoosh'); toast(`Research started: ${t.name} (${fmtTime(dur)})`, 'research'); guideTick(); save(); renderPanel();
}
function speedResearch() {
  if (!S.research.active || researchReady()) return; const c = speedCost();
  if (S.coins < c) { toast(`Need more: ${fmt(c - S.coins)} coins`, 'need'); sfx('error'); return; }
  addCoins(-c, 'Research speed-up'); S.research.active.endAt = now(); claimResearch();
}
function claimResearch() {
  const a = S.research.active; if (!a || a.endAt > now()) return; const t = TECH.find(x => x.id === a.id)!;
  S.research.done.push(a.id); S.research.active = null; techSel = ''; bump('research'); addXp(8 * t.tier); fillOrders();
  const l = labObj(); if (l) { const c = objCenter(l); ring(c.x, c.y, '#c4b5fd'); sparks(c.x, c.y - 90, 22, '#e9d5ff'); floatText(c.x, c.y - 140, 'Research complete!', '#e9d5ff', 22); }
  confettiBurst(70); sfx('fanfare');
  const b = $('#banner'); b.innerHTML = `<small>Research complete</small><b>${ic(t.icon, 'ic bn')} ${esc(t.name)}</b><span class="bn-fx">${esc(t.desc)}</span>`; b.classList.remove('show'); void b.offsetWidth; b.classList.add('show');
  save(); updateHud(); if (openPanel === 'research') renderPanel();
}
function upgradeLab() {
  const l = labObj(); if (!l) return; const tier = l.tier || 1; const T = LAB_TIERS[tier]; if (!T) return;
  if (S.level < T.level) { toast(`${T.name} unlocks at level ${T.level}`, 'lock'); sfx('error'); return; }
  if (S.coins < T.cost) { toast(`Need more: ${fmt(T.cost - S.coins)} coins`, 'need'); sfx('error'); return; }
  if (S.mars < T.mars) { toast(`Need more: ${T.mars - S.mars} MARS`, 'need'); sfx('error'); return; }
  accrueRP(); addCoins(-T.cost, `Upgraded lab to ${T.name}`); if (T.mars) addMars(-T.mars); l.tier = tier + 1; l.builtAt = now(); dustPuff(l); sfx('build'); addXp(15 * tier);
  toast(`${T.name}: ${T.rp} Research Points per minute`, 'built'); save(); renderPanel();
}
bubbleIcon.lab = () => { const a = S.research.active; if (a) return a.endAt <= now() ? { icon: 'i_rp', label: 'Done' } : 1 - (a.endAt - now()) / a.dur;
  return TECH.some(t => techState(t) === 'avail' && S.rp >= t.rp && S.coins >= t.coins) ? { icon: 'i_rp', label: '' } : null; };
/** per-second refresh of the open Tech Tree: only the live numbers change in place (no re-render that would swallow taps);
 *  a full re-render happens only when the research state itself changes */
let researchKey = '';
const rKey = () => { const a = S.research.active; return `${a?.id}|${a && a.endAt <= now()}|${S.research.done.length}|${labObj()?.tier}|${S.level}|${techSel}`; };
function liveResearch() {
  if (rKey() !== researchKey) { renderPanel(); return; }
  const root = $('#sheet'); const a = S.research.active; const set = (sel: string, v: string) => { const e = root.querySelector(sel) as HTMLElement | null; if (e && e.innerHTML !== v) e.innerHTML = v; };
  set('.rp-chip b', fmt(S.rp));
  if (a) { const bar = root.querySelector('.tech-active .bar i') as HTMLElement | null; if (bar) bar.style.width = Math.max(0, Math.min(1, 1 - (a.endAt - now()) / a.dur)) * 100 + '%';
    set('.tech-active .ta-left', fmtTime(a.endAt - now()) + ' left'); set('[data-a="tech-speed"] .sc', cur('coins', speedCost())); }
}
function researchHtml() {
  researchKey = rKey();
  const l = labObj(); const tier = l?.tier || 1; const LT = LAB_TIERS[tier - 1], NT = LAB_TIERS[tier]; const a = S.research.active;
  const head = `<div class="lab-head">${ic(LT.sprite, 'art')}<div><h2>${LT.name} <small class="muted">Tier ${tier}</small></h2>
    <div class="lab-stats"><span class="rp-chip">${ic('i_rp', 'ic sm')}<b>${fmt(S.rp)}</b> RP</span><span class="muted">+${rpPerMin().toFixed(1)} RP/min${count('techhub') ? ' (Tech Hub +50%)' : ''}</span></div>
    ${NT ? `<button class="btn ${S.level >= NT.level ? 'cyan' : 'ghost'} sm" data-a="lab-upgrade">${S.level >= NT.level ? `Upgrade to ${NT.name} · ${cur('coins', NT.cost)}${NT.mars ? ' ' + cur('mars', NT.mars) : ''} · ${NT.rp} RP/min` : `${ic('i_lock', 'ic sm')} ${NT.name} at level ${NT.level}`}</button>` : '<span class="tag">Max tier</span>'}</div></div>`;
  let act = '';
  if (a) { const t = TECH.find(x => x.id === a.id)!; const done = a.endAt <= now(); const p = done ? 1 : Math.max(0, Math.min(1, 1 - (a.endAt - now()) / a.dur));
    act = `<div class="tech-active ${done ? 'done' : ''}">${ic(t.icon, 'ic xl')}<div class="ta-m"><small>${done ? 'Research complete' : 'Researching'}</small><b>${esc(t.name)}</b><div class="bar"><i style="width:${p * 100}%"></i></div><small class="ta-left">${done ? esc(t.desc) : fmtTime(a.endAt - now()) + ' left'}</small></div>
    ${done ? `<button class="btn green" data-a="tech-claim">Claim</button>` : `<button class="btn primary sm" data-a="tech-speed">Speed up<br><span class="sc">${cur('coins', speedCost())}</span></button>`}</div>`; }
  else act = `<div class="tech-active idle">${ic('i_rp', 'ic xl')}<div class="ta-m"><b>No active research</b><small>Pick a technology below. One research runs at a time.</small></div></div>`;
  // node graph: 5 branch rows x 4 tiers, SVG links behind the nodes (row height 96px, node centre 50px into the row)
  const RH = 96, NY = 50, X = (tier: number) => 50 + (tier - 1) * 100, Y = (row: number) => row * RH + NY;
  const rowOf = (id: string) => BRANCHES.findIndex(b => id.startsWith(b.key)); const tOf = (id: string) => TECH.find(x => x.id === id)!;
  const links = TECH.flatMap(t => t.req.map(r => { const s = tOf(r); const ok = hasTech(r); const live = ok && techState(t) !== 'locked';
    return `<line x1="${X(s.tier)}" y1="${Y(rowOf(s.id))}" x2="${X(t.tier)}" y2="${Y(rowOf(t.id))}" class="${hasTech(t.id) ? 'l-done' : live ? 'l-live' : ok ? 'l-half' : 'l-off'} ${rowOf(s.id) !== rowOf(t.id) ? 'l-cross' : ''}"/>`; })).join('');
  if (!techSel) techSel = (a?.id) || TECH.find(t => techState(t) === 'avail')?.id || 'agri1';
  const rows = BRANCHES.map(b => `<div class="trow" style="--bc:${b.color}"><div class="tbranch">${ic(b.icon, 'ic sm')}${b.name}</div><div class="tnodes">${TECH.filter(t => t.branch === b.key).map(t => { const st = techState(t);
    return `<button class="tn ${st} ${techSel === t.id ? 'sel' : ''}" data-a="tech-sel" data-t="${t.id}"><span class="tc">${ic(t.icon, 'ic tni')}${st === 'done' ? `<em class="tk">${ic('i_check', 'ic')}</em>` : st === 'locked' ? `<em class="tl">${ic('i_lock', 'ic')}</em>` : st === 'active' ? '<em class="tp"></em>' : ''}</span><small>${esc(t.name)}</small></button>`; }).join('')}</div></div>`).join('');
  const t = TECH.find(x => x.id === techSel)!; const st = techState(t);
  const reqs = [`<span class="${S.level >= t.level ? 'ok' : 'no'}">${S.level >= t.level ? ic('i_check', 'ic sm') : ic('i_lock', 'ic sm')} Level ${t.level}</span>`,
    ...t.req.map(r => `<span class="${hasTech(r) ? 'ok' : 'no'}">${hasTech(r) ? ic('i_check', 'ic sm') : ic('i_lock', 'ic sm')} ${esc(tOf(r).name)}</span>`)].join('');
  const can = st === 'avail' && !a && S.rp >= t.rp && S.coins >= t.coins;
  const detail = `<div class="tech-detail ${st}">${ic(t.icon, 'art')}<div class="td-m"><small>${BRANCHES[rowOf(t.id)].name} · Tier ${t.tier}</small><b>${esc(t.name)}</b><p>${esc(t.desc)}</p>
    <div class="td-req">${reqs}</div>
    <div class="td-cost"><span class="req ${S.rp >= t.rp ? 'ok' : 'no'}">${ic('i_rp')}${t.rp} RP</span><span class="req ${S.coins >= t.coins ? 'ok' : 'no'}">${ic('coin')}${fmt(t.coins)}</span><span class="muted">${ic('i_timer', 'ic sm')} ${fmtTime(researchMs(t.id))}</span></div></div>
    ${st === 'done' ? `<span class="tag ok">${ic('i_check', 'ic sm')} Researched</span>` : st === 'active' ? `<span class="tag">In progress</span>` : `<button class="btn ${can ? 'primary' : 'ghost'}" data-a="tech-start" data-t="${t.id}" ${st === 'locked' ? 'disabled' : ''}>${st === 'locked' ? ic('i_lock', 'ic sm') + ' Locked' : 'Research'}</button>`}</div>`;
  return `${head}${act}<h3 class="tt-h">Tech Tree <small class="muted">${S.research.done.length}/${TECH.length} researched</small></h3>
    <div class="tgraph"><svg class="tlinks" viewBox="0 0 400 ${RH * BRANCHES.length}" preserveAspectRatio="none">${links}</svg>${rows}</div>${detail}
    <p class="muted tiny">Research effects apply to the whole colony right away and are saved with your game. Research Points also build up while you are away (up to 8 hours).</p>`;
}

// =============================== tutorial (implemented in src/guide.ts) ===============================
// tutRender is exported from the guide import alias above.

// =============================== ticking ===============================

/** Level-ups reveal the next map zone: fog clears with a camera glide and a region banner. */
function checkReveal() {
  if ((S.revealed || 1) >= S.level || reveal.zone >= 0 || W.place) return;
  if (!document.body.classList.contains('playing') || document.body.classList.contains('cinematic') || $('#sheet').classList.contains('show')) return;
  const lv = (S.revealed || 1) + 1; const zi = ZONES.findIndex(z => z.level === lv); if (zi < 0) { S.revealed = lv; return; }
  hideTool(); startReveal(zi); sfx('whoosh'); save();
  setTimeout(() => { const b = $('#banner'); b.innerHTML = `<small>New region revealed</small><b>${ZONES[zi].name}</b>`; b.classList.remove('show'); void b.offsetWidth; b.classList.add('show'); sfx('fanfare'); }, 1300);
}
let readyToasted = '';
export function tick() {
  checkListings(); checkReveal(); accrueRP(); guideTick();
  const a = S.research.active; if (a && a.endAt <= now() && readyToasted !== a.id && openPanel !== 'finale' && openPanel !== 'levelup' && !document.body.classList.contains('cinematic')) { readyToasted = a.id; toast(`Research ready: ${TECH.find(t => t.id === a.id)!.name}. Tap the Lab to claim`, 'research'); sfx('coin'); }
  if (openPanel === 'research') liveResearch();
  document.querySelectorAll('.cd').forEach(e => { const t = Number((e as HTMLElement).dataset.to); e.textContent = fmtTime(t - now()); });
  if (openPanel === 'factory' || openPanel === 'info') renderPanel();
  if (openPanel === 'missions' && panelTab === 'deliveries' && S.orders.some(o => o.readyAt > now() - 1500)) renderPanel();
  updateHud();
}
setInterval(() => save(), 5000);
addEventListener('visibilitychange', () => { if (document.hidden) save(); });
addEventListener('pagehide', () => save());

// =============================== test hooks (debug/test builds only, wired in main.ts) ===============================
/** The same game actions the UI performs, callable by automated playthrough tests. Only exposed when DEBUG is on. */
export function debugApi() {
  const byId = (id: number) => S.objects.find(o => o.id === id)!;
  return {
    panel: () => openPanel, closePanel,
    harvest: (id: number) => harvestPlot(byId(id), 0, true),
    plant: (id: number, crop: string) => plantPlot(byId(id), crop),
    feed: (id: number) => { const o = byId(id); if (o.milkAt) return false; const before = o.milkAt; feedGoats(o); return o.milkAt !== before; },
    milk: (id: number) => collectMilk(byId(id)),
    job: (id: number) => { const o = byId(id); const n = o.queue!.length; startJob(o); return o.queue!.length > n; },
    collect: (id: number) => collectFactory(byId(id)),
    mine: (id: number) => { const m = S.mars; collectMining(byId(id)); if (openPanel === 'info') closePanel(); return S.mars > m; },
    deliver: (id: number) => deliver(id),
    skipOrder: (id: number) => { S.orders = S.orders.filter(o => o.id !== id); S.orders.push(makeOrder()); },
    sell: (k: ItemKey) => { if (S.items[k] > 0) { addItem(k, -1); addCoins(ITEMS[k].sell, `Sold 1 ${ITEMS[k].name}`); return true; } return false; },
    build: (t: string) => { startPlace(t); const P = W.place; if (!P) return false; const ok = placementValid(P.t, P.i, P.j, P.w, P.h, false); const n = S.objects.length;
      if (ok) confirmPlace(); if (W.place) cancelPlace(); return S.objects.length > n; },
    buyLand: (i: number, j: number) => { const n = S.owned.length; buyLand(i, j); return S.owned.length > n; }, landCost,
    research: (id: string) => { startResearch(id); return S.research.active?.id === id; }, claim: () => { claimResearch(); }, upgradeLab: () => { const l = labObj(); const t = l?.tier; upgradeLab(); return labObj()?.tier !== t; },
    techState: (id: string) => techState(TECH.find(t => t.id === id)!), qSlots, penMax, mineCap,
    tileFree: (i: number, j: number) => inMap(i, j) && isRevealed(i, j) && regionUnlocked(regionOf(i, j)) && !isRoad(i, j) && !isOwned(i, j) && !objAt(i, j),
    storageCap, storageUsed, defs: BUILDINGS,
  };
}
