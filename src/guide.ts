/** First-time guided onboarding for levels 1–2 (through level 3).
 *  One short instruction at a time, spotlight + pointing hand on the exact target,
 *  advances only when the player does the action, adapts if they already did it. */
import { A, BUILDINGS, CROPS, ITEMS, ItemKey, LEVELS, LEVEL_XP } from './data';
import { S, save, now, TIME_SCALE, Obj, count, labObj, hasItems, DAILY, makeOrder, fillOrders, ensureDaily, addCoins, on, emit, isRevealed, population } from './state';
import { W, focusOn, iso, objCenter, w2s, reveal } from './world';

const $ = (s: string) => document.querySelector(s) as HTMLElement | null;
const $$ = (s: string) => [...document.querySelectorAll(s)] as HTMLElement[];
const ic = (n: string, cls = 'ic') => `<img class="${cls}" src="${A(n)}" alt="" draggable="false">`;

export type TargetKind = 'el' | 'obj' | 'tool' | 'wait' | 'none';
export interface GuideTarget { kind: TargetKind; sel?: string; obj?: Obj; pad?: number }
export interface GuideStep {
  id: string;
  short: string;
  text: string;
  icon: string;
  /** True once this step's action is already done (used to skip / adapt). */
  done: () => boolean;
  /** Dynamic instruction (optional). */
  textNow?: () => string;
  target: () => GuideTarget;
  setup?: () => void;
  /** Free speed-up is offered on this step. */
  canSpeed?: () => boolean;
  speed?: () => void;
  /** Numeric tutorial stage kept in S.tutorial for older saves / checks. */
  stage: number;
}

const sheetName = () => ($('#sheet')?.classList.contains('show') ? ($('#sheet')!.dataset.name || '') : '');
const sheetOn = (name: string) => sheetName() === name;
const tabOn = (t: string) => !!$(`#sheet.show [data-a="tab"][data-t="${t}"].on`);
const placing = (t?: string) => !!W.place && (!t || W.place.t === t);
const plots = () => S.objects.filter(o => o.t === 'plot');
const emptyPlots = () => plots().filter(o => !o.crop);
const growing = () => { const t = now(); return plots().filter(o => o.crop && o.plantedAt && t < o.plantedAt + (o.growMs || 0)); };
const ripe = () => { const t = now(); return plots().filter(o => o.crop && o.plantedAt && t >= o.plantedAt + (o.growMs || 0)); };
const seen = (k: string) => !!(S.guideSeen || []).includes(k);
export function markGuide(k: string) {
  S.guideSeen ||= [];
  if (!S.guideSeen.includes(k)) { S.guideSeen.push(k); save(); }
}
const toolKind = () => { const el = $('#tool'); if (!el?.classList.contains('show')) return ''; return el.classList.contains('sickle') ? 'sickle' : el.classList.contains('seed') ? 'seed' : 'tool'; };
const hungryPen = () => S.objects.find(o => o.t === 'pen' && !o.milkAt);
const readyPen = () => { const t = now(); return S.objects.find(o => o.t === 'pen' && o.milkAt && t >= o.milkAt); };
const waitingPen = () => { const t = now(); return S.objects.find(o => o.t === 'pen' && o.milkAt && t < o.milkAt); };

function ensureWheatOrder() {
  fillOrders();
  if (!S.orders.some(o => o.req.wheat && (o.req.wheat || 0) <= (S.items.wheat || 0) + 4)) {
    S.orders.unshift({ id: S.nextId++, req: { wheat: Math.min(2, Math.max(1, S.items.wheat || 2)) }, coins: 60, xp: 10, mars: 2, from: 'Phobos Station', readyAt: 0 });
    S.orders = S.orders.slice(0, 3);
    save();
  }
}
function ripeableOrder() {
  ensureWheatOrder();
  return S.orders.find(o => o.readyAt <= now() && hasItems(o.req));
}
function speedCrops() {
  const t = now();
  for (const o of plots()) if (o.crop && o.plantedAt) o.plantedAt = t - (o.growMs || 0);
  save(); emit('hud');
}
function speedMilk() {
  for (const o of S.objects) if (o.t === 'pen' && o.milkAt) o.milkAt = now();
  save(); emit('hud');
}
function speedJob() {
  const t = now();
  for (const o of S.objects) if (o.queue) o.queue.forEach(q => { if (q.endAt > t) q.endAt = t; });
  save(); emit('hud');
}

/** Fast timers for first-time crops / milk / jobs while the guide is running (through level 3). */
export function guideFast(): boolean { return isGuiding() && S.level <= 3; }
export function guideFastMs(base: number): number { return guideFast() ? Math.min(base, 6000 / TIME_SCALE) : base; }

function focusObj(o: Obj, lift = 40) { const c = objCenter(o); focusOn(c.x, c.y - lift); W.pointerHint = { i: o.x + (o.w || 1) / 2, j: o.y + (o.h || 1) / 2 }; }

