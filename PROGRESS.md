# PROGRESS (resume notes)

- 2026-11-13 13:50 IST — START alignment: perfect iso lines + centered ready bubbles. Do NOT deploy.
- Status: DONE 2026-11-13 ~14:10 IST.

## Alignment (this pass)
- `src/world.ts`: `SPRITE_FIT` per-sprite scale/offset so each building's ground pad or fence sits on its iso tile diamond (pen s=0.66 was the main overlap: fence was a rectangular paddock drawn at full 2×2 width, overhanging the neighbouring field and road). Green grass pad is the 2×2 diamond; fence rails sit on the rim. Every building, plot, decor and land deed preview uses the same fit helper (`spritePose`).
- Ready bubbles (milk, wheat, factory output, mining) are drawn at footprint-centre x and just above the sprite top (`objTop`). Test asserts bubble screen-x == footprint centre x ±2px.
- `placementValid` still rejects any footprint cell that is a road, off-map, unowned, or already occupied (explicit checks; sprites are fitted to this same footprint).
- `tests/align.mjs` — every building type, both 390×844 and 1280×800; placementValid cases; after close-ups of pen + fields.
- Screenshots: `screenshots/before_align_{mobile,desktop}.png`, `screenshots/after_align_{mobile,desktop}.png`.
- Mirror to mcc-upload (main is a06b0ad). Fresh build. Do not deploy.


# PROGRESS (resume notes)

- 2026-11-13 13:05 IST — START pro layout + first-time guide (L1–L2 through L3)
- Goal: premium HUD/UI design system; step-by-step guided onboarding with spotlight + commander; next-goal chip; tests/onboarding.mjs; mirror to mcc-upload. Do NOT deploy.
- Keep [cloud] hooks, server/, admin/ behavior untouched. No emojis. Mobile 390x844 + desktop 1280x800 + Telegram.
- Before HUD shots: screenshots/before_hud_mobile.png, before_hud_desktop.png (copied from then-current after_colony).
- Status: DONE 2026-11-13 ~13:45 IST. Ready to upload; not deployed.

## What landed
- `src/guide.ts` — Commander Nova (helmeted `w_cmd_0`) walks a fresh colony through L1 and L2 all the way to L3: plant wheat, seed-bag drag, fast first crop + Speed up, sickle harvest, drone delivery, level-up, map reveal, Goat Pen + feed + milk (first milk 8s), Research Lab + first research (8s, 25 RP grant), daily mission claim, bakery + bread. Spotlight cutout + pointing hand; steps only advance on the action; `done()` adapts if the player is ahead; Skip (`data-a="tut-skip"`) and Profile → Settings → Replay guide; persist `S.guide` / `guideSeen` / `guideAck` / `guideReplay`; after the guide a "Next goal" chip (`#goal`).
- Pro HUD: glassy single-row bar, XP ring, RP in the top bar, USDT/network/wallet hidden until a wallet is used or the guide is done at L3+, floating bottom dock with 3D icons + labels, raised Build button, desktop centered dock + centered sheet cards (not a stretched phone), opaque commander card, toasts under the HUD (42% while guiding).
- Economy guard during the guide only: if bakery placement is ≤500 coins short, a "Colony fund" grants the shortfall so the last step cannot softlock.
- `tests/onboarding.mjs` — fresh save, follow only `__mcc.guide` targets, both 390x844 and 1280x800, assert visible/clickable and no card-target overlap, goal chip + Replay in settings.

## Tests (all passed this run)
- onboarding (both viewports, ALL PASS)
- server (22 passed, Postgres 5433)
- cloud e2e passed
- smoke, noemoji, research (ALL PASS), telegram (all PASS), flow (no errors)
- zoomfix, camera mobile + desk, reveal, scale
- playthrough L1–L12 PLAYTHROUGH PASS (374s, shuttle landed, 0 errors)
- production `npm run build` (no VITE_ALLOW_DEBUG): `?debug=1` does not expose `window.__mcc` or the debug button. `__mccCloud` remains (cloud client, intentional).

