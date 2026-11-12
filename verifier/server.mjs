// Mars Crypto Colony — USDT top-up verifier (REFERENCE STUB, NOT DEPLOYED)
// --------------------------------------------------------------------------
// Production rule: the browser must never be the authority for credited coins. The client
// sends { chainId, txHash, usdt, player } here; this server independently reads the chain,
// checks the receipt + ERC-20 Transfer log, enforces confirmations and replay protection,
// and only then credits the player's server-side account.
// TODO before production: real database (not a JSON file), player authentication (e.g. SIWE),
// rate limiting, monitoring, and re-org handling for low-confirmation chains.
import express from 'express';
import { JsonRpcProvider, Interface, getAddress, parseUnits } from 'ethers';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const TREASURY = process.env.TREASURY_ADDRESS; // EVM treasury (required for /verify)
if (!TREASURY && !process.env.TON_TREASURY_ADDRESS) { console.error('Set TREASURY_ADDRESS and/or TON_TREASURY_ADDRESS'); process.exit(1); }
const NETS = {
  56: { rpc: process.env.RPC_56 || 'https://bsc-rpc.publicnode.com', usdt: '0x55d398326f99059fF775485246999027B3197955', decimals: 18, conf: 3 },
  137: { rpc: process.env.RPC_137 || 'https://polygon-bor-rpc.publicnode.com', usdt: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F', decimals: 6, conf: 5 },
  1: { rpc: process.env.RPC_1 || 'https://ethereum-rpc.publicnode.com', usdt: '0xdAC17F958D2ee523a2206206994597C13D831ec7', decimals: 6, conf: 2 },
  42161: { rpc: process.env.RPC_42161 || 'https://arbitrum-one-rpc.publicnode.com', usdt: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', decimals: 6, conf: 2 },
};
// Must match src/config.ts TOPUP_PACKAGES
const PACKAGES = [{ usdt: '5', coins: 500 }, { usdt: '10', coins: 1100 }, { usdt: '25', coins: 3000 }, { usdt: '50', coins: 6500 }];
const DB = process.env.DB_FILE || './credited.json';
const db = existsSync(DB) ? JSON.parse(readFileSync(DB, 'utf8')) : { txs: {}, balances: {} };
const persist = () => writeFileSync(DB, JSON.stringify(db, null, 2));
const erc20 = new Interface(['event Transfer(address indexed from, address indexed to, uint256 value)']);

const app = express();
app.use(express.json({ limit: '4kb' }));
app.use((req, res, next) => { res.set('Access-Control-Allow-Origin', process.env.ALLOW_ORIGIN || '*'); res.set('Access-Control-Allow-Headers', 'content-type'); req.method === 'OPTIONS' ? res.sendStatus(204) : next(); });

app.post('/verify', async (req, res) => {
  try {
    if (!TREASURY) return res.status(500).json({ ok: false, error: 'TREASURY_ADDRESS not set' });
    const { chainId, txHash, usdt, player } = req.body || {};
    const net = NETS[Number(chainId)]; const pkg = PACKAGES.find(p => p.usdt === String(usdt));
    if (!net || !pkg || !/^0x[0-9a-fA-F]{64}$/.test(txHash || '')) return res.status(400).json({ ok: false, error: 'bad request' });
    const key = `${chainId}:${txHash.toLowerCase()}`;
    if (db.txs[key]) return res.json({ ok: false, error: 'already credited', credited: db.txs[key] }); // replay protection
    const provider = new JsonRpcProvider(net.rpc, Number(chainId), { staticNetwork: true });
    const rcpt = await provider.getTransactionReceipt(txHash);
    if (!rcpt) return res.status(202).json({ ok: false, pending: true, error: 'not mined yet' });
    if (rcpt.status !== 1) return res.json({ ok: false, error: 'transaction reverted' });
    const confs = (await provider.getBlockNumber()) - rcpt.blockNumber + 1;
    if (confs < net.conf) return res.status(202).json({ ok: false, pending: true, confirmations: confs, needed: net.conf });
    const want = parseUnits(pkg.usdt, net.decimals);
    const match = rcpt.logs.find(l => {
      if (getAddress(l.address) !== getAddress(net.usdt)) return false;
      try { const ev = erc20.parseLog(l); return ev?.name === 'Transfer' && getAddress(ev.args.to) === getAddress(TREASURY) && ev.args.value === want; } catch { return false; }
    });
    if (!match) return res.json({ ok: false, error: 'no matching USDT Transfer to treasury for this package' });
    const from = getAddress(erc20.parseLog(match).args.from);
    // TODO: bind `player` to `from` (e.g. require a SIWE session for that address).
    db.txs[key] = { from, player: player || from, coins: pkg.coins, usdt: pkg.usdt, at: new Date().toISOString() };
    db.balances[player || from] = (db.balances[player || from] || 0) + pkg.coins; persist();
    res.json({ ok: true, coins: pkg.coins, from, confirmations: confs });
  } catch (e) { console.error(e); res.status(500).json({ ok: false, error: 'verifier error' }); }
});
// ---- TON (USD₮ jetton) top-ups from the Telegram Mini App ----
// Client sends { order: "MCC-XXXXX", queryId, player: "<raw TON address>", usdt: "25" }.
// Verified via the toncenter v3 indexer: incoming, non-aborted USD₮ transfer to TON_TREASURY with exact amount,
// matching query_id + comment, from the player. TODO production: bind `player` to a TON Connect ton_proof session.
const TON_TREASURY = process.env.TON_TREASURY_ADDRESS; const TON_USDT = 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs';
const TONCENTER = process.env.TONCENTER_API || 'https://toncenter.com/api/v3';
app.post('/verify-ton', async (req, res) => {
  try {
    if (!TON_TREASURY) return res.status(500).json({ ok: false, error: 'TON_TREASURY_ADDRESS not set' });
    const { order, queryId, player, usdt } = req.body || {}; const pkg = PACKAGES.find(p => p.usdt === String(usdt));
    if (!pkg || !/^MCC-[A-Z0-9]{5}$/.test(order || '') || !/^\d{1,20}$/.test(queryId || '') || !player) return res.status(400).json({ ok: false, error: 'bad request' });
    const want = String(BigInt(pkg.usdt) * 1000000n);
    const h = process.env.TONCENTER_KEY ? { 'X-API-Key': process.env.TONCENTER_KEY } : {};
    const r = await fetch(`${TONCENTER}/jetton/transfers?owner_address=${encodeURIComponent(TON_TREASURY)}&jetton_master=${TON_USDT}&direction=in&limit=200&sort=desc`, { headers: h });
    const j = await r.json(); const norm = a => String(a || '').toUpperCase();
    // toncenter returns raw "0:HEX" addresses; pass TON_TREASURY / player in raw form for exact comparison.
    const m = (j.jetton_transfers || []).find(t => !t.transaction_aborted && t.amount === want && t.query_id === queryId
      && t.decoded_forward_payload?.comment === order && norm(t.source) === norm(player) && norm(t.destination) === norm(TON_TREASURY));
    if (!m) return res.status(202).json({ ok: false, pending: true });
    const key = `ton:${m.transaction_hash}`;
    if (db.txs[key]) return res.json({ ok: false, error: 'already credited' });
    db.txs[key] = { from: m.source, player, coins: pkg.coins, usdt: pkg.usdt, order, at: new Date().toISOString() };
    db.balances[player] = (db.balances[player] || 0) + pkg.coins; persist();
    res.json({ ok: true, coins: pkg.coins });
  } catch (e) { console.error(e); res.status(500).json({ ok: false, error: 'verifier error' }); }
});
app.get('/health', (_q, r) => r.json({ ok: true }));
app.listen(process.env.PORT || 8787, () => console.log('verifier listening'));