const STEPS: GuideStep[] = [
  {
    id: 'plant', stage: 0, short: 'Tap a farm plot', icon: 'sprout',
    text: 'Welcome to Mars, Commander. Tap an empty <b>farm plot</b> to plant your first crop.',
    done: () => sheetOn('plant') || plots().some(o => !!o.crop) || S.stats.harvested > 0,
    target: () => { const o = emptyPlots()[0] || plots()[0]; return { kind: 'obj', obj: o }; },
    setup: () => { const o = emptyPlots()[0]; if (o) focusObj(o); },
  },
  {
    id: 'pick-wheat', stage: 0, short: 'Plant wheat', icon: 'wheat',
    text: 'Tap <b>Wheat</b>. It plants the whole field at once, and the first harvest grows extra fast.',
    done: () => plots().some(o => !!o.crop) || S.stats.harvested > 0,
    target: () => sheetOn('plant') ? { kind: 'el', sel: '#sheet.show button.seed[data-c="wheat"]', pad: 10 } : { kind: 'obj', obj: emptyPlots()[0] || plots()[0] },
  },
  {
    id: 'seed-drag', stage: 0, short: 'Plant the field', icon: 'i_seedbag',
    text: 'Drag the <b>seed bag</b> across any empty plots, or tap it to plant the whole field.',
    done: () => emptyPlots().length === 0 || plots().filter(o => !!o.crop).length >= 2 || S.stats.harvested > 0,
    target: () => toolKind() === 'seed' ? { kind: 'tool', pad: 8 } : { kind: 'obj', obj: emptyPlots()[0] },
  },
  {
    id: 'grow', stage: 1, short: 'Wheat is growing', icon: 'i_timer',
    text: 'Wheat is growing. The first harvest is quick — wait a few seconds, or tap <b>Speed up</b>.',
    done: () => ripe().length > 0 || S.stats.harvested > 0,
    canSpeed: () => growing().length > 0,
    speed: speedCrops,
    target: () => { const o = growing()[0] || ripe()[0] || plots()[0]; return { kind: 'obj', obj: o }; },
    setup: () => { const o = growing()[0]; if (o) focusObj(o); },
  },
  {
    id: 'harvest', stage: 1, short: 'Harvest wheat', icon: 'wheat',
    text: 'The wheat is golden! <b>Tap a ripe field</b> to harvest it.',
    done: () => S.stats.harvested > 0,
    target: () => { const o = ripe()[0] || plots().find(p => p.crop); return { kind: 'obj', obj: o }; },
    setup: () => { const o = ripe()[0]; if (o) focusObj(o); },
  },
  {
    id: 'sickle', stage: 1, short: 'Harvest the field', icon: 'i_sickle',
    text: 'Drag the <b>sickle</b> across the other ripe plots, or tap it to harvest them all.',
    done: () => seen('sickled') || S.stats.harvested >= 8,
    target: () => toolKind() === 'sickle' ? { kind: 'tool', pad: 8 } : { kind: 'obj', obj: ripe()[0] },
  },
  {
    id: 'deliver-open', stage: 2, short: 'Open Missions', icon: 'hf_drone',
    text: 'Open <b>Missions</b> to send a drone delivery. Deliveries pay coins and XP.',
    done: () => sheetOn('missions') || S.stats.deliveries > 0 || seen('drone-sent'),
    setup: ensureWheatOrder,
    target: () => ({ kind: 'el', sel: '#nav [data-nav="missions"]', pad: 8 }),
  },
  {
    id: 'deliver', stage: 2, short: 'Send a delivery', icon: 'hf_drone',
    text: 'Tap <b>Deliver</b> on the ready order. A drone will fly it out from Colony HQ.',
    textNow: () => S.stats.deliveries > 0 ? 'Delivery complete!' : (sheetOn('missions') && $$('#sheet.show [data-a="deliver"]:not([disabled])').length ? 'Tap <b>Deliver</b> on the ready order.' : (ripeableOrder() ? 'Open <b>Missions</b> and tap <b>Deliver</b>.' : 'Harvest a little more wheat, then deliver it from <b>Missions</b>.')),
    done: () => S.stats.deliveries > 0 || seen('drone-sent'),
    setup: () => { ensureWheatOrder(); if (!sheetOn('missions') && ripeableOrder()) { /* player must tap Missions — already a target fallback */ } },
    target: () => {
      if (sheetOn('missions')) {
        const btn = $('#sheet.show [data-a="deliver"]:not([disabled])') || $('#sheet.show [data-a="tab"][data-t="deliveries"]');
        if (btn) return { kind: 'el', sel: btn.hasAttribute('data-o') ? `#sheet.show [data-a="deliver"][data-o="${btn.dataset.o}"]` : '#sheet.show [data-a="deliver"]:not([disabled]), #sheet.show [data-a="tab"][data-t="deliveries"]', pad: 8 };
      }
      if (ripeableOrder()) return { kind: 'el', sel: '#nav [data-nav="missions"]', pad: 8 };
      const o = ripe()[0] || emptyPlots()[0] || growing()[0];
      return o ? { kind: 'obj', obj: o } : { kind: 'el', sel: '#nav [data-nav="missions"]', pad: 8 };
    },
  },
  {
    id: 'farm-again', stage: 2, short: 'Reach Level 2', icon: 'i_star',
    text: 'Plant and harvest once more to reach <b>Level 2</b>. Tap an empty field — it will plant wheat automatically.',
    textNow: () => {
      if (S.level >= 2) return 'Level 2 reached!';
      if (ripe().length) return 'Tap a <b>ripe field</b>, then use the sickle to harvest.';
      if (growing().length) return 'Wheat is growing. Wait, or tap <b>Speed up</b>.';
      return 'Tap an empty field to plant more wheat and reach <b>Level 2</b>.';
    },
    done: () => S.level >= 2,
    canSpeed: () => growing().length > 0 && S.level < 2,
    speed: speedCrops,
    target: () => {
      if (ripe().length) return toolKind() === 'sickle' ? { kind: 'tool', pad: 8 } : { kind: 'obj', obj: ripe()[0] };
      if (emptyPlots().length && toolKind() === 'seed') return { kind: 'tool', pad: 8 };
      if (emptyPlots().length && !growing().length) return { kind: 'obj', obj: emptyPlots()[0] };
      if (growing().length) return { kind: 'obj', obj: growing()[0] };
      return { kind: 'obj', obj: emptyPlots()[0] || plots()[0] };
    },
  },
  {
    id: 'level-2', stage: 2, short: 'Level 2', icon: 'i_star',
    text: 'You reached <b>Level 2</b>! Tap <b>Continue</b> to claim your reward and see a new region open.',
    textNow: () => sheetOn('levelup') ? 'You reached <b>Level 2</b>! Tap <b>Continue</b> to claim your reward.' : (document.body.classList.contains('cinematic') || reveal.zone >= 0 ? 'A new region is opening under the dust. Watch the map reveal.' : 'New land is open. Onwards!'),
    done: () => seen('lvl-2') || S.level >= 3,
    target: () => sheetOn('levelup') ? { kind: 'el', sel: '#sheet.show [data-a="lvl-next"]', pad: 10 } : { kind: 'none' },
  },
  {
    id: 'map', stage: 10, short: 'Look at the map', icon: 'i_map',
    text: 'A new region just opened under the dust. Tap the <b>Map</b> to see what is coming as you level up.',
    done: () => (seen('map') && !sheetOn('map')) || count('pen') > 0 || !!labObj() || S.level >= 3,
    target: () => sheetOn('map') ? { kind: 'el', sel: '#sheet.show [data-a="close"]', pad: 8 } : { kind: 'el', sel: '#side [data-a="map"]', pad: 8 },
  },
  {
    id: 'build-pen', stage: 10, short: 'Build a Goat Pen', icon: 'goat',
    text: 'Level 2 unlocks goats. Tap <b>Build</b>, open the <b>Farm</b> tab, and place a <b>Goat Pen</b>.',
    textNow: () => {
      if (count('pen')) return 'Goat Pen built!';
      if (placing('pen')) return 'Move the pen if you like, then tap the <b>check</b> to place it.';
      if (sheetOn('build') && tabOn('farm')) return 'Tap <b>Goat Pen</b> to place it on your land.';
      if (sheetOn('build')) return 'Open the <b>Farm</b> tab, then choose <b>Goat Pen</b>.';
      return 'Tap <b>Build</b>, open the <b>Farm</b> tab, and place a <b>Goat Pen</b>.';
    },
    done: () => count('pen') > 0,
    target: () => {
      if (placing('pen')) return { kind: 'el', sel: '#placebar.show [data-a="place-ok"]', pad: 8 };
      if (sheetOn('build') && tabOn('farm')) return { kind: 'el', sel: '#sheet.show [data-a="build"][data-b="pen"]', pad: 8 };
      if (sheetOn('build')) return { kind: 'el', sel: '#sheet.show [data-a="tab"][data-t="farm"]', pad: 8 };
      return { kind: 'el', sel: '#buildBtn', pad: 8 };
    },
  },
  {
    id: 'feed', stage: 10, short: 'Feed the goats', icon: 'goat',
    text: 'Your goats are hungry. Tap the <b>goat pen</b> to feed them wheat. The first milk comes quickly.',
    done: () => !!S.objects.some(o => o.t === 'pen' && !!o.milkAt) || (S.stats.milk || 0) > 0,
    target: () => {
      const o = hungryPen() || S.objects.find(x => x.t === 'pen');
      return o ? { kind: 'obj', obj: o } : { kind: 'none' };
    },
    setup: () => { const o = hungryPen(); if (o) focusObj(o, 60); },
  },
  {
    id: 'milk', stage: 10, short: 'Collect milk', icon: 'milk',
    text: 'Milk is on the way. Wait a moment, or tap <b>Speed up</b>, then tap the pen to collect it.',
    textNow: () => readyPen() ? 'Milk is ready! Tap the <b>goat pen</b> to collect it.' : 'Milk is on the way. Wait, or tap <b>Speed up</b>.',
    done: () => (S.stats.milk || 0) > 0,
    canSpeed: () => !!waitingPen(),
    speed: speedMilk,
    target: () => { const o = readyPen() || waitingPen() || S.objects.find(x => x.t === 'pen'); return o ? { kind: 'obj', obj: o } : { kind: 'none' }; },
  },
  {
    id: 'build-lab', stage: 10, short: 'Build a Research Lab', icon: 'lab',
    text: 'Tap <b>Build</b>, open the <b>Tech</b> tab, and place a <b>Research Lab</b>. It makes Research Points over time.',
    textNow: () => {
      if (labObj()) return 'Research Lab built!';
      if (placing('lab')) return 'Tap the <b>check</b> to place your Research Lab.';
      if (sheetOn('build') && tabOn('tech')) return 'Tap <b>Research Lab</b> to place it.';
      if (sheetOn('build')) return 'Open the <b>Tech</b> tab, then choose <b>Research Lab</b>.';
      return 'Tap <b>Build</b>, open the <b>Tech</b> tab, and place a <b>Research Lab</b>.';
    },
    done: () => !!labObj(),
    target: () => {
      if (placing('lab')) return { kind: 'el', sel: '#placebar.show [data-a="place-ok"]', pad: 8 };
      if (sheetOn('build') && tabOn('tech')) return { kind: 'el', sel: '#sheet.show [data-a="build"][data-b="lab"]', pad: 8 };
      if (sheetOn('build')) return { kind: 'el', sel: '#sheet.show [data-a="tab"][data-t="tech"]', pad: 8 };
      return { kind: 'el', sel: '#buildBtn', pad: 8 };
    },
  },
  {
    id: 'research-open', stage: 11, short: 'Open the Tech Tree', icon: 'i_rp',
    text: 'Tap your <b>Research Lab</b> to open the Tech Tree.',
    done: () => sheetOn('research') || !!S.research.active || S.research.done.length > 0,
    target: () => sheetOn('research') ? { kind: 'none' } : { kind: 'obj', obj: labObj() },
    setup: () => { const l = labObj(); if (l) focusObj(l, 80); },
  },
  {
    id: 'research-start', stage: 11, short: 'Start research', icon: 'i_rp',
    text: 'Start your first research: <b>Hydroponic Soil</b>. It makes crops grow faster.',
    done: () => !!S.research.active || S.research.done.length > 0,
    target: () => {
      if (sheetOn('research')) {
        if ($('#sheet.show [data-a="tech-start"][data-t="agri1"]:not([disabled])')) return { kind: 'el', sel: '#sheet.show [data-a="tech-start"][data-t="agri1"]', pad: 8 };
        return { kind: 'el', sel: '#sheet.show [data-a="tech-sel"][data-t="agri1"]', pad: 8 };
      }
      return { kind: 'obj', obj: labObj() };
    },
  },
  {
    id: 'claim-daily', stage: 11, short: 'Claim a mission', icon: 'i_target',
    text: 'A daily mission is ready. Open <b>Missions</b>, go to <b>Daily Crypto</b>, and claim your reward.',
    textNow: () => {
      if (claimedAny()) return 'Reward claimed!';
      if (sheetOn('missions') && tabOn('daily')) return 'Tap <b>Claim</b> on the finished mission.';
      if (sheetOn('missions')) return 'Open the <b>Daily Crypto</b> tab, then claim a finished mission.';
      return 'Open <b>Missions</b>, go to <b>Daily Crypto</b>, and claim your reward.';
    },
    done: () => claimedAny() || !claimableAny(),
    target: () => {
      if (sheetOn('missions') && tabOn('daily')) {
        const b = $('#sheet.show [data-a="claim-daily"]:not([disabled])');
        if (b) return { kind: 'el', sel: `#sheet.show [data-a="claim-daily"][data-k="${b.dataset.k}"]`, pad: 8 };
      }
      if (sheetOn('missions')) return { kind: 'el', sel: '#sheet.show [data-a="tab"][data-t="daily"]', pad: 8 };
      return { kind: 'el', sel: '#nav [data-nav="missions"]', pad: 8 };
    },
  },
  {
    id: 'reach-3', stage: 11, short: 'Reach Level 3', icon: 'i_star',
    text: 'Keep farming, feeding goats and sending deliveries to reach <b>Level 3</b>. The next building — the Bakery — unlocks there.',
    textNow: () => {
      if (S.level >= 3) return 'Level 3 reached!';
      const need = LEVEL_XP[2] - S.xp;
      if (ripe().length) return `Harvest ripe crops to earn XP (${need} XP to Level 3).`;
      if (growing().length) return `Crops are growing. Wait, or tap <b>Speed up</b> (${need} XP to Level 3).`;
      if (ripeableOrder()) return `A drone order is ready. Open <b>Missions</b> and deliver it (${need} XP to Level 3).`;
      if (readyPen()) return 'Collect milk from the goat pen for extra XP.';
      if (hungryPen() && (S.items.wheat >= 2 || S.items.corn >= 1)) return 'Feed the goats, then collect milk for extra XP.';
      return `Tap an empty field to plant, then harvest and deliver to reach <b>Level 3</b> (${need} XP to go).`;
    },
    done: () => S.level >= 3,
    canSpeed: () => growing().length > 0 && S.level < 3,
    speed: speedCrops,
    target: () => {
      if (ripe().length) return toolKind() === 'sickle' ? { kind: 'tool', pad: 8 } : { kind: 'obj', obj: ripe()[0] };
      if (emptyPlots().length && toolKind() === 'seed') return { kind: 'tool', pad: 8 };
      if (growing().length && !emptyPlots().length) return { kind: 'obj', obj: growing()[0] };
      if (emptyPlots().length && !growing().length) return { kind: 'obj', obj: emptyPlots()[0] };
      if (growing().length) return { kind: 'obj', obj: growing()[0] };
      if (ripeableOrder()) {
        if (sheetOn('missions')) {
          const btn = $('#sheet.show [data-a="deliver"]:not([disabled])');
          if (btn) return { kind: 'el', sel: `#sheet.show [data-a="deliver"][data-o="${btn.dataset.o}"]`, pad: 8 };
          return { kind: 'el', sel: '#sheet.show [data-a="tab"][data-t="deliveries"]', pad: 8 };
        }
        return { kind: 'el', sel: '#nav [data-nav="missions"]', pad: 8 };
      }
      if (readyPen()) return { kind: 'obj', obj: readyPen()! };
      if (hungryPen() && (S.items.wheat >= 2 || S.items.corn >= 1)) return { kind: 'obj', obj: hungryPen()! };
      return { kind: 'obj', obj: emptyPlots()[0] || plots()[0] };
    },
  },
  {
    id: 'level-3', stage: 11, short: 'Level 3', icon: 'i_star',
    text: 'You reached <b>Level 3</b> — bakeries unlock! Tap <b>Continue</b>.',
    textNow: () => sheetOn('levelup') ? 'You reached <b>Level 3</b> — bakeries unlock! Tap <b>Continue</b>.' : (document.body.classList.contains('cinematic') || reveal.zone >= 0 ? 'A new region is opening under the dust.' : 'Level 3 is yours!'),
    done: () => seen('lvl-3') || S.level >= 4,
    target: () => sheetOn('levelup') ? { kind: 'el', sel: '#sheet.show [data-a="lvl-next"]', pad: 10 } : { kind: 'none' },
  },
  {
    id: 'build-bakery', stage: 11, short: 'Build a Bakery', icon: 'bakery',
    text: 'Tap <b>Build</b>, open <b>Factories</b>, and place a <b>Bakery</b>. It turns wheat into bread.',
    textNow: () => {
      if (count('bakery')) return 'Bakery built!';
      if (placing('bakery')) return 'Tap the <b>check</b> to place your Bakery.';
      if (sheetOn('build') && tabOn('production')) return 'Tap <b>Bakery</b> to place it.';
      if (sheetOn('build')) return 'Open the <b>Factories</b> tab, then choose <b>Bakery</b>.';
      return 'Tap <b>Build</b>, open <b>Factories</b>, and place a <b>Bakery</b>.';
    },
    done: () => count('bakery') > 0,
    target: () => {
      if (placing('bakery')) return { kind: 'el', sel: '#placebar.show [data-a="place-ok"]', pad: 8 };
      if (sheetOn('build') && tabOn('production')) return { kind: 'el', sel: '#sheet.show [data-a="build"][data-b="bakery"]', pad: 8 };
      if (sheetOn('build')) return { kind: 'el', sel: '#sheet.show [data-a="tab"][data-t="production"]', pad: 8 };
      return { kind: 'el', sel: '#buildBtn', pad: 8 };
    },
  },
  {
    id: 'bake', stage: 11, short: 'Bake bread', icon: 'bread',
    text: 'Tap the <b>Bakery</b>, then <b>Produce Bread</b>. The first loaf is quick.',
    textNow: () => {
      if ((S.items.bread || 0) > 0 || S.stats.produced > 0) return 'Bread is on the way — well done, Commander!';
      if ((S.items.wheat || 0) < 3) return 'The Bakery needs 3 wheat. Plant and harvest a field, then come back.';
      if (sheetOn('factory')) return 'Tap <b>Produce Bread</b> to start your first loaf.';
      return 'Tap the <b>Bakery</b>, then <b>Produce Bread</b>.';
    },
    done: () => S.stats.produced > 0 || S.objects.some(o => o.t === 'bakery' && (o.queue?.length || 0) > 0) || (S.items.bread || 0) > 0,
    canSpeed: () => S.objects.some(o => o.queue?.some(q => q.endAt > now())),
    speed: speedJob,
    target: () => {
      if ((S.items.wheat || 0) < 3 && !sheetOn('factory')) {
        if (ripe().length) return { kind: 'obj', obj: ripe()[0] };
        if (growing().length) return { kind: 'obj', obj: growing()[0] };
        if (emptyPlots().length) return { kind: 'obj', obj: emptyPlots()[0] };
      }
      if (sheetOn('factory')) return { kind: 'el', sel: '#sheet.show [data-a="job"]', pad: 8 };
      const b = S.objects.find(o => o.t === 'bakery');
      return b ? { kind: 'obj', obj: b } : { kind: 'el', sel: '#buildBtn', pad: 8 };
    },
    setup: () => { const b = S.objects.find(o => o.t === 'bakery'); if (b) focusObj(b, 80); },
  },
];

