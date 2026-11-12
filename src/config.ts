/**
 * MARS CRYPTO COLONY — payment / chain configuration
 *
 * WARNING: REAL-MONEY SETTINGS. Read README.md ("Going live with real USDT payments") before changing.
 *
 * TREASURY_ADDRESS: the wallet that RECEIVES players' USDT top-ups.
 *   Leave it empty ('') and the Pay button stays disabled with a
 *   "Treasury address not configured" notice. You can also set it at build time with
 *   VITE_TREASURY_ADDRESS=0x... npm run build
 *
 * PRODUCTION NOTE: this static client verifies the on-chain receipt itself before crediting coins,
 * which is fine for a demo but is SPOOFABLE (a player can edit their own localStorage / JS).
 * In production, coin crediting MUST happen on a backend that verifies the tx — see /verifier.
 */
export const TREASURY_ADDRESS: string = (import.meta as any).env?.VITE_TREASURY_ADDRESS || '';

/** Optional backend verifier URL (see /verifier/server.mjs). When set, the client asks it to verify + credit. */
export const VERIFIER_URL: string = (import.meta as any).env?.VITE_VERIFIER_URL || '';

/** WalletConnect needs a project id from cloud.reown.com — not configured, so only injected wallets are supported. */
export const WALLETCONNECT_PROJECT_ID = '';

export interface NetCfg {
  key: string; name: string; short: string; chainId: number; hex: string;
  usdt: string; decimals: number; explorer: string; rpc: string;
  native: { name: string; symbol: string; decimals: number };
  minConfirmations: number; color: string; disabled?: boolean; note?: string; kind?: 'evm' | 'ton';
}

// Official USDT contracts (verified on-chain: decimals() + symbol()).
// NOTE: BNB Chain (BSC) USDT uses 18 decimals; the others use 6.
export const NETWORKS: NetCfg[] = [
  { key: 'bsc', name: 'BNB Chain', short: 'BNB', chainId: 56, hex: '0x38',
    usdt: '0x55d398326f99059fF775485246999027B3197955', decimals: 18,
    explorer: 'https://bscscan.com', rpc: 'https://bsc-rpc.publicnode.com',
    native: { name: 'BNB', symbol: 'BNB', decimals: 18 }, minConfirmations: 3, color: '#F3BA2F' },
  { key: 'polygon', name: 'Polygon', short: 'POL', chainId: 137, hex: '0x89',
    usdt: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F', decimals: 6,
    explorer: 'https://polygonscan.com', rpc: 'https://polygon-bor-rpc.publicnode.com',
    native: { name: 'POL', symbol: 'POL', decimals: 18 }, minConfirmations: 5, color: '#8247E5' },
  { key: 'ethereum', name: 'Ethereum', short: 'ETH', chainId: 1, hex: '0x1',
    usdt: '0xdAC17F958D2ee523a2206206994597C13D831ec7', decimals: 6,
    explorer: 'https://etherscan.io', rpc: 'https://ethereum-rpc.publicnode.com',
    native: { name: 'Ether', symbol: 'ETH', decimals: 18 }, minConfirmations: 2, color: '#627EEA' },
  { key: 'arbitrum', name: 'Arbitrum', short: 'ARB', chainId: 42161, hex: '0xa4b1',
    usdt: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', decimals: 6,
    explorer: 'https://arbiscan.io', rpc: 'https://arbitrum-one-rpc.publicnode.com',
    native: { name: 'Ether', symbol: 'ETH', decimals: 18 }, minConfirmations: 2, color: '#28A0F0' },
  // TON (Telegram Wallet / Tonkeeper via TON Connect). USD₮ on TON is a jetton (master below, 6 decimals).
  { key: 'ton', name: 'TON', short: 'TON', chainId: -239, hex: '', usdt: 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs', decimals: 6,
    explorer: 'https://tonviewer.com', rpc: 'https://toncenter.com/api/v3', native: { name: 'Toncoin', symbol: 'TON', decimals: 9 },
    minConfirmations: 1, color: '#0098EA', kind: 'ton' },
  { key: 'tron', name: 'TRON', short: 'TRX', chainId: 0, hex: '0x0', usdt: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', decimals: 6,
    explorer: 'https://tronscan.org', rpc: '', native: { name: 'TRX', symbol: 'TRX', decimals: 6 }, minConfirmations: 19,
    color: '#EB0029', disabled: true, note: 'TRC-20 top-ups need TronLink support — coming soon' },
];

export const TOPUP_PACKAGES = [
  { usdt: 5, coins: 500, tag: '' },
  { usdt: 10, coins: 1100, tag: '+10%' },
  { usdt: 25, coins: 3000, tag: 'Popular' },
  { usdt: 50, coins: 6500, tag: 'Best value' },
];

export const netByKey = (k: string) => NETWORKS.find(n => n.key === k) || NETWORKS[0];
export const netByChain = (id: number) => NETWORKS.find(n => n.chainId === id && !n.disabled);

// ---------------------------------------------------------------------------------------------
// Telegram Mini App
// ---------------------------------------------------------------------------------------------
/** Your bot's username WITHOUT the @ (from @BotFather /newbot). Override: VITE_TG_BOT_USERNAME. */
export const TG_BOT_USERNAME: string = (import.meta as any).env?.VITE_TG_BOT_USERNAME || 'YOUR_BOT_USERNAME';
/** The Mini App short name registered with @BotFather /newapp. Override: VITE_TG_APP_SHORTNAME. */
export const TG_APP_SHORTNAME: string = (import.meta as any).env?.VITE_TG_APP_SHORTNAME || 'play';
export const tgConfigured = () => !!TG_BOT_USERNAME && TG_BOT_USERNAME !== 'YOUR_BOT_USERNAME';
/** Direct Mini App link: https://t.me/<bot>/<app>?startapp=<param> */
export const tgAppLink = (startapp?: string) => `https://t.me/${TG_BOT_USERNAME}/${TG_APP_SHORTNAME}${startapp ? '?startapp=' + encodeURIComponent(startapp) : ''}`;

// ---------------------------------------------------------------------------------------------
// TON top-ups (TON Connect) — WARNING: REAL MONEY
// ---------------------------------------------------------------------------------------------
/** TON wallet that RECEIVES USD₮ (jetton) top-ups. Empty => Pay disabled with a notice. Override: VITE_TON_TREASURY_ADDRESS. */
export const TON_TREASURY_ADDRESS: string = (import.meta as any).env?.VITE_TON_TREASURY_ADDRESS || '';
/** Official USD₮ jetton master on TON mainnet. */
export const TON_USDT_MASTER = 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs';
export const TON_USDT_DECIMALS = 6;
/** Public indexer used to read balances and verify incoming transfers (CORS-enabled, ~1 req/s without a key). */
export const TONCENTER_API: string = (import.meta as any).env?.VITE_TONCENTER_API || 'https://toncenter.com/api/v3';
/** Optional toncenter API key (raises rate limits). It is visible to players, so use a restricted key. */
export const TONCENTER_KEY: string = (import.meta as any).env?.VITE_TONCENTER_KEY || '';
/** TON Connect manifest. Must be served at a public https URL whose `url` field matches the deployed origin. */
export const TONCONNECT_MANIFEST_URL: string = (import.meta as any).env?.VITE_TONCONNECT_MANIFEST_URL || new URL('tonconnect-manifest.json', location.href).href;
/** TON attached to the jetton transfer for gas (unused part is refunded to the player via response_destination). */
export const TON_GAS = 50_000_000n; // 0.05 TON
