// Server-side copy of the game numbers needed for validation. KEEP IN SYNC with src/data.ts (LEVEL_XP, LEVELS) and
// src/config.ts (TOPUP_PACKAGES). tests/server.mjs fails if these drift from the client values.
export const LEVEL_XP = [0, 25, 70, 140, 240, 370, 530, 720, 950, 1220, 1530, 1900];
export const LEVEL_REWARD = [0, 150, 250, 350, 450, 550, 700, 850, 1000, 1200, 1400, 2000];
export const LEVEL_MARS = [0, 5, 8, 10, 15, 18, 22, 26, 30, 35, 40, 60];
export const MAX_LEVEL = 12;
export const PACKAGES = [{ usdt: 5, coins: 500 }, { usdt: 10, coins: 1100 }, { usdt: 25, coins: 3000 }, { usdt: 50, coins: 6500 }];
export const pkgFor = usdt => PACKAGES.find(p => p.usdt === Number(usdt)) || null;
/** Metrics the client actually tracks for daily missions (state.ts bump() keys). Admin-defined missions must use one of these. */
export const MISSION_METRICS = ['harvest', 'deliver', 'produce', 'market', 'invite', 'milk'];
export const REFERRAL_LEVEL = 3;
export const REFERRAL_REWARD = { referrer: { coins: 100, mars: 5 }, referee: { coins: 100, mars: 0 } };
/**
 * Referral milestone rewards, granted SERVER-SIDE (idempotent per user+tier) when the referrer reaches N qualified friends.
 * KEEP IN SYNC with REF_TIERS in src/data.ts (tests/server.mjs checks it). `nft` = catalog id from src/data.ts CATALOG.
 */
export const REFERRAL_TIERS = [
  { n: 3, mars: 10, label: '10 MARS' },
  { n: 5, nft: 'c_hero', label: 'Rare colonist NFT' },
  { n: 10, mars: 50, nft: 's_racer', label: 'Epic Nebula Racer + 50 MARS' },
];
/** A friend only counts toward tiers once their account is this old (minutes) - blocks instant multi-account farms. */
export const REFERRAL_MIN_AGE_MIN = () => Number(process.env.REFERRAL_MIN_AGE_MIN ?? 10);
/** Guild settings. */
export const GUILD = { createCost: 500, donate: 100, chestGoal: 5000, chestMars: 25, cap: 50, emblems: ['i_shield', 'i_pick', 'goat', 'i_rocket', 'i_star', 'i_trophy', 'wheat', 'i_globe'] };

export const levelFromXp = xp => { let l = 1; while (l < MAX_LEVEL && xp >= LEVEL_XP[l]) l++; return l; };

// Anti-cheat limits (generous: honest play earns far less). Elapsed time is SERVER time since the previous accepted save.
export const LIMITS = {
  coinsPerSec: Number(process.env.AC_COINS_PER_SEC || 40), coinsBurst: Number(process.env.AC_COINS_BURST || 5000),
  xpPerSec: Number(process.env.AC_XP_PER_SEC || 3), xpBurst: Number(process.env.AC_XP_BURST || 3000),
  marsPerSec: Number(process.env.AC_MARS_PER_SEC || 0.5), marsBurst: Number(process.env.AC_MARS_BURST || 300), nftCoins: 3200, nftMars: 400,
  importCoins: Number(process.env.AC_IMPORT_COINS || 250000), importXp: 1e6, importMars: 50000,
  maxSaveBytes: 900_000,
};

const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/**
 * Validates an incoming save against the previous accepted one. Returns the (possibly corrected) state and a list of
 * violations. `extra` = server-issued grants the client acknowledges applying in this save, which raise the allowance.
 */
