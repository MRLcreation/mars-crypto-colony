// Isometric canvas world renderer + input. Pure Canvas2D, no engine.
import { A, BUILDINGS, CROPS, MAP, MAP_MIN, MAP_MAX, inMap, REGIONS, regionOf } from './data';
import { S, Obj, isOwned, isRoad, regionUnlocked, onDeed, now, emit, population, count, miningRate, TIME_SCALE } from './state';

export const TW = 128, TH = 64;
const imgs: Record<string, HTMLImageElement> = {};
export const img = (n: string) => imgs[n];
export function loadImages(names: string[], prog: (p: number) => void) {
  let done = 0;
  return Promise.all(names.map(n => new Promise<void>(res => {
    const im = new Image(); im.decoding = 'async'; im.onload = im.onerror = () => { done++; prog(done / names.length); res(); };
    im.src = A(n); imgs[n] = im;
  })));
}

interface Agent { sp: string; i: number; j: number; fi: number; fj: number; ti: number; tj: number; t: number; speed: number; w: number; flip: boolean; bob: number }
interface Fx { kind: 'text' | 'spark' | 'smoke' | 'ring'; x: number; y: number; vx: number; vy: number; life: number; max: number; text?: string; color?: string; size?: number }
interface Drone { x: number; y: number; t: number; mode: 'ambient' | 'deliver'; phase: number; sx: number; sy: number; tx: number; ty: number; cargo?: boolean; cb?: () => void }

export const W = {
  canvas: null as any as HTMLCanvasElement, ctx: null as any as CanvasRenderingContext2D,
  cam: { x: 0, y: 0, z: 0.6 }, dpr: 1, vw: 0, vh: 0,
  place: null as null | { t: string; i: number; j: number; deed?: string; w: number; h: number },
  sel: null as null | Obj, agents: [] as Agent[], fx: [] as Fx[], drones: [] as Drone[],
  dust: [] as { x: number; y: number; vx: number; vy: number; r: number; a: number }[],
  bubbles: [] as { o: Obj; x: number; y: number; r: number }[],
  camTween: null as null | { fx: number; fy: number; fz: number; tx: number; ty: number; tz: number; t: number; d: number },
  shuttle: null as null | { t: number; x: number; y: number; done?: boolean },
  confetti: [] as { x: number; y: number; vx: number; vy: number; r: number; c: string; rot: number; vr: number }[],
  t: 0, highlight: null as null | { i: number; j: number; until: number }, pointerHint: null as null | { i: number; j: number },
  /** tap squash-and-stretch: object id -> time poked */
  pokes: new Map<number, number>(),
  /** where the active tool bubble lives (for the off-screen indicator) */
  toolTarget: null as null | { i: number; j: number },
  dragging: false,
};
// ---------- seeded terrain (same world every load) ----------
function mulberry(a: number) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const rnd = mulberry(20261113);
const NI = (i: number, j: number) => (i - MAP_MIN) * MAP + (j - MAP_MIN);
const noise: number[] = []; for (let k = 0; k < MAP * MAP; k++) noise.push(rnd());
const lattice: number[] = []; for (let k = 0; k < 400; k++) lattice.push(rnd());
const lat = (x: number, y: number) => lattice[(((x * 31 + y * 17) % 400) + 400) % 400];
/** smooth value noise for dunes / large-scale tone variation */
function vnoise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = lat(xi, yi), b = lat(xi + 1, yi), c = lat(xi, yi + 1), d = lat(xi + 1, yi + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
const tone: number[] = []; for (let i = MAP_MIN; i < MAP_MAX; i++) for (let j = MAP_MIN; j < MAP_MAX; j++) tone.push(vnoise(i / 4.5, j / 4.5) * 0.65 + vnoise(i / 1.7 + 40, j / 1.7) * 0.35);
/** Valles Canyon: a winding canyon floor through the west region */
export function isCanyon(i: number, j: number) { if (regionOf(i, j) !== 2) return false; const c = -6 + Math.sin(j * 0.32) * 1.6; return Math.abs(i - c) < 1.3 && j > 8; }
const craters: { i: number; j: number; r: number }[] = [];
for (let k = 0; k < 70; k++) craters.push({ i: MAP_MIN + rnd() * MAP, j: MAP_MIN + rnd() * MAP, r: 8 + rnd() * 26 });
interface Deco { i: number; j: number; sp: string; w: number; flip: boolean }
const DECO_SETS: [string, number, number][][] = [ // [sprite, width in tiles, weight]
  [['t_boulders', 0.9, 5], ['t_crater_s', 1.0, 4], ['t_dune', 1.4, 4], ['t_cliff', 1.3, 1.5], ['t_crystal', 0.8, 1], ['t_probe', 1.3, 0.35], ['t_beacon', 0.55, 0.5]],
  [['t_lava', 1.2, 4], ['t_mesa', 2.2, 2], ['t_cliff', 1.5, 3], ['t_crater', 2.4, 1.6], ['t_spire', 1.0, 1.5], ['t_boulders', 0.9, 3], ['t_crystal', 0.8, 1]],
  [['t_layers', 1.6, 4], ['t_spire', 1.1, 3], ['t_mesa', 2.0, 2], ['t_shrub', 0.8, 1.5], ['t_purple', 0.8, 1.2], ['t_dune', 1.4, 2], ['t_boulders', 0.9, 2]],
  [['t_ice', 1.2, 4], ['t_icespike', 1.0, 3], ['t_snow', 1.1, 4], ['t_crystal', 0.8, 1.5], ['t_crater_s', 1.0, 1]],
];
export const DECO_SPRITES = [...new Set(DECO_SETS.flat().map(d => d[0]))].concat(['t_devil']);
const decos: Deco[] = [];
for (let i = MAP_MIN; i < MAP_MAX; i++) for (let j = MAP_MIN; j < MAP_MAX; j++) {
  const r = regionOf(i, j); const core = i >= 2 && i <= 16 && j >= 2 && j <= 16; const roll = rnd();
  const dens = core ? 0.035 : r === 0 ? 0.1 : 0.17; if (roll > dens || i === 9 || j === 9 || isCanyon(i, j)) continue;
  const set = DECO_SETS[r]; let tot = set.reduce((a, d) => a + d[2], 0), x = rnd() * tot; let pick = set[0];
  for (const d of set) { x -= d[2]; if (x <= 0) { pick = d; break; } }
  if (core && pick[1] > 1.2) continue;
  decos.push({ i, j, sp: pick[0], w: pick[1] * (0.85 + rnd() * 0.3), flip: rnd() < 0.5 });
}
const devils = [0, 1, 2].map(k => ({ i: MAP_MIN + 6 + k * 11, j: MAP_MIN + 4 + k * 9, a: rnd() * 6, s: 0.25 + rnd() * 0.2 }));
const storm = { next: 45 + rnd() * 40, t: -1, dur: 16, k: 0 };

export const iso = (i: number, j: number) => ({ x: (i - j) * TW / 2, y: (i + j) * TH / 2 });
export const w2s = (x: number, y: number) => ({ x: (x - W.cam.x) * W.cam.z + W.vw / 2, y: (y - W.cam.y) * W.cam.z + W.vh / 2 });
export const s2w = (x: number, y: number) => ({ x: (x - W.vw / 2) / W.cam.z + W.cam.x, y: (y - W.vh / 2) / W.cam.z + W.cam.y });
export function s2tile(sx: number, sy: number) {
  const w = s2w(sx, sy); const a = w.x / (TW / 2), b = w.y / (TH / 2);
  return { i: Math.floor((a + b) / 2), j: Math.floor((b - a) / 2) };
}
export function objCenter(o: Obj) { return iso(o.x + o.w / 2, o.y + o.h / 2); }
export function objAt(i: number, j: number) { return S.objects.find(o => i >= o.x && i < o.x + o.w && j >= o.y && j < o.y + o.h); }

export function initWorld(canvas: HTMLCanvasElement) {
  W.canvas = canvas; W.ctx = canvas.getContext('2d')!;
  resize(); addEventListener('resize', resize);
  const c = iso(9, 9); W.cam.x = c.x; W.cam.y = c.y;
  W.cam.z = Math.max(0.28, Math.min(1.6, Math.min(W.vw / 820, W.vh / 1000) * 1.05));
  for (let k = 0; k < 40; k++) W.dust.push(newDust(true));
  syncAgents(); W.drones.push({ x: 0, y: 0, t: 0, mode: 'ambient', phase: 0, sx: 0, sy: 0, tx: 0, ty: 0 });
  setupInput(); setupEdge();
}
const clampZ = (z: number) => Math.max(0.18, Math.min(1.6, z));
function resize() {
  W.dpr = Math.min(devicePixelRatio || 1, 2); W.vw = innerWidth; W.vh = innerHeight;
  W.canvas.width = W.vw * W.dpr; W.canvas.height = W.vh * W.dpr;
  W.canvas.style.width = W.vw + 'px'; W.canvas.style.height = W.vh + 'px';
}
function newDust(any = false) {
  return { x: any ? Math.random() * innerWidth : -10, y: Math.random() * innerHeight, vx: 8 + Math.random() * 22, vy: -3 + Math.random() * 6, r: 0.8 + Math.random() * 2.2, a: 0.15 + Math.random() * 0.35 };
}

// ---------- agents ----------
export function syncAgents() {
  const want = ['hf_hero', 'colonist_sci', 'colonist_eng', 'rover'];
  const extra = Math.min(6, Math.floor(population() / 4));
  for (let k = 0; k < extra; k++) want.push(['hf_hero', 'colonist_sci', 'colonist_eng', 'hf_robot'][k % 4]);
  if (S.inv.some(i => i.assigned && i.cat.startsWith('r_'))) want.push('hf_robot', 'hf_robot');
  if (count('defense')) want.push('rover');
  while (W.agents.length < want.length) {
    const sp = want[W.agents.length]; const onCol = Math.random() < 0.5; const k = 4 + Math.floor(Math.random() * 10);
    const i = onCol ? 9 : k, j = onCol ? k : 9;
    W.agents.push({ sp, i, j, fi: i, fj: j, ti: i, tj: j, t: 1, speed: sp === 'rover' ? 0.55 : 0.75 + Math.random() * 0.3, w: sp === 'rover' ? 0.5 : sp === 'hf_robot' ? 0.2 : 0.19, flip: false, bob: Math.random() * 6 });
  }
}
function stepAgents(dt: number) {
  for (const a of W.agents) {
    a.t += dt * a.speed;
    if (a.t >= 1) {
      a.fi = a.ti; a.fj = a.tj; a.t = 0;
      const n = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([di, dj]) => [a.fi + di, a.fj + dj]).filter(([i, j]) => inMap(i, j) && isRoad(i, j));
      const prefer = n.filter(([i, j]) => !(i === a.i && j === a.j) && (regionUnlocked(regionOf(i, j)) || Math.random() < 0.15));
      const pick = (prefer.length ? prefer : n)[Math.floor(Math.random() * (prefer.length || n.length))];
      a.i = a.fi; a.j = a.fj; a.ti = pick[0]; a.tj = pick[1];
      const dx = (a.ti - a.tj) - (a.fi - a.fj); if (dx !== 0) a.flip = dx > 0;
    }
  }
}

