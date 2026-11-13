/**
 * REAL TON layer for the Telegram Mini App (TON Connect: Telegram Wallet, Tonkeeper, MyTonWallet, …).
 *
 * Nothing here is simulated:
 *  - USD₮ balance = the player's real USD₮ jetton-wallet balance, read from the toncenter v3 indexer.
 *  - Top-up = a real jetton `transfer` (op 0x0f8a7ea5) of USD₮ to TON_TREASURY_ADDRESS, signed in the player's wallet,
 *    carrying a unique per-order comment ("MCC-xxxx") and a unique query_id.
 *  - Coins are credited ONLY after the indexer shows an incoming, non-aborted USD₮ transfer to the treasury
 *    from the player's address with the exact amount, query_id and comment. Each on-chain tx credits once.
 *
 * WARNING: PRODUCTION: client-side crediting is spoofable. A backend must verify (see verifier/server.mjs → /verify-ton)
 * and hold the player's balance. Set VITE_VERIFIER_URL to make the client defer to it.
 */
import type { TonConnectUI } from '@tonconnect/ui';
import { TON_TREASURY_ADDRESS, TON_USDT_MASTER, TON_USDT_DECIMALS, TONCENTER_API, TONCENTER_KEY, TONCONNECT_MANIFEST_URL, TON_GAS, VERIFIER_URL, tgConfigured, tgAppLink } from './config';
import { serverVerifyTopup, markGrantApplied } from './sync'; // [cloud] server-side verification + crediting
import { S, save, emit, addCoins, Tx, now } from './state';
import { inTelegram } from './telegram';

type Core = typeof import('@ton/core');
let core: Core | null = null;
async function getCore() { if (!core) { await import('./polyfill'); core = await import('@ton/core'); } return core; }

export const TONW = { ui: null as TonConnectUI | null, address: '', raw: '', wallet: '', usdt: null as null | string, units: 0n, jettonWallet: '', loading: false, error: '', ready: false };

export function tonTreasuryOk() {
  if (!TON_TREASURY_ADDRESS) return false;
  if (!core) return /^(0:[0-9a-fA-F]{64}|[EUk0][Qf][A-Za-z0-9_-]{46})$/.test(TON_TREASURY_ADDRESS);
  try { core.Address.parse(TON_TREASURY_ADDRESS); return true; } catch { return false; }
}

const api = async (path: string) => {
  const r = await fetch(TONCENTER_API.replace(/\/$/, '') + path, { headers: TONCENTER_KEY ? { 'X-API-Key': TONCENTER_KEY } : {} });
  if (r.status === 429) throw new Error('rate limited');
  if (!r.ok) throw new Error('toncenter ' + r.status);
  return r.json();
};

/** Creates the TON Connect UI once. Its official button is rendered into #ton-connect-btn (moved into the wallet panel). */
export async function initTon() {
  if (TONW.ui) return TONW.ui;
  await getCore();
  let host = document.getElementById('ton-connect-btn');
  if (!host) { host = document.createElement('div'); host.id = 'ton-connect-btn'; host.className = 'ton-host parked'; document.body.appendChild(host); }
  const { TonConnectUI: UI } = await import('@tonconnect/ui'); // lazy chunk: only loaded when needed
  if (TONW.ui) return TONW.ui;
  const ui = new UI({ manifestUrl: TONCONNECT_MANIFEST_URL, buttonRootId: 'ton-connect-btn' });
  ui.uiOptions = {
    uiPreferences: { borderRadius: 'm' },
    // Brings the user back into the Mini App after approving in Telegram Wallet / Tonkeeper.
    actionsConfiguration: inTelegram && tgConfigured() ? { twaReturnUrl: tgAppLink() as `${string}://${string}` } : {},
  };
  TONW.ui = ui;
  ui.onStatusChange(async w => {
    if (w?.account?.address) {
      TONW.raw = w.account.address;
      TONW.address = core!.Address.parse(w.account.address).toString({ bounceable: false, urlSafe: true });
      TONW.wallet = (w as any).name || (w as any).appName || 'TON wallet';
      emit('wallet'); await refreshTonBalance(); resumeTonPending();
    } else { TONW.raw = TONW.address = TONW.wallet = ''; TONW.usdt = null; TONW.jettonWallet = ''; emit('wallet'); }
  });
  TONW.ready = true; emit('wallet');
  return ui;
}
export async function tonConnect() { const ui = await initTon(); await ui.openModal(); }
export async function tonDisconnect() { try { await TONW.ui?.disconnect(); } catch {} }