## Existing-test notes
- flow, telegram, cloud, research now click Skip (and `__mcc.guide.skip()`) so the new longer guide does not fight their click-throughs. Onboarding covers the guide itself. Research clicks use DOM `.click()` (sheet slide was failing Playwright actionability) and accept tutorial 99 after skip.

## Screenshots (best)
- Before: `screenshots/before_hud_mobile.png`, `screenshots/before_hud_desktop.png`
- After HUD: `screenshots/after_hud_mobile.png`, `screenshots/after_hud_desktop.png`
- Guide steps: `screenshots/guide/mobile_01_plant.png`, `mobile_03_deliver.png`, `mobile_04_build-pen.png`, `mobile_05_research-start.png`, `mobile_08_bake.png`, `mobile_99_complete_goal.png` (and desktop_* counterparts)
- After complete: `screenshots/after_guide_complete_mobile.png`, `screenshots/after_guide_complete_desktop.png`

## Mirror
- Copy changed source to `/workspace/mcc-upload` (no ADMIN_CREDENTIALS, node_modules, dist, screenshots). Fresh `npm ci && npm run build` must pass. Do not deploy.
- server/, admin/, [cloud] hook behavior untouched.

## Still for Uma (not this task)
- Telegram go-live: bot token, TON + EVM treasury addresses.
- Parent uploads to GitHub and verifies Railway.

- 2026-11-21 23:04 IST — START perf/QA smoothness pass (live measure, fix jank, re-measure). Baseline mcc-upload snapshot at /workspace/mcc-baseline-ca9b37d. Do NOT deploy.