// ---------- fx ----------
export function floatText(x: number, y: number, text: string, color = '#fff', size = 22) { W.fx.push({ kind: 'text', x, y, vx: 0, vy: -38, life: 1.4, max: 1.4, text, color, size }); }
export function sparks(x: number, y: number, n = 14, color = '#ffd54a') {
  for (let k = 0; k < n; k++) { const a = Math.random() * Math.PI * 2, s = 60 + Math.random() * 140; W.fx.push({ kind: 'spark', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 80, life: 0.8 + Math.random() * 0.4, max: 1.2, color, size: 3 + Math.random() * 4 }); }
}
export function ring(x: number, y: number, color = '#7ff3ff') { W.fx.push({ kind: 'ring', x, y, vx: 0, vy: 0, life: 0.6, max: 0.6, color }); }
export function smoke(x: number, y: number) { W.fx.push({ kind: 'smoke', x: x + (Math.random() - 0.5) * 10, y, vx: 6 + Math.random() * 8, vy: -26, life: 2, max: 2, size: 6 }); }
export function dustPuff(o: Obj) { const c = objCenter(o); for (let k = 0; k < 18; k++) { const a = Math.random() * Math.PI * 2; W.fx.push({ kind: 'smoke', x: c.x + Math.cos(a) * 60 * o.w, y: c.y + Math.sin(a) * 30 * o.h, vx: Math.cos(a) * 40, vy: Math.sin(a) * 20 - 10, life: 1, max: 1, size: 10 }); } }
export function launchDrone(cb?: () => void) {
  const hq = S.objects.find(o => o.t === 'hq')!; const c = objCenter(hq);
  W.drones.push({ x: c.x, y: c.y - 60, t: 0, mode: 'deliver', phase: 0, sx: c.x, sy: c.y - 60, tx: c.x + (Math.random() < 0.5 ? -1 : 1) * 1500, ty: c.y - 900, cargo: true, cb });
}
export function confettiBurst(n = 160) {
  const cs = ['#ff7a1a', '#ffd54a', '#22d3ee', '#a3e635', '#f472b6', '#ffffff', '#c084fc'];
  for (let k = 0; k < n; k++) W.confetti.push({ x: W.vw / 2 + (Math.random() - 0.5) * W.vw * 0.4, y: W.vh * 0.35, vx: (Math.random() - 0.5) * 700, vy: -300 - Math.random() * 500, r: 4 + Math.random() * 5, c: cs[k % cs.length], rot: Math.random() * 6, vr: (Math.random() - 0.5) * 12 });
}
export function focusOn(x: number, y: number, z?: number, d = 0.8) { vel.on = false; W.camTween = { fx: W.cam.x, fy: W.cam.y, fz: W.cam.z, tx: x, ty: y, tz: clampZ(z ?? W.cam.z), t: 0, d }; }