/** Moves the persistent official TON Connect button into a slot inside the current panel (or parks it). */
export function mountTonButton() {
  const host = document.getElementById('ton-connect-btn'); if (!host) return;
  const slot = document.querySelector('#sheet .ton-slot');
  if (slot) { slot.appendChild(host); host.classList.remove('parked'); } else if (host.parentElement !== document.body) { document.body.appendChild(host); host.classList.add('parked'); }
}

/** REAL USD₮ (jetton) balance of the connected TON wallet. */
export async function refreshTonBalance() {
  if (!TONW.raw) { TONW.usdt = null; emit('wallet'); return; }
  TONW.loading = true; TONW.error = ''; emit('wallet');
  try {
    const j = await api(`/jetton/wallets?owner_address=${encodeURIComponent(TONW.raw)}&jetton_address=${TON_USDT_MASTER}&limit=1`);
    const w = j.jetton_wallets?.[0];
    TONW.units = w ? BigInt(w.balance) : 0n; TONW.jettonWallet = w?.address || '';
    TONW.usdt = (Number(TONW.units) / 10 ** TON_USDT_DECIMALS).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  } catch (e: any) { TONW.usdt = null; TONW.error = 'Could not read USD₮ balance: ' + (e?.message || e); }
  TONW.loading = false; emit('wallet');
}

const rand64 = () => { const b = new Uint32Array(2); crypto.getRandomValues(b); return (BigInt(b[0] & 0x7fffffff) << 32n) | BigInt(b[1]); };
const orderCode = () => 'MCC-' + Array.from(crypto.getRandomValues(new Uint8Array(5)), x => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[x % 32]).join('');

/** Sends a REAL USD₮ jetton transfer to the TON treasury via TON Connect. */
export async function tonPay(pkg: { usdt: number; coins: number }) {
  const c = await getCore();
  if (!tonTreasuryOk()) throw new Error('TON treasury address not configured');
  if (!TONW.ui || !TONW.raw) throw new Error('Connect your TON wallet first');
  await refreshTonBalance();
  if (!TONW.jettonWallet) throw new Error('This wallet has no USD₮ on TON yet');
  const amount = BigInt(Math.round(pkg.usdt * 10 ** TON_USDT_DECIMALS));
  if (TONW.units < amount) throw new Error(`Not enough USD₮: you have ${TONW.usdt}, need ${pkg.usdt}`);
  const qid = rand64(); const comment = orderCode();
  const me = c.Address.parse(TONW.raw); const treasury = c.Address.parse(TON_TREASURY_ADDRESS);
  const body = c.beginCell()
    .storeUint(0x0f8a7ea5, 32).storeUint(qid, 64).storeCoins(amount)
    .storeAddress(treasury)       // destination owner
    .storeAddress(me)             // response_destination (excess TON refunded to the player)
    .storeBit(0)                  // no custom_payload
    .storeCoins(1n)               // forward_ton_amount (1 nanoTON → treasury gets a transfer_notification with the comment)
    .storeBit(1).storeRef(c.beginCell().storeUint(0, 32).storeStringTail(comment).endCell())
    .endCell();
  const tx: Tx = { id: 'ton' + now(), kind: 'topup', label: `Top-up ${pkg.usdt} USD₮ (TON) → ${pkg.coins.toLocaleString()} coins`, amount: `${pkg.usdt} USDT`, at: now(),
    status: 'awaiting', net: 'ton', coins: pkg.coins, usdt: pkg.usdt, from: TONW.raw, order: comment, qid: qid.toString() };
  S.txs.unshift(tx); save(); emit('txs');
  try {
    await TONW.ui.sendTransaction({ validUntil: Math.floor(Date.now() / 1000) + 600,
      messages: [{ address: c.Address.parse(TONW.jettonWallet).toString({ bounceable: true }), amount: TON_GAS.toString(), payload: body.toBoc().toString('base64') }] });
    tx.status = 'pending'; tx.note = `Order ${comment} · waiting for the transfer on TON…`; save(); emit('txs');
    pollTon(tx); return tx;
  } catch (e: any) {
    const msg = String(e?.message || e); tx.status = /reject|declin|cancel/i.test(msg) ? 'rejected' : 'failed'; tx.note = msg.slice(0, 140); save(); emit('txs'); throw e;
  }
}

const polling = new Set<string>();
export function resumeTonPending() { for (const t of S.txs) if (t.kind === 'topup' && t.net === 'ton' && (t.status === 'pending' || t.status === 'confirming')) pollTon(t); }
const b64hex = (b: string) => Array.from(atob(b), ch => ch.charCodeAt(0).toString(16).padStart(2, '0')).join('');