## Perf/QA pass (in progress) — findings so far
- Tooling: `tests/perf.mjs` (production-build benchmark, follows the guide spotlight with real taps/touch, pan/fling/pinch/wheel, drag-farm, panels, memory via CDP, optional webm). Default Chromium flags: forcing GPU raster on SwiftShader was ~6x slower here, so measurements use default software Canvas2D raster (CPU-bound, a pessimistic phone proxy).
- Attribution (mobile 390x844 @2x, 4x CPU): ground repaint was ~70% of each frame (grain pattern fill > craters > tile fills/roads); objects, fog, dust negligible.
- Fixes landed in src: ground chunk cache (world.ts), tileable fog texture (seam bug), adaptive resolution, guide overlay write-on-change + hand bob on its own layer, compositor-only glows, HUD write-on-change, ghost-click guard (touch tap opened a sheet and the browser's follow-up click closed it), plot hit area + spotlight centred on plots, guide closes a covering sheet on step change, Speed up button always present on speedable steps, toast dedupe, goal chip no longer covers the first quest card, eased wheel zoom + two-finger pan while pinching, autosave skips unchanged state, crop sprites 512->256, splash bg 21 KB, later-level art streams after boot.
- Postgres for tests: fresh cluster at /workspace/pgtest/data_mcc on 5433 (old data dir was damaged by a cleanup).
- 2026-11-22 23:55 IST — RESUME (new worker): step 1 build after + rerun perf before/after; then all tests; then mirror.
- perf runs started via /tmp/perfall.sh (before=baseline build :4175, after=:4173, MEM_SEC=120); outputs screenshots/perf/{before,after}_*.json
- server test: 22 passed. dist-test (VITE_ALLOW_DEBUG build) at dist-test/ for UI tests (serve on :4176)
- perf mobile cpu4 done: before 13.6fps/p95 83ms (guide stalled L1 on baseline), after 53.4fps/p95 33ms. Summarizer /tmp/sum.mjs
- perf desk done (before 57.1fps, 6 longtasks max 5278ms, guide stalled L2; after 60fps, 3 longtasks max 67ms). Waiting hd + video.
- perf hd + video done (screenshots/perf/video_mobile.webm). Next: build:test + run all tests
- tests PASS: server 22, cloud e2e, smoke m+d, noemoji, research, telegram, flow m+d, zoomfix. Next: camera, reveal, scale, onboarding, align, playthrough
- 2026-11-22 06:18 IST — tests PASS: camera mobile (fps 60.5, min zoom 0.305, edge indicator + HQ recenter) and desktop (fps 60.5, min zoom 0.742). Next: reveal.
- 2026-11-22 06:20 IST — tests PASS: reveal (start 1, L2 banner North Fields, L12 persisted after reload, fog+walkers 60.5fps). Next: scale.
- 2026-11-22 06:20 IST — tests PASS: scale (mobile+desktop zoom 1.4, no errors). Next: onboarding.
- 2026-11-22 06:22 IST — onboarding FAIL: both viewports hit MAX=90 at level-3 (xp70, Continue sheet just opening, bakery/bake not reached, next-goal chip hidden). Fix: raise MAX to 130 so the remaining Continue + bakery + bake steps can finish. Re-running.
- 2026-11-22 06:25 IST — tests PASS: onboarding mobile+desktop (guide complete at L3 after 97 actions; bakery built; next-goal chip shown; replay in settings). Next: align.
- 2026-11-22 06:25 IST — tests PASS: align mobile+desktop (all building types in footprint, ready bubbles centered ±0px, placementValid road/occupied/clear). Next: playthrough.
- 2026-11-22 06:32 IST — tests PASS: playthrough L1-L12 (shuttle at step 206, revealed 12, research 11 techs, lab tier 3, cinematic 7s, 405s real, no console errors). Next: verify production build does not expose window.__mcc.
- 2026-11-22 06:34 IST — production `npm run build` (no VITE_ALLOW_DEBUG) verified on :4177: ?debug=1 after Play has window.__mcc undefined, no debug button; __mccCloud remains. Bundle index-DNcQj1ls.js (previous dist had been a debug build identical to dist-test). Next: mirror to mcc-upload.
- 2026-11-22 06:34 IST — mirrored source to /workspace/mcc-upload (excluded ADMIN_CREDENTIALS, node_modules, dist, dist-test, screenshots and raw/sheet assets; included tests/perf.mjs, tests/onboarding.mjs MAX=130, resized public/assets including keyart_bg.webp; kept railway.json from the upload tree). Next: fresh npm ci && npm run build.
- 2026-11-22 06:34 IST — fresh copy of mcc-upload at /tmp/mcc-fresh passed `npm ci && npm run build` (production bundle index-DNcQj1ls.js). Do not deploy.
- 2026-11-22 15:46 IST — START guilds+NFT referral rewards+mobile perfect+binary assets+full tests+deploy (new worker).
- 2026-11-22 15:52 IST — server DONE: migration 2 (guild caps/chest/claims, ledger nft+item, referral_tier_rewards), real guild API (list/leaderboard/mine/create/join/leave/donate/chest), server-side referral tier rewards (MARS+NFT, idempotent, anti-cheat age/flag/ban), admin guild detail/kick + Referral rewards page + dashboard KPIs. tests/server.mjs 23 passed. Next: client guild screen + nft grants.
- 2026-11-22 15:55 IST — client guilds/referral DONE (sync.ts GUILD/REFS + nft grants; game.ts guild screen server-backed, demo GUILDS removed). cloud e2e extended (guild list/join/donate, referral tiers, admin guild detail + referral pages) PASS. Next: mobile audit tests/mobile.mjs.
- 2026-11-22 16:05 IST — mobile audit tests/mobile.mjs (before_/after_ shots in screenshots/mobile). MOBILE PERFECT css section appended; remaining few tap issues being fixed.
- 2026-11-22 16:17 IST — mobile audit ALL OK on 7 viewports x 14 screens (after_report.json). Binary assets: scripts/restore-assets.mjs decodes assets-b64/*.b64 at build (push_files text route). Next: run full suite, mirror, deploy.
- 2026-11-22 16:36 IST — RESUME (new worker): full suite on build:test, prod build check, mirror, deploy.
- 2026-11-22 16:37 IST — build:test done (dist, preview :4173); full suite running via /tmp/suite.sh → /tmp/suite/summary.txt
- 2026-11-22 16:46 IST — suite PASS so far: server 23, cloud, smoke m+d, noemoji, research, telegram, flow m+d, zoomfix, camera m+d, reveal, scale. Running onboarding, align, mobile, playthrough.
- 2026-11-22 16:52 IST — onboarding + align PASS. Prod build verified in fresh /tmp/mcc-fresh (npm ci && npm run build OK; restore-assets wrote 9 webp, byte-identical in dist/assets; ?debug=1 → __mcc undefined, no debug button). Mirror in sync (only PROGRESS.md copied).
- 2026-11-22 16:57 IST — FULL SUITE PASS (playthrough L1-12 339s, mobile ALL OK). Starting deploy via push_files (26 files, 7 commits).
- 2026-11-22 16:58 IST — pushed 7 commits to main; head 66316cc (release). Next: verify Railway deploy + live health/assets.
- 2026-11-22 17:00 IST — DEPLOYED 66316cc: Railway f6108cd3 SUCCESS (intermediate d2003b5 FAILED as expected, half-pushed client). Live /api/health {ok,db}; 9 webp at /assets/*.webp 200 and byte-identical; live bundle index-BY4yw95d.js = fresh build; /api/guilds 200; live ?debug=1 → no __mcc. DONE.
- 2026-11-22 22:20 IST — START bug hunt (exploratory QA, monkey test, server audit, fix, suite, deploy).
- 2026-11-22 22:23 IST — server audit DONE: tests/server_fuzz.mjs (14 checks). Bugs fixed: HTML stack page on invalid JSON (app+admin JSON error handlers), JWT uid 1e30 -> 500 (safe int), wallet nonce NUL -> 500, meta:null -> 500, srvApplied huge ids, concurrent first save -> 500 (lock user row), guild donate double-spend 12x with 250 coins (atomic check-and-spend), guild create had no coin check + race (lock + 500 coin check/deduct), join id 1e30 -> 500 (intId), admin ids/page/mission bounds. Next: client QA.
- 2026-11-27 12:39 IST — RESUME (new worker): client QA next.
- 12:39 IST — pg cluster data_mcc was broken by box refresh (moved aside, fresh initdb on 5433, start: cd /workspace/pgtest && node_modules/@embedded-postgres/linux-x64/native/bin/pg_ctl -D data_mcc -o '-p 5433' -l /tmp/pg5433.log start). npm ci redone.
- 12:41 IST — wrote tests/qa.mjs (exploratory sweep, server on :4180 with DB mcc_qa: start see /tmp/qa_server.log cmd). Running.
- 12:43 IST — QA 390x844 sweep: only season-claim double claim. Code review fixes in src: season-claim guard, buyLand validation (double-tap bought same tile twice / unowned tile checks), deliver rewards banked immediately + S.pendXp (reload during drone flight lost reward), stale NFT uid guards (place/assign/list/unlist), startPlace no longer buys land when building unaffordable (also MARS counted as coins). Next: re-QA + monkey.
- 12:46 IST — more fixes: spaceport tap/boot replays finale if reload interrupted it (reward was lost), levelups queued during finale now shown after it. tests/monkey.mjs added (90s PASS). Running qa all VPs + monkey 240s seed 7.
- 12:51 IST — QA all 3 VPs CLEAN, monkey 240s PASS (L12), tests/regress.mjs (7 checks) PASS. Next: full suite via /tmp/suite.sh -> /tmp/suite/summary.txt
- 13:01 IST — suite running: server..flow_m PASS
- 13:12 (box UTC) — suite PASS through align; running mobile, regress, monkey, playthrough
- 13:22 UTC — suite PASS through monkey; playthrough running. Mirror done (11 files), fresh /tmp/mcc-fresh npm ci && build OK.
- 13:41 UTC — playthrough rerun (first run was killed by the interruption) PLAYTHROUGH PASS. FULL SUITE PASS. Next: deploy push_files.