function claimedAny() { ensureDaily(); return DAILY.some(d => S.daily.claimed[d.key]); }
function claimableAny() {
  ensureDaily();
  return DAILY.some(d => (!d.level || S.level >= d.level) && (S.daily.prog[d.key] || 0) >= d.goal && !S.daily.claimed[d.key]);
}

const OLD: Record<number, string> = { 0: 'plant', 1: 'harvest', 2: 'deliver-open', 3: 'done', 10: 'build-lab', 11: 'research-open', 12: 'done', 99: 'done' };

export function migrateGuide() {
  if (!S.guide) S.guide = OLD[S.tutorial] || (S.tutorial >= 99 ? 'done' : 'plant');
  if (!S.guideSeen) S.guideSeen = [];
}

export function isGuiding(): boolean {
  migrateGuide();
  if (S.guideReplay) return S.guide !== 'done';
  return S.guide !== 'done';
}
export function guideDone(): boolean { migrateGuide(); return S.guide === 'done' && !S.guideReplay; }

function ack(id: string) { return (S.guideAck || []).includes(id); }

/** First incomplete step (or, in replay, the next un-acked step). */
export function currentStep(): GuideStep | null {
  migrateGuide();
  if (S.guide === 'done' && !S.guideReplay) return null;
  if (S.guideReplay) {
    const i = STEPS.findIndex(s => s.id === S.guide);
    const from = i < 0 ? 0 : i;
    for (let k = from; k < STEPS.length; k++) {
      const s = STEPS[k];
      if (!ack(s.id)) return s;
    }
    return null;
  }
  // Adapt: first step whose action is not done. Never softlock on a stale id.
  for (const s of STEPS) if (!s.done()) return s;
  return null;
}