// ---------- drawing ----------
function diamond(ctx: CanvasRenderingContext2D, i: number, j: number, w = 1, h = 1) {
  const a = iso(i, j), b = iso(i + w, j), c = iso(i + w, j + h), d = iso(i, j + h);
  ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.closePath();
}
function shade(hex: string, f: number) {
  const n = parseInt(hex.slice(1), 16); let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  r = Math.max(0, Math.min(255, Math.round(r * f))); g = Math.max(0, Math.min(255, Math.round(g * f))); b = Math.max(0, Math.min(255, Math.round(b * f)));
  return `rgb(${r},${g},${b})`;
}
export function drawSprite(n: string, cx: number, by: number, width: number, opts: { alpha?: number; flip?: boolean; sy?: number; rot?: number } = {}) {
  const im = imgs[n]; if (!im || !im.complete || !im.naturalWidth) return { top: by - width };
  const h = width * im.naturalHeight / im.naturalWidth * (opts.sy ?? 1);
  const ctx = W.ctx; ctx.save(); if (opts.alpha != null) ctx.globalAlpha = opts.alpha;
  ctx.translate(cx, by); if (opts.rot) ctx.rotate(opts.rot); if (opts.flip) ctx.scale(-1, 1);
  ctx.drawImage(im, -width / 2, -h, width, h); ctx.restore();
  return { top: by - h };
}

/** visible world rect (with margin) for culling */
const view = { x0: 0, y0: 0, x1: 0, y1: 0 };
function updateView() { const a = s2w(0, 0), b = s2w(W.vw, W.vh); const m = 260; view.x0 = a.x - m; view.y0 = a.y - m; view.x1 = b.x + m; view.y1 = b.y + m * 2.2; }
const visible = (x: number, y: number) => x > view.x0 && x < view.x1 && y > view.y0 && y < view.y1;

function drawCliffs(ctx: CanvasRenderingContext2D) {
  const L = iso(MAP_MIN, MAP_MAX), B = iso(MAP_MAX, MAP_MAX), R = iso(MAP_MAX, MAP_MIN), D = 340;
  const side = (p: { x: number; y: number }, q: { x: number; y: number }, top: string, bot: string) => {
    const g = ctx.createLinearGradient(0, Math.min(p.y, q.y), 0, Math.max(p.y, q.y) + D); g.addColorStop(0, top); g.addColorStop(1, bot);
    ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.lineTo(q.x, q.y + D); ctx.lineTo(p.x, p.y + D); ctx.closePath(); ctx.fill();
  };
  side(L, B, '#9a3b22', '#4a1a12'); side(B, R, '#7d2c1a', '#3a120c');
  // sedimentary strata, slightly wavy
  for (let k = 1; k < 9; k++) {
    ctx.strokeStyle = k % 3 ? 'rgba(255,170,120,.13)' : 'rgba(40,8,4,.22)'; ctx.lineWidth = k % 3 ? 3 : 6;
    ctx.beginPath(); const y0 = k * 36; const N = 24;
    for (let n = 0; n <= N; n++) { const t = n / N; const x = L.x + (B.x - L.x) * t, y = L.y + (B.y - L.y) * t + y0 + Math.sin(t * 19 + k) * 6; n ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    for (let n = 1; n <= N; n++) { const t = n / N; const x = B.x + (R.x - B.x) * t, y = B.y + (R.y - B.y) * t + y0 + Math.sin(t * 17 + k * 2) * 6; ctx.lineTo(x, y); }
    ctx.stroke();
  }
  // jagged rock teeth along the bottom
  ctx.fillStyle = 'rgba(30,8,4,.35)';
  for (let n = 0; n < 60; n++) { const t = n / 60; const e = t < 0.5 ? { x: L.x + (B.x - L.x) * t * 2, y: L.y + (B.y - L.y) * t * 2 } : { x: B.x + (R.x - B.x) * (t - 0.5) * 2, y: B.y + (R.y - B.y) * (t - 0.5) * 2 };
    const h = 30 + lat(n, 3) * 70; ctx.beginPath(); ctx.moveTo(e.x - 40, e.y + D); ctx.lineTo(e.x, e.y + D - h); ctx.lineTo(e.x + 40, e.y + D); ctx.fill(); }
}
function drawGround(ctx: CanvasRenderingContext2D) {
  drawCliffs(ctx);
  for (let i = MAP_MIN; i < MAP_MAX; i++) for (let j = MAP_MIN; j < MAP_MAX; j++) {
    const c = iso(i + 0.5, j + 0.5); if (!visible(c.x, c.y)) continue;
    const r = regionOf(i, j), R0 = REGIONS[r], unl = regionUnlocked(r), own = isOwned(i, j), k = NI(i, j), nz = noise[k], tn = tone[k];
    const canyon = isCanyon(i, j);
    let col = (i + j) % 2 ? R0.color : R0.alt;
    let f = 0.86 + tn * 0.22 + nz * 0.06; if (canyon) f *= 0.66; if (!own) f *= 0.92; if (!unl) f *= 0.7;
    diamond(ctx, i, j); ctx.fillStyle = shade(col, f); ctx.fill();
    if (!own && !isRoad(i, j) && r !== 3 && tn > 0.62) { // dune ridges
      const a = iso(i + 0.1, j + 0.75), b = iso(i + 0.9, j + 0.25); ctx.strokeStyle = 'rgba(255,200,150,.18)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.quadraticCurveTo(c.x, c.y - 10, b.x, b.y); ctx.stroke();
    }
    if (canyon && !isCanyon(i + 1, j)) { // canyon rim wall on the east edge
      const p = iso(i + 1, j), q = iso(i + 1, j + 1); ctx.fillStyle = 'rgba(70,20,10,.45)'; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.lineTo(q.x - 22, q.y - 14); ctx.lineTo(p.x - 22, p.y - 14); ctx.fill();
    }
    if (isRoad(i, j)) {
      diamond(ctx, i, j); ctx.fillStyle = unl ? '#9aa3ad' : '#6b6670'; ctx.fill();
      diamond(ctx, i + 0.08, j + 0.08, 0.84, 0.84); ctx.fillStyle = unl ? '#b9c1ca' : '#7d7882'; ctx.fill();
      const vert = i === 9; const a = vert ? iso(i + 0.5, j + 0.3) : iso(i + 0.3, j + 0.5), b = vert ? iso(i + 0.5, j + 0.7) : iso(i + 0.7, j + 0.5);
      ctx.strokeStyle = unl ? '#ffd54a' : '#8a7f60'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    } else if (own) {
      diamond(ctx, i, j); ctx.strokeStyle = 'rgba(255,230,210,.16)'; ctx.lineWidth = 1.5; ctx.stroke();
    }
  }
  for (const c of craters) {
    const fi = Math.floor(c.i), fj = Math.floor(c.j);
    if (isOwned(fi, fj) || isRoad(fi, fj) || regionOf(fi, fj) === 3) continue;
    const p = iso(c.i, c.j); if (!visible(p.x, p.y)) continue;
    ctx.fillStyle = 'rgba(90,25,10,.22)'; ctx.beginPath(); ctx.ellipse(p.x, p.y, c.r * 1.6, c.r * 0.8, 0, 0, 7); ctx.fill();
    ctx.strokeStyle = 'rgba(255,170,130,.25)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(p.x, p.y + 2, c.r * 1.6, c.r * 0.8, 0, 0.2, 2.9); ctx.stroke();
  }
  // owned land outline glow
  ctx.save(); ctx.strokeStyle = 'rgba(255,240,200,.55)'; ctx.lineWidth = 2; ctx.setLineDash([10, 8]);
  for (const k of S.owned) { const [i, j] = k.split(',').map(Number);
    for (const [di, dj, e] of [[0, -1, 0], [1, 0, 1], [0, 1, 2], [-1, 0, 3]] as const) {
      if (isOwned(i + di, j + dj)) continue;
      const pts = [iso(i, j), iso(i + 1, j), iso(i + 1, j + 1), iso(i, j + 1)]; const a = pts[e], b = pts[(e + 1) % 4];
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    } }
  ctx.restore();
  for (const d of S.deeds) { diamond(ctx, d.x, d.y, 2, 2); ctx.strokeStyle = `rgba(34,211,238,${0.55 + 0.3 * Math.sin(W.t * 3)})`; ctx.lineWidth = 4; ctx.stroke(); ctx.fillStyle = 'rgba(34,211,238,.10)'; ctx.fill(); }
}
function drawSky(ctx: CanvasRenderingContext2D) {
  const im = imgs['sky'];
  if (im && im.complete && im.naturalWidth) {
    // cover-fit with gentle parallax on camera movement
    const sc = Math.max(W.vw / im.naturalWidth, W.vh / im.naturalHeight) * 1.25; const w = im.naturalWidth * sc, h = im.naturalHeight * sc;
    const c = iso(9, 9); const px = Math.max(-1, Math.min(1, (W.cam.x - c.x) / 2400)), py = Math.max(-1, Math.min(1, (W.cam.y - c.y) / 1400));
    ctx.drawImage(im, (W.vw - w) / 2 - px * (w - W.vw) / 2, (W.vh - h) / 2 - py * (h - W.vh) / 2, w, h);
  } else {
    const bg = ctx.createLinearGradient(0, 0, 0, W.vh); bg.addColorStop(0, '#2a1d4f'); bg.addColorStop(0.55, '#c75a3a'); bg.addColorStop(1, '#8a3522');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W.vw, W.vh);
  }
}
function drawDeco(d: Deco) {
  const p = iso(d.i + 0.5, d.j + 0.5); const sp = d.sp;
  if (sp.startsWith('t_crater') || sp === 't_dune') { drawSprite(sp, p.x, p.y + TH * 0.32 * d.w, TW * d.w, { flip: d.flip }); return; }
  W.ctx.fillStyle = 'rgba(50,12,4,.2)'; W.ctx.beginPath(); W.ctx.ellipse(p.x, p.y + 4, TW * d.w * 0.38, TW * d.w * 0.13, 0, 0, 7); W.ctx.fill();
  drawSprite(sp, p.x, p.y + 10, TW * d.w, { flip: d.flip });
}
function decoHidden(d: Deco) { return isOwned(d.i, d.j) || isRoad(d.i, d.j) || !!objAt(d.i, d.j) || (W.place != null && d.i >= W.place.i && d.i < W.place.i + W.place.w && d.j >= W.place.j && d.j < W.place.j + W.place.h); }

