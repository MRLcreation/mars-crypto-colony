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
- `?debug=1` (only in `npm run dev` or a test build made with `npm run build:test`; the production `npm run build` that Railway runs ignores it): timers run 8x faster and a bug button appears (+XP, +level, coins, MARS, fill goods, finish timers, jump to level 12, play the shuttle finale, reset save).
- `?debug=1&autoplay`: skips the splash.
- `node tests/flow.mjs` (or `VP=desk node tests/flow.mjs`): Playwright click-through of the whole game against `http://localhost:4173` (`PORT=4173 npm start`). Add `VIDEO=1` to record a video.
- `node tests/telegram.mjs`: runs the game inside a mocked Telegram WebApp at 390x844 (SDK calls, safe areas, BackButton, haptics, Telegram identity, referral links, TON Connect, CloudStorage). Screenshots go to `screenshots/telegram_*.png`.
- `node tests/camera.mjs` (or `VP=desk`): big map, rubber-band bounds, inertia, the off-screen indicator, zoomed-out overview, dust storm and an fps sample.
- `node tests/zoomfix.mjs`: min zoom plus the four pan extremes at 1280x800, 1920x1080 and 390x844, checking that no void or map edge is visible. Screenshots go to `screenshots/zoomfix_*.png`.
- `node tests/reveal.mjs`: progressive fog reveal (level 1, level 2, level 12, persistence after reload) and a zoomed-in recording of the walking colonists (`screenshots/reveal_*.png`, `screenshots/walk_closeup.png`, `screenshots/video/walking.webm`).
- Browser tests need a test build: `npm run build:test && npx vite preview --port 4173`.
- `node tests/playthrough.mjs`: a bot plays a fresh save from level 1 to 12 with the real game actions (harvest, plant, feed, milk, factories, mining, deliveries, land, every building, research, lab upgrades, the Spaceport finale) with accelerated time, and asserts no softlock, no negative resources, storage never over capacity, every level reached, every map zone revealed, research progress and the shuttle finale.
- `node tests/research.mjs`: Research Lab + Tech Tree end to end (guide, building the lab, RP accrual, starting/claiming/speeding up research, locks, lab upgrade, every effect kind, persistence) at 390x844 and 1280x800. Screenshots go to `screenshots/research_*.png`.
- `TAG=after node tests/scale.mjs`: ready badges, crops, goats and colonists at default zoom and zoomed in (`screenshots/scale_<TAG>_*.png`).
- `node tests/noemoji.mjs`: opens every panel and tab and fails if any emoji (or unrendered template text) shows up in the UI.
- The save is stored in `localStorage` under the key `mcc_save_v1`. Inside Telegram it is `mcc_save_v1_tg_<telegram user id>`, mirrored to Telegram CloudStorage.

## First-time guide
A new colony is walked through levels 1 and 2 (through level 3) by Commander Nova, a helmeted colonist. One short instruction appears at a time, with the rest of the screen dimmed and a pointing hand on exactly what to tap or drag: plant wheat, harvest with the sickle, send a drone delivery, reach level 2, look at the map reveal, build a Goat Pen and collect milk, build a Research Lab and start your first research, claim a daily mission, reach level 3, then build a Bakery and bake bread. Steps only advance when you do the action, and the guide adapts if you already did something. You can skip it, or replay it from Profile → Settings. After the guide, a "Next goal" chip on the left suggests what to do next.

