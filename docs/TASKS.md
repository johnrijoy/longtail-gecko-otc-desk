# Tasks: Gecko OTC Desk

**Submission deadline:** Dec 15, 23:59:59 UTC.

**Priority 4:** build after Knife Guard, Gecko Bump and Promise Jar.

**Fold rule:** if the loop isn't running end to end by build hour 6, stop. See [PLAN.md §13](PLAN.md).

## Setup
- [x] CoinGecko Analyst key claimed and in `.env` (git-ignored)
- [x] Scaffold: server, CoinGecko client, quote, agent and seal stubs, UI stub, tests (9/9 pass, typecheck clean, page loads)
- [ ] **Decide the LLM option** (see DECISIONS.md, open question). Now optional polish: typed asks work with rules and templates.
- [x] Generate the desk keypair (`npm run desk:keygen`): `EzurT1xdunRRyW9f6f9H264GBLuYwXcNsueCcsZDm14f`
- [x] Desk funded with 0.5 devnet SOL (Dec 12); 0.4958 left after 2 deals

## Data (hour 0–1)
- [x] Confirm these paths on 5 real pools (6 tokens, 2026-12-11):
  - [x] `tokens/{mint}/pools`
  - [x] `pools/{pool}/ohlcv/hour`
  - [x] `tokens/{mint}/top_holders` (`holders[].percentage`; not used: `info` has the top-10 share)
  - [x] `tokens/{mint}/info`
- [x] Jupiter cross-check of the constant-product exit cost: within 0.5pp on 5 pools; line 1 stays on CoinGecko
- [x] Fill in the `dex_id` table (`src/quote.ts` `CP_DEXES`); `meteora` moved to refused
- [x] Per-pool fee: uses `pool_fee_percentage` when CoinGecko reports it (null on the demo pools), else the 0.25% default

## Build
- [x] Quote engine:
  - [x] universe: DEX pool scan of thin, older constant-product pools plus a fixed demo set (megafilter dropped, see DECISIONS)
  - [x] refusals with reasons (concentrated liquidity, top-10 > 80%, age, liquidity removals, live authority, mandate, DEX cheaper)
  - [x] the three-line quote
  - [x] floor and opening offer
- [x] Concession curve (at most 3 counters), mandate limits (per token and total), moving inventory, 60s quote time-to-live, re-check each turn (re-quote and re-seal if > 2%)
- [x] Decision trace rows (inputs, rule outcome, "Worded by")
- [x] Seal: salt plus data hash at haggle start; reveal payload only after a deal or walk-away
- [x] Seal written in a devnet Memo
- [x] Verify button (recomputes the hash and the floor in the browser with the bundled quote engine)
- [ ] Settlement:
  - [x] stand-in mints and test-USDC (created on devnet on the first deal)
  - [x] a deposit to the user
  - [x] a two-signer atomic transaction with the desk as fee payer (settled on devnet twice)
  - [ ] the Phantom sign path (code done; not tested: no Phantom in the test browser)
- [x] **Hour 6 checkpoint:** one full haggle → co-sign → reveal on devnet (Dec 12; links in README)
- [x] UI:
  - [x] chat opens mid-quote, with no wallet until "Sign the deal"
  - [x] quote card
  - [x] mandate and trace panels
  - [x] Show the API toggle
  - [x] honesty labels
  - [x] deal card
- [x] In-browser demo wallet fallback (clearly labelled)
- [x] Replay cache plus a "cached data" banner; IP rate limit; `npm run cache:demo -- --prune` (37 responses, 479 KB)
- [ ] Re-run `npm run cache:demo -- --prune` right before submission (last run Dec 12)
- [x] Tune the desk edge: risk charge vol/3 capped at 10%, plus unlocked-liquidity premium (savings now about $350 on $5k Chadmas)
- [ ] Deploy a live demo (prepared: `render.yaml`; needs the public repo)
- [ ] Record the video (haggle-first opening; use the README devnet links)
- [ ] Optional: LLM wording with a number validator (only if an LLM is chosen)

## Next cycle (from the judge review on 2026-12-13: 42/70, verdict "fix")
- [x] `.env.example` trap: a `your_…` placeholder key now counts as missing (tested)
- [x] First commit, secret scan, push public (github.com/johnrijoy/longtail-gecko-otc-desk, Dec 15)
- [x] Make the haggle react to the ask: the step depends on the ask; concession fractions come from the seal salt, are covered by the seal and checked by Verify (today floor = 2·counter1 − opening leaks it); accept free-text asks; reword "AI market maker" to "autonomous market-making agent: rules set every number". ~1.5h
- [x] Fix the "Split it yourself over 24h" line (today spot × tokens with no impact, so it shows $5,000 above the desk's price): 24 slices with x·y=k impact and fee, downside shown; add a "You save $X · floor proven ✓" banner. ~1h
- [x] Hosted-demo prep: `SEAL_MEMO=0`, no desk key on the host, `render.yaml`, `tsx` in dependencies, clean settlement message
- [ ] Deploy the Blueprint once the repo is public (**needs the repo and a Render account**); put the link in the README; test from a clean clone. ~1h
- [x] Refusal screenshot (`03-refusals.jpg`), plus `04-typed-haggle.jpg` and `05-hosted-demo-verify.jpg`
- [x] Video script: `video/gecko-otc-desk-script.md` in the workspace root
- [ ] Record the ≤ 3-minute video (needs the user). ~2h
- [x] Commit the Jupiter cross-check script and output (`npm run check:jupiter`, docs/jupiter-check.json)
- [ ] Test the Phantom path. ~0.5h
- Latest safe dates: code freeze and deploy Dec 14 18:00 UTC; video Dec 14 23:59 UTC; submit Dec 15 12:00 UTC.

## Submission checklist (from the hackathon rules)
- [ ] Public GitHub repo
- [ ] Live app or demo link
- [ ] README: setup steps, `.env.example`, "How CoinGecko API is used", "How Solana is used"
- [x] 2–4 screenshots or GIFs (5 in `docs/screenshots/`, including refusals)
- [ ] "Data by CoinGecko" attribution wherever data is shown
- [ ] Demo video of 3 minutes or less, haggle-first opening (YouTube, Loom or X), viewable by anyone with the link
- [ ] No secrets in git history (`git grep -iE "api[_-]?key|secret|private"`)
- [ ] Submitted on Superteam Earn (name, pitch, CoinGecko role, Solana use, X handles)