/** padlock signposts planted on locked land (drawn in the depth sort) */
const SIGNS: [number, number, number][] = [[1, 21, 4], [1, 22, -3], [2, 4, 21], [2, -3, 22], [3, -3, -3], [3, -5, 4], [3, 4, -5]];
function drawSign(r: number, i: number, j: number) {
  const ctx = W.ctx; const p = iso(i + 0.5, j + 0.5); const w = TW * 0.9;
  ctx.fillStyle = 'rgba(40,10,4,.25)'; ctx.beginPath(); ctx.ellipse(p.x, p.y + 4, w * 0.3, w * 0.1, 0, 0, 7); ctx.fill();
  const sway = Math.sin(W.t * 1.5 + i) * 0.015; const top = drawSprite('t_sign', p.x, p.y + 8, w, { rot: sway }).top;
  const by = top + w * 0.36; drawSprite('i_lock', p.x - 22, by + 14, 30, { rot: sway });
  ctx.font = '24px "Lilita One"'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineWidth = 5; ctx.strokeStyle = '#5b2a10';
  ctx.strokeText('Lv ' + REGIONS[r].level, p.x + 14, by); ctx.fillStyle = '#fff6e0'; ctx.fillText('Lv ' + REGIONS[r].level, p.x + 14, by);
}
function drawLockedLabels(ctx: CanvasRenderingContext2D) {
  for (let r = 0; r < 4; r++) {
    const [i, j] = REGIONS[r].center; const p = r === 0 ? iso(19, 19) : iso(i, j); const unl = regionUnlocked(r); if (unl && W.cam.z > 0.4) continue; if (!visible(p.x, p.y)) continue;
    ctx.save(); ctx.translate(p.x, p.y - 30); const lw = 230; ctx.fillStyle = unl ? 'rgba(14,30,60,.55)' : 'rgba(20,10,20,.7)';
    roundRect(ctx, -lw / 2, -26, lw, 52, 26); ctx.fill(); ctx.strokeStyle = unl ? '#22d3ee' : '#ffb347'; ctx.lineWidth = 3; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = '26px "Lilita One"'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(REGIONS[r].name, unl ? 0 : 16, unl ? 0 : -4);
    if (!unl) { const tw = ctx.measureText(REGIONS[r].name).width; drawSprite('i_lock', -tw / 2 - 4, 10, 30); }
    if (!unl) { ctx.font = '15px "Baloo 2"'; ctx.fillStyle = '#ffd39a'; ctx.fillText('Unlocks at level ' + REGIONS[r].level, 0, 15); }
    ctx.restore();
  }
}
export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

function cropStage(o: Obj) {
  if (!o.crop || !o.plantedAt) return -1;
  const p = (now() - o.plantedAt) / (o.growMs || 1);
  return p >= 1 ? 2 : p >= 0.45 ? 1 : 0;
}
export const cropProgress = (o: Obj) => Math.min(1, (now() - (o.plantedAt || 0)) / (o.growMs || 1));

/** squash & stretch after a tap: quick damped wobble (eased, ~0.45s) */
function squash(o: Obj) { const t0 = W.pokes.get(o.id); if (t0 == null) return { sx: 1, sy: 1 }; const t = (performance.now() - t0) / 1000;
  if (t > 0.5) { W.pokes.delete(o.id); return { sx: 1, sy: 1 }; } const k = Math.sin(t * 26) * Math.exp(-t * 9) * 0.16; return { sx: 1 + k, sy: 1 - k }; }