## How to play (controls)
- **Swipe to farm.** Tap a ripe field: it is harvested and a **sickle** bubble pops up above it. Drag the sickle across plots and every plot your finger passes over is harvested instantly. Tap the sickle without dragging to harvest **every** ripe plot in a wave. Empty fields work the same way with the **seed bag** (it remembers your last crop; the small button next to it changes the crop). Dragging a tool never pans the camera.
- **Batch actions.** Tapping the sickle or seed bag without dragging harvests every ripe plot / plants the whole field in a wave. Tapping a goat pen feeds or collects every pen; tapping a ready factory collects every ready factory. There are no separate "harvest all / plant all" buttons: farming is done on the fields themselves.
- **Camera.** 1:1 drag-pan with an inertial glide after release, slight rubber-band bounds, pinch zoom and mouse-wheel zoom around the cursor. Zoom-out is limited per screen size (about 10 tiles across on a phone, up to 20 on a wide desktop) so the world always fills the screen. When the current objective (tutorial target, the tool bubble, or your outpost) is off-screen, a bubble pinned to the screen edge points at it; tap it to glide back.
- **The map** is 36x36 playable tiles (4x the original), surrounded by a wide ring of non-interactive wilderness (same terrain, fading into dusty haze), so there is no visible edge or floating-island look. Ground colours blend between regions and there is no tile grid except while placing a building. Regions: Red Plains around the outpost, Olympus Ridge (east, level 4), Valles Canyon (west, level 7) and Polar Ice (north, level 10). Land that is revealed but not yet unlocked for building carries padlock signposts with the unlock level. Periodic dust storms roll through. Old saves keep working: the original 18x18 outpost keeps its coordinates.
- **Progressive map reveal.** A new colony only sees its Home Outpost; everything else sits under soft drifting Mars dust with silhouettes of mesas, craters and the distant shuttle pad showing through. Every level reveals one zone (12 in total: Home Outpost, North Fields, East Fields, Olympus Ridge, West Fields, South Fields, Valles Canyon, Olympus Highlands, Deep Valles, Polar Ice, Polar Ice Cap, and at level 12 the Shuttle Landing Zone). On level-up the dust clears in a wave, the camera glides to the new zone and a short region banner appears. Fogged zones show an "Unlocks at Level N" marker with a padlock (the next one pulses gold), tapping fogged land tells you when it unlocks, and the camera is held to the revealed area plus a small margin. Reveal progress is saved (`revealed` in the save); older saves start with every zone up to their current level revealed.
- **Colonists** walk outdoors in space suits with glass helmets (3 suited walkers with 4-frame walk cycles, plus the robot and rover). They path along open, revealed tiles around buildings, accelerate, slow down and turn smoothly, bounce in the low gravity, kick up small dust puffs on each step and cast a soft shadow.
- **Research Lab and Tech Tree** (level 2, Build > Tech). The lab makes **Research Points (RP)** on its own, also while you are away (up to 8 hours); RP shows in the purple flask button on the right of the HUD. Upgrade it to an **Advanced Lab** (level 5) and **Advanced Lab II** (level 8) for 2, 5 and 9 RP per minute; the **Tech Hub** (level 9) adds +50% RP and 15% faster research. Tap the lab to open the Tech Tree: 5 branches (Agriculture, Livestock, Industry, Logistics, Mining) with 4 tiers each. Every node costs RP + coins, takes real time (one research at a time, speed it up with coins), needs the previous tier, a level and sometimes a node from another branch (cross links). Finished research is claimed by tapping the lab (a small "Done" badge appears) and its effect applies immediately: faster crops and bonus crops, faster milk, +1 milk, extra goat pens, faster factories, extra queue slots, better and faster drone deliveries, an extra order slot, faster MARS mining with a bigger buffer, and two new items from the mine (Iron Ore, Ice Crystals). Research is saved with the game. Two daily missions use it ("Complete a research project", "Earn 30 Research Points") and the colony guide walks you through the first lab and research once you reach level 2.
- **Ready badges** (milk, factory goods, ripe crops, MARS, drone order ready at HQ, research done) are small soft circles with the item icon (about 30 px at the default phone zoom, max 36 px) that bob gently just above the building.
- **Build** is a slide-up sheet with Houses, Farm, Factories, Crypto and Decor tabs. Each card shows the cost and what you get (for example "+4 colonists"). Locked items are greyed out with a padlock and "Lv N".

## Telegram Mini App

