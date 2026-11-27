import '@fontsource/lilita-one/latin-400.css';
import '@fontsource/baloo-2/latin-500.css';
import '@fontsource/baloo-2/latin-700.css';
import './style.css';
import { quality, groundCacheStats } from './world';
import { initWorld, loadImages, frame, w2s, objCenter, DECO_SPRITES, W, startDustStorm, WALK_FRAMES, startReveal, alignSnapshot, placementValid, SPRITE_FIT } from './world';
import { buildHud, tick, tutRender, updateHud, debugApi, drainPendXp, resumeFinale } from './game';
import { guideApi } from './guide';
import { BUILDINGS } from './data';
import { S, save, fillOrders, ensureDaily, DEBUG, replaceState, SAVE_KEY, rs, cropSpeed, factorySpeed, deliveryMul, miningRate, penMax, orderSlots, rpPerMin } from './state';
import { initTelegram, inTelegram, startParam, tgUser, cloudLoad } from './telegram';
import { initTon } from './ton';
import { tryAutoConnect, resumePending } from './wallet';
import { sfx } from './sound';
import { cloudBoot, startSync } from './sync'; // cloud save/backend (no-op offline)

const SPRITES = ['bakery', 'bread', 'carrot', 'carrot_grow', 'cheese', 'coin', 'colonist_eng', 'colonist_sci', 'corn', 'corn_grow', 'dairy', 'g_planet', 'goat', 'golden', 'greenhouse',
  'habitat', 'hf_combat', 'hf_datacenter', 'hf_dome', 'hf_drone', 'hf_hero', 'hf_robot', 'hf_rocket', 'hf_tank', 'hq', 'juice', 'juicer', 'land', 'milk', 'mining', 'pen', 'plot', 'rocks',
  'rover', 'ship_rare', 'shuttle', 'spaceport', 'sprout', 'token', 'usdt', 'warehouse', 'wheat', 'wheat_grow', 'i_lock', 'i_pin', 'i_hand', 'i_sickle', 'i_seedbag', 't_sign', 't_lamp', 'lab', 'lab2', 'techhub', 'i_rp', 'ore_iron', 'ore_ice', ...DECO_SPRITES, ...WALK_FRAMES];

/** art not needed for a fresh colony's first screen (loaded in the background after boot unless the save already uses it) */
const LATER = ['greenhouse', 'warehouse', 'techhub', 'lab2', 'ship_rare', 'hf_combat', 'hf_datacenter', 'hf_dome', 'hf_rocket', 'hf_tank', 'hf_hero', 'mining', 'juicer', 'dairy', 'habitat',
  'shuttle', 'golden', 'colonist_eng', 'colonist_sci', 'g_planet', 'cheese', 'juice', 'ore_ice', 'ore_iron', 'usdt', 'bakery', 'lab', 'land'];
initTelegram(); // no-op outside Telegram
// Referrals: ?ref=CODE on the web, startapp=ref_<telegramId> inside Telegram (arrives as start_param).
const ref = new URLSearchParams(location.search).get('ref') || (startParam.startsWith('ref_') ? startParam.slice(4) : '');
if (ref && ref !== String(tgUser?.id ?? '') && !localStorage.getItem('mcc_ref_from')) localStorage.setItem('mcc_ref_from', ref);

async function boot() {
  const bar = document.getElementById('load-bar')!;
  // Telegram CloudStorage: if another device saved more recently, use that save (localStorage remains the fallback).
  if (inTelegram) {
    try { const raw = await Promise.race([cloudLoad(), new Promise<null>(r => setTimeout(() => r(null), 2500))]);
      if (raw) { const d = JSON.parse(raw); if (d?.v === 1 && (d.savedAt || 0) > (S.savedAt || 0) && (!d.tgId || d.tgId === tgUser?.id)) { replaceState(d); console.info('Loaded newer save from Telegram CloudStorage into', SAVE_KEY); } } } catch (e) { console.warn('cloud save ignored', e); }
  }
  // Only what the opening colony needs blocks the splash; buildings/art for later levels stream in right after
  // (drawSprite skips an image until it has decoded, and panels use their own <img> tags).
  const later = new Set(LATER.filter(n => !S.objects.some(o => o.t === n || BUILDINGS[o.t]?.sprite === n)));
  if (S.objects.some(o => o.t === 'lab' && (o.tier || 1) >= 2)) later.delete('lab2');
  await Promise.all([loadImages(SPRITES.filter(n => !later.has(n)), p => (bar.style.width = Math.round(p * 100) + '%')), document.fonts?.ready, cloudBoot()]);
  setTimeout(() => loadImages([...later], () => {}), 200);
  initWorld(document.getElementById('world') as HTMLCanvasElement);
  ensureDaily(); fillOrders(); buildHud(); frame();
  document.getElementById('splash')!.classList.add('ready');
  const play = document.getElementById('play')!;
  const start = () => {
    sfx('build'); document.getElementById('splash')!.classList.add('gone'); document.body.classList.add('playing');
    setTimeout(() => document.getElementById('splash')?.remove(), 700);
    tutRender(); updateHud(); save(); startSync();
    setTimeout(resumeFinale, 1500);
    if (S.pendXp) setTimeout(drainPendXp, 1200); // delivery XP from a drone that was still flying when the page closed
  };
  play.addEventListener('click', start);
  if (DEBUG && new URLSearchParams(location.search).has('autoplay')) start();
  setInterval(tick, 1000);
  tryAutoConnect(); resumePending();
  // TON Connect restores a previous wallet session; load it in Telegram or when TON is the selected network.
  if (inTelegram || S.netKey === 'ton') setTimeout(() => initTon().catch(e => console.warn('TON Connect init failed', e)), 600);
  if (DEBUG) (window as any).__mcc = { S, W }; // test hooks: debug/test builds only
  // test hook (debug only): screen position of the first object of a given type
  if (DEBUG) (window as any).__mcc.storm = startDustStorm;
  if (DEBUG) (window as any).__mcc.act = debugApi();
  if (DEBUG) (window as any).__mcc.reveal = startReveal;
  if (DEBUG) Object.assign((window as any).__mcc, { quality, groundCacheStats });
  if (DEBUG) Object.assign((window as any).__mcc, { hasLab: true, fx: { rs, cropSpeed, factorySpeed, deliveryMul, miningRate, penMax, orderSlots, rpPerMin } });
  if (DEBUG) (window as any).__mcc.atObj = (o: any) => { const c = objCenter(o); return w2s(c.x, c.y); };
  if (DEBUG) (window as any).__mcc.at = (t: string, n = 0) => { const o = S.objects.filter(x => x.t === t)[n]; if (!o) return null; const c = objCenter(o); return w2s(c.x, c.y); };
  if (DEBUG) (window as any).__mcc.guide = guideApi();
  if (DEBUG) (window as any).__mcc.align = alignSnapshot;
  if (DEBUG) (window as any).__mcc.placementValid = placementValid;
  if (DEBUG) (window as any).__mcc.SPRITE_FIT = SPRITE_FIT;
}
boot();