function drawObj(ctx: CanvasRenderingContext2D, o: Obj) {
  const b = BUILDINGS[o.t]; const c = objCenter(o); const bottom = iso(o.x + o.w, o.y + o.h).y;
  const dw = (o.w + o.h) / 2 * TW; const sel = W.sel === o;
  const age = o.builtAt ? (now() - o.builtAt) / 1000 : 9; const pop = age < 0.6 ? 0.6 + 0.4 * easeOutBack(age / 0.6) : 1;
  const q = squash(o);
  if (o.t === 'plot') {
    drawSprite('plot', c.x, bottom + 6, TW * 1.04 * (1 + (q.sx - 1) * 0.3), { sy: 1 + (q.sy - 1) * 0.3 });
    if (onDeed(o.x, o.y)) { diamond(ctx, o.x + 0.1, o.y + 0.1, 0.8, 0.8); ctx.strokeStyle = 'rgba(34,211,238,.5)'; ctx.lineWidth = 2; ctx.stroke(); }
    const st = cropStage(o);
    if (st >= 0) {
      const cd = CROPS[o.crop!]; const sp = st === 0 ? 'sprout' : st === 1 ? cd.grow : o.crop!;
      const ww = st === 0 ? 0.2 : st === 1 ? 0.3 : 0.36;
      const pts = [[0.3, 0.3], [0.72, 0.3], [0.3, 0.72], [0.72, 0.72]];
      for (const [a, bb] of pts) {
        const p = iso(o.x + a, o.y + bb); const sway = st === 2 ? Math.sin(W.t * 2.2 + a * 5 + bb * 3) * 0.05 : 0;
        const bounce = st === 2 ? 1 + Math.sin(W.t * 4 + a * 7) * 0.03 : 1;
        drawSprite(sp, p.x, p.y + 8, TW * ww * q.sx * (st === 0 ? 0.9 + 0.1 * cropProgress(o) / 0.45 : 1), { rot: sway, sy: bounce * q.sy / q.sx });
      }
      if (st === 2 && Math.random() < 0.04) sparks(c.x + (Math.random() - .5) * 60, c.y - 30, 1, '#fff6a0');
    }
  } else if (o.t === 'pen') {
    diamond(ctx, o.x + 0.06, o.y + 0.06, o.w - 0.12, o.h - 0.12); ctx.fillStyle = '#6cbf3a'; ctx.fill();
    diamond(ctx, o.x + 0.2, o.y + 0.2, o.w - 0.4, o.h - 0.4); ctx.fillStyle = '#7fd148'; ctx.fill();
    drawSprite('pen', c.x, bottom + 4, dw * 1.0 * pop * q.sx, { sy: q.sy / q.sx });
    const fed = o.milkAt && now() < o.milkAt;
    for (let k = 0; k < 3; k++) {
      const ph = W.t * (fed ? 0.5 : 0.25) + k * 2.1; const gi = o.x + 0.55 + 0.45 * (1 + Math.sin(ph)) * 0.9, gj = o.y + 0.6 + 0.4 * (1 + Math.cos(ph * 0.8 + k)) * 0.9;
      const p = iso(gi, gj); drawSprite('goat', p.x, p.y + 4, TW * 0.34, { flip: Math.cos(ph) > 0, sy: 1 + Math.sin(W.t * 6 + k) * 0.02 });
    }
  } else if (o.t !== 'rocks') {
    const scale = b.scale || 1; const width = o.w === 1 && o.h === 1 ? TW * 0.82 * scale : dw * 1.02 * scale;
    let glow = 0;
    if (o.t === 'mining' || o.t === 'datacenter') glow = 0.5 + 0.5 * Math.sin(W.t * 3 + o.id);
    if (glow) { ctx.save(); const g = ctx.createRadialGradient(c.x, c.y - 40, 10, c.x, c.y - 40, dw * 0.7); g.addColorStop(0, `rgba(34,211,238,${0.25 * glow})`); g.addColorStop(1, 'rgba(34,211,238,0)'); ctx.fillStyle = g; ctx.fillRect(c.x - dw, c.y - dw, dw * 2, dw * 2); ctx.restore(); }
    const working = o.queue && o.queue.some(q => q.endAt > now());
    drawSprite(b.sprite, c.x, bottom + 6, width * pop * q.sx, { sy: (working ? 1 + Math.sin(W.t * 8) * 0.012 : 1) * q.sy / q.sx });
    if (working && Math.random() < 0.08) smoke(c.x + 20, c.y - dw * 0.45);
  } else {
    drawSprite('rocks', c.x, bottom + 4, TW * 0.78);
  }
  if (sel) { diamond(ctx, o.x, o.y, o.w, o.h); ctx.strokeStyle = `rgba(255,255,255,${0.6 + 0.4 * Math.sin(W.t * 6)})`; ctx.lineWidth = 4; ctx.stroke(); }
}

function drawBubbles(ctx: CanvasRenderingContext2D) {
  W.bubbles = [];
  const t = now();
  for (const o of S.objects) {
    let icon = '', label = '', prog = -1; const c = objCenter(o); const topY = c.y - (o.w + o.h) / 2 * TH * 1.9;
    if (o.t === 'plot' && o.crop && o.plantedAt) {
      const p = cropProgress(o); if (p >= 1) icon = o.crop; else if (W.sel === o) prog = p;
      if (icon) { const p2 = iso(o.x + 0.5, o.y + 0.5); bubble(ctx, o, p2.x, p2.y - 78, icon, '', 26); continue; }
      if (prog >= 0) progressBar(ctx, c.x, c.y - 70, prog, ''); continue;
    }
    if (o.t === 'pen') {
      if (!o.milkAt) icon = 'corn';
      else if (t >= o.milkAt) icon = 'milk';
      else prog = 1 - (o.milkAt - t) / (o.milkAt - (o.fedAt || t));
    }
    if (o.queue && o.queue.length) {
      const done = o.queue.filter(q => q.endAt <= t).length;
      if (done) { icon = BUILDINGS[o.t].recipe!.out; label = done > 1 ? 'x' + done : ''; }
      else { const q = o.queue[0]; prog = 1 - (q.endAt - t) / q.dur; }
    }
    if (o.t === 'mining') {
      const amt = Math.min(20, (t - (o.lastCollect || t)) * miningRate() * TIME_SCALE);
      if (amt >= 1) { icon = 'token'; label = '+' + Math.floor(amt); } else prog = amt;
    }
    if (icon) bubble(ctx, o, c.x, topY, icon, label, 34);
    else if (prog >= 0) progressBar(ctx, c.x, topY + 20, prog, '');
  }
}
function bubble(ctx: CanvasRenderingContext2D, o: Obj, x: number, y: number, icon: string, label: string, r: number) {
  const by = y + Math.sin(W.t * 4 + o.id) * 5;
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 3;
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, by, r, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.moveTo(x - 9, by + r - 4); ctx.lineTo(x, by + r + 12); ctx.lineTo(x + 9, by + r - 4); ctx.fill(); ctx.restore();
  ctx.strokeStyle = '#ffb000'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, by, r, 0, 7); ctx.stroke();
  drawSprite(icon, x, by + r * 0.62, r * 1.35);
  if (label) { ctx.font = '20px "Lilita One"'; ctx.textAlign = 'center'; ctx.lineWidth = 5; ctx.strokeStyle = '#173a6b'; ctx.strokeText(label, x + r * 0.7, by - r * 0.6); ctx.fillStyle = '#fff'; ctx.fillText(label, x + r * 0.7, by - r * 0.6); }
  const s = w2s(x, by); W.bubbles.push({ o, x: s.x, y: s.y, r: (r + 10) * W.cam.z });
}
function progressBar(ctx: CanvasRenderingContext2D, x: number, y: number, p: number, _l: string) {
  const w = 76, h = 14; ctx.fillStyle = 'rgba(10,20,40,.75)'; roundRect(ctx, x - w / 2, y, w, h, 7); ctx.fill();
  ctx.fillStyle = '#34d399'; roundRect(ctx, x - w / 2 + 2, y + 2, Math.max(8, (w - 4) * p), h - 4, 5); ctx.fill();
}

function drawAgent(a: Agent) {
  const i = a.fi + (a.ti - a.fi) * a.t + 0.5, j = a.fj + (a.tj - a.fj) * a.t + 0.5; const p = iso(i, j);
  const ctx = W.ctx; ctx.fillStyle = 'rgba(60,15,5,.25)'; ctx.beginPath(); ctx.ellipse(p.x, p.y + 4, TW * a.w * 0.45, TW * a.w * 0.16, 0, 0, 7); ctx.fill();
  const bob = a.sp === 'rover' ? Math.abs(Math.sin(W.t * 10 + a.bob)) * 1.5 : Math.abs(Math.sin(W.t * 9 + a.bob)) * 5;
  drawSprite(a.sp, p.x, p.y + 6 - bob, TW * a.w, { flip: a.sp === 'rover' ? a.flip : a.flip, rot: a.sp === 'rover' ? 0 : Math.sin(W.t * 9 + a.bob) * 0.05 });
}