export function skipGuide() {
  S.guide = 'done'; S.tutorial = 99; S.guideReplay = false; S.guideAck = [];
  save(); renderGuide(); emit('hud');
}

export function replayGuide() {
  S.guideReplay = true; S.guideAck = []; S.guide = STEPS[0].id; S.tutorial = 0;
  save(); renderGuide(); emit('hud');
}

function finishGuide() {
  const wasReplay = !!S.guideReplay;
  S.guide = 'done'; S.tutorial = 99; S.guideReplay = false; S.guideAck = [];
  save(); renderGuide(); emit('hud');
  if (!wasReplay) setTimeout(() => { addCoins(100, 'Tutorial reward'); emit('toast', 'Guide complete! +100 coins. Keep growing your colony.', 'mission'); }, 500);
}

function closeIfBlocking(t: GuideTarget | null, stepChanged = false) {
  if (!t) return;
  const n = sheetName();
  if (!n || n === 'levelup' || n === 'finale') return;
  // World / tool targets can't be reached through a sheet (except the plant/factory/research sheets those steps use)
  if (t.kind === 'obj' || t.kind === 'tool' || t.kind === 'wait') { emit('guide-close'); return; }
  // A new step that points at the bottom bar / Build button while the previous step's sheet is still open:
  // on phones the sheet covers the bar, so the spotlit button could not be tapped. Close it once, on the step change.
  if (stepChanged && t.kind === 'el' && t.sel && !t.sel.startsWith('#sheet') && !t.sel.startsWith('#placebar')) { const sel = t.sel, step = S.guide; setTimeout(() => { const el = $(sel); if (S.guide === step && sheetName() === n && el && !el.closest('#sheet')) emit('guide-close'); }, 900); }
}
function applyStep(s: GuideStep | null) {
  if (!s) { if (S.guide !== 'done') finishGuide(); return; }
  if (S.guide !== s.id) {
    S.guide = s.id; S.tutorial = s.stage;
    try { s.setup?.(); } catch {}
    try { const t = s.target(); closeIfBlocking(t, true); } catch {}
    save();
  }
}

