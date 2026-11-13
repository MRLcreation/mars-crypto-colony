// Static game data: items, crops, buildings, levels, marketplace catalog, demo players.
export const A = (n: string) => `./assets/${n}.webp`;

export type ItemKey = 'wheat' | 'corn' | 'carrot' | 'milk' | 'bread' | 'cheese' | 'juice' | 'ore' | 'ice';
export const ITEMS: Record<ItemKey, { name: string; icon: string; sell: number }> = {
  wheat: { name: 'Wheat', icon: 'wheat', sell: 4 },
  corn: { name: 'Corn', icon: 'corn', sell: 7 },
  carrot: { name: 'Carrots', icon: 'carrot', sell: 10 },
  milk: { name: 'Milk', icon: 'milk', sell: 14 },
  bread: { name: 'Bread', icon: 'bread', sell: 26 },
  cheese: { name: 'Cheese', icon: 'cheese', sell: 40 },
  juice: { name: 'Juice', icon: 'juice', sell: 46 },
  ore: { name: 'Iron Ore', icon: 'ore_iron', sell: 30 },
  ice: { name: 'Ice Crystals', icon: 'ore_ice', sell: 55 },
};

export const CROPS: Record<string, { item: ItemKey; seed: number; time: number; yield: number; xp: number; level: number; grow: string }> = {
  wheat: { item: 'wheat', seed: 5, time: 15, yield: 2, xp: 2, level: 1, grow: 'wheat_grow' },
  corn: { item: 'corn', seed: 10, time: 30, yield: 2, xp: 3, level: 2, grow: 'corn_grow' },
  carrot: { item: 'carrot', seed: 15, time: 45, yield: 2, xp: 4, level: 3, grow: 'carrot_grow' },
};