The same build runs as a normal web game and as a Telegram Mini App. Telegram is detected at runtime (`window.Telegram.WebApp` with `initData`), and every Telegram feature is feature-detected, so nothing changes in a normal browser.

Inside Telegram the game:
- calls `ready()` and `expand()`, disables vertical swipes (so dragging the map doesn't close the app), and sets header, background and bottom-bar colours to match the art;
- respects Telegram safe areas (`safeAreaInset` and `contentSafeAreaInset`);
- shows the Telegram **BackButton** while a panel is open (it closes the panel);
- uses **HapticFeedback** on taps, planting, harvesting, errors and level-ups;
- uses the Telegram name, @username and photo for the profile and the leaderboard;
- saves per Telegram user and syncs the save to **CloudStorage** (chunked, best effort);
- builds referral links `https://t.me/<BOT_USERNAME>/<APP_SHORT_NAME>?startapp=ref_<telegramId>`, reads `start_param` on launch, and shares through Telegram's share sheet;
- uses **TON Connect** for wallets (Telegram Wallet, Tonkeeper and others): real address, real USD₮ (TON jetton) balance, and real USD₮ top-ups. The network chip shows **TON**. Browsers keep the EVM wallet path.

### Setup with @BotFather (you need to do this; no token is stored in the repo)
1. Open **@BotFather**, send `/newbot`, pick a name and a username (for example `MarsColonyBot`). Keep the **bot token** secret.
2. Send `/newapp`, choose the bot, fill in title, description and a 640x360 image, then give the **Web App URL** (your deployed HTTPS URL, e.g. `https://mars-crypto-colony-production.up.railway.app/`) and a **short name** (for example `play`). The app link becomes `https://t.me/<bot username>/<short name>`.
3. Optional: `/setmenubutton` → choose the bot → send the same URL and a label like `Play`. This adds a Play button next to the chat input.
4. Set these build variables (Railway → Variables, or `.env`) and redeploy:

| Variable | Purpose |
|---|---|
| `VITE_TG_BOT_USERNAME` | bot username without `@` (used for referral links) |
| `VITE_TG_APP_SHORTNAME` | Mini App short name from `/newapp` (default `play`) |
| `VITE_TON_TREASURY_ADDRESS` | TON address that receives USD₮ top-ups. Empty = TON Pay disabled with a notice |
| `VITE_TONCENTER_KEY` | optional toncenter API key (higher rate limits) |
| `VITE_TONCENTER_API` | optional, default `https://toncenter.com/api/v3` |
| `VITE_TONCONNECT_MANIFEST_URL` | optional, absolute URL of the TON Connect manifest |
| `PUBLIC_URL` | runtime variable for `server.mjs`: public base URL used to fill the manifest |

### TON Connect manifest
`public/tonconnect-manifest.json` must be reachable at `https://<your domain>/tonconnect-manifest.json`, and its `url` and `iconUrl` must point at your domain. `server.mjs` serves the file dynamically: while it still contains the placeholder `https://YOUR-DEPLOY-URL`, the placeholder is replaced with `PUBLIC_URL` (or the request host). When your domain is final, put it in the file (`url`, `iconUrl`, `termsOfUseUrl`, `privacyPolicyUrl`) and commit it.

### The bot (`bot/`)
`bot/bot.mjs` is a dependency-free Node script (long polling). It answers `/start` (including `/start ref_123`) with a **Play** button that opens the Mini App, answers `/help`, and sets the chat menu button and command list.
```bash
cd bot
BOT_TOKEN=123456:ABC... WEBAPP_URL=https://your-domain/ node bot.mjs
```
Run it on any always-on host (a separate Railway service works; it needs no port). The game itself does not need the bot to run. The menu button and the `t.me/<bot>/<app>` link work without it.

### TON payments: real vs. simulated
| Feature | Status |
|---|---|
| TON wallet connect, address | **Real** (TON Connect UI) |
| USD₮ balance on TON | **Real**, the jetton wallet balance from toncenter. Shows `--` until connected |
| USD₮ top-up | **Real** jetton transfer (op `0x0f8a7ea5`) to `VITE_TON_TREASURY_ADDRESS` with a unique order comment and query id |
| Confirmation | **Real**: polls toncenter for an incoming USD₮ transfer to the treasury with the exact amount, order comment, query id and sender, not aborted. Credited once per transaction hash |
| Production crediting | **Needs a backend.** `verifier/server.mjs` has a reference `/verify-ton` endpoint. Host it, set `VITE_VERIFIER_URL`, and keep balances server-side |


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
- `src/world.ts`: isometric renderer, the 36x36 map (regions, terrain, decorations, sky, dust storms), camera (inertia, rubber band, culling), agents, drones, particles, input, off-screen indicator
- `src/telegram.ts`: Telegram WebApp integration (feature-detected)
- `src/ton.ts`: TON Connect wallet, USD₮ jetton balance, top-ups and verification
- `src/game.ts`: HUD, panels, gameplay, tutorial, level-ups, finale
- `public/assets`: game art (WebP)
- `server.mjs`: static server for deployment
- `verifier/`: reference payment verifier for EVM and TON (not deployed)
- `bot/`: Telegram bot that opens the Mini App
- `tests/`: Playwright checks (flow, telegram, camera, noemoji)

## Backend, cloud saves & admin panel

`npm start` runs `server/index.mjs` (Express): it serves the built game, the player API under `/api` and the admin panel at `/admin`.
Without `DATABASE_URL` it still serves the game; the client then stays on its local save (offline mode).

| Part | Where |
|---|---|
| Postgres schema + migrations (run on boot) | `server/db.mjs` |
| Player API: auth, cloud save, leaderboard, referrals, guilds, missions/events config, top-ups | `server/api.mjs` |
| Telegram initData HMAC check, JWT, EIP-191 wallet link | `server/auth.mjs` |
| REAL on-chain USDT verification (EVM receipts + Transfer log, TON via toncenter) | `server/chain.mjs` |
| Anti-cheat limits + game numbers (keep in sync with `src/data.ts`, enforced by tests) | `server/rules.mjs` |
| Admin API (cookie session, CSRF, audit log) | `server/admin.mjs` |
| Admin UI (vanilla, no build step) | `admin/` |
| Game client sync | `src/sync.ts` |

**Environment variables (Railway service `mars-crypto-colony`)**

| Variable | Needed for |
|---|---|
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (set) |
| `JWT_SECRET` | player sessions (set) |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | admin login (set; or `ADMIN_PASSWORD_HASH` with a bcrypt hash) |
| `TELEGRAM_BOT_TOKEN` | Telegram sign-in (without it Telegram players get an anonymous device account) |
| `TREASURY_ADDRESS` or `VITE_TREASURY_ADDRESS` | EVM USDT top-ups (server verification) |
| `TON_TREASURY_ADDRESS` or `VITE_TON_TREASURY_ADDRESS` | TON USD₮ top-ups (`TONCENTER_KEY` optional) |
| `RPC_56`, `RPC_137`, `RPC_1`, `RPC_42161` | optional private RPC URLs |

**How coins from real payments are credited:** the client reports the tx hash (EVM) or order code (TON) right after sending;
the server reads the chain itself, requires the exact USDT Transfer to the treasury with enough confirmations, records the top-up
(unique per tx hash) and creates a ledger grant that the game applies on its next sync. Payments from a wallet other than the one
linked to the account go to **Top-ups → Needs review** in the admin panel. Nothing is ever confirmed without the chain.

**Tests:** `node tests/server.mjs` (API, auth, anti-cheat, top-ups with mocked RPC, admin) and `node tests/cloud.mjs` (browser:
play → cloud save → reload restores, admin grant reaches the game, admin screenshots). Both need a Postgres server:
`TEST_DATABASE_URL=postgres://user@host:port/postgres` (the tests create and drop their own database).

The old `verifier/` stub is superseded by `server/chain.mjs` + `/api/topup/*` and is no longer needed.