export function validateSave(prev, next, { elapsedSec, extraCoins = 0, extraMars = 0 }) {
  const v = []; const s = next;
  if (!s || typeof s !== 'object' || Array.isArray(s) || s.v !== 1) return { error: 'invalid save format' };
  for (const k of ['coins', 'mars', 'xp', 'level']) if (typeof s[k] !== 'number' || !Number.isFinite(s[k])) return { error: `invalid field ${k}` };
  if (s.coins < 0) { s.coins = 0; v.push('negative coins'); }
  if (s.mars < 0) { s.mars = 0; v.push('negative MARS'); }
  if (s.xp < 0) { s.xp = 0; v.push('negative xp'); }
  const e = Math.max(0, elapsedSec);
  // after an admin reset the baseline is a brand-new colony (freshState in src/state.ts)
  const base = prev && prev.__reset ? { v: 1, coins: 1250, mars: 48, xp: 0, level: 1 } : prev && prev.v === 1 ? prev : null;
  if (!base) {
    // First upload for this account (e.g. a player who played before the backend existed): absolute caps only.
    if (s.xp > LIMITS.importXp) { s.xp = LIMITS.importXp; v.push('import xp cap'); }
    if (s.coins > LIMITS.importCoins + extraCoins) { s.coins = LIMITS.importCoins + extraCoins; v.push('import coins cap'); }
    if (s.mars > LIMITS.importMars + extraMars) { s.mars = LIMITS.importMars + extraMars; v.push('import MARS cap'); }
  } else {
    const maxXp = num(base.xp) + LIMITS.xpBurst + e * LIMITS.xpPerSec;
    if (s.xp > maxXp) { v.push(`xp jump ${Math.round(s.xp - num(base.xp))} in ${Math.round(e)}s`); s.xp = Math.floor(maxXp); }
  }
  const lvl = levelFromXp(s.xp);
  if (s.level > lvl || s.level < 1 || !Number.isInteger(s.level)) { v.push(`level ${s.level} inconsistent with xp (=${lvl})`); s.level = lvl; }
  if (base) {
    let rc = 0, rm = 0; for (let l = num(base.level, 1) + 1; l <= s.level; l++) { rc += LEVEL_REWARD[l - 1] || 0; rm += LEVEL_MARS[l - 1] || 0; }
    // one-off rewards the client pays out (amounts from src/game.ts)
    if (!base.shuttle && s.shuttle) { rc += 5000; rm += 500; }                                        // first interplanetary shuttle
    const newSeason = (Array.isArray(s.seasonClaimed) ? s.seasonClaimed.length : 0) - (Array.isArray(base.seasonClaimed) ? base.seasonClaimed.length : 0);
    if (newSeason > 0) { rc += newSeason * 600; rm += newSeason * 30; }                                 // season tier rewards
    // guild chest MARS is a server ledger grant now (POST /api/guilds/chest), not a client payout
    // NFTs sold on the marketplace: listings that existed in the previous accepted save (client caps price at 1.3x catalog)
    const nextUids = new Set((Array.isArray(s.inv) ? s.inv : []).map(i => i && i.uid));
    for (const it of Array.isArray(base.inv) ? base.inv : []) if (it && it.listed && !nextUids.has(it.uid)) { const p = num(it.listed.price); rc += Math.min(p, LIMITS.nftCoins); rm += Math.min(p, LIMITS.nftMars); }
    const maxCoins = num(base.coins) + extraCoins + rc + Math.max(LIMITS.coinsBurst, e * LIMITS.coinsPerSec);
    if (s.coins > maxCoins) { v.push(`coins jump ${Math.round(s.coins - num(base.coins))} in ${Math.round(e)}s`); s.coins = Math.floor(maxCoins); }
    const maxMars = num(base.mars) + extraMars + rm + Math.max(LIMITS.marsBurst, e * LIMITS.marsPerSec);
    if (s.mars > maxMars) { v.push(`MARS jump ${Math.round(s.mars - num(base.mars))} in ${Math.round(e)}s`); s.mars = Math.floor(maxMars * 100) / 100; }
  }
  if (s.revealed != null && s.revealed > s.level) s.revealed = s.level;
  return { state: s, violations: v };
}

/** Leaderboard value: the client's colony value, bounded by what the save could plausibly be worth. */
export function colonyValueFor(s, reported) {
  const objs = Array.isArray(s.objects) ? s.objects.length : 0; const land = Array.isArray(s.owned) ? s.owned.length : 0;
  const inv = Array.isArray(s.inv) ? s.inv.length : 0;
  const bound = num(s.coins) + num(s.mars) * 50 + objs * 5000 + land * 2000 + num(s.level, 1) * 1000 + inv * 50000;
  const r = num(reported, -1);
  return Math.max(0, Math.round(r >= 0 ? Math.min(r, bound) : bound / 3));
}