export interface Recipe { out: ItemKey; outQty: number; in: Partial<Record<ItemKey, number>>; time: number; xp: number }
export interface BDef {
  key: string; name: string; sprite: string; w: number; h: number; cost: number; costMars?: number;
  level: number; cat: 'farm' | 'production' | 'colony' | 'crypto' | 'special' | 'tech'; desc: string;
  recipe?: Recipe; scale?: number; max?: number; pop?: number; storage?: number; lift?: number;
}
export const BUILDINGS: Record<string, BDef> = {
  plot: { key: 'plot', name: 'Farm Plot', sprite: 'plot', w: 1, h: 1, cost: 40, level: 1, cat: 'farm', desc: 'Plant wheat, corn and carrots.' },
  pen: { key: 'pen', name: 'Goat Pen', sprite: 'pen', w: 2, h: 2, cost: 300, level: 2, cat: 'farm', desc: 'Feed goats corn or wheat, collect milk.', max: 3 },
  hq: { key: 'hq', name: 'Colony HQ', sprite: 'hq', w: 2, h: 2, cost: 0, level: 99, cat: 'colony', desc: 'Command center & drone port. Stores 60 goods.', storage: 60, pop: 2 },
  bakery: { key: 'bakery', name: 'Bakery', sprite: 'bakery', w: 2, h: 2, cost: 450, level: 3, cat: 'production', desc: 'Wheat → Bread', max: 2,
    recipe: { out: 'bread', outQty: 1, in: { wheat: 3 }, time: 30, xp: 6 } },
  dairy: { key: 'dairy', name: 'Dairy', sprite: 'dairy', w: 2, h: 2, cost: 700, level: 4, cat: 'production', desc: 'Milk → Cheese', max: 2,
    recipe: { out: 'cheese', outQty: 1, in: { milk: 2 }, time: 45, xp: 9 } },
  habitat: { key: 'habitat', name: 'Residential Habitat', sprite: 'habitat', w: 2, h: 2, cost: 600, level: 4, cat: 'colony', desc: '+4 colonists, +5% production speed each.', pop: 4, max: 6 },
  mining: { key: 'mining', name: 'Crypto Mining Facility', sprite: 'mining', w: 2, h: 2, cost: 1500, level: 5, cat: 'crypto', desc: 'Mines MARS token over time.', max: 3 },
  juicer: { key: 'juicer', name: 'Juice Factory', sprite: 'juicer', w: 2, h: 2, cost: 900, level: 6, cat: 'production', desc: 'Carrots → Juice', max: 2,
    recipe: { out: 'juice', outQty: 1, in: { carrot: 3 }, time: 50, xp: 10 } },
  warehouse: { key: 'warehouse', name: 'Storage Warehouse', sprite: 'warehouse', w: 2, h: 2, cost: 800, level: 6, cat: 'colony', desc: '+60 storage capacity.', storage: 60, max: 4 },
  dome: { key: 'dome', name: 'Greenhouse Dome', sprite: 'hf_dome', w: 2, h: 2, cost: 1800, level: 7, cat: 'farm', desc: 'All crops grow 20% faster.', max: 1 },
  datacenter: { key: 'datacenter', name: 'Blockchain Data Center', sprite: 'hf_datacenter', w: 2, h: 2, cost: 2500, costMars: 40, level: 8, cat: 'crypto', desc: '+50% MARS mining rate.', max: 2 },
  rocketpad: { key: 'rocketpad', name: 'Drone Rocket Pad', sprite: 'hf_rocket', w: 1, h: 1, cost: 2200, level: 9, cat: 'special', desc: '+1 delivery slot, +20% delivery rewards.', max: 1, scale: 1.3 },
  defense: { key: 'defense', name: 'Meteor Defense Cannon', sprite: 'hf_tank', w: 1, h: 1, cost: 2600, level: 10, cat: 'special', desc: 'Protects the colony. +5% colony value.', max: 2, scale: 1.25 },
  biodome: { key: 'biodome', name: 'Biodome Park', sprite: 'greenhouse', w: 2, h: 2, cost: 3200, costMars: 60, level: 11, cat: 'special', desc: '+6 colonists, +10% production.', pop: 6, max: 1 },
  spaceport: { key: 'spaceport', name: 'Interplanetary Spaceport', sprite: 'spaceport', w: 3, h: 3, cost: 6000, costMars: 150, level: 12, cat: 'special', desc: 'Welcome the first interplanetary shuttle!', max: 1 },
  beacon: { key: 'beacon', name: 'Solar Beacon', sprite: 't_beacon', w: 1, h: 1, cost: 80, level: 1, cat: 'special', desc: 'Decor · +1% colony value. Lights up the outpost.', scale: 0.7 },
  shrub: { key: 'shrub', name: 'Martian Shrub', sprite: 't_shrub', w: 1, h: 1, cost: 120, level: 2, cat: 'special', desc: 'Decor · +1% colony value. Hardy red flora.', scale: 0.85 },
  crystals: { key: 'crystals', name: 'Crystal Garden', sprite: 't_purple', w: 1, h: 1, cost: 220, level: 3, cat: 'special', desc: 'Decor · +2% colony value. Glowing crystals.', scale: 0.8 },
  lamp: { key: 'lamp', name: 'Colony Lamp', sprite: 't_lamp', w: 1, h: 1, cost: 60, level: 1, cat: 'special', desc: 'Decor · +1% colony value. Cosy blue light.', scale: 0.55 },
  lab: { key: 'lab', name: 'Research Lab', sprite: 'lab', w: 2, h: 2, cost: 500, level: 2, cat: 'tech', desc: 'Makes Research Points over time. Tap it to open the Tech Tree.', max: 1 },
  techhub: { key: 'techhub', name: 'Tech Hub', sprite: 'techhub', w: 2, h: 2, cost: 3500, costMars: 50, level: 9, cat: 'tech', desc: '+50% Research Points, research 15% faster.', max: 1 },
  rocks: { key: 'rocks', name: 'Crystal Rocks', sprite: 'rocks', w: 1, h: 1, cost: 0, level: 99, cat: 'special', desc: '' },
};
export const BUILD_ORDER = ['lab', 'techhub', 'plot', 'pen', 'bakery', 'habitat', 'dairy', 'mining', 'juicer', 'warehouse', 'dome', 'datacenter', 'rocketpad', 'defense', 'biodome', 'spaceport', 'lamp', 'beacon', 'shrub', 'crystals'];