export function guideTick() {
  if (document.body.classList.contains('cinematic')) return;
  migrateGuide();
  if (guideDone()) { updateGoal(); positionOverlay(null); return; }
  const s = currentStep();
  applyStep(s);
  // Replay: if the action is already done, the player taps Next (we don't auto-skip so they can read).
  if (s && !S.guideReplay && s.done()) {
    // just resolved — re-enter to pick the next
    const n = currentStep();
    applyStep(n);
  }
  if (S.stats.harvested >= 2 && ripe().length === 0 && !seen('sickled') && (S.guide === 'sickle' || S.guide === 'harvest' || S.guide === 'farm-again' || S.guide === 'deliver' || S.guide === 'deliver-open')) markGuide('sickled');
  const live = currentStep();
  if (live) { try { closeIfBlocking(live.target()); } catch {} }
  if ($('#tutorial')?.dataset.step !== (live?.id || '') || !$('#tutorial')?.classList.contains('show')) renderGuide();
  else {
    // live text / target updates (farm-again, reach-3)
    const cur = currentStep();
    if (cur) {
      const p = $('#tutorial .tut-b p');
      const t = cur.textNow ? cur.textNow() : cur.text;
      if (p && p.innerHTML !== t) { p.innerHTML = t; ovKey = ''; }
      const spd = $('#tutorial [data-a="guide-speed"]') as HTMLElement | null;
      if (spd) { const d = cur.canSpeed?.() ? '' : 'none'; if (spd.style.display !== d) { spd.style.display = d; ovKey = ''; } }
    }
  }
  positionOverlay(currentStep());
}

