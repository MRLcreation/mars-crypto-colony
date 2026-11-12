import '@fontsource/lilita-one/latin-400.css';
import '@fontsource/baloo-2/latin-500.css';
import '@fontsource/baloo-2/latin-700.css';
import './style.css';
import { initWorld, loadImages, frame, w2s, objCenter } from './world';
import { buildHud, tick, tutRender, updateHud } from './game';
import { S, save, fillOrders, ensureDaily, DEBUG } from './state';
import { tryAutoConnect, resumePending } from './wallet';
import { sfx } from './sound';

const SPRITES = ['bakery', 'bread', 'carrot', 'carrot_grow', 'cheese', 'coin', 'colonist_eng', 'colonist_sci', 'corn', 'corn_grow', 'dairy', 'g_planet', 'goat', 'golden', 'greenhouse',
  'habitat', 'hf_combat', 'hf_datacenter', 'hf_dome', 'hf_drone', 'hf_hero', 'hf_robot', 'hf_rocket', 'hf_tank', 'hq', 'juice', 'juicer', 'land', 'milk', 'mining', 'pen', 'plot', 'rocks',
  'rover', 'ship_rare', 'shuttle', 'spaceport', 'sprout', 'token', 'usdt', 'warehouse', 'wheat', 'wheat_grow'];

const ref = new URLSearchParams(location.search).get('ref'); if (ref) localStorage.setItem('mcc_ref_from', ref);

async function boot() {
  const bar = document.getElementById('load-bar')!;
  await Promise.all([loadImages(SPRITES, p => (bar.style.width = Math.round(p * 100) + '%')), document.fonts?.ready]);
  initWorld(document.getElementById('world') as HTMLCanvasElement);
  ensureDaily(); fillOrders(); buildHud(); frame();
  document.getElementById('splash')!.classList.add('ready');
  const play = document.getElementById('play')!;
  const start = () => {
    sfx('build'); document.getElementById('splash')!.classList.add('gone'); document.body.classList.add('playing');
    setTimeout(() => document.getElementById('splash')?.remove(), 700);
    tutRender(); updateHud(); save();
  };
  play.addEventListener('click', start);
  if (DEBUG && new URLSearchParams(location.search).has('autoplay')) start();
  setInterval(tick, 1000);
  tryAutoConnect(); resumePending();
  (window as any).__mcc = { S };
  // test hook (debug only): screen position of the first object of a given type
  if (DEBUG) (window as any).__mcc.at = (t: string, n = 0) => { const o = S.objects.filter(x => x.t === t)[n]; if (!o) return null; const c = objCenter(o); return w2s(c.x, c.y); };
}
boot();
