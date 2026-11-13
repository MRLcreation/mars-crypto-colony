/**
 * REAL Web3 layer (EIP-1193 injected wallets: MetaMask, Trust, OKX, Coinbase, Rabby, in-app wallet browsers).
 *
 * Everything in this file talks to real blockchains. Nothing here is simulated:
 *  - USDT balance = real ERC-20 balanceOf() of the connected address on the selected network.
 *  - Top-ups = real ERC-20 transfer() to TREASURY_ADDRESS, signed by the player's wallet.
 *  - Coins are credited ONLY after the receipt is mined with status=1, has enough confirmations,
 *    AND a decoded Transfer(from=player, to=treasury, value=amount) log from the official USDT contract.
 *
 * WARNING: PRODUCTION: client-side crediting is spoofable (players control their browser + localStorage).
 * Use the backend verifier (/verifier/server.mjs) as the source of truth and credit balances server-side.
 */
import { BrowserProvider, Contract, JsonRpcProvider, getAddress, id as keccakId, isAddress, parseUnits, formatUnits, zeroPadValue } from 'ethers';
import { NETWORKS, NetCfg, TREASURY_ADDRESS, VERIFIER_URL, netByChain, netByKey } from './config';
import { S, save, emit, addCoins, Tx, now } from './state';
import { serverVerifyTopup, markGrantApplied } from './sync'; // [cloud] server-side verification + crediting

const ERC20 = ['function balanceOf(address) view returns (uint256)', 'function transfer(address,uint256) returns (bool)', 'function decimals() view returns (uint8)'];
const TRANSFER_TOPIC = keccakId('Transfer(address,address,uint256)');

export const WAL = {
  eth: null as any, provider: null as BrowserProvider | null, address: '', chainId: 0,
  usdt: null as null | string, usdtNet: '', loading: false, error: '',
};
export function getInjected(): any {
  const w = window as any; const e = w.ethereum;
  if (!e) return null;
  if (Array.isArray(e.providers) && e.providers.length) return e.providers.find((p: any) => p.isMetaMask) || e.providers[0];
  return e;
}
export const hasWallet = () => !!getInjected();
export const shortAddr = (a: string) => a ? a.slice(0, 6) + '…' + a.slice(-4) : '';
export const treasuryOk = () => isAddress(TREASURY_ADDRESS) && /^0x[0-9a-fA-F]{40}$/.test(TREASURY_ADDRESS) && !/^0x0{40}$/i.test(TREASURY_ADDRESS);
export const walletName = () => { const e = WAL.eth || getInjected(); if (!e) return ''; return e.isOKExWallet || e.isOkxWallet ? 'OKX Wallet' : e.isTrust || e.isTrustWallet ? 'Trust Wallet' : e.isCoinbaseWallet ? 'Coinbase Wallet' : e.isRabby ? 'Rabby' : e.isMetaMask ? 'MetaMask' : 'Web3 Wallet'; };

export async function connect() {
  const eth = getInjected(); if (!eth) throw new Error('NO_WALLET');
  WAL.eth = eth; WAL.provider = new BrowserProvider(eth, 'any');
  const accts: string[] = await eth.request({ method: 'eth_requestAccounts' });
  WAL.address = accts[0] ? getAddress(accts[0]) : '';
  WAL.chainId = Number(await eth.request({ method: 'eth_chainId' }));
  const n = netByChain(WAL.chainId); if (n) S.netKey = n.key;
  if (!(eth as any).__mccBound) {
    (eth as any).__mccBound = true;
    eth.on?.('accountsChanged', (a: string[]) => { WAL.address = a[0] ? getAddress(a[0]) : ''; WAL.usdt = null; emit('wallet'); refreshBalance(); });
    eth.on?.('chainChanged', (c: string) => { WAL.chainId = Number(c); const n = netByChain(WAL.chainId); if (n) S.netKey = n.key; WAL.usdt = null; WAL.provider = new BrowserProvider(eth, 'any'); emit('wallet'); refreshBalance(); });
  }
  localStorage.setItem('mcc_wallet_auto', '1');
  emit('wallet'); await refreshBalance(); resumePending();
}
export async function tryAutoConnect() {
  const eth = getInjected(); if (!eth || !localStorage.getItem('mcc_wallet_auto')) return;
  try { const a: string[] = await eth.request({ method: 'eth_accounts' }); if (a && a.length) await connect(); } catch {}
}
export function disconnect() { WAL.address = ''; WAL.usdt = null; localStorage.removeItem('mcc_wallet_auto'); emit('wallet'); }

