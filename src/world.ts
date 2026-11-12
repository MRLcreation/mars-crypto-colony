// Isometric canvas world renderer + input. Pure Canvas2D, no engine.
import { A, BUILDINGS, CROPS, MAP, REGIONS, regionOf } from './data';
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
};
const noise: number[] = []; for (let k = 0; k < MAP * MAP; k++) noise.push(Math.random());
const craters: { i: number; j: number; r: number }[] = [];
for (let k = 0; k < 26; k++) craters.push({ i: Math.random() * MAP, j: Math.random() * MAP, r: 8 + Math.random() * 18 });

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
  W.cam.z = clampZ(Math.min(W.vw / 820, W.vh / 1000) * 1.05);
  for (let k = 0; k < 40; k++) W.dust.push(newDust(true));
  syncAgents(); W.drones.push({ x: 0, y: 0, t: 0, mode: 'ambient', phase: 0, sx: 0, sy: 0, tx: 0, ty: 0 });
  setupInput();
}
const clampZ = (z: number) => Math.max(0.28, Math.min(1.6, z));
function resize() {
  W.dpr = Math.min(devicePixelRatio || 1, 2.5); W.vw = innerWidth; W.vh = innerHeight;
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
      const n = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([di, dj]) => [a.fi + di, a.fj + dj]).filter(([i, j]) => i >= 0 && j >= 0 && i < MAP && j < MAP && isRoad(i, j));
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
export function focusOn(x: number, y: number, z?: number, d = 0.8) { W.camTween = { fx: W.cam.x, fy: W.cam.y, fz: W.cam.z, tx: x, ty: y, tz: clampZ(z ?? W.cam.z), t: 0, d }; }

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

