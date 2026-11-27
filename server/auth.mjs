// Player authentication: Telegram Mini App initData (HMAC-SHA256 with the bot token), anonymous device accounts,
// and optional EIP-191 wallet linking. Sessions are HS256 JWTs signed with JWT_SECRET.
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { verifyMessage, getAddress } from 'ethers';

let devSecretWarned = false;
export function jwtSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  if (!devSecretWarned) { console.warn('JWT_SECRET not set: using an ephemeral secret (sessions reset on restart)'); devSecretWarned = true; }
  return (globalThis.__mccDevSecret ||= crypto.randomBytes(32).toString('hex'));
}
export const signToken = (uid) => jwt.sign({ uid }, jwtSecret(), { algorithm: 'HS256', expiresIn: '180d' });
export function readToken(req) {
  const h = req.headers.authorization || ''; const t = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!t) return null;
  try { const p = jwt.verify(t, jwtSecret(), { algorithms: ['HS256'] }); const uid = Number(p?.uid); return Number.isSafeInteger(uid) && uid > 0 ? uid : null; } catch { return null; }
}

/**
 * Validates Telegram WebApp initData (https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app).
 * Returns the parsed payload ({ user, auth_date, start_param, ... }) or throws.
 */
export function validateInitData(initData, botToken, maxAgeSec = Number(process.env.TG_INITDATA_MAX_AGE || 86400 * 7), nowSec = Math.floor(Date.now() / 1000)) {
  if (!botToken) throw new Error('TELEGRAM_BOT_TOKEN not configured');
  if (typeof initData !== 'string' || initData.length > 8192) throw new Error('bad initData');
  const params = new URLSearchParams(initData); const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) throw new Error('missing hash');
  params.delete('hash');
  const dcs = [...params.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const calc = crypto.createHmac('sha256', secret).update(dcs).digest();
  if (!crypto.timingSafeEqual(calc, Buffer.from(hash, 'hex'))) throw new Error('invalid signature');
  const authDate = Number(params.get('auth_date') || 0);
  if (!authDate || nowSec - authDate > maxAgeSec) throw new Error('initData expired');
  const out = Object.fromEntries(params.entries());
  out.user = out.user ? JSON.parse(out.user) : null;
  if (!out.user?.id) throw new Error('no user in initData');
  return out;
}
/** Test helper: builds signed initData exactly like Telegram does. */
export function signInitData(fields, botToken) {
  const params = new URLSearchParams(); for (const [k, v] of Object.entries(fields)) params.set(k, typeof v === 'string' ? v : JSON.stringify(v));
  const dcs = [...params.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  params.set('hash', crypto.createHmac('sha256', secret).update(dcs).digest('hex'));
  return params.toString();
}

export const walletMessage = (address, nonce, host) =>
  `Mars Crypto Colony wants you to link your wallet to your colony account.\n\nWallet: ${address}\nDomain: ${host}\nNonce: ${nonce}\n\nSigning is free and does not send a transaction.`;
export function recoverWallet(message, signature) { return getAddress(verifyMessage(message, signature)); }

export const newReferralCode = () => 'MRL-' + crypto.randomBytes(4).toString('hex').slice(0, 6).toUpperCase();
export const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