// XP needed to REACH level i+1 (index 0 = level 1)
export const LEVEL_XP = [0, 25, 70, 140, 240, 370, 530, 720, 950, 1220, 1530, 1900];
export const MAX_LEVEL = 12;
export const LEVELS: { title: string; unlock: string; icon: string; reward: number; mars: number }[] = [
  { title: 'Crypto Outpost', unlock: 'Wheat & Farm Plots', icon: 'wheat', reward: 0, mars: 0 },
  { title: 'First Herd', unlock: 'Corn & Goat Pen', icon: 'goat', reward: 150, mars: 5 },
  { title: 'Martian Bakers', unlock: 'Carrots & Bakery', icon: 'bakery', reward: 250, mars: 8 },
  { title: 'Olympus Ridge', unlock: 'Dairy, Habitats & Olympus Ridge region', icon: 'habitat', reward: 350, mars: 10 },
  { title: 'Hash Power', unlock: 'Crypto Mining Facility', icon: 'mining', reward: 450, mars: 15 },
  { title: 'Juice Rush', unlock: 'Juice Factory & Warehouse', icon: 'juicer', reward: 550, mars: 18 },
  { title: 'Valles Canyon', unlock: 'Greenhouse Dome & Valles Canyon region', icon: 'hf_dome', reward: 700, mars: 22 },
  { title: 'Chain Builders', unlock: 'Blockchain Data Center', icon: 'hf_datacenter', reward: 850, mars: 26 },
  { title: 'Sky Logistics', unlock: 'Drone Rocket Pad', icon: 'hf_rocket', reward: 1000, mars: 30 },
  { title: 'Polar Ice', unlock: 'Meteor Defense & Polar Ice region', icon: 'hf_tank', reward: 1200, mars: 35 },
  { title: 'Eco Pioneers', unlock: 'Biodome Park', icon: 'greenhouse', reward: 1400, mars: 40 },
  { title: 'Interplanetary', unlock: 'Interplanetary Spaceport', icon: 'spaceport', reward: 2000, mars: 60 },
];

// World: 36x36 tiles (4x the original 18x18). Coordinates run MAP_MIN..MAP_MAX-1 so the original outpost (0..17) keeps its
// coordinates and existing saves need no migration.
export const MAP_MIN = -9, MAP_MAX = 27, MAP = MAP_MAX - MAP_MIN;
export const inMap = (i: number, j: number) => i >= MAP_MIN && j >= MAP_MIN && i < MAP_MAX && j < MAP_MAX;
export const REGIONS = [
  { key: 'plains', name: 'Red Plains', level: 1, color: '#d8673e', alt: '#cf5d36', desc: 'Your first crypto outpost.', center: [9, 9] },
  { key: 'olympus', name: 'Olympus Ridge', level: 4, color: '#a8402d', alt: '#9c3a29', desc: 'Volcanic highlands rich in minerals.', center: [23.5, -5] },
  { key: 'valles', name: 'Valles Canyon', level: 7, color: '#e3874c', alt: '#d97b42', desc: 'Vast canyon with sheltered farmland.', center: [-5, 23.5] },
  { key: 'polar', name: 'Polar Ice', level: 10, color: '#e9e3e6', alt: '#dcd5db', desc: 'Frozen water reserves near the pole.', center: [-6, -6] },
];
/** Red Plains = the central 23x23 around the outpost + the south (screen-bottom) wedge; Polar Ice = north (top); Olympus = east (right); Valles = west (left). */
export function regionOf(i: number, j: number) {
  if (i >= -2 && i <= 20 && j >= -2 && j <= 20) return 0;
  const dx = i - j, dy = i + j - 18;
  if (dy <= -Math.abs(dx)) return 3;
  if (dx >= Math.abs(dy)) return 1;
  if (-dx >= Math.abs(dy)) return 2;
  return 0;
}