let lastHtml = '';
export function renderGuide() {
  migrateGuide(); ovKey = '';
  const el = $('#tutorial'); if (!el) return;
  const s = currentStep();
  applyStep(s);
  document.body.classList.toggle('guiding', !!s);
  document.body.classList.toggle('guide-done', guideDone());
  if (!s) {
    el.classList.add('swap');
    setTimeout(() => { el.classList.remove('show', 'swap'); el.innerHTML = ''; delete el.dataset.step; }, 260);
    W.pointerHint = null;
    positionOverlay(null);
    updateGoal();
    document.querySelectorAll('[data-guide-target]').forEach(n => n.removeAttribute('data-guide-target'));
    $('#buildBtn')?.classList.remove('pulse');
    document.querySelector('[data-nav="missions"]')?.classList.remove('pulse');
    return;
  }
  const text = s.textNow ? s.textNow() : s.text;
  const showNext = !!S.guideReplay && s.done();
  const showSpeed = !showNext && !!s.canSpeed?.();
  const html = `${ic('w_cmd_0', 'tut-av')}<div class="tut-b">
    <b class="tut-n">Commander Nova · Colony guide</b>
    <p>${text}</p>
    <div class="tut-acts">
      ${s.canSpeed && !showNext ? `<button class="btn primary xs" data-a="guide-speed"${showSpeed ? '' : ' style="display:none"'}>${ic('i_bolt', 'ic sm')} Speed up</button>` : ''}
      ${showNext ? `<button class="btn primary xs" data-a="guide-next">Next</button>` : ''}
      <button class="skip" data-a="tut-skip">Skip guide</button>
    </div>
  </div>`;
  const same = el.dataset.step === s.id && el.classList.contains('show');
  if (same && lastHtml === html) { positionOverlay(s); return; }
  lastHtml = html;
  const swap = () => { el.innerHTML = html; el.dataset.step = s.id; el.classList.remove('swap'); el.classList.add('show'); positionOverlay(s); };
  if (el.classList.contains('show') && el.dataset.step !== s.id) { el.classList.add('swap'); setTimeout(swap, 220); } else swap();
  try { s.setup?.(); } catch {}
  positionOverlay(s);
  updateGoal();
}

export function guideNext() {
  const s = currentStep();
  if (!s) { finishGuide(); return; }
  S.guideAck ||= [];
  if (!S.guideAck.includes(s.id)) S.guideAck.push(s.id);
  // If replaying and this was the last, finish. Otherwise jump to the next id.
  const i = STEPS.findIndex(x => x.id === s.id);
  const n = STEPS[i + 1];
  if (!n) { finishGuide(); return; }
  S.guide = n.id; S.tutorial = n.stage; save(); renderGuide(); emit('hud');
}

export function guideSpeed() {
  const s = currentStep();
  if (s?.canSpeed?.()) s.speed?.();
  guideTick();
}

/* ---------- spotlight + hand ---------- */
function resolveRect(t: GuideTarget | null): DOMRect | null {
  if (!t || t.kind === 'none') return null;
  if (t.kind === 'tool' || (t.sel && t.kind === 'el')) {
    const sel = t.kind === 'tool' ? '#tool.show .tool-b, #tool.show' : t.sel!;
    const el = $(sel);
    if (el) { const r = el.getBoundingClientRect(); if (r.width + r.height > 0) return r; }
  }
  if (t.kind === 'el' && t.sel) {
    const el = $(t.sel);
    if (el) { const r = el.getBoundingClientRect(); if (r.width + r.height > 0) return r; }
  }
  if (t.obj) {
    const o = t.obj; const c = objCenter(o); const z = W.cam.z || 1;
    // farm plots: centre the hole on the plot itself (it used to sit above it, so tapping the middle of the
    // spotlight on a zoomed-out phone landed on the tile behind the plot and nothing happened)
    if (o.t === 'plot') { const s = w2s(c.x, c.y - 6); const w = Math.max(72, 118 * z), h = Math.max(60, 76 * z); return new DOMRect(s.x - w / 2, s.y - h / 2, w, h); }
    const s = w2s(c.x, c.y - (o.h > 1 ? 50 : 20));
    const w = Math.max(72, (o.w || 1) * 70 * z); const h = Math.max(64, (o.h || 1) * 50 * z);
    return new DOMRect(s.x - w / 2, s.y - h * 0.65, w, h);
  }
  return null;
}

let rafOn = false;
/* The overlay runs every animation frame while guiding. It used to strip and re-add data-guide-target,
 * reset the card's inline styles and read its layout every frame (forced style + layout ~650 times / 4 s).
 * Now DOM writes only happen when the target, its rect, the viewport or the open sheet actually changes. */
