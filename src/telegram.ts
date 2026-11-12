/**
 * Telegram Mini App integration (https://core.telegram.org/bots/webapps).
 * Everything is feature-detected: outside Telegram (or when the SDK script fails to load) the
 * plain web version runs exactly as before.
 */
export interface TgUser { id: number; first_name: string; last_name?: string; username?: string; photo_url?: string; language_code?: string; is_premium?: boolean }

const W: any = typeof window !== 'undefined' ? (window as any).Telegram?.WebApp : null;
/** True only when actually launched by Telegram (the SDK script alone sets platform "unknown" and empty initData). */
export const TG: any = W && (W.initData || (W.platform && W.platform !== 'unknown')) ? W : null;
export const inTelegram = !!TG;
export const tgUser: TgUser | null = TG?.initDataUnsafe?.user || null;
export const startParam: string = TG?.initDataUnsafe?.start_param || new URLSearchParams(location.search).get('tgWebAppStartParam') || '';
const ver = (v: string) => { try { return !!TG?.isVersionAtLeast?.(v); } catch { return false; } };

// Game palette (Telegram chrome matches the art instead of the user's theme, which would clash with the Mars art).
const HEADER = '#1b2c5a', BG = '#c9572e', BOTTOM = '#14234a';

function applySafeArea() {
  if (!TG) return;
  const sa = TG.safeAreaInset || {}, cs = TG.contentSafeAreaInset || {};
  const r = document.documentElement.style;
  r.setProperty('--tg-safe-t', ((sa.top || 0) + (cs.top || 0)) + 'px');
  r.setProperty('--tg-safe-b', ((sa.bottom || 0) + (cs.bottom || 0)) + 'px');
  r.setProperty('--tg-safe-l', ((sa.left || 0) + (cs.left || 0)) + 'px');
  r.setProperty('--tg-safe-r', ((sa.right || 0) + (cs.right || 0)) + 'px');
  if (TG.viewportStableHeight) r.setProperty('--tg-vh', TG.viewportStableHeight + 'px');
}

export function initTelegram() {
  if (!TG) return;
  document.body.classList.add('tg');
  try { TG.ready(); } catch {}
  try { TG.expand(); } catch {}
  try { if (ver('7.7')) TG.disableVerticalSwipes(); } catch {}
  try { if (ver('6.9')) TG.setHeaderColor(HEADER); else if (ver('6.1')) TG.setHeaderColor('secondary_bg_color'); } catch {}
  try { if (ver('6.1')) TG.setBackgroundColor(BG); } catch {}
  try { if (ver('7.10')) TG.setBottomBarColor(BOTTOM); } catch {}
  // themeParams: only used for small accents in panels (link colour); the art keeps its own palette.
  const tp = TG.themeParams || {};
  if (tp.link_color) document.documentElement.style.setProperty('--tg-link', tp.link_color);
  if (TG.colorScheme) document.body.dataset.tgScheme = TG.colorScheme;
  applySafeArea();
  for (const ev of ['safeAreaChanged', 'contentSafeAreaChanged', 'viewportChanged', 'fullscreenChanged']) { try { TG.onEvent(ev, applySafeArea); } catch {} }
}

// ---------- BackButton (closes modals) ----------
let backHandler: (() => void) | null = null;
const onBack = () => backHandler?.();
let backBound = false;
export function showBack(handler: () => void) {
  if (!TG?.BackButton || !ver('6.1')) return;
  backHandler = handler;
  if (!backBound) { TG.BackButton.onClick(onBack); backBound = true; }
  TG.BackButton.show();
}
export function hideBack() { if (!TG?.BackButton || !ver('6.1')) return; backHandler = null; TG.BackButton.hide(); }

// ---------- HapticFeedback ----------
export function haptic(kind: 'tap' | 'light' | 'medium' | 'heavy' | 'success' | 'warning' | 'error') {
  const h = TG?.HapticFeedback; if (!h || !ver('6.1')) return;
  try {
    if (kind === 'tap') h.selectionChanged();
    else if (kind === 'success' || kind === 'warning' || kind === 'error') h.notificationOccurred(kind);
    else h.impactOccurred(kind);
  } catch {}
}

// ---------- links / sharing ----------
export function openLink(url: string) { if (TG?.openLink) TG.openLink(url); else window.open(url, '_blank', 'noopener'); }
export function shareLink(url: string, text: string) {
  const share = `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`;
  if (TG?.openTelegramLink) { TG.openTelegramLink(share); return 'telegram'; }
  if ((navigator as any).share) { (navigator as any).share({ title: 'Mars Crypto Colony', text, url }).catch(() => {}); return 'native'; }
  navigator.clipboard?.writeText(url).catch(() => {}); return 'copied';
}

// ---------- CloudStorage save sync (chunked: values are limited to 4096 chars per key) ----------
const CHUNK = 4000, MAXCHUNKS = 200;
const cs = () => (TG?.CloudStorage && ver('6.9') ? TG.CloudStorage : null);
const csCall = <T>(fn: (cb: (err: any, v: T) => void) => void) => new Promise<T>((res, rej) => { try { fn((e, v) => (e ? rej(e) : res(v))); } catch (e) { rej(e); } });
export const cloudAvailable = () => !!cs();

export async function cloudLoad(): Promise<string | null> {
  const c = cs(); if (!c) return null;
  try {
    const head = await csCall<string>(cb => c.getItem('mcc_n', cb));
    const n = Number(head || 0); if (!n || n > MAXCHUNKS) return null;
    const keys = Array.from({ length: n }, (_, k) => 'mcc_' + k);
    const vals = await csCall<Record<string, string>>(cb => c.getItems(keys, cb));
    const s = keys.map(k => vals[k] || '').join('');
    return s || null;
  } catch (e) { console.warn('CloudStorage load failed', e); return null; }
}
let cloudTimer: any = 0, cloudPending = '';
/** Debounced upload of the save JSON (localStorage stays the primary, instant save). */
export function cloudSave(json: string) {
  const c = cs(); if (!c) return;
  cloudPending = json; if (cloudTimer) return;
  cloudTimer = setTimeout(async () => {
    cloudTimer = 0; const data = cloudPending; const n = Math.ceil(data.length / CHUNK);
    if (n > MAXCHUNKS) return;
    try {
      for (let k = 0; k < n; k++) await csCall<boolean>(cb => c.setItem('mcc_' + k, data.slice(k * CHUNK, (k + 1) * CHUNK), cb));
      await csCall<boolean>(cb => c.setItem('mcc_n', String(n), cb));
    } catch (e) { console.warn('CloudStorage save failed', e); }
  }, 8000);
}