// ---------- NFT marketplace (in-game collectibles, not minted on-chain yet) ----------
export type Rarity = 'Common' | 'Rare' | 'Epic' | 'Legendary';
export interface CatItem {
  id: string; name: string; tab: string; art: string; rarity: Rarity; price: number; cur: 'coins' | 'mars';
  desc: string; supply?: number; effect?: { kind: string; v: number }; place?: string; level?: number;
}
export const MARKET_TABS = ['Land', 'Buildings', 'Spaceships', 'Colonists', 'Robot Workers', 'Limited Edition'];
export const CATALOG: CatItem[] = [
  { id: 'land_plain', name: 'Red Plains Parcel', tab: 'Land', art: 'land', rarity: 'Common', price: 400, cur: 'coins', desc: '2×2 digital land deed. Crops on it grow 25% faster.', place: 'land' },
  { id: 'land_ridge', name: 'Olympus Ridge Deed', tab: 'Land', art: 'land', rarity: 'Rare', price: 30, cur: 'mars', desc: 'Premium 2×2 deed. +25% crop speed, +colony value.', place: 'land', level: 4 },
  { id: 'land_canyon', name: 'Valles Canyon Estate', tab: 'Land', art: 'land', rarity: 'Epic', price: 80, cur: 'mars', desc: 'Epic 2×2 estate with rare minerals.', place: 'land', supply: 250, level: 7 },
  { id: 'b_datacenter', name: 'Genesis Data Center', tab: 'Buildings', art: 'hf_datacenter', rarity: 'Epic', price: 120, cur: 'mars', desc: 'Rare building: +50% MARS mining.', place: 'datacenter', supply: 500 },
  { id: 'b_dome', name: 'Crystal Greenhouse', tab: 'Buildings', art: 'hf_dome', rarity: 'Rare', price: 2400, cur: 'coins', desc: 'Rare building: crops grow 20% faster.', place: 'dome' },
  { id: 'b_biodome', name: 'Eden Biodome', tab: 'Buildings', art: 'greenhouse', rarity: 'Legendary', price: 220, cur: 'mars', desc: 'Legendary park: +6 colonists, +10% production.', place: 'biodome', supply: 100 },
  { id: 's_rocket', name: 'Starhopper Rocket', tab: 'Spaceships', art: 'hf_rocket', rarity: 'Common', price: 900, cur: 'coins', desc: 'Collectible spaceship. +2% colony value.', effect: { kind: 'value', v: 2 } },
  { id: 's_racer', name: 'Nebula Racer', tab: 'Spaceships', art: 'ship_rare', rarity: 'Epic', price: 90, cur: 'mars', desc: 'Epic racer. +8% delivery rewards.', effect: { kind: 'delivery', v: 8 }, supply: 300 },
  { id: 's_shuttle', name: 'Ares Shuttle', tab: 'Spaceships', art: 'shuttle', rarity: 'Legendary', price: 260, cur: 'mars', desc: 'Legendary shuttle. +15% delivery rewards.', effect: { kind: 'delivery', v: 15 }, supply: 50 },
  { id: 'c_hero', name: 'Commander Rex', tab: 'Colonists', art: 'hf_hero', rarity: 'Rare', price: 1200, cur: 'coins', desc: 'Assign: +10% crop growth speed.', effect: { kind: 'crop', v: 10 } },
  { id: 'c_sci', name: 'Dr. Nova Reyes', tab: 'Colonists', art: 'colonist_sci', rarity: 'Epic', price: 70, cur: 'mars', desc: 'Assign: +15% factory speed.', effect: { kind: 'factory', v: 15 } },
  { id: 'c_eng', name: 'Engineer Bolt', tab: 'Colonists', art: 'colonist_eng', rarity: 'Rare', price: 1500, cur: 'coins', desc: 'Assign: +10% factory speed.', effect: { kind: 'factory', v: 10 } },
  { id: 'r_worker', name: 'Harvest Bot H-1', tab: 'Robot Workers', art: 'hf_robot', rarity: 'Common', price: 800, cur: 'coins', desc: 'Assign: +1 bonus crop per harvest (20% chance → 35%).', effect: { kind: 'yield', v: 20 } },
  { id: 'r_combat', name: 'Titan Miner T-9', tab: 'Robot Workers', art: 'hf_combat', rarity: 'Epic', price: 85, cur: 'mars', desc: 'Assign: +25% MARS mining rate.', effect: { kind: 'mining', v: 25 }, supply: 400 },
  { id: 'r_tank', name: 'Cargo Crawler', tab: 'Robot Workers', art: 'hf_tank', rarity: 'Rare', price: 1800, cur: 'coins', desc: 'Assign: +10% delivery rewards.', effect: { kind: 'delivery', v: 10 } },
  { id: 'l_golden', name: 'Golden Rocket Trophy', tab: 'Limited Edition', art: 'golden', rarity: 'Legendary', price: 300, cur: 'mars', desc: 'Season 1 limited trophy. +10% colony value.', effect: { kind: 'value', v: 10 }, supply: 100 },
  { id: 'l_planet', name: 'Genesis Planet Token', tab: 'Limited Edition', art: 'g_planet', rarity: 'Epic', price: 150, cur: 'mars', desc: 'Founders collectible. +5% all production.', effect: { kind: 'factory', v: 5 }, supply: 1000 },
  { id: 'l_drone', name: 'Prototype Courier Drone', tab: 'Limited Edition', art: 'hf_drone', rarity: 'Rare', price: 2000, cur: 'coins', desc: 'Limited drone skin. +5% delivery rewards.', effect: { kind: 'delivery', v: 5 }, supply: 750 },
];
export const RARITY_COLORS: Record<Rarity, string> = { Common: '#9fb3c8', Rare: '#38bdf8', Epic: '#c084fc', Legendary: '#fbbf24' };

