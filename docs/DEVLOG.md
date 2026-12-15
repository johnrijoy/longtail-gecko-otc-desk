# Devlog: Gecko OTC Desk

Add a new entry at the top after every work session.

## 2026-12-15: public repo, cache refresh, Jupiter cross-check
- **Done:**
  - Public at https://github.com/johnrijoy/longtail-gecko-otc-desk (first commit e0c1c7d; the secret scan was clean before every push).
  - `npm run cache:demo -- --prune` re-run (37 responses, none pruned).
  - `scripts/jupiter-check.ts` (`npm run check:jupiter`) and `docs/jupiter-check.json`: 9 of 10 checks were within 3pp of Jupiter's direct route. The FUNNY $5k outlier is 3.55pp, and there our number is the cautious one. The README now states the measured result.
  - README: clone steps with the new URL, and 4 screenshots (the brief asks for 2–4).
  - Clean-clone test in replay mode (the Render settings): 25/25 tests pass; health, quote, typed haggle, reveal, the offline settlement build and the CLMM refusal all work.
- **Blocked on the user:** the Render deploy (they log in) and recording the video (about 19:45 UTC).
- **Next:** put the live and video links in README line 5, push, submit on Earn before 23:59 UTC.

## 2026-12-14: fixes from the judge review (42/70, "fix")
- **Done:**
  - **Replay fix:** a placeholder key copied unedited from `.env.example` (`your_…_here`) now counts as no key, so the app falls back to replay mode. Before, every call returned 401 and the token list was empty.
  - **Floor leak fixed:** counters used to halve the gap, so floor = 2·counter1 − opening. Now:
    - each round's concession fraction (0.3–0.7) comes from the sealed salt
    - how far the desk moves depends on the ask: a reasonable ask moves it further, a greedy ask less, and an ask above the pool's price barely moves it
    - Verify has a 6th check that replays every counter from the asks, the revealed floor and the salted steps
  - **Typed haggling:** `src/intent.ts` (rules, no LLM) reads prices ("can you do 0.0003?", "$0.00031", or the number nearest my offer when several appear), "3% more", "meet me in the middle", "why so low?", "deal" and "I walk".
    - Replies react to the ask: above market, a big jump, or a reasonable ask.
    - "Why so low?" breaks the price down from the quote's components and costs no counter.
  - **"Split it yourself over 24h"** now pays x·y=k impact plus the fee on 24 slices, and shows its range as the headline ($3,585–$6,281 on $5k of Chadmas, about $4,933 if the price holds). Before, it showed spot × tokens ($5,000) with no costs.
  - **Clearer screens:** a headline on the quote card ("The Gecko pays $X now, firm: $Y more than the DEX") and a green banner after Verify.
  - **Hosted demo prep:**
    - `SEAL_MEMO=0` turns the seal Memo off.
    - An unfunded desk now stops after checking the co-signed transaction. It no longer runs a devnet simulation that always failed on the empty fee account, and the page links the real devnet deals instead.
    - Added `render.yaml` (free tier, replay mode, no CoinGecko key, no desk key) and moved `tsx` to `dependencies` so `npm ci` and `npm start` work on a host.
  - **Wording:** "AI market maker" is now "autonomous market-making agent: rules set every number, templates word the replies, no LLM in the money path". The README has a paragraph on how it differs from Fair Block.
  - **Screenshots:** `03-refusals.jpg`, `04-typed-haggle.jpg`, `05-hosted-demo-verify.jpg`. Video script is in the workspace root (`video/gecko-otc-desk-script.md`).
- **Checks:**
  - `tsc --noEmit` clean; `npm test` 25/25 (7 new in `test/haggle.test.ts`).
  - Full browser run as a hosted visitor would see it (placeholder key, no desk key, Memo off): refusals, typed haggle, demo-wallet signature with 7/7 transaction checks, Verify 6/6.
- **Blocked (needs the user):**
  - first commit, then push to a public repo
  - the Render deploy (needs the repo and an account)
  - recording the video
- **Next:**
  1. After approval: commit, scan, push, deploy the Blueprint, put the link in the README.
  2. Record the video from the script.
  3. Test Phantom; commit the Jupiter cross-check script and output; refresh the cache before submitting.

