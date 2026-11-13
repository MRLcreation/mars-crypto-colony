// On-chain verification of REAL USDT top-ups. Nothing here is simulated: the server reads the receipt / indexer itself.
import { JsonRpcProvider, Interface, getAddress, parseUnits, isAddress } from 'ethers';

export const EVM_NETS = {
  56: { name: 'BNB Chain', rpc: process.env.RPC_56 || 'https://bsc-rpc.publicnode.com', usdt: '0x55d398326f99059fF775485246999027B3197955', decimals: 18, conf: 3 },
  137: { name: 'Polygon', rpc: process.env.RPC_137 || 'https://polygon-bor-rpc.publicnode.com', usdt: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F', decimals: 6, conf: 5 },
  1: { name: 'Ethereum', rpc: process.env.RPC_1 || 'https://ethereum-rpc.publicnode.com', usdt: '0xdAC17F958D2ee523a2206206994597C13D831ec7', decimals: 6, conf: 2 },
  42161: { name: 'Arbitrum', rpc: process.env.RPC_42161 || 'https://arbitrum-one-rpc.publicnode.com', usdt: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', decimals: 6, conf: 2 },
};
export const TON_USDT_MASTER = 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs';
export const evmTreasury = () => { const a = process.env.TREASURY_ADDRESS || process.env.VITE_TREASURY_ADDRESS || ''; return isAddress(a) && !/^0x0{40}$/i.test(a) ? getAddress(a) : ''; };
export const tonTreasury = () => process.env.TON_TREASURY_ADDRESS || process.env.VITE_TON_TREASURY_ADDRESS || '';

const erc20 = new Interface(['event Transfer(address indexed from, address indexed to, uint256 value)']);
// Tests replace this to avoid real RPC calls.
export const deps = {
  provider: (net, chainId) => new JsonRpcProvider(net.rpc, chainId, { staticNetwork: true }),
  fetch: (...a) => fetch(...a),
};

/** -> { status: 'pending'|'verified'|'rejected', from?, confirmations?, error? } */
export async function verifyEvm(chainId, txHash, usdt) {
  const net = EVM_NETS[chainId]; const treasury = evmTreasury();
  if (!net) return { status: 'rejected', error: 'unsupported network' };
  if (!treasury) return { status: 'rejected', error: 'treasury not configured' };
  const p = deps.provider(net, chainId);
  const rcpt = await p.getTransactionReceipt(txHash);
  if (!rcpt) return { status: 'pending', error: 'not mined yet' };
  if (rcpt.status !== 1) return { status: 'rejected', error: 'transaction reverted' };
  const confirmations = (await p.getBlockNumber()) - rcpt.blockNumber + 1;
  if (confirmations < net.conf) return { status: 'pending', confirmations, error: `${confirmations}/${net.conf} confirmations` };
  const want = parseUnits(String(usdt), net.decimals);
  for (const l of rcpt.logs || []) {
    if (getAddress(l.address) !== getAddress(net.usdt)) continue;
    let ev; try { ev = erc20.parseLog(l); } catch { continue; }
    if (ev?.name === 'Transfer' && getAddress(ev.args.to) === treasury && ev.args.value === want) return { status: 'verified', from: getAddress(ev.args.from), confirmations };
  }
  return { status: 'rejected', error: 'no matching USDT Transfer to the treasury for this package' };
}

/** TON USD₮ jetton: matched by order comment + query_id + exact amount via the toncenter v3 indexer. */
export async function verifyTon({ order, queryId, player, usdt }) {
  const treasury = tonTreasury(); if (!treasury) return { status: 'rejected', error: 'TON treasury not configured' };
  const api = process.env.TONCENTER_API || 'https://toncenter.com/api/v3';
  const h = process.env.TONCENTER_KEY ? { 'X-API-Key': process.env.TONCENTER_KEY } : {};
  const want = String(BigInt(Math.round(Number(usdt) * 1e6)));
  const r = await deps.fetch(`${api}/jetton/transfers?owner_address=${encodeURIComponent(treasury)}&jetton_master=${TON_USDT_MASTER}&direction=in&limit=200&sort=desc`, { headers: h });
  if (!r.ok) return { status: 'pending', error: 'indexer HTTP ' + r.status };
  const j = await r.json(); const norm = a => String(a || '').toUpperCase();
  const m = (j.jetton_transfers || []).find(t => !t.transaction_aborted && t.amount === want && (queryId == null || String(t.query_id) === String(queryId))
    && t.decoded_forward_payload?.comment === order && (!player || norm(t.source) === norm(player)));
  if (!m) return { status: 'pending', error: 'transfer not found yet' };
  return { status: 'verified', from: m.source, txHash: m.transaction_hash };
}