export const DEMO_NAMES = ['NovaFarmer', 'RedDustRick', 'SatoshiOnMars', 'OlympusQueen', 'HodlHarvester', 'CraterChad', 'LunaLlama', 'GweiGoatKing', 'PhobosPhil', 'DeimosDiva',
  'BlockBarn', 'MinerMira', 'ValleyViking', 'PolarPete', 'CornCoinCarl', 'ZetaZara', 'RoverRaj', 'DroneDana', 'HashHana', 'MarsMaxi'];
export const GUILDS = [
  { id: 'g1', name: 'Red Planet DAO', tag: 'RPD', members: 48, emblem: 'i_shield', power: 98200, desc: 'Top-ranked farming alliance. Daily co-op orders.' },
  { id: 'g2', name: 'Olympus Miners', tag: 'OLM', members: 36, emblem: 'i_pick', power: 76500, desc: 'MARS mining specialists sharing hash boosts.' },
  { id: 'g3', name: 'Goat Gang Guild', tag: 'GGG', members: 29, emblem: 'goat', power: 51400, desc: 'Chill dairy farmers. Cheese is life.' },
  { id: 'g4', name: 'Shuttle Seekers', tag: 'SHS', members: 22, emblem: 'i_rocket', power: 44800, desc: 'Racing to the Interplanetary Spaceport.' },
];

/** Progressive map reveal: 12 zones, one per level. Everything else (and the wilderness ring) stays under dust fog. */
export const ZONES: { level: number; name: string; center: [number, number] }[] = [
  { level: 1, name: 'Home Outpost', center: [9, 9] },
  { level: 2, name: 'North Fields', center: [0, 0] },
  { level: 3, name: 'East Fields', center: [0, 0] },
  { level: 4, name: 'Olympus Ridge', center: [0, 0] },
  { level: 5, name: 'West Fields', center: [0, 0] },
  { level: 6, name: 'South Fields', center: [0, 0] },
  { level: 7, name: 'Valles Canyon', center: [0, 0] },
  { level: 8, name: 'Olympus Highlands', center: [0, 0] },
  { level: 9, name: 'Deep Valles', center: [0, 0] },
  { level: 10, name: 'Polar Ice', center: [0, 0] },
  { level: 11, name: 'Polar Ice Cap', center: [0, 0] },
  { level: 12, name: 'Shuttle Landing Zone', center: [0, 0] },
];
/** zone index for a tile (-1 = wilderness outside the playable map, never revealed) */
export function zoneOf(i: number, j: number) {
  if (!inMap(i, j)) return -1;
  if (i >= 3 && i <= 15 && j >= 3 && j <= 15) return 0;
  if (i >= -2 && i <= 20 && j >= -2 && j <= 20) { const dx = i - j, dy = i + j - 18; if (dy <= -Math.abs(dx)) return 1; if (dx >= Math.abs(dy)) return 2; if (-dx >= Math.abs(dy)) return 4; return 5; }
  const r = regionOf(i, j); const d = Math.max(-2 - i, i - 20, -2 - j, j - 20); const inner = d <= 4;
  if (r === 1) return inner ? 3 : 7; if (r === 2) return inner ? 6 : 8; if (r === 3) return inner ? 9 : 10; return 11;
}
// zone centres = mean of their tiles
{ const acc = ZONES.map(() => [0, 0, 0]); for (let i = MAP_MIN; i < MAP_MAX; i++) for (let j = MAP_MIN; j < MAP_MAX; j++) { const z = zoneOf(i, j); acc[z][0] += i + 0.5; acc[z][1] += j + 0.5; acc[z][2]++; }
  ZONES.forEach((z, k) => { if (k && acc[k][2]) z.center = [acc[k][0] / acc[k][2], acc[k][1] / acc[k][2]]; }); }