## 2026-12-12: first real deals on devnet
- **Done:**
  - Desk funded with 0.5 devnet SOL. One full deal ran on devnet at the first try, with no code changes: seal Memo, desk-created stand-in and test-USDC mints, deposit, two-signer atomic settlement, then Verify 5/5 ✓. On-chain check: the seal Memo holds `GOD1:<seal>`; the deal transaction has 2 signers, 2 `transferChecked`, the deal memo, and no error.
    - Deal 1 (Chadmas $5k at 0.000329): [seal Memo](https://explorer.solana.com/tx/5qXca3jRjX5jt41eVYVxKJuaTkjETr8i6zLV1Sp6Hjab7pznuGr4eVScEKJ4jXXesB6PaSHQsU9H4Pt4avQL1wmk?cluster=devnet) · [deposit](https://explorer.solana.com/tx/5bc3P4pWfkZcQf2N1Nc26er2y2AioxqJu8nfpoxj71ED8GwLzaUc9wtgRUTM6Beb4T8XjHWNVJgpM9BCL6CdfUiW?cluster=devnet) · [atomic deal](https://explorer.solana.com/tx/4EeNTy8DNoznaUoH6JWbp7A9NGbctLz17S69Xnyv47myEqHXVh1qWXmHbAWoWXAfj9LVrSfAFHk2CTmvDbHLh2qR?cluster=devnet)
    - Deal 2 (after tuning, at 0.000297, $357 better than the DEX): [seal Memo](https://explorer.solana.com/tx/44c3erAgtQJVs3VEjSTAnZ7Yzo9yYDpZJKCFtLsowTfU8nstiBkt1Df37SrNVn5yJxPnFA5KGFf9K7hbmt3Z6FdZ?cluster=devnet) · [deposit](https://explorer.solana.com/tx/3i7sxz7Ez3YpRz9YxzkVfVAawzB2jbDzPzUigBcLgAiE9ssU6358ZN1oDDn4oYqrnQqGvME5M1hmsewy6gGnakLP?cluster=devnet) · [atomic deal](https://explorer.solana.com/tx/2MsdbmbZrdghf5myXQBQWuPPt7nBUQSZj1oRtv4LSpMr1EiJTGoWNVH3aqcaNVW58xDc5UJMA7XYamDYonwGKNQQ?cluster=devnet)
  - Pricing: uses the pool fee when CoinGecko reports one (`pool_fee_percentage`, null on the demo pools), adds a 1% premium when under half the LP is locked (`locked_liquidity_percentage`; IDLE has 0.19% locked), and narrows the risk charge to vol/3 capped at 10% (was vol/2 capped at 15%).
  - "Get a quote" is disabled until the token list loads (a click before then said "Pick a token first").
  - Screenshots: `docs/screenshots/01-quote-and-haggle.jpg`, `02-settled-on-devnet-and-verify.jpg`. Replay cache refreshed (37 responses).
- **Checks:** `npm test` 18/18; `tsc --noEmit` clean; no console errors.
- **SOL used:** 0.0042 for deal 1 (2 mints, 4 token accounts, 5 transactions), about 0.00002 for deal 2. 0.4958 left.
- **Blocked:** the Phantom path is untested (no Phantom in the test browser); the LLM choice is still open.
- **Next:**
  1. Deploy a live demo (replay mode needs no key and no SOL; devnet settlement needs the desk key on the host, so decide first).
  2. Test with Phantom on devnet.
  3. Record the video with the devnet links; add a refusal screenshot.

## 2026-12-11: milestone 1, the loop runs end to end (not yet sent on devnet)
- **Done:**
  - **Data task 1:** confirmed `tokens/{mint}/pools`, `pools/{pool}/ohlcv/hour`, `tokens/{mint}/top_holders` and `tokens/{mint}/info` on 6 real tokens. Jupiter cross-check on 5 pools (3 PumpSwap, 2 Raydium) at $1k and $5k: the x·y=k impact on CoinGecko reserves is within 0.5pp of Jupiter every time, so line 1 stays on CoinGecko.
  - **Quote engine:** universe from a DEX pool scan plus a fixed demo set; refusals (concentrated liquidity, top-10 > 80%, age, liquidity removals, live mint/freeze authority, per-token and total inventory, DEX cheaper); three-line quote; floor and opening.
  - **Agent loop:** fresh pool check every turn (re-quote and re-seal if the price moved > 2%), concession curve, accept, walk away, final re-check before settlement, moving inventory, decision trace with "worded by template".
  - **Seal and Verify:** the seal covers the inputs, size, mandate and inventory. The reveal is refused mid-haggle. Verify runs in the browser with Web Crypto and the desk's own quote engine, bundled from `src/` by esbuild at `/lib/desk.js`.
  - **Settlement:** a two-signer atomic transaction (2 idempotent ATA creates, 2 `transferChecked`, 1 memo; the desk is fee payer). The desk partially signs, then the wallet signs. The server checks the message bytes, both signatures and both legs. Sending, plus devnet mint creation and the deposit, runs only once the desk is funded.
  - **UI:** token picker, quote card with the stand-in chip linking to the real pool, honesty labels, Show the API, haggle chat with accept and walk-away, deal card, demo-wallet and Phantom buttons, Verify checklist, mandate bars, trace.
  - **Replay cache:** `npm run cache:demo -- --prune` keeps 37 responses (479 KB) for the 7 demo tokens. Replay mode was tested on its own server with `REPLAY_ONLY=1`.
  - **Desk keypair** generated (git-ignored): `EzurT1xdunRRyW9f6f9H264GBLuYwXcNsueCcsZDm14f`.
- **Checks:**
  - `npm test`: 17/17 pass (quote, seal, settle, verify).
  - `tsc --noEmit`: clean.
  - Browser run on Chadmas, $5k, live data: the quote said the DEX costs 22.5% ($3,875) and the Gecko opened at $3,989. 3 counters, then "final" at 0.000240, accepted ($4,119, $244 better than the DEX). Co-signed with the demo wallet: 7/7 transaction checks ✓. Verify: 5/5 ✓. Inventory moved to $5,000, and the next Chadmas quote widened ($3,970). No console errors.
  - API: IDLE refused (top-10 81%), AMC refused (raydium-clmm), ABR refused at $2k (DEX cheaper), Chadmas $11k refused (inventory cap). Replay server: quote and haggle work from disk; an early reveal is refused.
- **Found:**
  - LiteSVM (in-process simulation) has no Windows build, so it was removed.
  - Devnet `simulateTransaction` returns `InvalidAccountForFee` until the desk holds SOL. The UI shows that error as is.
  - The desk's edge is wide on volatile tokens (risk charge capped at 15%), so savings against the DEX are modest (about $100–250 on $5k). Tune it after the video beats are fixed.
- **Blocked:**
  - The desk wallet needs devnet SOL (the faucet CAPTCHA is the user's). That blocks the seal Memo, devnet mints, the deposit, and the real send. So the hour-6 checkpoint is met locally but **not on devnet**.
  - The LLM choice is still open (templates work).
- **Next:**
  1. The user funds the desk; then run one deal on devnet (mints, deposit, send) and fix whatever breaks.
  2. Test the Phantom path in devnet mode.
  3. Tune the desk edge for clearer savings, add per-pool fees, then screenshots.

## 2026-12-11: scaffold finished and checked
- **Done:**
  - Wrote the rest of the skeleton: `src/quote.ts`, `agent.ts`, `voice.ts`, `solana.ts`, `server.ts`, `scripts/desk-keygen.ts`, `public/` UI stub, `test/quote.test.ts` and `test/seal.test.ts`.
  - Filled the README sections (what it does, setup, How CoinGecko API is used, How Solana is used).
  - Checks: `npm test` 9/9 pass; `tsc --noEmit` clean; `/api/health` OK on devnet; one live megafilter call returned 200; the page loads in a browser with no console errors.
  - Secrets: `git grep` scan shows only variable names and the `.env.example` placeholder; the real key value appears in no file but `.env`; `.env` and `.desk-keypair.json` are git-ignored.
- **Found:** megafilter with only `asset_platform_id=solana` returns big caps first (USDT). The universe needs long-tail filters.
- **Blocked:** the LLM choice (open question in DECISIONS.md). Signing, Verify, the seal Memo and per-turn re-checks are stubs.
- **Next:**
  1. Data task 1: confirm the TODO paths on 5 real pools and run the Jupiter cross-check.
  2. Quote engine on live data, with long-tail megafilter filters and per-turn re-checks.
  3. Seal Memo plus the two-signer atomic swap, to reach the hour-6 checkpoint.

## 2026-12-10: plan and scaffold
- **Done:**
  - Wrote `docs/PLAN.md`, the detailed plan, built from the round-6 judging (`brainstorm-r6/agents_top5.md`, `brainstorm-r6/agents.md` must-dos).
  - Wrote TASKS and DECISIONS.
  - Scaffolded a runnable skeleton:
    - an Express server with a server-side CoinGecko client (key read from `.env` only)
    - a constant-product quote engine with refusals and a concession curve
    - a template-voiced agent with a decision trace
    - a salted seal
    - a devnet Solana stub
    - a UI stub with "Data by CoinGecko" attribution and a Show the API toggle
    - unit tests
- **Blocked:** the LLM choice is an open question for the user; templates work without it. A desk keypair is not generated yet.
- **Next:**
  1. Data task 1 (path checks and the Jupiter cross-check).
  2. Finish the quote engine on live data.
  3. Seal Memo and the atomic settlement, to reach the hour-6 checkpoint.

## 2026-12-10: project created
- **Done:** scaffolded the repo from the template.
- **Blocked:** none.
- **Next:** see [TASKS.md](TASKS.md).