let ovKey = ''; let ovEls: Element[] = [];
const css = new WeakMap<HTMLElement, Record<string, string>>();
function setCss(el: HTMLElement, prop: string, v: string) { let c = css.get(el); if (!c) css.set(el, c = {}); if (c[prop] === v) return; c[prop] = v; if (prop.startsWith('--')) el.style.setProperty(prop, v); else (el.style as any)[prop] = v; }
function setTargets(els: (Element | null | undefined)[]) {
  const list = els.filter(Boolean) as Element[];
  if (list.length === ovEls.length && list.every((e, k) => e === ovEls[k]) && list.every(e => e.hasAttribute('data-guide-target'))) return;
  document.querySelectorAll('[data-guide-target]').forEach(n => { if (!list.includes(n)) n.removeAttribute('data-guide-target'); });
  for (const e of list) if (!e.hasAttribute('data-guide-target')) e.setAttribute('data-guide-target', '1');
  ovEls = list;
}
function positionOverlay(s: GuideStep | null) {
  const mask = $('#guide-mask'); const hand = $('#guide-hand'); const spot = $('#guide-spot');
  if (!mask || !hand || !spot) return;
  // Hide during cinematics and while a blocking finale is up
  if (!s || document.body.classList.contains('cinematic') || sheetOn('finale')) {
    if (ovKey !== 'off') { mask.classList.remove('show'); hand.classList.remove('show'); setTargets([]); ovKey = 'off'; }
    W.pointerHint = null;
    return;
  }
  const t = s.target();
  const r = resolveRect(t);
  const selEl = t.sel ? $(t.sel) : null;
  setTargets([selEl, t.kind === 'tool' ? $('#tool .tool-b') : null]);
  $('#buildBtn')?.classList.toggle('pulse', t.sel === '#buildBtn');
  document.querySelector('[data-nav="missions"]')?.classList.toggle('pulse', t.sel === '#nav [data-nav="missions"]');
  if (t.obj && !sheetName()) W.pointerHint = { i: t.obj.x + (t.obj.w || 1) / 2, j: t.obj.y + (t.obj.h || 1) / 2 };
  else W.pointerHint = null;
  if (!rafOn) startRaf();
  const sheet = sheetName() || ''; const key = `${s.id}|${t.kind}|${t.sel || ''}|${r ? [r.left, r.top, r.width, r.height].map(v => Math.round(v)).join(',') : '-'}|${innerWidth}x${innerHeight}|${sheet}|${W.place ? 1 : 0}`;
  if (key === ovKey) return; ovKey = key;
  if (selEl) {
    const r0 = selEl.getBoundingClientRect();
    const off = r0.bottom > innerHeight - 20 || r0.top < 20 || r0.right > innerWidth || r0.left < 0;
    if (off) selEl.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
  }
  mask.classList.add('show');
  mask.classList.toggle('over-sheet', !!sheet || !!W.place);
  if (!r) { spot.classList.add('off'); hand.classList.remove('show'); placeCard(null); return; }
  const pad = t.pad ?? 14;
  const round = t.kind === 'obj' || t.kind === 'tool' ? 50 : 18;
  spot.classList.remove('off');
  const x = r.left - pad, y = r.top - pad, w = r.width + pad * 2, h = r.height + pad * 2;
  setCss(spot, 'transform', `translate(${x}px,${y}px)`);
  setCss(spot, 'width', w + 'px'); setCss(spot, 'height', h + 'px'); setCss(spot, 'borderRadius', (round === 50 ? Math.min(w, h) / 2 : round) + 'px');
  // pointing hand just outside the hole, bouncing toward the target centre
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const hw = 56, hh = 64;
  // place to the lower-right of the target (hand points down-left by default)
  let hx = r.right - 6, hy = r.bottom - 8;
  const vw = innerWidth, vh = innerHeight;
  if (hx + hw > vw - 4) hx = r.left - hw + 8;
  if (hy + hh > vh - 4) hy = r.top - hh + 10;
  if (hx < 2) hx = 2; if (hy < 2) hy = 2;
  hand.classList.add('show');
  setCss(hand, 'transform', `translate(${hx}px,${hy}px)`);
  // rotate so the finger aims at the centre
  const ang = Math.atan2(cy - (hy + 20), cx - (hx + 28)) * 180 / Math.PI;
  // default finger points ~110 deg (down-left); we add a CSS variable
  setCss(hand, '--rot', (ang - 110).toFixed(1) + 'deg');
  placeCard(r);
}

function placeCard(r: DOMRect | null) {
  const el = $('#tutorial'); if (!el) return;
  const navH = ($('#nav')?.getBoundingClientRect().height || 70) + 8;
  const hudH = ($('#hud')?.getBoundingClientRect().bottom || 70) + 8;
  const vh = innerHeight, vw = innerWidth;
  el.style.left = ''; el.style.right = ''; el.style.top = ''; el.style.bottom = ''; el.style.width = ''; el.style.transform = '';
  const preferTop = r ? r.top > vh * 0.48 : false;
  if (preferTop) {
    el.style.top = Math.max(hudH, 8) + 'px';
    el.style.bottom = 'auto';
  } else {
    el.style.bottom = navH + 'px';
    el.style.top = 'auto';
  }
  el.classList.toggle('at-top', preferTop); // phones: a top card keeps clear of the right-side rail
  // After layout, if the card still overlaps the target, flip.
  if (r) {
    const cr = el.getBoundingClientRect();
    const overlap = !(cr.right < r.left - 8 || cr.left > r.right + 8 || cr.bottom < r.top - 8 || cr.top > r.bottom + 8);
    if (overlap) {
      if (preferTop) { el.style.top = 'auto'; el.style.bottom = navH + 'px'; }
      else { el.style.bottom = 'auto'; el.style.top = Math.max(hudH, 8) + 'px'; }
      el.classList.toggle('at-top', !preferTop);
    }
    // horizontal: on desktop keep centered; on mobile full width already via CSS
    const cr2 = el.getBoundingClientRect();
    const overlap2 = !(cr2.right < r.left - 8 || cr2.left > r.right + 8 || cr2.bottom < r.top - 8 || cr2.top > r.bottom + 8);
    if (overlap2 && vw >= 900) {
      // slide the card to the side opposite the target
      if (r.left > vw / 2) { el.style.left = '24px'; el.style.right = 'auto'; el.style.width = '380px'; }
      else { el.style.right = '24px'; el.style.left = 'auto'; el.style.width = '380px'; }
    }
  }
}