// ---------- research / tech tree ----------
/** Lab tiers: RP per minute (real time) and the upgrade price to reach the tier. */
export const LAB_TIERS = [
  { name: 'Research Lab', sprite: 'lab', rp: 2, cost: 0, mars: 0, level: 2 },
  { name: 'Advanced Lab', sprite: 'lab2', rp: 5, cost: 1500, mars: 0, level: 5 },
  { name: 'Advanced Lab II', sprite: 'lab2', rp: 9, cost: 3500, mars: 40, level: 8 },
];
export type TechEffect = 'crop' | 'yield' | 'milkspeed' | 'milk' | 'pens' | 'factory' | 'queue' | 'delivery' | 'drone' | 'orders' | 'mining' | 'minecap' | 'ore' | 'ice';
export interface Tech { id: string; branch: string; tier: number; name: string; desc: string; icon: string; rp: number; coins: number; time: number; level: number; req: string[]; fx: [TechEffect, number][] }
export const BRANCHES = [
  { key: 'agri', name: 'Agriculture', icon: 'wheat', color: '#84cc16' },
  { key: 'live', name: 'Livestock', icon: 'goat', color: '#f59e0b' },
  { key: 'ind', name: 'Industry', icon: 'bakery', color: '#f97316' },
  { key: 'log', name: 'Logistics', icon: 'hf_drone', color: '#38bdf8' },
  { key: 'min', name: 'Mining', icon: 'mining', color: '#a78bfa' },
];
const T = (id: string, branch: string, tier: number, name: string, desc: string, icon: string, fx: [TechEffect, number][], req: string[] = []): Tech => {
  const P = [[20, 200, 60, 2], [60, 600, 180, 4], [150, 1500, 480, 6], [300, 3000, 900, 9]][tier - 1];
  return { id, branch, tier, name, desc, icon, rp: P[0], coins: P[1], time: P[2], level: P[3], req: tier > 1 ? [branch + (tier - 1), ...req] : req, fx };
};
export const TECH: Tech[] = [
  T('agri1', 'agri', 1, 'Hydroponic Soil', 'Crops grow 10% faster.', 'sprout', [['crop', 10]]),
  T('agri2', 'agri', 2, 'Rich Harvest', '+15% chance of a bonus crop per harvest.', 'wheat', [['yield', 15]]),
  T('agri3', 'agri', 3, 'Martian Fertilizer', 'Crops grow 15% faster.', 'corn', [['crop', 15]]),
  T('agri4', 'agri', 4, 'Gene-tuned Seeds', 'Crops grow 15% faster, +20% bonus crop chance.', 'carrot', [['crop', 15], ['yield', 20]], ['ind3']),
  T('live1', 'live', 1, 'Happy Goats', 'Goats make milk 25% faster.', 'goat', [['milkspeed', 25]]),
  T('live2', 'live', 2, 'Bigger Pens', '+1 Goat Pen allowed.', 'pen', [['pens', 1]]),
  T('live3', 'live', 3, 'Premium Milk', '+1 milk per collection.', 'milk', [['milk', 1]], ['agri2']),
  T('live4', 'live', 4, 'Herd Genetics', '+1 Goat Pen allowed, milk 25% faster.', 'cheese', [['pens', 1], ['milkspeed', 25]]),
  T('ind1', 'ind', 1, 'Assembly Lines', 'Factories work 10% faster.', 'i_factory', [['factory', 10]]),
  T('ind2', 'ind', 2, 'Extra Queue Slot', '+1 production queue slot in every factory.', 'bread', [['queue', 1]]),
  T('ind3', 'ind', 3, 'Automation', 'Factories work 15% faster.', 'hf_robot', [['factory', 15]]),
  T('ind4', 'ind', 4, 'Smart Queue', '+1 more production queue slot.', 'juice', [['queue', 1]]),
  T('log1', 'log', 1, 'Cargo Drones', 'Drone delivery rewards +10%.', 'hf_drone', [['delivery', 10]]),
  T('log2', 'log', 2, 'Turbo Rotors', 'Drones return 50% faster.', 'i_rocket', [['drone', 50]]),
  T('log3', 'log', 3, 'Cargo Bay', '+1 delivery order slot.', 'i_crate', [['orders', 1]], ['ind2']),
  T('log4', 'log', 4, 'Interplanetary Contracts', 'Drone delivery rewards +20%.', 'hf_rocket', [['delivery', 20]]),
  T('min1', 'min', 1, 'Diamond Drills', 'MARS mining 15% faster.', 'i_pick', [['mining', 15]]),
  T('min2', 'min', 2, 'Iron Ore Extraction', 'Mining payouts also bring up Iron Ore (new item).', 'ore_iron', [['ore', 1]]),
  T('min3', 'min', 3, 'Deep Core Mining', 'MARS mining 25% faster, holds 30 MARS.', 'hf_datacenter', [['mining', 25], ['minecap', 10]]),
  T('min4', 'min', 4, 'Polar Ice Drilling', 'Mining payouts also bring up Ice Crystals (new item).', 'ore_ice', [['ice', 1]], ['log3']),
];