function drawDrones(ctx: CanvasRenderingContext2D, dt: number) {
  for (const d of W.drones) {
    d.t += dt;
    if (d.mode === 'ambient') { const c = iso(9, 9); d.x = c.x + Math.cos(d.t * 0.35) * 520; d.y = c.y - 260 + Math.sin(d.t * 0.7) * 160; }
    else {
      if (d.phase === 0) { d.y = d.sy - easeInOut(Math.min(1, d.t / 0.8)) * 120; if (d.t > 0.8) { d.phase = 1; d.t = 0; d.sy = d.y; } }
      else if (d.phase === 1) { const k = easeInOut(Math.min(1, d.t / 2.2)); d.x = d.sx + (d.tx - d.sx) * k; d.y = d.sy + (d.ty - d.sy) * k; if (d.t > 2.2) { d.phase = 2; d.cb?.(); } }
    }
    const shadow = iso(0, 0); void shadow;
    ctx.fillStyle = 'rgba(40,10,0,.18)'; ctx.beginPath(); ctx.ellipse(d.x, d.y + 200, 34, 12, 0, 0, 7); ctx.fill();
    drawSprite('hf_drone', d.x, d.y + Math.sin(W.t * 5) * 4, 110, { rot: Math.sin(d.t * 2) * 0.06 });
    if (d.cargo) { ctx.fillStyle = '#22d3ee'; roundRect(ctx, d.x - 16, d.y + 4, 32, 26, 6); ctx.fill(); ctx.fillStyle = '#fff'; ctx.font = '20px "Lilita One"'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('M', d.x, d.y + 18); }
  }
  W.drones = W.drones.filter(d => d.phase !== 2);
}

function drawPlacement(ctx: CanvasRenderingContext2D) {
  const P = W.place; if (!P) return;
  const ok = placementValid(P.t, P.i, P.j, P.w, P.h, !!P.deed);
  for (let i = 0; i < P.w; i++) for (let j = 0; j < P.h; j++) { diamond(ctx, P.i + i, P.j + j); ctx.fillStyle = ok ? 'rgba(52,211,153,.45)' : 'rgba(239,68,68,.45)'; ctx.fill(); }
  diamond(ctx, P.i, P.j, P.w, P.h); ctx.strokeStyle = ok ? '#a7f3d0' : '#fecaca'; ctx.lineWidth = 4; ctx.stroke();
  if (!P.deed) { const fake = { id: -1, t: P.t, x: P.i, y: P.j, w: P.w, h: P.h } as Obj; ctx.save(); ctx.globalAlpha = 0.8; drawObj(ctx, fake); ctx.restore(); }
  else { const c = iso(P.i + 1, P.j + 1); drawSprite('land', c.x, c.y + TH, TW * 1.6, { alpha: 0.75 }); }
}
export function placementValid(t: string, i: number, j: number, w: number, h: number, deed = false) {
  for (let a = 0; a < w; a++) for (let b = 0; b < h; b++) {
    const x = i + a, y = j + b; if (!inMap(x, y)) return false;
    if (isRoad(x, y) || objAt(x, y)) return false;
    if (deed) { if (!regionUnlocked(regionOf(x, y)) || onDeed(x, y)) return false; }
    else if (!isOwned(x, y)) return false;
  }
  void t; return true;
}

function drawShuttle(ctx: CanvasRenderingContext2D, dt: number) {
  const sh = W.shuttle; if (!sh) return; sh.t += dt;
  const land = 4.2; const k = Math.min(1, sh.t / land); const e = 1 - Math.pow(1 - k, 3);
  const y = sh.y - 900 * (1 - e), x = sh.x + 260 * (1 - e);
  const g = ctx.createRadialGradient(x, y + 30, 5, x, y + 30, 140 * (1.2 - e * 0.6));
  g.addColorStop(0, 'rgba(255,255,255,.95)'); g.addColorStop(0.3, 'rgba(120,230,255,.7)'); g.addColorStop(1, 'rgba(34,211,238,0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y + 30, 160, 0, 7); ctx.fill();
  if (k < 1) for (let n = 0; n < 2; n++) smoke(x + (Math.random() - .5) * 60, y + 40);
  drawSprite('shuttle', x, y + 40, 330 * (1.25 - 0.25 * e), { rot: -0.08 * (1 - e) });
  if (k >= 1 && !sh.done) { sh.done = true; emit('shuttleLanded'); for (let n = 0; n < 40; n++) smoke(x + (Math.random() - .5) * 300, y + 40); }
}

export function easeOutBack(x: number) { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); }
const easeInOut = (x: number) => x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;