function startRaf() {
  rafOn = true;
  const loop = () => {
    if (!document.body.classList.contains('guiding') && guideDone()) { rafOn = false; positionOverlay(null); return; }
    const s = currentStep();
    if (s) positionOverlay(s);
    else { rafOn = false; positionOverlay(null); return; }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

/* ---------- Next goal chip (after the guide) ---------- */
export interface Goal { short: string; text: string; icon: string; target: GuideTarget; act?: string }
export function nextGoal(): Goal | null {
  if (isGuiding() && !guideDone()) return null;
  if (ripe().length) return { short: 'Harvest crops', text: 'Ripe crops are waiting.', icon: ITEMS[(CROPS[ripe()[0].crop!].item)].icon, target: { kind: 'obj', obj: ripe()[0] } };
  if (readyPen()) return { short: 'Collect milk', text: 'Milk is ready at the goat pen.', icon: 'milk', target: { kind: 'obj', obj: readyPen()! } };
  const readyFac = S.objects.find(o => o.queue?.some(q => q.endAt <= now()));
  if (readyFac) return { short: 'Collect goods', text: 'A factory is ready to collect.', icon: BUILDINGS[readyFac.t].recipe ? ITEMS[BUILDINGS[readyFac.t].recipe!.out].icon : 'i_factory', target: { kind: 'obj', obj: readyFac } };
  if (S.research.active && S.research.active.endAt <= now() && labObj()) return { short: 'Claim research', text: 'Research is complete. Tap the Lab.', icon: 'i_rp', target: { kind: 'obj', obj: labObj()! } };
  if (ripeableOrder()) return { short: 'Send a delivery', text: 'A drone order is ready to fill.', icon: 'hf_drone', target: { kind: 'el', sel: '#nav [data-nav="missions"]' }, act: 'missions' };
  if (hungryPen() && (S.items.wheat >= 2 || S.items.corn >= 1)) return { short: 'Feed the goats', text: 'The goat pen needs feeding.', icon: 'goat', target: { kind: 'obj', obj: hungryPen()! } };
  if (S.level >= 2 && !labObj()) return { short: 'Build a Research Lab', text: 'Unlock the Tech Tree.', icon: 'lab', target: { kind: 'el', sel: '#buildBtn' }, act: 'build' };
  if (labObj() && !S.research.active && S.rp >= 20 && S.coins >= 200 && S.research.done.length === 0) return { short: 'Start research', text: 'Your Lab has enough Research Points.', icon: 'i_rp', target: { kind: 'obj', obj: labObj()! } };
  if (S.level >= 3 && !count('bakery')) return { short: 'Build a Bakery', text: 'Turn wheat into bread.', icon: 'bakery', target: { kind: 'el', sel: '#buildBtn' }, act: 'build' };
  if (emptyPlots().length) return { short: 'Plant crops', text: 'Empty plots are ready to plant.', icon: 'i_sprout', target: { kind: 'obj', obj: emptyPlots()[0] } };
  if (growing().length) return { short: 'Crops growing', text: 'Wait for your crops to ripen.', icon: 'i_timer', target: { kind: 'obj', obj: growing()[0] } };
  if (S.level < 12) return { short: `Reach Level ${S.level + 1}`, text: LEVELS[S.level]?.unlock ? `Unlocks: ${LEVELS[S.level].unlock}` : 'Keep growing the colony.', icon: 'i_star', target: { kind: 'obj', obj: plots()[0] } };
  if (!count('spaceport')) return { short: 'Build the Spaceport', text: 'Welcome the first interplanetary shuttle.', icon: 'spaceport', target: { kind: 'el', sel: '#buildBtn' }, act: 'build' };
  return { short: 'Keep building', text: 'Expand your colony across Mars.', icon: 'i_hammer', target: { kind: 'none' } };
}

export function focusGoal() {
  const g = nextGoal(); if (!g) return;
  if (g.target.obj) focusObj(g.target.obj, 50);
  if (g.act) emit('goal-act', g.act);
}

function updateGoal() {
  const el = $('#goal'); if (!el) return;
  const g = nextGoal();
  if (!g || isGuiding()) { el.classList.remove('show'); el.innerHTML = ''; return; }
  const html = `<button class="goal-chip" data-a="goal-focus">${ic(g.icon)}<div><b>${g.short}</b><small>${g.text}</small></div></button>`;
  if (el.innerHTML !== html) el.innerHTML = html;
  el.classList.add('show');
  // the quest cards sit in the same corner: push them below the chip so it never covers the first card
  const h = Math.ceil(el.getBoundingClientRect().height) + 8; const v = h + 'px';
  if (document.body.style.getPropertyValue('--goal-h') !== v) document.body.style.setProperty('--goal-h', v);
}

/** Test hook (debug builds). */
export function guideApi() {
  return {
    steps: STEPS.map(s => s.id),
    step: () => currentStep()?.id || (guideDone() ? 'done' : ''),
    done: () => guideDone(),
    guiding: () => isGuiding(),
    text: () => { const s = currentStep(); return s ? (s.textNow ? s.textNow() : s.text) : ''; },
    target: () => {
      const s = currentStep(); if (!s) return null;
      const t = s.target(); const r = resolveRect(t);
      return { kind: t.kind, sel: t.sel || (t.kind === 'tool' ? '#tool.show .tool-b' : undefined), obj: t.obj ? { t: t.obj.t, id: t.obj.id, x: t.obj.x, y: t.obj.y } : null, rect: r ? { x: r.x, y: r.y, w: r.width, h: r.height, left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null };
    },
    cardRect: () => { const e = $('#tutorial'); if (!e || !e.classList.contains('show')) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, left: r.left, top: r.top, right: r.right, bottom: r.bottom }; },
    speed: guideSpeed, skip: skipGuide, replay: replayGuide, next: guideNext, tick: guideTick,
    canSpeed: () => !!currentStep()?.canSpeed?.(),
  };
}

// Keep the goal chip fresh when the economy changes.
on('hud', () => { if (guideDone()) updateGoal(); });
on('quests', () => { if (guideDone()) updateGoal(); });