/** Polls the indexer for the matching incoming transfer. No simulated confirmations. */
async function pollTon(tx: Tx) {
  if (polling.has(tx.id)) return; polling.add(tx.id);
  const c = await getCore(); const expected = String(BigInt(Math.round(tx.usdt! * 10 ** TON_USDT_DECIMALS)));
  const deadline = tx.at + 30 * 60_000;
  const tick = async () => {
    try {
      // [cloud] Backend available: the SERVER matches the jetton transfer and credits (source of truth). Below = offline fallback.
      const sv = await serverVerifyTopup('ton', { order: tx.order, queryId: tx.qid, player: tx.from, usdt: tx.usdt });
      if (sv) {
        if (sv.pending) {
          if (now() > deadline && !sv.review) { tx.status = 'failed'; tx.note = `No matching transfer for ${tx.order} found within 30 min. If USD₮ left your wallet, contact support with this order code.`; done(); return; }
          tx.note = `Order ${tx.order} · ${sv.review ? 'waiting for manual review' : 'server waiting for the transfer on TON…'}`; save(); emit('txs'); setTimeout(tick, sv.review ? 30000 : 8000); return;
        }
        if (!sv.ok) { tx.status = 'failed'; tx.note = 'Server rejected: ' + (sv.error || 'unknown'); done(); return; }
        const key = 'ton:' + tx.order;
        if (sv.grantId && !markGrantApplied(sv.grantId)) S.credited[key] = true; // already credited via cloud sync
        if (!S.credited[key]) { S.credited[key] = true; addCoins(tx.coins!, 'USD₮ top-up verified (TON)'); emit('toast', `Payment verified on TON! +${tx.coins!.toLocaleString()} coins`, 'usdt'); emit('coinburst', tx.coins); }
        tx.status = 'success'; tx.note = `Order ${tx.order} · verified by server`; done(); refreshTonBalance(); return;
      }
      const treasury = c.Address.parse(TON_TREASURY_ADDRESS).toRawString();
      const j = await api(`/jetton/transfers?owner_address=${encodeURIComponent(treasury)}&jetton_master=${TON_USDT_MASTER}&direction=in&start_utime=${Math.floor(tx.at / 1000) - 120}&limit=100&sort=desc`);
      const eq = (a: string, b: string) => { try { return c.Address.parse(a).equals(c.Address.parse(b)); } catch { return false; } };
      const m = (j.jetton_transfers || []).find((t: any) => !t.transaction_aborted && t.amount === expected && t.query_id === tx.qid
        && t.decoded_forward_payload?.comment === tx.order && eq(t.destination, treasury) && eq(t.source, tx.from!) && eq(t.jetton_master, TON_USDT_MASTER));
      if (!m) {
        if (now() > deadline) { tx.status = 'failed'; tx.note = `No matching transfer for ${tx.order} found within 30 min. If USD₮ left your wallet, contact support with this order code.`; done(); return; }
        setTimeout(tick, 7000); return;
      }
      if (VERIFIER_URL) {
        const res = await fetch(VERIFIER_URL.replace(/\/$/, '') + '/verify-ton', { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ order: tx.order, queryId: tx.qid, player: tx.from, usdt: String(tx.usdt) }) });
        const r = await res.json(); if (r.pending) { setTimeout(tick, 8000); return; }
        if (!r.ok) { tx.status = 'failed'; tx.note = 'Verifier rejected: ' + (r.error || res.status); done(); return; }
      }
      const key = 'ton:' + m.transaction_hash;
      tx.hash = b64hex(m.transaction_hash);
      if (!S.credited[key]) {
        S.credited[key] = true;
        addCoins(tx.coins!, 'USD₮ top-up verified (TON)');
        emit('toast', `Payment verified on TON! +${tx.coins!.toLocaleString()} coins`, 'usdt'); emit('coinburst', tx.coins);
      }
      tx.status = 'success'; tx.note = `Order ${tx.order} · confirmed on TON`; done(); refreshTonBalance();
    } catch (e: any) { tx.note = `Order ${tx.order} · waiting for network… ${e?.message || ''}`; save(); emit('txs'); setTimeout(tick, 9000); }
  };
  const done = () => { polling.delete(tx.id); save(); emit('txs'); };
  tick();
}
export const tonExplorerTx = (hexHash: string) => `https://tonviewer.com/transaction/${hexHash}`;
