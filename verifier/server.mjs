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

const TREASURY = process.env.TREASURY_ADDRESS; // REQUIRED
if (!TREASURY) { console.error('Set TREASURY_ADDRESS'); process.exit(1); }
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
app.get('/health', (_q, r) => r.json({ ok: true }));
app.listen(process.env.PORT || 8787, () => console.log('verifier listening'));