export async function switchNetwork(n: NetCfg) {
  if (n.disabled) throw new Error(n.note);
  S.netKey = n.key; save(); emit('wallet');
  if (n.kind === 'ton') return; // TON uses TON Connect (src/ton.ts)
  if (!WAL.eth || !WAL.address) { WAL.usdt = null; return; }
  try { await WAL.eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: n.hex }] }); }
  catch (e: any) {
    if (e?.code === 4902 || /Unrecognized chain|not been added/i.test(e?.message || '')) {
      await WAL.eth.request({ method: 'wallet_addEthereumChain', params: [{ chainId: n.hex, chainName: n.name, rpcUrls: [n.rpc], blockExplorerUrls: [n.explorer], nativeCurrency: n.native }] });
    } else throw e;
  }
}
const readers: Record<string, JsonRpcProvider> = {};
function reader(n: NetCfg) { return (readers[n.key] ||= new JsonRpcProvider(n.rpc, n.chainId, { staticNetwork: true })); }

/** Reads the REAL USDT balance of the connected address on the selected network. */
export async function refreshBalance() {
  const n = netByKey(S.netKey);
  if (!WAL.address || n.disabled || n.kind === 'ton') { WAL.usdt = null; emit('wallet'); return; }
  WAL.loading = true; WAL.error = ''; emit('wallet');
  try {
    const prov = WAL.chainId === n.chainId && WAL.provider ? WAL.provider : reader(n);
    const c = new Contract(n.usdt, ERC20, prov);
    const raw: bigint = await c.balanceOf(WAL.address);
    WAL.usdt = Number(formatUnits(raw, n.decimals)).toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
    WAL.usdtNet = n.key;
  } catch (e: any) { WAL.usdt = null; WAL.error = 'Could not read balance: ' + (e?.shortMessage || e?.message || e); }
  WAL.loading = false; emit('wallet');
}

/** Sends a REAL USDT transfer to the treasury. Returns the tx hash. */
export async function payUsdt(pkg: { usdt: number; coins: number }) {
  const n = netByKey(S.netKey);
  if (!treasuryOk()) throw new Error('Treasury address not configured');
  if (!WAL.address || !WAL.provider) throw new Error('Connect your wallet first');
  if (n.disabled) throw new Error(n.note);
  if (WAL.chainId !== n.chainId) await switchNetwork(n);
  const prov = new BrowserProvider(WAL.eth, 'any'); const signer = await prov.getSigner();
  const c = new Contract(n.usdt, ERC20, signer);
  const amount = parseUnits(String(pkg.usdt), n.decimals);
  const tx: Tx = { id: 't' + now(), kind: 'topup', label: `Top-up ${pkg.usdt} USDT → ${pkg.coins.toLocaleString()} coins`, amount: `${pkg.usdt} USDT`, at: now(),
    status: 'awaiting', net: n.key, coins: pkg.coins, usdt: pkg.usdt, from: WAL.address };
  S.txs.unshift(tx); save(); emit('txs');
  try {
    const sent = await c.transfer(getAddress(TREASURY_ADDRESS), amount);
    tx.hash = sent.hash; tx.status = 'pending'; save(); emit('txs');
    poll(tx);
    return tx;
  } catch (e: any) {
    tx.status = e?.code === 'ACTION_REJECTED' || e?.code === 4001 ? 'rejected' : 'failed'; tx.note = e?.shortMessage || e?.message; save(); emit('txs'); throw e;
  }
}

const polling = new Set<string>();
export function resumePending() { for (const t of S.txs) if (t.kind === 'topup' && t.net !== 'ton' && t.hash && (t.status === 'pending' || t.status === 'confirming')) poll(t); }

