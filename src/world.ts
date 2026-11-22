// Isometric canvas world renderer + input. Pure Canvas2D, no engine.
import { A, BUILDINGS, CROPS, ItemKey, MAP_MIN, MAP_MAX, inMap, REGIONS, regionOf, ZONES, zoneOf } from './data';
import { isRevealed, S, Obj, isOwned, isRoad, regionUnlocked, onDeed, now, emit, population, count, miningRate, TIME_SCALE } from './state';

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

interface Agent { sp: string; kind: 'walk' | 'robot' | 'rover'; x: number; y: number; vx: number; vy: number; path: [number, number][]; idle: number; phase: number; face: number; turn: number; w: number; speed: number; lift: number }
interface Fx { kind: 'text' | 'spark' | 'smoke' | 'ring' | 'dust'; x: number; y: number; vx: number; vy: number; life: number; max: number; text?: string; color?: string; size?: number }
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
const lattice: number[] = []; for (let k = 0; k < 400; k++) lattice.push(rnd());
const lat = (x: number, y: number) => lattice[(((x * 31 + y * 17) % 400) + 400) % 400];
/** smooth value noise for dunes / large-scale tone variation */
function vnoise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = lat(xi, yi), b = lat(xi + 1, yi), c = lat(xi, yi + 1), d = lat(xi + 1, yi + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
/** Endless ground: the 36x36 playable map is surrounded by a wide ring of non-interactive filler terrain (same generator, fogged with distance). */
export const FILL = 28; const G0 = MAP_MIN - FILL, G1 = MAP_MAX + FILL;
const hash2 = (i: number, j: number) => { let h = Math.imul(i * 374761393 + j * 668265263, 1274126177) ^ 0x9e3779b9; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const toneAt = (i: number, j: number) => vnoise(i / 5.5, j / 5.5) * 0.6 + vnoise(i / 2.2 + 40, j / 2.2) * 0.4;
/** Valles Canyon: a winding canyon floor through the west region (continues into the filler) */
export function isCanyon(i: number, j: number) { if (regionOf(i, j) !== 2) return false; const c = -6 + Math.sin(j * 0.32) * 1.6 - Math.max(0, j - 27) * 0.4; return Math.abs(i - c) < 1.3 && j > 8; }
const PAL = [[212, 100, 59], [168, 64, 45], [223, 129, 72], [226, 219, 223]];
const HAZE = [196, 128, 98];
/** blended base colour: averages the region palette over a 5x5 neighbourhood so regions fade into each other (no hard seams) */
const colCache = new Map<number, number[]>();
function baseCol(i: number, j: number) {
  const key = (i + 500) * 2000 + (j + 500); let c = colCache.get(key); if (c) return c;
  let r = 0, g = 0, b = 0, n = 0;
  for (let a = -3; a <= 3; a++) for (let d = -3; d <= 3; d++) { const wgt = 4 - Math.max(Math.abs(a), Math.abs(d)); const p = PAL[regionOf(i + a, j + d)]; r += p[0] * wgt; g += p[1] * wgt; b += p[2] * wgt; n += wgt; }
  c = [r / n, g / n, b / n]; colCache.set(key, c); return c;
}
const lockCache = new Map<number, number>(); let lockLvl = -1;
function lockAt(i: number, j: number) {
  if (lockLvl !== S.level) { lockCache.clear(); lockLvl = S.level; }
  const key = (i + 500) * 2000 + (j + 500); let v = lockCache.get(key); if (v != null) return v; v = 0;
  for (let a = -2; a <= 2; a++) for (let d = -2; d <= 2; d++) if (!regionUnlocked(regionOf(i + a, j + d))) v += 1 / 25;
  lockCache.set(key, v); return v;
}
/** 0 inside the playable map, rising to ~1 deep in the filler */
const outDist = (i: number, j: number) => Math.max(MAP_MIN - i, i - MAP_MAX + 1, MAP_MIN - j, j - MAP_MAX + 1, 0);
const fogAt = (i: number, j: number) => Math.min(0.5, outDist(i, j) / 22);
const roadAt = (i: number, j: number) => inMap(i, j) ? isRoad(i, j) : (i === 9 || j === 9);
// big ground craters (drawn flat, in scale: several tiles across)
const craters: { i: number; j: number; r: number }[] = [];
for (let k = 0; k < 90; k++) { const i = G0 + rnd() * (G1 - G0), j = G0 + rnd() * (G1 - G0), r = 70 + rnd() * 190; if (i > 0 && i < 18 && j > 0 && j < 18 && r > 120) continue; craters.push({ i, j, r }); }
interface Deco { i: number; j: number; sp: string; w: number; flip: boolean; big: boolean; px: number; py: number }
// [sprite, width in tiles, weight] — big landforms are several tiles wide; small props stay rare
const DECO_SETS: [string, number, number][][] = [
  [['t_boulders', 1.2, 4], ['t_crater', 3.2, 2], ['t_dune', 2.6, 3], ['t_cliff', 2.2, 1.5], ['t_mesa', 3.6, 1.2], ['t_crystal', 1.0, 0.8], ['t_probe', 1.5, 0.25]],
  [['t_lava', 2.0, 3], ['t_mesa', 4.0, 2.5], ['t_cliff', 2.6, 2.5], ['t_crater', 3.6, 2], ['t_spire', 1.8, 1.2], ['t_boulders', 1.3, 2]],
  [['t_layers', 3.0, 3], ['t_spire', 2.0, 2.5], ['t_mesa', 3.8, 2.5], ['t_dune', 2.6, 1.5], ['t_purple', 1.1, 0.8], ['t_shrub', 1.0, 0.8]],
  [['t_ice', 2.2, 3], ['t_icespike', 1.8, 2.5], ['t_snow', 2.0, 3], ['t_crystal', 1.1, 1], ['t_crater_s', 2.0, 1]],
];
export const DECO_SPRITES = [...new Set(DECO_SETS.flat().map(d => d[0]))].concat(['t_devil']);
const decos: Deco[] = []; const taken = new Set<number>();
for (let i = G0; i < G1; i++) for (let j = G0; j < G1; j++) {
  const r = regionOf(i, j); const core = i >= -2 && i <= 20 && j >= -2 && j <= 20; const near = i >= 3 && i <= 15 && j >= 3 && j <= 15;
  const roll = hash2(i, j); const dens = near ? 0.012 : core ? 0.028 : 0.05;
  if (roll > dens || i === 9 || j === 9 || isCanyon(i, j)) continue;
  const set = DECO_SETS[r]; const tot = set.reduce((a, d) => a + d[2], 0); let x = hash2(j + 77, i - 31) * tot; let pick = set[0];
  for (const d of set) { x -= d[2]; if (x <= 0) { pick = d; break; } }
  let w = pick[1] * (0.85 + hash2(i * 3, j * 5) * 0.3); const big = w > 1.9;
  if (big && (near || (core && inMap(i, j)))) { if (near) continue; w = Math.min(w, 2.2); }
  // keep big landforms apart so they read as features, not clutter
  const R = Math.ceil(big ? w * 0.9 : 1); let clash = false;
  for (let a = -R; a <= R && !clash; a++) for (let b = -R; b <= R; b++) if (taken.has((i + a + 500) * 2000 + (j + b + 500))) { clash = true; break; }
  if (clash) continue; taken.add((i + 500) * 2000 + (j + 500));
  decos.push({ i, j, sp: pick[0], w, flip: hash2(i + 9, j + 13) < 0.5, big, px: (i - j) * TW / 2, py: (i + j + 1) * TH / 2 });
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
/** tile -> object lookup through an occupancy grid, rebuilt at most once per frame (or when objects are added/removed) */
const occ = new Map<number, Obj>(); let occSrc: Obj[] | null = null, occLen = -1, occFrame = -1, frameNo = 0;
export function objAt(i: number, j: number): Obj | undefined {
  if (occSrc !== S.objects || occLen !== S.objects.length || occFrame !== frameNo) { occ.clear(); occSrc = S.objects; occLen = S.objects.length; occFrame = frameNo;
    for (const o of S.objects) for (let a = 0; a < o.w; a++) for (let b = 0; b < o.h; b++) occ.set((o.x + a + 100) * 1000 + o.y + b + 100, o); }
  return occ.get((Math.floor(i) + 100) * 1000 + Math.floor(j) + 100);
}

export function initWorld(canvas: HTMLCanvasElement) {
  W.canvas = canvas; W.ctx = canvas.getContext('2d')!;
  resize(); addEventListener('resize', resize);
  const c = iso(9, 9); W.cam.x = c.x; W.cam.y = c.y;
  W.cam.z = clampZ(Math.min(W.vw / 820, W.vh / 1000) * 1.05);
  for (let k = 0; k < 40; k++) W.dust.push(newDust(true));
  syncAgents(); W.drones.push({ x: 0, y: 0, t: 0, mode: 'ambient', phase: 0, sx: 0, sy: 0, tx: 0, ty: 0 });
  setupInput(); setupEdge();
}
/** Zoom limits per viewport: never so far out that the world looks like a board-game tile (about 10 tiles across on a phone, 20 on a wide desktop). */
export const zMin = () => W.vw / (TW * Math.max(10, Math.min(20, W.vw / 95)));
const zMax = () => Math.max(1.7, zMin() * 2.6);
const clampZ = (z: number) => Math.max(zMin(), Math.min(zMax(), z));
// ---------- adaptive resolution ----------
// devicePixelRatio is capped at 2; on a device that cannot hold the frame rate the canvas resolution steps down
// (and back up when there is headroom). A step that failed twice is not retried, so it never oscillates.
const QUALITY = [1, 0.82, 0.68, 0.56];
export const quality = { level: 0, ft: 16.7, slow: 0, fast: 0, fails: [0, 0, 0, 0], lastUp: -1e9, warm: 0, changes: 0 };
const baseDpr = () => Math.min(devicePixelRatio || 1, 2);
const effDpr = (lv: number) => Math.max(baseDpr() >= 1.5 ? 1 : 0.75, baseDpr() * QUALITY[lv]);
function adaptQuality(ms: number) {
  if (document.hidden || ms > 250 || !document.body.classList.contains('playing')) { quality.slow = quality.fast = 0; return; }
  if ((quality.warm += ms) < 2500) return; // skip boot / splash fade
  const q = quality; q.ft = q.ft * 0.93 + ms * 0.07;
  if (q.ft > 25) { q.slow += ms; q.fast = 0; } else if (q.ft < 18.5) { q.fast += ms; q.slow = 0; } else { q.slow = 0; q.fast = 0; }
  const now_ = performance.now();
  if (q.slow > 1500 && q.level < QUALITY.length - 1 && effDpr(q.level + 1) < effDpr(q.level) - 0.01) {
    if (now_ - q.lastUp < 12000) q.fails[q.level]++; // the level we just stepped up to could not hold
    q.level++; q.slow = 0; q.ft = 18; q.changes++; resize();
  } else if (q.fast > 9000 && q.level > 0 && q.fails[q.level - 1] < 2) { q.level--; q.fast = 0; q.lastUp = now_; q.changes++; resize(); }
}
function resize() {
  W.dpr = effDpr(quality.level); W.vw = innerWidth; W.vh = innerHeight;
  W.canvas.width = Math.round(W.vw * W.dpr); W.canvas.height = Math.round(W.vh * W.dpr);
  W.canvas.style.width = W.vw + 'px'; W.canvas.style.height = W.vh + 'px';
  if (W.cam.z) W.cam.z = clampZ(W.cam.z);
}
function newDust(any = false) {
  return { x: any ? Math.random() * innerWidth : -10, y: Math.random() * innerHeight, vx: 8 + Math.random() * 22, vy: -3 + Math.random() * 6, r: 0.8 + Math.random() * 2.2, a: 0.15 + Math.random() * 0.35 };
}

// ---------- agents: suited colonists with walk cycles, pathing and low-gravity steps ----------
const WALKERS = ['w_cmd', 'w_sci', 'w_eng'];
export const WALK_FRAMES = WALKERS.flatMap(n => [0, 1, 2, 3].map(k => `${n}_${k}`));
export function syncAgents() {
  const want = ['w_cmd', 'w_sci', 'w_eng', 'rover'];
  const extra = Math.min(6, Math.floor(population() / 4));
  for (let k = 0; k < extra; k++) want.push(['w_cmd', 'w_sci', 'w_eng', 'hf_robot'][k % 4]);
  if (S.inv.some(i => i.assigned && i.cat.startsWith('r_'))) want.push('hf_robot', 'hf_robot');
  if (count('defense')) want.push('rover');
  while (W.agents.length < want.length) {
    const sp = want[W.agents.length]; const kind = sp === 'rover' ? 'rover' : sp === 'hf_robot' ? 'robot' : 'walk';
    const k = 4 + Math.floor(Math.random() * 10); const onCol = Math.random() < 0.5; const i = onCol ? 9 : k, j = onCol ? k : 9;
    W.agents.push({ sp, kind, x: i + 0.5, y: j + 0.5, vx: 0, vy: 0, path: [], idle: Math.random() * 2, phase: Math.random(), face: 1, turn: 1, lift: 0,
      w: kind === 'rover' ? 0.5 : kind === 'robot' ? 0.2 : 0.22, speed: kind === 'rover' ? 1.1 : kind === 'robot' ? 0.75 : 0.8 + Math.random() * 0.25 });
  }
}
const walkable = (a: Agent, i: number, j: number) => inMap(i, j) && isRevealed(i, j) && (a.kind === 'rover' ? isRoad(i, j) : regionUnlocked(regionOf(i, j)) && !objAt(i, j));
/** BFS over walkable tiles (8-way, no corner cutting past buildings) to a random destination near the colony */
function planPath(a: Agent) {
  const si = Math.floor(a.x), sj = Math.floor(a.y); let ti = 0, tj = 0, ok = false;
  for (let tries = 0; tries < 20 && !ok; tries++) {
    if (a.kind === 'rover') { const k = 2 + Math.floor(Math.random() * 15); if (Math.random() < 0.5) { ti = 9; tj = k; } else { ti = k; tj = 9; } }
    else { ti = si + Math.round((Math.random() - 0.5) * 12); tj = sj + Math.round((Math.random() - 0.5) * 12); const c = 9; ti = Math.round(ti * 0.7 + c * 0.3); tj = Math.round(tj * 0.7 + c * 0.3); }
    ok = walkable(a, ti, tj) && (ti !== si || tj !== sj);
  }
  if (!ok) return;
  const key = (i: number, j: number) => (i + 100) * 300 + (j + 100); const prev = new Map<number, number>(); const q: [number, number][] = [[si, sj]]; prev.set(key(si, sj), -1);
  const D = a.kind === 'rover' ? [[1, 0], [-1, 0], [0, 1], [0, -1]] : [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  let found = false;
  for (let h = 0; h < q.length && q.length < 900; h++) { const [i, j] = q[h]; if (i === ti && j === tj) { found = true; break; }
    for (const [di, dj] of D) { const ni = i + di, nj = j + dj; if (prev.has(key(ni, nj)) || !walkable(a, ni, nj)) continue; if (di && dj && (!walkable(a, i + di, j) || !walkable(a, i, j + dj))) continue; prev.set(key(ni, nj), key(i, j)); q.push([ni, nj]); } }
  if (!found) return;
  const path: [number, number][] = []; let k = key(ti, tj); while (k !== -1 && k !== key(si, sj)) { const i = Math.floor(k / 300) - 100, j = k % 300 - 100; path.unshift([i + 0.5, j + 0.5]); k = prev.get(k)!; }
  a.path = path;
}
function stepAgents(dt: number) {
  for (const a of W.agents) {
    if (!a.path.length) { a.idle -= dt; if (a.idle <= 0) { planPath(a); a.idle = 1 + Math.random() * 3; } }
    let dx = 0, dy = 0, want = 0;
    if (a.path.length) {
      const [tx, ty] = a.path[0]; dx = tx - a.x; dy = ty - a.y; const d = Math.hypot(dx, dy);
      if (d < 0.22 && a.path.length > 1) { a.path.shift(); } else if (d < 0.06) { a.path.shift(); }
      else { const last = a.path.length === 1; want = a.speed * (last ? Math.min(1, d / 0.7) : 1); dx /= d; dy /= d; }
      if (a.path.length && objAt(Math.floor(a.path[0][0]), Math.floor(a.path[0][1]))) a.path = []; // a building appeared: re-plan
    }
    // smooth acceleration / deceleration and turning
    const k = 1 - Math.exp(-dt * (want ? 3.2 : 5)); a.vx += (dx * want - a.vx) * k; a.vy += (dy * want - a.vy) * k;
    a.x += a.vx * dt; a.y += a.vy * dt;
    const sp = Math.hypot(a.vx, a.vy); const sx = a.vx - a.vy; if (Math.abs(sx) > 0.05) a.face = sx > 0 ? 1 : -1;
    a.turn += (a.face - a.turn) * (1 - Math.exp(-dt * 9));
    if (a.kind === 'walk' || a.kind === 'robot') {
      // stride: ~1.6 steps per tile; low Mars gravity = slow, floaty hops
      const before = a.phase; a.phase += sp * dt * (a.kind === 'robot' ? 1.2 : 0.8);
      const stepF = (a.phase * 2) % 1; a.lift = sp > 0.08 ? Math.sin(stepF * Math.PI) * (a.kind === 'robot' ? 4 : 9) * Math.min(1, sp / a.speed) : a.lift * Math.exp(-dt * 8);
      if (sp > 0.15 && Math.floor(before * 2) !== Math.floor(a.phase * 2)) footDust(a);
    } else if (sp > 0.3 && Math.random() < dt * 6) footDust(a);
  }
}
function footDust(a: Agent) {
  const p = iso(a.x, a.y); const n = a.kind === 'rover' ? 2 : 3;
  for (let k = 0; k < n; k++) W.fx.push({ kind: 'dust', x: p.x + (Math.random() - 0.5) * 14 - a.turn * 6, y: p.y + 2, vx: -a.turn * (8 + Math.random() * 14), vy: -6 - Math.random() * 8, life: 0.7, max: 0.7, size: 3 + Math.random() * 3 });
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


/** Per-sprite fit onto the iso tile diamond: `s` is draw-width as a fraction of
 *  diamond width ((w+h)/2*TW); `ox`/`oy` are world-pixel offsets from the
 *  footprint centre and the south tip. Tuned so each building's ground pad or
 *  fence sits on the diamond without overlapping roads or neighbouring plots. */
export const SPRITE_FIT: Record<string, { s: number; ox?: number; oy?: number }> = {
  plot: { s: 1.02, oy: 4 },
  pen: { s: 0.66, ox: 0, oy: 0 },
  hq: { s: 0.74, oy: -4 },
  bakery: { s: 0.69, oy: -4 },
  dairy: { s: 0.77, oy: -2 },
  habitat: { s: 0.69, ox: 2.3, oy: -4 },
  mining: { s: 0.71, oy: -4 },
  juicer: { s: 0.69, ox: 0.8, oy: -4 },
  warehouse: { s: 0.73, ox: -3.9, oy: 0 },
  hf_dome: { s: 0.85, oy: 0 },
  hf_datacenter: { s: 0.85, oy: 0 },
  hf_rocket: { s: 0.88, oy: 0 },
  hf_tank: { s: 0.80, oy: 0 },
  greenhouse: { s: 0.85, oy: 0 },
  spaceport: { s: 0.88, oy: 0 },
  t_beacon: { s: 0.70, oy: 0 },
  t_shrub: { s: 0.75, oy: 0 },
  t_purple: { s: 0.75, oy: 0 },
  t_lamp: { s: 0.55, oy: 0 },
  lab: { s: 0.62, oy: -4 },
  lab2: { s: 0.68, oy: -4 },
  techhub: { s: 0.71, ox: 0.1, oy: -2 },
  rocks: { s: 0.72, oy: 0 },
  land: { s: 0.90, oy: 0 },
};
function spriteName(o: Obj) {
  const b = BUILDINGS[o.t];
  if (o.t === 'lab' && (o.tier || 1) >= 2) return 'lab2';
  return (b && b.sprite) || o.t;
}
export function fitOf(o: { t: string; tier?: number } | Obj) {
  const n = spriteName(o as Obj);
  return SPRITE_FIT[n] || SPRITE_FIT[(o as Obj).t] || { s: 0.85, ox: 0, oy: 6 };
}
/** World-space draw placement for an object's sprite, sitting on its tile diamond. */
export function spritePose(o: Obj) {
  const c = objCenter(o); const bottom = iso(o.x + o.w, o.y + o.h).y;
  const dw = (o.w + o.h) / 2 * TW; const f = fitOf(o);
  return { cx: c.x + (f.ox || 0), by: bottom + (f.oy ?? 6), width: dw * f.s, c, bottom, dw, f };
}
const sprDraw = new Map<number, { cx: number; by: number; w: number }>();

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
  const ctx = W.ctx;
  if (opts.alpha == null && !opts.rot && !opts.flip) { ctx.drawImage(im, cx - width / 2, by - h, width, h); return { top: by - h }; } // fast path: no save/restore
  ctx.save(); if (opts.alpha != null) ctx.globalAlpha = opts.alpha;
  ctx.translate(cx, by); if (opts.rot) ctx.rotate(opts.rot); if (opts.flip) ctx.scale(-1, 1);
  ctx.drawImage(im, -width / 2, -h, width, h); ctx.restore();
  return { top: by - h };
}

/** visible world rect (with margin) for culling */
const view = { x0: 0, y0: 0, x1: 0, y1: 0 };
function updateView() { const a = s2w(0, 0), b = s2w(W.vw, W.vh); const m = 260; view.x0 = a.x - m; view.y0 = a.y - m; view.x1 = b.x + m; view.y1 = b.y + m * 2.2; }
const visible = (x: number, y: number) => x > view.x0 && x < view.x1 && y > view.y0 && y < view.y1;

/** fine sand/pebble texture, tiled in world space so the ground reads as one continuous surface */
let grainCv: HTMLCanvasElement | null = null; const grainPats = new WeakMap<CanvasRenderingContext2D, CanvasPattern>();
function grainPattern(ctx: CanvasRenderingContext2D) {
  const have = grainPats.get(ctx); if (have) return have;
  if (grainCv) { const p = ctx.createPattern(grainCv, 'repeat')!; grainPats.set(ctx, p); return p; }
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d')!; const r = mulberry(99);
  for (let k = 0; k < 900; k++) { const x = r() * 256, y = r() * 256, s = 0.6 + r() * 1.8; g.fillStyle = r() < 0.5 ? `rgba(255,220,190,${0.08 + r() * 0.12})` : `rgba(70,20,8,${0.08 + r() * 0.14})`; g.beginPath(); g.ellipse(x, y, s * 1.6, s, 0, 0, 7); g.fill(); }
  for (let k = 0; k < 40; k++) { const x = r() * 256, y = r() * 256, s = 2 + r() * 3; g.fillStyle = `rgba(90,30,12,${0.15 + r() * 0.15})`; g.beginPath(); g.ellipse(x, y, s * 1.5, s * 0.8, 0, 0, 7); g.fill(); g.fillStyle = 'rgba(255,210,170,.18)'; g.beginPath(); g.ellipse(x - s * 0.3, y - s * 0.3, s * 0.8, s * 0.4, 0, 0, 7); g.fill(); }
  grainCv = c; const p = ctx.createPattern(c, 'repeat')!; grainPats.set(ctx, p); return p;
}
const mixc = (c: number[], h: number[], k: number, f: number) => `rgb(${Math.round((c[0] + (h[0] - c[0]) * k) * f)},${Math.round((c[1] + (h[1] - c[1]) * k) * f)},${Math.round((c[2] + (h[2] - c[2]) * k) * f)})`;
/** per-tile ground colour strings, cached (only the locked-region tint depends on the level) */
const FW = G1 - G0 + 1; let tileCols: (string | undefined)[] = [], colLevel = -1;
function tileColor(i: number, j: number, canyon: boolean) {
  if (colLevel !== S.level) { tileCols = new Array(FW * FW); colLevel = S.level; }
  const k = (i - G0) * FW + (j - G0); let c = tileCols[k]; if (c) return c;
  const tn = toneAt(i, j), nz = hash2(i, j), fog = fogAt(i, j), lk = lockAt(i, j);
  let f = 0.87 + tn * 0.17 + nz * 0.02; if (canyon) f *= 0.68; f *= 1 - 0.3 * lk;
  c = mixc(baseCol(i, j), HAZE, fog, f); tileCols[k] = c; return c;
}
/** Static ground for a world-space rect: tiles, dunes, grain, craters, roads and the owned-land boundary.
 *  Painted once into cached chunk canvases (see drawGround), never per frame. `e` = seam overdraw in world px. */
function paintGroundStatic(g: CanvasRenderingContext2D, R: { x0: number; y0: number; x1: number; y1: number }, e: number) {
  const inR = (x: number, y: number, mx: number, my: number) => x > R.x0 - mx && x < R.x1 + mx && y > R.y0 - my && y < R.y1 + my;
  const tl = (x: number, y: number) => { const a = x / (TW / 2), b = y / (TH / 2); return [(a + b) / 2, (b - a) / 2]; };
  const pts = [tl(R.x0, R.y0), tl(R.x1, R.y0), tl(R.x0, R.y1), tl(R.x1, R.y1)];
  const i0 = Math.max(G0, Math.floor(Math.min(...pts.map(p => p[0]))) - 1), i1 = Math.min(G1, Math.ceil(Math.max(...pts.map(p => p[0]))) + 1);
  const j0 = Math.max(G0, Math.floor(Math.min(...pts.map(p => p[1]))) - 1), j1 = Math.min(G1, Math.ceil(Math.max(...pts.map(p => p[1]))) + 1);
  for (let i = i0; i < i1; i++) for (let j = j0; j < j1; j++) {
    const c = iso(i + 0.5, j + 0.5); if (!inR(c.x, c.y, TW / 2 + 4, TH / 2 + 4)) continue;
    const canyon = isCanyon(i, j); g.fillStyle = tileColor(i, j, canyon);
    const a = iso(i, j), b = iso(i + 1, j), cc = iso(i + 1, j + 1), d = iso(i, j + 1);
    g.beginPath(); g.moveTo(a.x, a.y - e); g.lineTo(b.x + e, b.y); g.lineTo(cc.x, cc.y + e); g.lineTo(d.x - e, d.y); g.closePath(); g.fill();
    if (canyon && !isCanyon(i + 1, j)) { const p = iso(i + 1, j), q = iso(i + 1, j + 1); g.fillStyle = 'rgba(70,20,10,.35)'; g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(q.x, q.y); g.lineTo(q.x - 22, q.y - 14); g.lineTo(p.x - 22, p.y - 14); g.fill(); }
  }
  // soft dune ridges (low frequency, aligned to an even tile lattice so chunks agree)
  g.strokeStyle = 'rgba(255,205,160,.13)'; g.lineWidth = 5;
  for (let i = i0 - ((i0 % 2) + 2) % 2; i < i1; i += 2) for (let j = j0 - ((j0 % 2) + 2) % 2; j < j1; j += 2) {
    if (toneAt(i, j) < 0.6 || regionOf(i, j) === 3 || isOwned(i, j) || roadAt(i, j)) continue; const c = iso(i + 1, j + 1); if (!inR(c.x, c.y, TW, TH)) continue;
    const a = iso(i + 0.2, j + 1.6), b = iso(i + 1.8, j + 0.4); g.beginPath(); g.moveTo(a.x, a.y); g.quadraticCurveTo(c.x, c.y - 18, b.x, b.y); g.stroke();
  }
  // continuous grain texture (pattern anchored at the world origin, so it is seamless across chunks)
  g.save(); g.globalAlpha = 0.9; g.fillStyle = grainPattern(g)!; g.fillRect(R.x0, R.y0, R.x1 - R.x0, R.y1 - R.y0); g.restore();
  for (const c of craters) {
    const fi = Math.floor(c.i), fj = Math.floor(c.j); if (isOwned(fi, fj) || roadAt(fi, fj) || regionOf(fi, fj) === 3) continue;
    const p = iso(c.i, c.j); if (p.x + c.r * 1.7 < R.x0 || p.x - c.r * 1.7 > R.x1 || p.y + c.r < R.y0 || p.y - c.r > R.y1) continue;
    const gr = g.createRadialGradient(0, -c.r * 0.2, c.r * 0.2, 0, 0, c.r * 1.6); gr.addColorStop(0, 'rgba(80,22,8,.22)'); gr.addColorStop(0.75, 'rgba(80,22,8,.1)'); gr.addColorStop(1, 'rgba(80,22,8,0)');
    g.save(); g.translate(p.x, p.y); g.scale(1, 0.5); g.fillStyle = gr; g.beginPath(); g.arc(0, 0, c.r * 1.6, 0, 7); g.fill();
    g.strokeStyle = 'rgba(255,190,150,.22)'; g.lineWidth = 6; g.beginPath(); g.arc(0, 4, c.r * 1.3, 0.25, 2.9); g.stroke();
    g.strokeStyle = 'rgba(60,15,5,.18)'; g.beginPath(); g.arc(0, -4, c.r * 1.3, 3.4, 6.0); g.stroke(); g.restore();
  }
  // roads (they keep running out into the wilderness, fading with distance)
  for (let i = i0; i < i1; i++) for (let j = j0; j < j1; j++) {
    if (!roadAt(i, j)) continue; const c = iso(i + 0.5, j + 0.5); if (!inR(c.x, c.y, TW / 2 + 4, TH / 2 + 4)) continue;
    const unl = lockAt(i, j) < 0.5; g.globalAlpha = Math.max(0, 1 - outDist(i, j) / 14); if (g.globalAlpha <= 0) continue;
    diamond(g, i, j); g.fillStyle = unl ? '#9aa3ad' : '#7a7480'; g.fill();
    diamond(g, i + 0.08, j + 0.08, 0.84, 0.84); g.fillStyle = unl ? '#b9c1ca' : '#8b8590'; g.fill();
    const vert = i === 9; const a = vert ? iso(i + 0.5, j + 0.3) : iso(i + 0.3, j + 0.5), b = vert ? iso(i + 0.5, j + 0.7) : iso(i + 0.7, j + 0.5);
    g.strokeStyle = unl ? '#ffd54a' : '#9a8f70'; g.lineWidth = 3; g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
  }
  g.globalAlpha = 1;
  // owned land boundary (soft dashed line)
  g.save(); g.strokeStyle = 'rgba(255,240,200,.42)'; g.lineWidth = 2; g.setLineDash([10, 8]);
  for (const k of S.owned) { const [i, j] = k.split(',').map(Number); const c = iso(i + 0.5, j + 0.5); if (!inR(c.x, c.y, TW, TH)) continue;
    for (const [di, dj, ed] of [[0, -1, 0], [1, 0, 1], [0, 1, 2], [-1, 0, 3]] as const) {
      if (isOwned(i + di, j + dj)) continue;
      const pts = [iso(i, j), iso(i + 1, j), iso(i + 1, j + 1), iso(i, j + 1)]; const a = pts[ed], b = pts[(ed + 1) % 4];
      g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
    } }
  g.restore();
}

// ---------- ground chunk cache ----------
// The ground used to be re-painted every frame (hundreds of tile paths + a full-screen grain pattern + crater gradients),
// which was ~70% of the frame on a throttled phone. It is now baked into CH x CH world-px chunk canvases at a few
// resolution buckets and blitted. Chunks are rebuilt only when the level (lock tint) or the owned land changes,
// a time-budgeted few per frame (stale chunks keep drawing meanwhile, so level-ups and zooms do not hitch).
const CH = 384; const SCALES = [0.25, 0.35, 0.5, 0.71, 1, 1.41, 2, 2.5];
interface Chunk { c: HTMLCanvasElement; g: CanvasRenderingContext2D; sc: number; pad: number; key: string; used: number }
const chunks = new Map<string, Chunk>(); let chunkPx = 0; const CHUNK_PX_MAX = 14e6;
const groundStateKey = () => S.level + ':' + S.owned.length + ':' + (S.owned[S.owned.length - 1] || '');
const pickScale = () => { const want = W.cam.z * W.dpr; for (const s of SCALES) if (s >= want * 0.9) return s; return SCALES[SCALES.length - 1]; };
function buildChunk(cx: number, cy: number, sc: number, key: string, reuse?: Chunk) {
  const pad = Math.ceil(2 / sc); const size = Math.ceil((CH + pad * 2) * sc);
  let ch = reuse;
  if (!ch) { const c = document.createElement('canvas'); c.width = c.height = size; ch = { c, g: c.getContext('2d')!, sc, pad, key, used: 0 }; chunks.set(cx + ',' + cy + ',' + sc, ch); chunkPx += size * size; }
  const g = ch.g; const x0 = cx * CH - pad, y0 = cy * CH - pad;
  g.setTransform(sc, 0, 0, sc, -x0 * sc, -y0 * sc); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  g.fillStyle = '#b45a38'; g.fillRect(x0, y0, CH + pad * 2, CH + pad * 2);
  paintGroundStatic(g, { x0, y0, x1: x0 + CH + pad * 2, y1: y0 + CH + pad * 2 }, 1.2 / sc);
  ch.key = key; return ch;
}
function drawGround(ctx: CanvasRenderingContext2D) {
  const key = groundStateKey(); const sc = pickScale(); const a = s2w(0, 0), b = s2w(W.vw, W.vh);
  const cx0 = Math.floor(a.x / CH), cx1 = Math.floor(b.x / CH), cy0 = Math.floor(a.y / CH), cy1 = Math.floor(b.y / CH);
  const t0 = performance.now(); let built = 0;
  for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
    let ch = chunks.get(cx + ',' + cy + ',' + sc);
    if (!ch || ch.key !== key) {
      // time budget: always build at least one; otherwise draw the best other chunk we already have
      const canBuild = built === 0 || performance.now() - t0 < 5;
      let alt: Chunk | undefined; if (!canBuild || !ch) { for (const s of SCALES) { const o = chunks.get(cx + ',' + cy + ',' + s); if (o && (!alt || (o.key === key && alt.key !== key) || (o.key === alt.key && Math.abs(Math.log(o.sc / sc)) < Math.abs(Math.log(alt.sc / sc))))) alt = o; } }
      if (canBuild || !alt) { ch = buildChunk(cx, cy, sc, key, ch); built++; } else ch = alt;
    }
    ch.used = frameNo; const x0 = cx * CH - ch.pad, s = CH + ch.pad * 2; ctx.drawImage(ch.c, x0, cy * CH - ch.pad, s, s);
  }
  if (chunkPx > CHUNK_PX_MAX) { // evict least-recently-used chunks not drawn this frame
    const old = [...chunks.entries()].filter(([, c]) => c.used !== frameNo).sort((x, y) => x[1].used - y[1].used);
    for (const [k, c] of old) { if (chunkPx <= CHUNK_PX_MAX * 0.8) break; chunks.delete(k); chunkPx -= c.c.width * c.c.height; c.c.width = c.c.height = 0; }
  }
  // dynamic overlays: build grid while placing, pulsing land-deed outlines
  if (W.place) { ctx.strokeStyle = 'rgba(255,240,220,.28)'; ctx.lineWidth = 1.5; for (const k of S.owned) { const [i, j] = k.split(',').map(Number); const c = iso(i + 0.5, j + 0.5); if (!visible(c.x, c.y)) continue; diamond(ctx, i, j); ctx.stroke(); } }
  for (const d of S.deeds) { diamond(ctx, d.x, d.y, 2, 2); ctx.strokeStyle = `rgba(34,211,238,${0.55 + 0.3 * Math.sin(W.t * 3)})`; ctx.lineWidth = 4; ctx.stroke(); ctx.fillStyle = 'rgba(34,211,238,.10)'; ctx.fill(); }
}
/** test/debug: number of cached ground chunks and their pixel total */
export const groundCacheStats = () => ({ chunks: chunks.size, px: chunkPx });
function drawDeco(d: Deco) {
  const p = iso(d.i + 0.5, d.j + 0.5); const sp = d.sp; const fog = fogAt(d.i, d.j); if (fog > 0.02) W.ctx.globalAlpha = 1 - fog * 0.9;
  drawDecoInner(d, p, sp); W.ctx.globalAlpha = 1;
}
function drawDecoInner(d: Deco, p: { x: number; y: number }, sp: string) {
  if (sp.startsWith('t_crater') || sp === 't_dune') { drawSprite(sp, p.x, p.y + TH * 0.32 * d.w, TW * d.w, { flip: d.flip }); return; }
  W.ctx.fillStyle = 'rgba(50,12,4,.2)'; W.ctx.beginPath(); W.ctx.ellipse(p.x, p.y + 4, TW * d.w * 0.38, TW * d.w * 0.13, 0, 0, 7); W.ctx.fill();
  drawSprite(sp, p.x, p.y + 10, TW * d.w, { flip: d.flip });
}
function decoHidden(d: Deco) { if (d.big && inMap(d.i, d.j)) { for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (isOwned(d.i + a, d.j + b) || objAt(d.i + a, d.j + b)) return true; }
  return isOwned(d.i, d.j) || roadAt(d.i, d.j) || !!objAt(d.i, d.j) || (W.place != null && d.i >= W.place.i && d.i < W.place.i + W.place.w && d.j >= W.place.j && d.j < W.place.j + W.place.h); }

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
  const b = BUILDINGS[o.t]; const pose = spritePose(o); const { c, bottom, dw, cx, by, width } = pose;
  const sel = W.sel === o;
  const age = o.builtAt ? (now() - o.builtAt) / 1000 : 9; const pop = age < 0.6 ? 0.6 + 0.4 * easeOutBack(age / 0.6) : 1;
  const q = squash(o);
  sprDraw.set(o.id, { cx, by, w: width * pop });
  if (o.t === 'plot') {
    let top = drawSprite('plot', cx, by, width * (1 + (q.sx - 1) * 0.3), { sy: 1 + (q.sy - 1) * 0.3 }).top;
    if (onDeed(o.x, o.y)) { diamond(ctx, o.x + 0.1, o.y + 0.1, 0.8, 0.8); ctx.strokeStyle = 'rgba(34,211,238,.5)'; ctx.lineWidth = 2; ctx.stroke(); }
    const st = cropStage(o);
    if (st >= 0) {
      const cd = CROPS[o.crop!]; const sp = st === 0 ? 'sprout' : st === 1 ? cd.grow : o.crop!;
      const ww = st === 0 ? 0.18 : st === 1 ? 0.26 : 0.3;
      const pts = [[0.3, 0.3], [0.72, 0.3], [0.3, 0.72], [0.72, 0.72]];
      for (const [a, bb] of pts) {
        const p = iso(o.x + a, o.y + bb); const sway = st === 2 ? Math.sin(W.t * 2.2 + a * 5 + bb * 3) * 0.05 : 0;
        const bounce = st === 2 ? 1 + Math.sin(W.t * 4 + a * 7) * 0.03 : 1;
        const ct = drawSprite(sp, p.x, p.y + 8, TW * ww * q.sx * (st === 0 ? 0.9 + 0.1 * cropProgress(o) / 0.45 : 1), { rot: sway, sy: bounce * q.sy / q.sx }).top;
        if (ct < top) top = ct;
      }
      if (st === 2 && Math.random() < 0.04) sparks(c.x + (Math.random() - .5) * 60, c.y - 30, 1, '#fff6a0');
    }
    objTop.set(o.id, top);
  } else if (o.t === 'pen') {
    // Grass pad is the exact 2x2 diamond (slight inset so the fence rails sit on the rim).
    diamond(ctx, o.x + 0.04, o.y + 0.04, o.w - 0.08, o.h - 0.08); ctx.fillStyle = '#6cbf3a'; ctx.fill();
    diamond(ctx, o.x + 0.12, o.y + 0.12, o.w - 0.24, o.h - 0.24); ctx.fillStyle = '#7fd148'; ctx.fill();
    objTop.set(o.id, drawSprite('pen', cx, by, width * pop * q.sx, { sy: q.sy / q.sx }).top);
    const fed = o.milkAt && now() < o.milkAt;
    for (let k = 0; k < 3; k++) {
      // Keep goats inside the fitted fence (posts sit on the 2x2 vertices).
      const ph = W.t * (fed ? 0.5 : 0.25) + k * 2.1;
      const gi = o.x + 0.7 + 0.3 * (1 + Math.sin(ph)) * 0.85, gj = o.y + 0.7 + 0.3 * (1 + Math.cos(ph * 0.8 + k)) * 0.85;
      const p = iso(gi, gj); drawSprite('goat', p.x, p.y + 4, TW * 0.28, { flip: Math.cos(ph) > 0, sy: 1 + Math.sin(W.t * 6 + k) * 0.02 });
    }
  } else if (o.t !== 'rocks') {
    let glow = 0;
    if (o.t === 'mining' || o.t === 'datacenter' || o.t === 'techhub' || (o.t === 'lab' && (o.tier || 1) >= 3) || (o.t === 'lab' && S.research.active)) glow = 0.5 + 0.5 * Math.sin(W.t * 3 + o.id);
    if (glow) { ctx.save(); const g = ctx.createRadialGradient(c.x, c.y - 40, 10, c.x, c.y - 40, dw * 0.7); g.addColorStop(0, `rgba(34,211,238,${0.25 * glow})`); g.addColorStop(1, 'rgba(34,211,238,0)'); ctx.fillStyle = g; ctx.fillRect(c.x - dw, c.y - dw, dw * 2, dw * 2); ctx.restore(); }
    const working = o.queue && o.queue.some(q => q.endAt > now());
    const spr = spriteName(o);
    objTop.set(o.id, drawSprite(spr, cx, by, width * pop * q.sx, { sy: (working ? 1 + Math.sin(W.t * 8) * 0.012 : 1) * q.sy / q.sx }).top);
    if (working && Math.random() < 0.08) smoke(c.x + 20, c.y - dw * 0.45);
  } else {
    objTop.set(o.id, drawSprite('rocks', cx, by, width).top);
  }
  if (sel) { diamond(ctx, o.x, o.y, o.w, o.h); ctx.strokeStyle = `rgba(255,255,255,${0.6 + 0.4 * Math.sin(W.t * 6)})`; ctx.lineWidth = 4; ctx.stroke(); }
}

/** sprite top (world y) of each building as last drawn, so ready badges sit just above the roof */
const objTop = new Map<number, number>();
export const bubbleIcon: { lab?: (o: Obj) => { icon: string; label: string } | number | null } = {};
function drawBubbles(ctx: CanvasRenderingContext2D) {
  W.bubbles = [];
  const t = now(); const deliverable = S.orders.some(o => o.readyAt <= t && Object.entries(o.req).every(([k, v]) => (S.items[k as ItemKey] || 0) >= (v || 0)));
  for (const o of S.objects) {
    const c = objCenter(o); if (!visible(c.x, c.y)) continue;
    let icon = '', label = '', prog = -1; const top = objTop.get(o.id) ?? c.y - (o.w + o.h) / 2 * TH * 1.6;
    if (o.t === 'plot') {
      if (!o.crop || !o.plantedAt) continue; const p = cropProgress(o);
      if (p >= 1) bubble(ctx, o, c.x, top, o.crop, '', 0.78); else if (W.sel === o) progressBar(ctx, c.x, top - 8 / W.cam.z, p);
      continue;
    }
    if (o.t === 'pen') {
      if (!o.milkAt) { icon = 'corn'; label = ''; }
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
    if (o.t === 'hq' && deliverable) icon = 'hf_drone';
    if (bubbleIcon.lab && (o.t === 'lab')) { const r = bubbleIcon.lab(o); if (typeof r === 'number') prog = r; else if (r) { icon = r.icon; label = r.label; } }
    if (icon) bubble(ctx, o, c.x, top, icon, label, o.t === 'pen' && icon === 'corn' ? 0.85 : 1);
    else if (prog >= 0) progressBar(ctx, c.x, top - 8 / W.cam.z, prog);
  }
}
/** on-screen size (px) of ready badges: ~31px at the phone default zoom, ~36px max, scales gently with zoom */
const badgePx = () => Math.min(36, Math.max(24, 44 * Math.sqrt(W.cam.z)));
/** "ready" badge: small soft circle with the 3D item icon, gentle bob, sitting just above the building (consistent everywhere). */
function bubble(ctx: CanvasRenderingContext2D, o: Obj, x: number, top: number, icon: string, label: string, k = 1) {
  const z = W.cam.z, px = badgePx() * k, R = px / z / 2; const bob = Math.sin(W.t * 3 + o.id) * 2.5 / z; const y = top - R - 4 / z + bob;
  ctx.fillStyle = 'rgba(60,20,5,.22)'; ctx.beginPath(); ctx.arc(x, y + 2.5 / z, R * 1.04, 0, 7); ctx.fill();
  ctx.fillStyle = 'rgba(255,249,238,.94)'; ctx.beginPath(); ctx.arc(x, y, R, 0, 7); ctx.fill();
  ctx.strokeStyle = 'rgba(214,150,90,.55)'; ctx.lineWidth = 1.5 / z; ctx.stroke();
  const im = imgs[icon]; if (im && im.naturalWidth) { const box = R * 1.5, sc = box / Math.max(im.naturalWidth, im.naturalHeight), w = im.naturalWidth * sc, h = im.naturalHeight * sc; ctx.drawImage(im, x - w / 2, y - h / 2, w, h); }
  if (label) { const f = 11 / z; ctx.font = `${f}px "Lilita One"`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; const tw = ctx.measureText(label).width + 8 / z; const lx = x + R * 0.85, ly = y - R * 0.75;
    ctx.fillStyle = 'rgba(16,22,44,.9)'; roundRect(ctx, lx - tw / 2, ly - 7.5 / z, tw, 15 / z, 7.5 / z); ctx.fill(); ctx.fillStyle = '#fff'; ctx.fillText(label, lx, ly + 0.5 / z); }
  const s = w2s(x, y); W.bubbles.push({ o, x: s.x, y: s.y, r: Math.max(22, px * 0.75) });
}
function progressBar(ctx: CanvasRenderingContext2D, x: number, y: number, p: number) {
  const z = W.cam.z, w = 46 / z, h = 8 / z; ctx.fillStyle = 'rgba(10,20,40,.72)'; roundRect(ctx, x - w / 2, y - h, w, h, h / 2); ctx.fill();
  ctx.fillStyle = '#34d399'; roundRect(ctx, x - w / 2 + 1.5 / z, y - h + 1.5 / z, Math.max(h - 3 / z, (w - 3 / z) * Math.max(0, Math.min(1, p))), h - 3 / z, (h - 3 / z) / 2); ctx.fill();
}

function drawAgent(a: Agent) {
  const p = iso(a.x, a.y); const ctx = W.ctx; const sp = Math.hypot(a.vx, a.vy);
  const sh = 1 - a.lift / 30; ctx.fillStyle = `rgba(60,15,5,${0.28 * sh})`; ctx.beginPath(); ctx.ellipse(p.x, p.y + 4, TW * a.w * 0.42 * sh, TW * a.w * 0.15 * sh, 0, 0, 7); ctx.fill();
  let name = a.sp, rot = 0, sy = 1;
  if (a.kind === 'walk') { name = sp > 0.08 ? `${a.sp}_${Math.floor(a.phase * 4) % 4}` : `${a.sp}_1`; sy = sp > 0.08 ? 1 : 1 + Math.sin(W.t * 2 + a.x) * 0.012; }
  else if (a.kind === 'robot') rot = Math.sin(a.phase * Math.PI * 2) * 0.06 * Math.min(1, sp / a.speed);
  else rot = Math.sin(W.t * 18) * 0.01 * Math.min(1, sp);
  const im = imgs[name]; if (!im || !im.naturalWidth) return; const w = TW * a.w * (a.kind === 'walk' ? 1.25 : 1), h = w * im.naturalHeight / im.naturalWidth * sy;
  const t = Math.sign(a.turn) * Math.max(0.12, Math.abs(a.turn)); const flipArt = a.kind === 'rover' ? -1 : 1; // rover art faces left
  ctx.save(); ctx.translate(p.x, p.y + 6 - a.lift); ctx.rotate(rot); ctx.scale(t * flipArt, 1); ctx.drawImage(im, -w / 2, -h, w, h); ctx.restore();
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
  else { const fake = { id: -2, t: 'land', x: P.i, y: P.j, w: 2, h: 2 } as Obj; const pose = spritePose(fake); drawSprite('land', pose.cx, pose.by, pose.width, { alpha: 0.75 }); }
}

/** Last-frame alignment data for tests: bubble screen-x vs footprint centre, sprite pose vs diamond. */
export function alignSnapshot() {
  return S.objects.map(o => {
    const c = objCenter(o); const foot = w2s(c.x, c.y);
    const bub = W.bubbles.find(b => b.o.id === o.id);
    const dia = [iso(o.x, o.y), iso(o.x + o.w, o.y), iso(o.x + o.w, o.y + o.h), iso(o.x, o.y + o.h)].map(p => w2s(p.x, p.y));
    const sd = sprDraw.get(o.id); const f = fitOf(o);
    const spr = sd ? { cx: w2s(sd.cx, sd.by).x, by: w2s(sd.cx, sd.by).y, w: sd.w * W.cam.z, s: f.s, ox: f.ox || 0, oy: f.oy ?? 6 } : null;
    // East/west tips of the diamond in screen space (left = min x, right = max x).
    const left = Math.min(...dia.map(p => p.x)), right = Math.max(...dia.map(p => p.x));
    const sprL = spr ? spr.cx - spr.w / 2 : null, sprR = spr ? spr.cx + spr.w / 2 : null;
    return {
      t: o.t, id: o.id, w: o.w, h: o.h,
      footX: foot.x, footY: foot.y,
      bubX: bub ? bub.x : null, bubY: bub ? bub.y : null,
      dia, left, right, spr, sprL, sprR, fit: f,
    };
  });
}

/** True only when every tile of the w×h footprint is on the map, is not a road,
 *  is not already occupied by another building/plot, and is owned (or, for a
 *  land deed, is revealed, unlocked and not already claimed). Sprites are fitted
 *  to this same footprint so they cannot visually overlap a rejected tile. */
export function placementValid(t: string, i: number, j: number, w: number, h: number, deed = false) {
  for (let a = 0; a < w; a++) for (let b = 0; b < h; b++) {
    const x = i + a, y = j + b;
    if (!inMap(x, y)) return false;
    if (isRoad(x, y)) return false;
    if (objAt(x, y)) return false;
    if (deed) { if (!regionUnlocked(regionOf(x, y)) || !isRevealed(x, y) || onDeed(x, y)) return false; }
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
  frameNo++; const tnow = performance.now(); const rawMs = tnow - last; const dt = Math.min(0.05, rawMs / 1000); last = tnow; W.t += dt; adaptQuality(rawMs);
  const ctx = W.ctx;
  if (W.camTween) { const T = W.camTween; T.t += dt; const k = easeInOut(Math.min(1, T.t / T.d)); W.cam.x = T.fx + (T.tx - T.fx) * k; W.cam.y = T.fy + (T.ty - T.fy) * k; W.cam.z = T.fz + (T.tz - T.fz) * k; if (T.t >= T.d) W.camTween = null; }
  stepAgents(dt);
  ctx.setTransform(W.dpr, 0, 0, W.dpr, 0, 0);
  stepCamera(dt); updateView(); stepStorm(dt); stepReveal(dt);
  ctx.fillStyle = '#b45a38'; ctx.fillRect(0, 0, W.vw, W.vh);
  ctx.setTransform(W.dpr * W.cam.z, 0, 0, W.dpr * W.cam.z, W.dpr * (W.vw / 2 - W.cam.x * W.cam.z), W.dpr * (W.vh / 2 - W.cam.y * W.cam.z));
  drawGround(ctx);
  if (W.highlight && performance.now() < W.highlight.until) { diamond(ctx, W.highlight.i, W.highlight.j); ctx.fillStyle = `rgba(255,255,255,${0.25 + 0.2 * Math.sin(W.t * 8)})`; ctx.fill(); }
  // depth-sorted objects + agents
  const list: { d: number; f: () => void }[] = [];
  for (const o of S.objects) { const c = objCenter(o); if (!visible(c.x, c.y)) continue; list.push({ d: o.x + o.w - 1 + o.y + o.h - 1 + 0.5, f: () => drawObj(ctx, o) }); }
  for (const a of W.agents) { const p = iso(a.x, a.y); if (!visible(p.x, p.y)) continue; list.push({ d: a.x + a.y - 0.4, f: () => drawAgent(a) }); }
  for (const d of decos) { if (!visible(d.px, d.py) || decoHidden(d) || deepFog(d.i, d.j)) continue; const flat = d.sp.startsWith('t_crater') || d.sp === 't_dune'; list.push({ d: flat ? -999 : d.i + d.j + 0.55, f: () => drawDeco(d) }); }
  for (const [r, i, j] of SIGNS) { if (regionUnlocked(r) || !isRevealed(i, j)) continue; const p = iso(i + 0.5, j + 0.5); if (!visible(p.x, p.y) || objAt(i, j)) continue; list.push({ d: i + j + 0.5, f: () => drawSign(r, i, j) }); }
  for (const v of devils) { v.a += dt * v.s; v.i += Math.cos(v.a) * dt * 0.6 * (1 + storm.k * 3); v.j += Math.sin(v.a * 0.7) * dt * 0.6 * (1 + storm.k * 3);
    if (!inMap(v.i, v.j)) { v.i = 9 + (rnd() - 0.5) * 30; v.j = 9 + (rnd() - 0.5) * 30; }
    const p = iso(v.i, v.j); if (!visible(p.x, p.y) || regionOf(Math.floor(v.i), Math.floor(v.j)) === 3) continue;
    list.push({ d: v.i + v.j, f: () => drawSprite('t_devil', p.x + Math.sin(W.t * 7 + v.a) * 4, p.y + 6, TW * 0.9, { alpha: 0.75, sy: 1 + Math.sin(W.t * 5) * 0.04 }) }); }
  const lm = drawLandmark(); if (lm) list.push(lm);
  list.sort((a, b) => a.d - b.d).forEach(e => e.f());
  drawFog(ctx);
  drawPlacement(ctx);
  drawZoneMarkers(ctx);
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
    else if (f.kind === 'dust') { f.vy += 10 * dt; ctx.globalAlpha = a * 0.55; ctx.fillStyle = '#d9a07e'; ctx.beginPath(); ctx.ellipse(f.x, f.y, f.size! * (2.2 - a) * 1.4, f.size! * (2.2 - a) * 0.7, 0, 0, 7); ctx.fill(); }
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

// ---------- progressive reveal: animated dust fog over unrevealed zones ----------
const FN = G1 - G0; let fogMask: HTMLCanvasElement | null = null, fogBlur: HTMLCanvasElement | null = null, fogLow: HTMLCanvasElement | null = null, fogTex: CanvasPattern | null = null;
let fogKey = '';
/** active reveal animation: zone index, 0..1 progress */
export const reveal = { zone: -1, t: 0, dur: 2.6, center: [9, 9] as [number, number] };
/** tile is deep inside fog (fully covered even after blur), so details under it can be skipped */
function deepFog(i: number, j: number) { i = Math.floor(i); j = Math.floor(j); return fogValue(i, j) === 1 && fogValue(i - 3, j) === 1 && fogValue(i + 3, j) === 1 && fogValue(i, j - 3) === 1 && fogValue(i, j + 3) === 1; }
function fogValue(i: number, j: number) {
  const z = zoneOf(i, j); if (z >= 0 && ZONES[z].level <= (S.revealed || 1)) {
    if (z !== reveal.zone) return 0;
    // clearing wave expanding from the zone centre
    const d = Math.hypot(i - reveal.center[0], j - reveal.center[1]); const k = Math.max(0, Math.min(1, reveal.t / reveal.dur * 1.15 - d / 22));
    return 1 - k * k * (3 - 2 * k);
  }
  return 1;
}
function buildFogMask() {
  if (!fogMask) { fogMask = document.createElement('canvas'); fogMask.width = fogMask.height = FN; fogBlur = document.createElement('canvas'); fogBlur.width = fogBlur.height = FN; }
  const key = (S.revealed || 1) + ':' + reveal.zone + ':' + (reveal.zone >= 0 ? Math.round(reveal.t * 30) : 0); if (key === fogKey) return; fogKey = key;
  const g = fogMask.getContext('2d')!; const img = g.createImageData(FN, FN);
  for (let u = 0; u < FN; u++) for (let v = 0; v < FN; v++) { const a = fogValue(G0 + u, G0 + v); const k = (v * FN + u) * 4; img.data[k] = img.data[k + 1] = img.data[k + 2] = 255; img.data[k + 3] = Math.round(a * 255); }
  g.putImageData(img, 0, 0);
  const b = fogBlur!.getContext('2d')!; b.clearRect(0, 0, FN, FN); b.filter = 'blur(1.2px)'; b.drawImage(fogMask, 0, 0); b.filter = 'none';
}
function fogTexture(ctx: CanvasRenderingContext2D) {
  if (fogTex) return fogTex; const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d')!; const r = mulberry(7);
  g.fillStyle = '#c98e70'; g.fillRect(0, 0, 256, 256);
  // tileable: each blob is drawn with its 8 wrap-around copies in the SAME tone (the tone used to be re-rolled per copy, which left hard square seams in the fog)
  for (let k = 0; k < 60; k++) { const x = r() * 256, y = r() * 256, rad = 20 + r() * 60; const lite = r() < 0.5; for (const ox of [-256, 0, 256]) for (const oy of [-256, 0, 256]) { const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad); gr.addColorStop(0, lite ? 'rgba(244,206,178,.55)' : 'rgba(150,80,60,.35)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2); } }
  fogTex = ctx.createPattern(c, 'repeat'); return fogTex;
}
/** Fog: low-res offscreen pass (mask in tile space -> iso transform -> animated dust texture), then upscaled softly. */
function drawFog(ctx: CanvasRenderingContext2D) {
  buildFogMask(); const q = W.vw * W.vh > 1.2e6 ? 6 : 4; const w = Math.ceil(W.vw / q), h = Math.ceil(W.vh / q);
  if (!fogLow) { fogLow = document.createElement('canvas'); fogLow.id = 'fogc'; document.getElementById('world')!.after(fogLow); }
  const show = document.body.classList.contains('playing') || document.body.classList.contains('cinematic'); fogLow.style.display = show ? '' : 'none';
  // the dust drifts slowly: when the camera is still, refresh the low-res fog every other frame
  const key = `${W.cam.x.toFixed(1)},${W.cam.y.toFixed(1)},${W.cam.z.toFixed(4)},${w},${h},${S.revealed},${reveal.zone}`;
  fogFrame++; if (key === fogLowKey && fogFrame % 2) return; fogLowKey = key;
  if (fogLow.width !== w || fogLow.height !== h) { fogLow.width = w; fogLow.height = h; }
  const g = fogLow.getContext('2d')!; g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, w, h);
  const z = W.cam.z / q, ox = (W.vw / 2 - W.cam.x * W.cam.z) / q, oy = (W.vh / 2 - W.cam.y * W.cam.z) / q;
  // tile (u,v) of the mask -> iso world -> screen/q
  g.setTransform(z * TW / 2, z * TH / 2, -z * TW / 2, z * TH / 2, ox, oy + z * G0 * TH); g.imageSmoothingEnabled = true; g.drawImage(fogBlur!, 0, 0);
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-in';
  const pat = fogTexture(g)!; const m = new DOMMatrix(); const sc = Math.max(0.35, W.cam.z) / q * 2.2; m.translateSelf(((W.t * 6 - W.cam.x * W.cam.z) / q) % 512, ((W.t * 2.5 - W.cam.y * W.cam.z) / q) % 512); m.scaleSelf(sc, sc); pat.setTransform(m);
  g.fillStyle = pat; g.fillRect(0, 0, w, h);
  // second drifting layer for motion
  const m2 = new DOMMatrix(); m2.translateSelf(((-W.t * 9 - W.cam.x * W.cam.z) / q) % 700, ((W.t * 4 - W.cam.y * W.cam.z) / q) % 700); m2.scaleSelf(sc * 1.7, sc * 1.7); pat.setTransform(m2);
  g.globalCompositeOperation = 'source-atop'; g.globalAlpha = 0.45; g.fillRect(0, 0, w, h); g.globalAlpha = 1;
  // landmark silhouettes hinting through the haze (drawn inside the fog only)
  g.setTransform(W.cam.z / q, 0, 0, W.cam.z / q, ox, oy); drawSilhouettes(g); g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over';
  void ctx;
}
let fogLowKey = '', fogFrame = 0;
/** dark silhouettes of landmarks peeking through the fog (curiosity) */
const silCache = new Map<string, HTMLCanvasElement>();
function silhouette(n: string) {
  let c = silCache.get(n); if (c) return c; const im = imgs[n]; if (!im || !im.naturalWidth) return null;
  c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight; const g = c.getContext('2d')!; g.drawImage(im, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = '#6e3524'; g.fillRect(0, 0, c.width, c.height); silCache.set(n, c); return c;
}
const LANDMARK_PAD: [number, number] = [23.5, 23.5];
let bigDecosSrc: unknown = null, bigDecos: typeof decos = [];
function drawSilhouettes(ctx: CanvasRenderingContext2D) {
  if (bigDecosSrc !== decos) { bigDecosSrc = decos; bigDecos = decos.filter(d => d.big); }
  const items: { i: number; j: number; sp: string; w: number }[] = [];
  for (const d of bigDecos) { const p = iso(d.i + 0.5, d.j + 0.5); if (visible(p.x, p.y) && fogValue(d.i, d.j) > 0.5) items.push(d); }
  if (fogValue(Math.floor(LANDMARK_PAD[0]), Math.floor(LANDMARK_PAD[1])) > 0.5) items.push({ i: LANDMARK_PAD[0] - 0.5, j: LANDMARK_PAD[1] - 0.5, sp: 'spaceport', w: 3.4 });
  items.sort((a, b) => a.i + a.j - b.i - b.j);
  for (const d of items) {
    const p = iso(d.i + 0.5, d.j + 0.5); if (!visible(p.x, p.y)) continue; const c = silhouette(d.sp); if (!c) continue;
    const w = TW * d.w, h = w * c.height / c.width; const f = fogValue(Math.floor(d.i), Math.floor(d.j)); ctx.globalAlpha = 0.4 * f; ctx.drawImage(c, p.x - w / 2, p.y + 10 - h, w, h);
  }
  ctx.globalAlpha = 1;
}
/** landing pad landmark, real once revealed */
function drawLandmark(): { d: number; f: () => void } | null {
  if (fogValue(Math.floor(LANDMARK_PAD[0]), Math.floor(LANDMARK_PAD[1])) > 0.5 || S.objects.some(o => o.t === 'spaceport')) return null;
  const p = iso(LANDMARK_PAD[0], LANDMARK_PAD[1]); if (!visible(p.x, p.y)) return null;
  return { d: LANDMARK_PAD[0] + LANDMARK_PAD[1], f: () => drawSprite('spaceport', p.x, p.y + TH * 1.2, TW * 3.4) };
}
/** "Unlocks at Level N" markers on fogged zones: small DOM pills above the fog overlay (crisp text, no canvas cost) */
let zmEls: HTMLElement[] | null = null;
function drawZoneMarkers(_ctx: CanvasRenderingContext2D) {
  if (!zmEls) { const root = document.createElement('div'); root.id = 'zmarks'; (document.getElementById('fogc') || document.getElementById('world')!).after(root);
    zmEls = ZONES.map(z => { const e = document.createElement('div'); e.className = 'zm'; e.innerHTML = `<img src="${A('i_lock')}" alt="" draggable="false"><div><b>${z.name}</b><small>Unlocks at Level ${z.level}</small></div>`; root.appendChild(e); return e; }); }
  const playing = document.body.classList.contains('playing') && !document.body.classList.contains('cinematic'); const next = (S.revealed || 1) + 1;
  ZONES.forEach((z, k) => {
    const e = zmEls![k]; const p = iso(z.center[0], z.center[1]);
    const on = playing && z.level > (S.revealed || 1) && k !== reveal.zone && visible(p.x, p.y);
    if (!on) { if (e.style.display !== 'none') e.style.display = 'none'; return; }
    const soon = z.level === next; const sc = (soon ? 0.92 : 0.74) * Math.min(1, W.cam.z / 0.42); const sp = w2s(p.x, p.y);
    e.style.display = ''; e.classList.toggle('soon', soon); e.style.transform = `translate(${sp.x.toFixed(1)}px, ${sp.y.toFixed(1)}px) translate(-50%, -100%) scale(${sc.toFixed(3)})`;
  });
}
/** revealed-area bounds (tile space) for the camera, with a small margin */
const bounds = { lo: [3, 3], hi: [15, 15], key: '' };
function revealBounds() {
  const key = (S.revealed || 1) + ':' + reveal.zone; if (key === bounds.key) return bounds; bounds.key = key;
  let i0 = 99, i1 = -99, j0 = 99, j1 = -99;
  for (let i = MAP_MIN; i < MAP_MAX; i++) for (let j = MAP_MIN; j < MAP_MAX; j++) if (isRevealed(i, j)) { i0 = Math.min(i0, i); i1 = Math.max(i1, i + 1); j0 = Math.min(j0, j); j1 = Math.max(j1, j + 1); }
  const m = 2; bounds.lo = [i0 - m, j0 - m]; bounds.hi = [i1 + m, j1 + m]; return bounds;
}
/** start the fog-clearing reveal for a zone: camera glides there, fog clears outward, then a banner */
export function startReveal(zone: number) {
  const z = ZONES[zone]; reveal.zone = zone; reveal.t = 0; reveal.center = z.center; S.revealed = Math.max(S.revealed || 1, z.level);
  const p = iso(z.center[0], z.center[1]); focusOn(p.x, p.y, Math.max(zMin(), Math.min(W.cam.z, 0.6)), 1.4);
}
function stepReveal(dt: number) { if (reveal.zone < 0) return; reveal.t += dt; if (reveal.t > reveal.dur + 0.4) { reveal.zone = -1; fogKey = ''; } }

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
let wheelZ: null | { z: number; x: number; y: number } = null;
function stepCamera(dt: number) {
  if (wheelZ && !W.camTween) { const z = W.cam.z + (wheelZ.z - W.cam.z) * (1 - Math.exp(-dt * 16)); zoomAt(wheelZ.x, wheelZ.y, Math.abs(z - wheelZ.z) < 0.0008 ? wheelZ.z : z); if (W.cam.z === wheelZ.z) wheelZ = null; }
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
  let start = { x: 0, y: 0 }, moved = false, pinch0 = 0, z0 = 1, camStart = { x: 0, y: 0 }, lastMv = { x: 0, y: 0, t: 0 }, mid0 = { x: 0, y: 0 };
  cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); vel.on = false;
    if (pts.size === 1) { start = { x: e.clientX, y: e.clientY }; moved = false; W.camTween = null; camStart = { ...W.cam }; lastMv = { x: e.clientX, y: e.clientY, t: performance.now() }; vel.x = vel.y = 0; }
    if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); z0 = W.cam.z; moved = true; mid0 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; wheelZ = null; } });
  cv.addEventListener('pointermove', e => { if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) { const [a, b] = [...pts.values()]; W.camTween = null; W.dragging = true; const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      // two-finger pan follows the midpoint while pinching (it used to zoom only, so the map slid away from the fingers)
      W.cam.x -= (m.x - mid0.x) / W.cam.z; W.cam.y -= (m.y - mid0.y) / W.cam.z; mid0 = m;
      zoomAt(m.x, m.y, z0 * Math.hypot(a.x - b.x, a.y - b.y) / Math.max(1, pinch0)); return; }
    const dx = e.clientX - start.x, dy = e.clientY - start.y; if (Math.hypot(dx, dy) > 8) moved = true;
    if (moved) { W.camTween = null; W.dragging = true; rawCam.x = camStart.x - dx / W.cam.z; rawCam.y = camStart.y - dy / W.cam.z; W.cam.x = rawCam.x; W.cam.y = rawCam.y; softClamp();
      const t = performance.now(), dtm = Math.max(1, t - lastMv.t); const ivx = -(e.clientX - lastMv.x) / W.cam.z / dtm * 1000, ivy = -(e.clientY - lastMv.y) / W.cam.z / dtm * 1000;
      vel.x = vel.x * 0.6 + ivx * 0.4; vel.y = vel.y * 0.6 + ivy * 0.4; lastMv = { x: e.clientX, y: e.clientY, t }; } });
  const up = (e: PointerEvent) => { const was = pts.has(e.pointerId); pts.delete(e.pointerId); if (!was) return; if (pts.size === 0) W.dragging = false;
    if (pts.size === 0 && !moved) { if (e.pointerType !== 'mouse') ghost = { t: performance.now(), x: e.clientX, y: e.clientY }; tap(e.clientX, e.clientY); }
    if (pts.size === 0 && moved && performance.now() - lastMv.t < 90) { const sp = Math.hypot(vel.x, vel.y), cap = 4000; if (sp > cap) { vel.x *= cap / sp; vel.y *= cap / sp; } vel.on = sp > 60; }
    if (pts.size === 1) { const p = [...pts.values()][0]; start = p; camStart = { ...W.cam }; lastMv = { x: p.x, y: p.y, t: performance.now() }; vel.x = vel.y = 0; } };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  // Ghost-click guard: on phones the browser fires a compatibility "click" after touchend, hit-tested AFTER our
  // pointerup handler ran. A tap that opens a sheet (seed picker, building info) put the scrim under the finger,
  // so that click closed the sheet again immediately. Swallow that one click.
  let ghost = { t: -1e9, x: 0, y: 0 };
  document.addEventListener('click', e => {
    if (performance.now() - ghost.t < 650 && Math.hypot(e.clientX - ghost.x, e.clientY - ghost.y) < 40 && e.target !== cv) { e.preventDefault(); e.stopImmediatePropagation(); ghost.t = -1e9; }
  }, true);
  // mouse wheel / trackpad: accumulate a target zoom and ease toward it each frame (a notch used to jump ~20% at once)
  cv.addEventListener('wheel', e => { e.preventDefault(); W.camTween = null; const d = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    const base = wheelZ ? wheelZ.z : W.cam.z; wheelZ = { z: clampZ(base * Math.exp(-Math.max(-120, Math.min(120, d)) * 0.0028)), x: e.clientX, y: e.clientY }; }, { passive: false });
}
/** Camera bounds: the (diamond-shaped) world, clamped in rotated tile space. */
function hardClamp(x: number, y: number) {
  const a = x / (TW / 2), b = y / (TH / 2); let ti = (a + b) / 2, tj = (b - a) / 2; const B = revealBounds();
  ti = Math.max(B.lo[0], Math.min(B.hi[0], ti)); tj = Math.max(B.lo[1], Math.min(B.hi[1], tj)); return iso(ti, tj);
}
const rawCam = { x: 0, y: 0 };
/** Rubber-band: past the bounds the camera follows the finger with growing resistance (max ~R px of overshoot), then springs back. */
function softClamp() {
  const h = hardClamp(W.cam.x, W.cam.y); const dx = W.cam.x - h.x, dy = W.cam.y - h.y, d = Math.hypot(dx, dy); if (d < 0.01) return;
  const R = 110 / W.cam.z; const e = R * (1 - 1 / (d / R * 0.55 + 1)); W.cam.x = h.x + dx / d * e; W.cam.y = h.y + dy / d * e;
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
    const c = objCenter(o); const dw = (o.w + o.h) / 2 * TW; const bottom = iso(o.x + o.w, o.y + o.h).y;
    // plots: the whole visible soil bed (and the crops standing on it) is tappable, not just the lower diamond
    const plot = o.t === 'plot'; const h = plot ? TH * (o.crop ? 1.5 : 1.25) : dw * 0.95; const hw = plot ? 0.46 : 0.42;
    if (w.x > c.x - dw * hw && w.x < c.x + dw * hw && w.y < bottom - TH * (plot ? 0.05 : 0.15) && w.y > bottom - h) { emit('tapObj', o, false); return; }
  }
  const o = objAt(t.i, t.j); if (o && o.t !== 'rocks') { emit('tapObj', o, false); return; }
  emit('tapTile', t.i, t.j);
}