let last = performance.now();
export function frame() {
  const tnow = performance.now(); const dt = Math.min(0.05, (tnow - last) / 1000); last = tnow; W.t += dt;
  const ctx = W.ctx;
  if (W.camTween) { const T = W.camTween; T.t += dt; const k = easeInOut(Math.min(1, T.t / T.d)); W.cam.x = T.fx + (T.tx - T.fx) * k; W.cam.y = T.fy + (T.ty - T.fy) * k; W.cam.z = T.fz + (T.tz - T.fz) * k; if (T.t >= T.d) W.camTween = null; }
  stepAgents(dt);
  ctx.setTransform(W.dpr, 0, 0, W.dpr, 0, 0);
  stepCamera(dt); updateView(); stepStorm(dt);
  drawSky(ctx);
  ctx.setTransform(W.dpr * W.cam.z, 0, 0, W.dpr * W.cam.z, W.dpr * (W.vw / 2 - W.cam.x * W.cam.z), W.dpr * (W.vh / 2 - W.cam.y * W.cam.z));
  drawGround(ctx);
  if (W.highlight && performance.now() < W.highlight.until) { diamond(ctx, W.highlight.i, W.highlight.j); ctx.fillStyle = `rgba(255,255,255,${0.25 + 0.2 * Math.sin(W.t * 8)})`; ctx.fill(); }
  // depth-sorted objects + agents
  const list: { d: number; f: () => void }[] = [];
  for (const o of S.objects) { const c = objCenter(o); if (!visible(c.x, c.y)) continue; list.push({ d: o.x + o.w - 1 + o.y + o.h - 1 + 0.5, f: () => drawObj(ctx, o) }); }
  for (const a of W.agents) { const i = a.fi + (a.ti - a.fi) * a.t, j = a.fj + (a.tj - a.fj) * a.t; const p = iso(i, j); if (!visible(p.x, p.y)) continue; list.push({ d: i + j + 0.6, f: () => drawAgent(a) }); }
  for (const d of decos) { const p = iso(d.i + 0.5, d.j + 0.5); if (!visible(p.x, p.y) || decoHidden(d)) continue; const flat = d.sp.startsWith('t_crater') || d.sp === 't_dune'; list.push({ d: flat ? -999 : d.i + d.j + 0.55, f: () => drawDeco(d) }); }
  for (const [r, i, j] of SIGNS) { if (regionUnlocked(r)) continue; const p = iso(i + 0.5, j + 0.5); if (!visible(p.x, p.y) || objAt(i, j)) continue; list.push({ d: i + j + 0.5, f: () => drawSign(r, i, j) }); }
  for (const v of devils) { v.a += dt * v.s; v.i += Math.cos(v.a) * dt * 0.6 * (1 + storm.k * 3); v.j += Math.sin(v.a * 0.7) * dt * 0.6 * (1 + storm.k * 3);
    if (!inMap(v.i, v.j)) { v.i = 9 + (rnd() - 0.5) * 30; v.j = 9 + (rnd() - 0.5) * 30; }
    const p = iso(v.i, v.j); if (!visible(p.x, p.y) || regionOf(Math.floor(v.i), Math.floor(v.j)) === 3) continue;
    list.push({ d: v.i + v.j, f: () => drawSprite('t_devil', p.x + Math.sin(W.t * 7 + v.a) * 4, p.y + 6, TW * 0.9, { alpha: 0.75, sy: 1 + Math.sin(W.t * 5) * 0.04 }) }); }
  list.sort((a, b) => a.d - b.d).forEach(e => e.f());
  drawPlacement(ctx);
  drawLockedLabels(ctx);
  drawBubbles(ctx);
  if (W.pointerHint) { const p = iso(W.pointerHint.i + 0.5, W.pointerHint.j + 0.5); const yy = p.y - 60 - Math.abs(Math.sin(W.t * 4)) * 22; const ph = (W.t * 1.6) % 1, press = ph > 0.55 && ph < 0.8 ? Math.sin((ph - 0.55) / 0.25 * Math.PI) : 0;
    if (press > 0.2) { ctx.strokeStyle = `rgba(255,255,255,${press * 0.8})`; ctx.lineWidth = 4; ctx.beginPath(); ctx.ellipse(p.x, p.y, 34 + press * 26, 17 + press * 13, 0, 0, 7); ctx.stroke(); }
    const lift = ph < 0.55 ? Math.sin(ph / 0.55 * Math.PI) * 22 : 0; void yy; drawSprite('i_hand', p.x + 30, p.y + 10 - lift, 80, { sy: 1 - press * 0.1, rot: -press * 0.08 }); }
  drawShuttle(ctx, dt);
  drawDrones(ctx, dt);
  // fx
  for (const f of W.fx) {
    f.life -= dt; f.x += f.vx * dt; f.y += f.vy * dt; const a = Math.max(0, f.life / f.max);
    if (f.kind === 'spark') { f.vy += 260 * dt; ctx.fillStyle = f.color!; ctx.globalAlpha = a; ctx.beginPath(); ctx.arc(f.x, f.y, f.size!, 0, 7); ctx.fill(); }
    else if (f.kind === 'smoke') { ctx.globalAlpha = a * 0.5; ctx.fillStyle = '#f3e3da'; ctx.beginPath(); ctx.arc(f.x, f.y, f.size! * (2 - a), 0, 7); ctx.fill(); }
    else if (f.kind === 'ring') { ctx.globalAlpha = a; ctx.strokeStyle = f.color!; ctx.lineWidth = 5; ctx.beginPath(); ctx.ellipse(f.x, f.y, 120 * (1 - a) + 20, 60 * (1 - a) + 10, 0, 0, 7); ctx.stroke(); }
    else { ctx.globalAlpha = Math.min(1, a * 2); ctx.font = `${f.size}px "Lilita One"`; ctx.textAlign = 'center'; ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(30,20,60,.85)'; ctx.strokeText(f.text!, f.x, f.y); ctx.fillStyle = f.color!; ctx.fillText(f.text!, f.x, f.y); }
    ctx.globalAlpha = 1;
  }
  W.fx = W.fx.filter(f => f.life > 0);
  // screen-space dust + confetti
  ctx.setTransform(W.dpr, 0, 0, W.dpr, 0, 0);
  const sm = 1 + storm.k * 5;
  for (const d of W.dust) { d.x += d.vx * dt * sm; d.y += d.vy * dt * sm + Math.sin(W.t + d.r) * 0.2; if (d.x > W.vw + 10) Object.assign(d, newDust()); ctx.fillStyle = `rgba(255,190,150,${Math.min(0.9, d.a * (1 + storm.k))})`; ctx.beginPath(); ctx.arc(d.x, d.y, d.r * (1 + storm.k), 0, 7); ctx.fill(); }
  if (storm.k > 0.01) { const g = ctx.createLinearGradient(0, 0, W.vw, W.vh); g.addColorStop(0, `rgba(230,130,70,${0.32 * storm.k})`); g.addColorStop(1, `rgba(170,70,40,${0.22 * storm.k})`); ctx.fillStyle = g; ctx.fillRect(0, 0, W.vw, W.vh); }
  for (const c of W.confetti) { c.vy += 600 * dt; c.vx *= 0.99; c.x += c.vx * dt; c.y += c.vy * dt; c.rot += c.vr * dt; ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.rot); ctx.fillStyle = c.c; ctx.fillRect(-c.r, -c.r / 2, c.r * 2, c.r); ctx.restore(); }
  W.confetti = W.confetti.filter(c => c.y < W.vh + 30);
  updateEdge();
  requestAnimationFrame(frame);
}

// ---------- off-screen objective indicator ----------
let edgeEl: HTMLButtonElement | null = null; let edgeTarget: { x: number; y: number } | null = null; let edgeIcon = '';
function setupEdge() {
  edgeEl = document.createElement('button'); edgeEl.id = 'edge'; edgeEl.innerHTML = '<i class="e-arr"></i><img class="e-ic" alt="" draggable="false">'; document.body.appendChild(edgeEl);
  edgeEl.addEventListener('click', () => { if (edgeTarget) { focusOn(edgeTarget.x, edgeTarget.y - 30, Math.max(W.cam.z, 0.45), 0.9); emit('sfx', 'tap'); } });
}
function updateEdge() {
  if (!edgeEl) return; const playing = document.body.classList.contains('playing') && !document.body.classList.contains('cinematic') && !document.querySelector('#sheet.show');
  let t: { i: number; j: number } | null = W.toolTarget || W.pointerHint, icon = W.toolTarget ? 'i_sickle' : 'i_target';
  if (!t) { const hq = S.objects.find(o => o.t === 'hq'); if (hq) { t = { i: hq.x + 0.5, j: hq.y + 0.5 }; icon = 'i_home'; } }
  if (!t || !playing) { edgeEl.classList.remove('show'); return; }
  const w = iso(t.i + 0.5, t.j + 0.5); const sp = w2s(w.x, w.y); const top = 150, bot = document.querySelector('#tutorial.show') ? 250 : 190, side = 44;
  const inside = sp.x > 10 && sp.x < W.vw - 10 && sp.y > 60 && sp.y < W.vh - 60;
  if (inside) { edgeEl.classList.remove('show'); return; }
  const cx = W.vw / 2, cy = (top + W.vh - bot) / 2; const dx = sp.x - cx, dy = sp.y - cy; const hw = W.vw / 2 - side - 10, hh = (W.vh - top - bot) / 2;
  const k = Math.min(Math.abs(hw / (dx || 1e-6)), Math.abs(hh / (dy || 1e-6))); const x = cx + dx * k, y = cy + dy * k;
  edgeTarget = w; edgeEl.style.transform = `translate(${x - 30}px, ${y - 30}px)`; (edgeEl.querySelector('.e-arr') as HTMLElement).style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
  if (icon !== edgeIcon) { (edgeEl.querySelector('.e-ic') as HTMLImageElement).src = A(icon); edgeIcon = icon; }
  edgeEl.classList.add('show');
}