/** Polls the chain for the receipt and verifies it before crediting. No simulated confirmations. */
async function poll(tx: Tx) {
  if (!tx.hash || polling.has(tx.hash)) return; polling.add(tx.hash);
  const n = netByKey(tx.net!); const rpc = reader(n);
  const tick = async () => {
    try {
      // [cloud] Backend available: the SERVER reads the chain and credits (source of truth). Local check below = offline fallback.
      const sv = await serverVerifyTopup('evm', { chainId: n.chainId, txHash: tx.hash, usdt: tx.usdt }, WAL.eth && WAL.address ? { eth: WAL.eth, address: WAL.address } : undefined);
      if (sv) {
        if (sv.pending) { tx.status = 'confirming'; tx.note = sv.review ? 'Waiting for manual review: ' + (sv.error || '') : 'Server verifying on-chain… ' + (sv.error || ''); save(); emit('txs'); setTimeout(tick, sv.review ? 30000 : 6000); return; }
        if (!sv.ok) { tx.status = 'failed'; tx.note = 'Server rejected: ' + (sv.error || 'unknown'); done(); return; }
        if (sv.grantId && !markGrantApplied(sv.grantId)) S.credited[tx.hash!.toLowerCase()] = true; // already credited via cloud sync
        if (!S.credited[tx.hash!.toLowerCase()]) {
          S.credited[tx.hash!.toLowerCase()] = true; addCoins(tx.coins!, `USDT top-up verified (${n.name})`);
          emit('toast', `Payment verified on ${n.name}! +${tx.coins!.toLocaleString()} coins`, 'usdt'); emit('coinburst', tx.coins);
        }
        tx.status = 'success'; tx.note = 'Verified by server'; done(); refreshBalance(); return;
      }
      const r = await rpc.getTransactionReceipt(tx.hash!);
      if (!r) { setTimeout(tick, 4000); return; }
      if (r.status !== 1) { tx.status = 'failed'; tx.note = 'Transaction reverted on-chain'; done(); return; }
      const head = await rpc.getBlockNumber(); const conf = head - r.blockNumber + 1;
      if (conf < n.minConfirmations) { tx.status = 'confirming'; tx.note = `${conf}/${n.minConfirmations} confirmations`; save(); emit('txs'); setTimeout(tick, 4000); return; }
      const amount = parseUnits(String(tx.usdt), n.decimals);
      const ok = verifyTransferLog(r.logs as any, n, tx.from!, TREASURY_ADDRESS, amount);
      if (!ok) { tx.status = 'failed'; tx.note = 'No matching USDT Transfer to treasury found in receipt'; done(); return; }
      if (VERIFIER_URL) {
        // Production path: let the backend verify + credit (source of truth).
        const res = await fetch(VERIFIER_URL.replace(/\/$/, '') + '/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chainId: n.chainId, txHash: tx.hash, player: tx.from, usdt: String(tx.usdt) }) });
        const j = await res.json(); if (j.pending) { tx.note = 'Verifier waiting for confirmations…'; save(); emit('txs'); setTimeout(tick, 8000); return; }
        if (!j.ok) { tx.status = 'failed'; tx.note = 'Verifier rejected: ' + (j.error || res.status); done(); return; }
      }
      if (!S.credited[tx.hash!.toLowerCase()]) {
        S.credited[tx.hash!.toLowerCase()] = true;
        addCoins(tx.coins!, `USDT top-up verified (${n.name})`);
        emit('toast', `Payment verified on ${n.name}! +${tx.coins!.toLocaleString()} coins`, 'usdt');
        emit('coinburst', tx.coins);
      }
      tx.status = 'success'; tx.note = `${conf} confirmations`; done(); refreshBalance();
    } catch (e: any) { tx.note = 'Waiting for network… ' + (e?.shortMessage || ''); save(); emit('txs'); setTimeout(tick, 6000); }
  };
  const done = () => { polling.delete(tx.hash!); save(); emit('txs'); };
  tick();
}

export function verifyTransferLog(logs: { address: string; topics: string[]; data: string }[], n: NetCfg, from: string, to: string, amount: bigint) {
  const pad = (a: string) => zeroPadValue(getAddress(a), 32).toLowerCase();
  return logs.some(l => l.address.toLowerCase() === n.usdt.toLowerCase() && l.topics[0]?.toLowerCase() === TRANSFER_TOPIC.toLowerCase()
    && l.topics[1]?.toLowerCase() === pad(from) && l.topics[2]?.toLowerCase() === pad(to) && BigInt(l.data) === amount);
}
export const explorerTx = (net: string, hash: string) => net === 'ton' ? `https://tonviewer.com/transaction/${hash}` : `${netByKey(net).explorer}/tx/${hash}`;
export { NETWORKS };