function drawGround(ctx: CanvasRenderingContext2D) {
  // island cliff sides
  const L = iso(0, MAP), B = iso(MAP, MAP), R = iso(MAP, 0), D = 90;
  ctx.fillStyle = '#8f3520'; ctx.beginPath(); ctx.moveTo(L.x, L.y); ctx.lineTo(B.x, B.y); ctx.lineTo(B.x, B.y + D); ctx.lineTo(L.x, L.y + D); ctx.fill();
  ctx.fillStyle = '#7a2b19'; ctx.beginPath(); ctx.moveTo(B.x, B.y); ctx.lineTo(R.x, R.y); ctx.lineTo(R.x, R.y + D); ctx.lineTo(B.x, B.y + D); ctx.fill();
  ctx.strokeStyle = 'rgba(255,170,120,.18)'; ctx.lineWidth = 3;
  for (let k = 1; k < 4; k++) { ctx.beginPath(); ctx.moveTo(L.x, L.y + k * 22); ctx.lineTo(B.x, B.y + k * 22); ctx.lineTo(R.x, R.y + k * 22); ctx.stroke(); }
  for (let i = 0; i < MAP; i++) for (let j = 0; j < MAP; j++) {
    const r = regionOf(i, j), R0 = REGIONS[r], unl = regionUnlocked(r), own = isOwned(i, j), nz = noise[i * MAP + j];
    let col = (i + j) % 2 ? R0.color : R0.alt;
    let f = 0.94 + nz * 0.1; if (!own) f *= 0.9; if (!unl) f *= 0.62;
    diamond(ctx, i, j); ctx.fillStyle = shade(col, f); ctx.fill();
    if (isRoad(i, j)) {
      diamond(ctx, i, j); ctx.fillStyle = unl ? '#9aa3ad' : '#6b6670'; ctx.fill();
      diamond(ctx, i + 0.08, j + 0.08, 0.84, 0.84); ctx.fillStyle = unl ? '#b9c1ca' : '#7d7882'; ctx.fill();
      // center dash
      const vert = i === 9; const a = vert ? iso(i + 0.5, j + 0.3) : iso(i + 0.3, j + 0.5), b = vert ? iso(i + 0.5, j + 0.7) : iso(i + 0.7, j + 0.5);
      ctx.strokeStyle = unl ? '#ffd54a' : '#8a7f60'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    } else if (own) {
      diamond(ctx, i, j); ctx.strokeStyle = 'rgba(255,230,210,.16)'; ctx.lineWidth = 1.5; ctx.stroke();
    }
  }
  for (const c of craters) {
    if (isOwned(Math.floor(c.i), Math.floor(c.j)) || isRoad(Math.floor(c.i), Math.floor(c.j))) continue;
    const p = iso(c.i, c.j); ctx.fillStyle = 'rgba(90,25,10,.22)'; ctx.beginPath(); ctx.ellipse(p.x, p.y, c.r * 1.6, c.r * 0.8, 0, 0, 7); ctx.fill();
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
  // land deeds
  for (const d of S.deeds) { diamond(ctx, d.x, d.y, 2, 2); ctx.strokeStyle = `rgba(34,211,238,${0.55 + 0.3 * Math.sin(W.t * 3)})`; ctx.lineWidth = 4; ctx.stroke(); ctx.fillStyle = 'rgba(34,211,238,.10)'; ctx.fill(); }
}

function drawLockedLabels(ctx: CanvasRenderingContext2D) {
  const centers = [null, [9, 1.6], [15.8, 9], [2, 15.5]];
  for (let r = 1; r < 4; r++) {
    const [i, j] = centers[r] as number[]; const p = iso(i, j); const unl = regionUnlocked(r);
    ctx.save(); ctx.translate(p.x, p.y - 30); const lw = 230; ctx.fillStyle = unl ? 'rgba(14,30,60,.55)' : 'rgba(20,10,20,.7)';
    roundRect(ctx, -lw / 2, -26, lw, 52, 26); ctx.fill(); ctx.strokeStyle = unl ? '#22d3ee' : '#ffb347'; ctx.lineWidth = 3; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = '26px "Lilita One"'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText((unl ? '' : '🔒 ') + REGIONS[r].name, 0, unl ? 0 : -4);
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

function drawObj(ctx: CanvasRenderingContext2D, o: Obj) {
  const b = BUILDINGS[o.t]; const c = objCenter(o); const bottom = iso(o.x + o.w, o.y + o.h).y;
  const dw = (o.w + o.h) / 2 * TW; const sel = W.sel === o;
  const age = o.builtAt ? (now() - o.builtAt) / 1000 : 9; const pop = age < 0.6 ? 0.6 + 0.4 * easeOutBack(age / 0.6) : 1;
  if (o.t === 'plot') {
    drawSprite('plot', c.x, bottom + 6, TW * 1.04);
    if (onDeed(o.x, o.y)) { diamond(ctx, o.x + 0.1, o.y + 0.1, 0.8, 0.8); ctx.strokeStyle = 'rgba(34,211,238,.5)'; ctx.lineWidth = 2; ctx.stroke(); }
    const st = cropStage(o);
    if (st >= 0) {
      const cd = CROPS[o.crop!]; const sp = st === 0 ? 'sprout' : st === 1 ? cd.grow : o.crop!;
      const ww = st === 0 ? 0.2 : st === 1 ? 0.3 : 0.36;
      const pts = [[0.3, 0.3], [0.72, 0.3], [0.3, 0.72], [0.72, 0.72]];
      for (const [a, bb] of pts) {
        const p = iso(o.x + a, o.y + bb); const sway = st === 2 ? Math.sin(W.t * 2.2 + a * 5 + bb * 3) * 0.05 : 0;
        const bounce = st === 2 ? 1 + Math.sin(W.t * 4 + a * 7) * 0.03 : 1;
        drawSprite(sp, p.x, p.y + 8, TW * ww * (st === 0 ? 0.9 + 0.1 * cropProgress(o) / 0.45 : 1), { rot: sway, sy: bounce });
      }
      if (st === 2 && Math.random() < 0.04) sparks(c.x + (Math.random() - .5) * 60, c.y - 30, 1, '#fff6a0');
    }
  } else if (o.t === 'pen') {
    diamond(ctx, o.x + 0.06, o.y + 0.06, o.w - 0.12, o.h - 0.12); ctx.fillStyle = '#6cbf3a'; ctx.fill();
    diamond(ctx, o.x + 0.2, o.y + 0.2, o.w - 0.4, o.h - 0.4); ctx.fillStyle = '#7fd148'; ctx.fill();
    drawSprite('pen', c.x, bottom + 4, dw * 1.0 * pop);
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
    drawSprite(b.sprite, c.x, bottom + 6, width * pop, { sy: working ? 1 + Math.sin(W.t * 8) * 0.012 : 1 });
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
    const x = i + a, y = j + b; if (x < 0 || y < 0 || x >= MAP || y >= MAP) return false;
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
const easeInOut = (x: number) => x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;

let last = performance.now();
export function frame() {
  const tnow = performance.now(); const dt = Math.min(0.05, (tnow - last) / 1000); last = tnow; W.t += dt;
  const ctx = W.ctx;
  if (W.camTween) { const T = W.camTween; T.t += dt; const k = easeInOut(Math.min(1, T.t / T.d)); W.cam.x = T.fx + (T.tx - T.fx) * k; W.cam.y = T.fy + (T.ty - T.fy) * k; W.cam.z = T.fz + (T.tz - T.fz) * k; if (T.t >= T.d) W.camTween = null; }
  stepAgents(dt);
  ctx.setTransform(W.dpr, 0, 0, W.dpr, 0, 0);
  const bg = ctx.createLinearGradient(0, 0, 0, W.vh); bg.addColorStop(0, '#f6a15c'); bg.addColorStop(0.5, '#d9683c'); bg.addColorStop(1, '#a8432a');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W.vw, W.vh);
  ctx.setTransform(W.dpr * W.cam.z, 0, 0, W.dpr * W.cam.z, W.dpr * (W.vw / 2 - W.cam.x * W.cam.z), W.dpr * (W.vh / 2 - W.cam.y * W.cam.z));
  drawGround(ctx);
  if (W.highlight && performance.now() < W.highlight.until) { diamond(ctx, W.highlight.i, W.highlight.j); ctx.fillStyle = `rgba(255,255,255,${0.25 + 0.2 * Math.sin(W.t * 8)})`; ctx.fill(); }
  // depth-sorted objects + agents
  const list: { d: number; f: () => void }[] = [];
  for (const o of S.objects) list.push({ d: o.x + o.w - 1 + o.y + o.h - 1 + 0.5, f: () => drawObj(ctx, o) });
  for (const a of W.agents) { const i = a.fi + (a.ti - a.fi) * a.t, j = a.fj + (a.tj - a.fj) * a.t; list.push({ d: i + j + 0.6, f: () => drawAgent(a) }); }
  list.sort((a, b) => a.d - b.d).forEach(e => e.f());
  drawPlacement(ctx);
  drawLockedLabels(ctx);
  drawBubbles(ctx);
  if (W.pointerHint) { const p = iso(W.pointerHint.i + 0.5, W.pointerHint.j + 0.5); const yy = p.y - 60 - Math.abs(Math.sin(W.t * 4)) * 22; ctx.font = '54px serif'; ctx.textAlign = 'center'; ctx.fillText('👇', p.x, yy); }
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
  for (const d of W.dust) { d.x += d.vx * dt; d.y += d.vy * dt + Math.sin(W.t + d.r) * 0.2; if (d.x > W.vw + 10) Object.assign(d, newDust()); ctx.fillStyle = `rgba(255,190,150,${d.a})`; ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, 7); ctx.fill(); }
  for (const c of W.confetti) { c.vy += 600 * dt; c.vx *= 0.99; c.x += c.vx * dt; c.y += c.vy * dt; c.rot += c.vr * dt; ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.rot); ctx.fillStyle = c.c; ctx.fillRect(-c.r, -c.r / 2, c.r * 2, c.r); ctx.restore(); }
  W.confetti = W.confetti.filter(c => c.y < W.vh + 30);
  requestAnimationFrame(frame);
}

// ---------- input ----------
function setupInput() {
  const cv = W.canvas; const pts = new Map<number, { x: number; y: number }>();
  let start = { x: 0, y: 0 }, moved = false, pinch0 = 0, z0 = 1, camStart = { x: 0, y: 0 };
  cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) { start = { x: e.clientX, y: e.clientY }; moved = false; camStart = { ...W.cam }; }
    if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); z0 = W.cam.z; moved = true; } });
  cv.addEventListener('pointermove', e => { if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) { const [a, b] = [...pts.values()]; W.cam.z = clampZ(z0 * Math.hypot(a.x - b.x, a.y - b.y) / pinch0); return; }
    const dx = e.clientX - start.x, dy = e.clientY - start.y; if (Math.hypot(dx, dy) > 8) moved = true;
    if (moved) { W.camTween = null; W.cam.x = camStart.x - dx / W.cam.z; W.cam.y = camStart.y - dy / W.cam.z; clampCam(); } });
  const up = (e: PointerEvent) => { const was = pts.has(e.pointerId); pts.delete(e.pointerId); if (!was) return;
    if (pts.size === 0 && !moved) tap(e.clientX, e.clientY); if (pts.size === 1) { const p = [...pts.values()][0]; start = p; camStart = { ...W.cam }; } };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', e => { e.preventDefault(); W.cam.z = clampZ(W.cam.z * (e.deltaY < 0 ? 1.1 : 0.9)); }, { passive: false });
}
function clampCam() { const c = iso(MAP / 2, MAP / 2); const lim = MAP * TW / 2; W.cam.x = Math.max(c.x - lim, Math.min(c.x + lim, W.cam.x)); W.cam.y = Math.max(c.y - lim * 0.6, Math.min(c.y + lim * 0.6, W.cam.y)); }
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
