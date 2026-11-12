# MARS CRYPTO COLONY

A mobile-first isometric Web3 farming game by **MRL Creation**. Plant crops, raise goats, run factories, fly drone deliveries, mine MARS, expand across 4 Mars regions and 12 levels. At level 12 you build the Interplanetary Spaceport and the first shuttle lands.

Stack: Vite + TypeScript, a custom Canvas2D isometric renderer, ethers v6 for the wallet. Fonts (Lilita One, Baloo 2) are bundled locally. No game engine and no backend are required to play.

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # -> dist/
npm start          # serves dist/ on $PORT (default 8080) with server.mjs (no dependencies)
```

### Debug / testing
- `?debug=1`: timers run 8x faster and a 🐞 button appears (+XP, +level, coins, MARS, fill goods, finish timers, jump to level 12, play the shuttle finale, reset save).
- `?debug=1&autoplay`: skips the splash.
- `node tests/flow.mjs` (or `VP=desk node tests/flow.mjs`): Playwright click-through of the whole game against `http://localhost:4173` (`PORT=4173 npm start`). Add `VIDEO=1` to record a video.
- The save is stored in `localStorage` under the key `mcc_save_v1`.

## What is real vs. simulated

| Feature | Status |
|---|---|
| Wallet connect (MetaMask, Trust, OKX, Coinbase and any EIP-1193 injected wallet), address, chainId, network switch/add | **Real** |
| USDT balance in the HUD | **Real.** `balanceOf` on the selected chain's USDT contract. Shows `--` when no wallet is connected. Never faked. |
| USDT top-up payment | **Real** ERC-20 `transfer` to `TREASURY_ADDRESS`. Disabled until the address is configured. |
| Payment confirmation | **Real.** Polls the receipt and requires status success, N confirmations, and a Transfer log that matches the token, the treasury and the amount. Coins are credited once per tx hash. |
| Coins, MARS, items, levels, buildings | In-game only (localStorage). **MARS is an in-game token, not on-chain.** |
| NFT marketplace and P2P trading | In-game collectibles, **not minted on-chain yet**. The P2P buyers and listings are simulated. |
| Leaderboard, colonies, guilds, season totals | Demo players and demo guilds (labelled "demo"). Your own colony stats are real local data. |
| Referral | The link is generated and copyable. Join tracking needs a backend, so it shows 0. |
| Transaction history | Real on-chain top-ups (with explorer links) plus in-game events labelled **IN-GAME**. |

## Going live with real USDT payments: what you must provide

1. **Treasury address.** Set `VITE_TREASURY_ADDRESS=0x...` at build time, or edit `src/config.ts`. Until then the Pay button is disabled and the game shows "Treasury address not configured". Use a wallet you control, ideally a multisig.
2. **Networks.** BNB Chain, Polygon, Ethereum and Arbitrum are configured with the official USDT contracts in `src/config.ts` (decimals checked on-chain). Remove any you don't want. TRON (TRC-20) needs TronLink/TronWeb and is marked "coming soon".
3. **Backend verifier (required for production).** The browser check is real, but a browser can be tampered with. Production crediting must happen server-side. `verifier/server.mjs` is a reference Express + ethers stub (not deployed). It verifies receipt status, confirmations and the Transfer log, and prevents replays by tx hash. Host it, then set `VITE_VERIFIER_URL=https://your-verifier`. Before going live, add a real database, player auth (e.g. Sign-In with Ethereum), rate limiting, and server-side storage of the player's coins.
4. **WalletConnect (optional).** WalletConnect lets desktop users scan a QR code with a mobile wallet. It needs a WalletConnect Cloud project ID (`WALLETCONNECT_PROJECT_ID` in `src/config.ts`). It isn't integrated yet; it's a follow-up. Mobile users can already open the game inside their wallet app's browser ("Open in MetaMask mobile").
5. Legal and compliance review for selling in-game currency for crypto in your target markets.

## Project layout
- `src/config.ts`: treasury, verifier URL, networks, USDT contracts, top-up packages
- `src/wallet.ts`: EIP-1193 connect, balance, payment, receipt verification
- `src/data.ts`: items, crops, buildings, levels, regions, NFT catalog
- `src/state.ts`: save state, economy, orders, missions
- `src/world.ts`: isometric renderer, sprites, agents, drones, particles, input
- `src/game.ts`: HUD, panels, gameplay, tutorial, level-ups, finale
- `public/assets`: game art (WebP)
- `server.mjs`: static server for deployment
- `verifier/`: reference payment verifier (not deployed)