// ---------- camera / storms ----------
const vel = { x: 0, y: 0, on: false };
function stepCamera(dt: number) {
  if (W.dragging || W.camTween) return;
  const h = hardClamp(W.cam.x, W.cam.y); const out = Math.hypot(W.cam.x - h.x, W.cam.y - h.y);
  if (vel.on) { // inertial glide, exponential deceleration; much stronger drag once past the soft bounds
    W.cam.x += vel.x * dt; W.cam.y += vel.y * dt; const k = Math.pow(out > 1 ? 0.0005 : 0.05, dt); vel.x *= k; vel.y *= k; if (Math.hypot(vel.x, vel.y) < 6) vel.on = false; }
  if (out > 0.5) { const k = 1 - Math.exp(-dt * 9); W.cam.x += (h.x - W.cam.x) * k; W.cam.y += (h.y - W.cam.y) * k; } // spring back
}
function stepStorm(dt: number) {
  if (storm.t < 0) { storm.next -= dt; if (storm.next <= 0) { storm.t = 0; emit('dustStorm', true); } }
  else { storm.t += dt; if (storm.t > storm.dur) { storm.t = -1; storm.next = 90 + rnd() * 90; emit('dustStorm', false); } }
  const target = storm.t < 0 ? 0 : Math.min(1, storm.t / 2.5, (storm.dur - storm.t) / 2.5);
  storm.k += (target - storm.k) * Math.min(1, dt * 3);
  const want = 40 + Math.round(storm.k * 150); while (W.dust.length < want) W.dust.push(newDust(true)); if (W.dust.length > want) W.dust.length = want;
}
export function startDustStorm() { storm.t = 0; storm.next = 0; }
export const stormLevel = () => storm.k;
function zoomAt(sx: number, sy: number, z: number) { const before = s2w(sx, sy); W.cam.z = clampZ(z); const after = s2w(sx, sy); W.cam.x += before.x - after.x; W.cam.y += before.y - after.y; softClamp(); }

// ---------- input ----------
function setupInput() {
  const cv = W.canvas; const pts = new Map<number, { x: number; y: number }>();
  let start = { x: 0, y: 0 }, moved = false, pinch0 = 0, z0 = 1, camStart = { x: 0, y: 0 }, lastMv = { x: 0, y: 0, t: 0 };
  cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); vel.on = false;
    if (pts.size === 1) { start = { x: e.clientX, y: e.clientY }; moved = false; W.camTween = null; camStart = { ...W.cam }; lastMv = { x: e.clientX, y: e.clientY, t: performance.now() }; vel.x = vel.y = 0; }
    if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); z0 = W.cam.z; moved = true; } });
  cv.addEventListener('pointermove', e => { if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) { const [a, b] = [...pts.values()]; W.camTween = null; W.dragging = true; zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, z0 * Math.hypot(a.x - b.x, a.y - b.y) / pinch0); return; }
    const dx = e.clientX - start.x, dy = e.clientY - start.y; if (Math.hypot(dx, dy) > 8) moved = true;
    if (moved) { W.camTween = null; W.dragging = true; rawCam.x = camStart.x - dx / W.cam.z; rawCam.y = camStart.y - dy / W.cam.z; W.cam.x = rawCam.x; W.cam.y = rawCam.y; softClamp();
      const t = performance.now(), dtm = Math.max(1, t - lastMv.t); const ivx = -(e.clientX - lastMv.x) / W.cam.z / dtm * 1000, ivy = -(e.clientY - lastMv.y) / W.cam.z / dtm * 1000;
      vel.x = vel.x * 0.6 + ivx * 0.4; vel.y = vel.y * 0.6 + ivy * 0.4; lastMv = { x: e.clientX, y: e.clientY, t }; } });
  const up = (e: PointerEvent) => { const was = pts.has(e.pointerId); pts.delete(e.pointerId); if (!was) return; if (pts.size === 0) W.dragging = false;
    if (pts.size === 0 && !moved) tap(e.clientX, e.clientY);
    if (pts.size === 0 && moved && performance.now() - lastMv.t < 90) { const sp = Math.hypot(vel.x, vel.y), cap = 4000; if (sp > cap) { vel.x *= cap / sp; vel.y *= cap / sp; } vel.on = sp > 60; }
    if (pts.size === 1) { const p = [...pts.values()][0]; start = p; camStart = { ...W.cam }; lastMv = { x: p.x, y: p.y, t: performance.now() }; vel.x = vel.y = 0; } };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', e => { e.preventDefault(); W.camTween = null; zoomAt(e.clientX, e.clientY, W.cam.z * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.0035)); }, { passive: false });
}
/** Camera bounds: the (diamond-shaped) world, clamped in rotated tile space. */
function hardClamp(x: number, y: number) {
  const a = x / (TW / 2), b = y / (TH / 2); let ti = (a + b) / 2, tj = (b - a) / 2; const lo = MAP_MIN + 2, hi = MAP_MAX - 2;
  ti = Math.max(lo, Math.min(hi, ti)); tj = Math.max(lo, Math.min(hi, tj)); return iso(ti, tj);
}
const rawCam = { x: 0, y: 0 };
/** Rubber-band: past the bounds the camera follows the finger with growing resistance (max ~R px of overshoot), then springs back. */
function softClamp() {
  const h = hardClamp(W.cam.x, W.cam.y); const dx = W.cam.x - h.x, dy = W.cam.y - h.y, d = Math.hypot(dx, dy); if (d < 0.01) return;
  const R = 260 / W.cam.z; const e = R * (1 - 1 / (d / R * 0.55 + 1)); W.cam.x = h.x + dx / d * e; W.cam.y = h.y + dy / d * e;
}
export function camOutOfBounds() { const h = hardClamp(W.cam.x, W.cam.y); return Math.hypot(W.cam.x - h.x, W.cam.y - h.y); }
function tap(x: number, y: number) {
  for (const b of W.bubbles) if (Math.hypot(b.x - x, b.y - y) < b.r) { emit('tapObj', b.o, true); return; }
  const t = s2tile(x, y);
  if (W.place) { emit('placeMove', t.i, t.j); return; }
  // sprite hit-test for tall buildings (front-most first)
  const sorted = [...S.objects].sort((a, b) => (b.x + b.w + b.y + b.h) - (a.x + a.w + a.y + a.h));
  const w = s2w(x, y);
  for (const o of sorted) {
    if (o.t === 'rocks') continue;
    const c = objCenter(o); const dw = (o.w + o.h) / 2 * TW; const bottom = iso(o.x + o.w, o.y + o.h).y; const h = o.t === 'plot' ? TH : dw * 0.95;
    if (w.x > c.x - dw * 0.42 && w.x < c.x + dw * 0.42 && w.y < bottom - TH * 0.15 && w.y > bottom - h) { emit('tapObj', o, false); return; }
  }
  const o = objAt(t.i, t.j); if (o && o.t !== 'rocks') { emit('tapObj', o, false); return; }
  emit('tapTile', t.i, t.j);
}
