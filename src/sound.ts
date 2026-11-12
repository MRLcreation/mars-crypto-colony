import { S } from './state';
import { haptic } from './telegram';
// Telegram HapticFeedback mirrors the sound effects (works even when sound is muted; no-op outside Telegram).
const HAPTIC: Record<string, Parameters<typeof haptic>[0]> = { tap: 'tap', coin: 'light', harvest: 'light', plant: 'light', level: 'success', error: 'error', whoosh: 'medium', build: 'medium', mars: 'light', fanfare: 'heavy' };
let ac: AudioContext | null = null;
const ctx = () => (ac ||= new (window.AudioContext || (window as any).webkitAudioContext)());
function tone(f: number, d: number, type: OscillatorType = 'sine', v = 0.12, delay = 0, slide = 0) {
  const a = ctx(); const t = a.currentTime + delay; const o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t); if (slide) o.frequency.exponentialRampToValueAtTime(f * slide, t + d);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.01); g.gain.exponentialRampToValueAtTime(0.001, t + d);
  o.connect(g).connect(a.destination); o.start(t); o.stop(t + d + 0.02);
}
export function sfx(k: 'tap' | 'coin' | 'harvest' | 'plant' | 'level' | 'error' | 'whoosh' | 'build' | 'mars' | 'fanfare') {
  haptic(HAPTIC[k]);
  if (!S.sound) return; try {
    switch (k) {
      case 'tap': tone(660, 0.06, 'triangle', 0.08); break;
      case 'coin': tone(988, 0.08, 'square', 0.05); tone(1319, 0.18, 'square', 0.05, 0.07); break;
      case 'harvest': tone(523, 0.1, 'triangle', 0.1); tone(784, 0.14, 'triangle', 0.1, 0.06); break;
      case 'plant': tone(300, 0.12, 'sine', 0.12, 0, 1.6); break;
      case 'mars': tone(880, 0.1, 'sine', 0.1); tone(1175, 0.1, 'sine', 0.1, 0.08); tone(1760, 0.2, 'sine', 0.08, 0.16); break;
      case 'error': tone(220, 0.18, 'sawtooth', 0.06, 0, 0.7); break;
      case 'whoosh': tone(200, 0.5, 'sawtooth', 0.04, 0, 4); break;
      case 'build': tone(392, 0.12, 'square', 0.06); tone(523, 0.12, 'square', 0.06, 0.1); tone(659, 0.25, 'square', 0.06, 0.2); break;
      case 'level': [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.25, 'triangle', 0.1, i * 0.11)); break;
      case 'fanfare': [392, 523, 659, 784, 659, 784, 1047].forEach((f, i) => tone(f, 0.35, 'triangle', 0.12, i * 0.16)); tone(130, 2.2, 'sawtooth', 0.04); break;
    }
  } catch {}
}
