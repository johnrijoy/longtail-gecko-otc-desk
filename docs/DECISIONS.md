# Decisions: Gecko OTC Desk

Format: date, decision, why, and the alternatives considered.

## 2026-12-10: scope
- **Decision:** an AI market maker that haggles with the user and settles one two-signer atomic transaction on devnet.
  - Out of scope: the daily "best haggle" board and the agent-to-agent mode.
- **Why:** the independent final judge picked it as the AI Agents entry (43/70, about 45–46 with the must-dos). Its demo moment happens by construction, and it fits 10–12 hours.
- **Alternatives:** Probation v3 (37), Underwriter (38, duplicates Knife Guard's story), Haggle bot-vs-bot (40, looked staged).

## 2026-12-10: the rules decide, the LLM only writes the words
- **Decision:** every price, refusal and concession comes from deterministic code. An LLM, if any, only rewrites a structured decision into the Gecko's voice. A validator rejects any reply whose numbers don't match, and a template fallback is the default.
- **Why:**
  - It keeps the $0 budget.
  - Answers stay grounded, which is the track lens.
  - The app runs fully with no LLM.
- **Alternatives:** an LLM-driven negotiator, rejected as ungrounded, non-deterministic, and costly at scale.

## 2026-12-10: OPEN QUESTION FOR THE USER: which LLM, if any, writes the Gecko's wording?
The budget is strict $0. No paid key will be added.

| Option | Cost | Notes |
|---|---|---|
| **A. Templates only (default)** | $0 | Deterministic and always works. The voice is less lively. |
| B. A free-tier hosted model, using the user's own free key in `.env` | $0 within the free quota | Rate limits mean templates are the fallback. Needs the user to create the account and key. Terms may restrict use. |
| C. A local model (for example via Ollama) on the user's machine | $0 | Works only for local runs and the video, not the hosted demo. The hosted demo uses templates. |

**Recommendation:** A for the hosted demo, plus C for recording the video if the user wants a livelier voice. The validator keeps it honest either way.

**Waiting on the user.**

## 2026-12-10: constant-product pools only
- **Decision:** quote only `pumpswap`, `raydium` (AMM v4 and CPMM) and `meteora-damm-v2` (and DAMM v1). Refuse concentrated-liquidity pools (`raydium-clmm`, `meteora-dlmm-pro`, orca whirlpools) on screen.
- **Why:** pool reserves only give an honest exit-cost curve for constant-product pools. Wrong numbers for concentrated-liquidity pools would risk the "fabricated results" gate. Source: the final judge, and `JUDGING_RUBRIC.md` §5.

## 2026-12-10: salted, data-bound seal
- **Decision:** `seal = sha256(salt ‖ floor ‖ dataHash ‖ mint ‖ sessionId)`, written in a devnet Memo at haggle start. Verify recomputes it in the browser.
- **Why:** an unsalted hash of one price is brute-forceable. Binding the data hash proves the floor came from the stated CoinGecko inputs.

## 2026-12-10: stack
- **Decision:**
  - **Server:** Node 22, TypeScript run with `tsx`, Express.
  - **Solana:** `@solana/web3.js` and `@solana/spl-token`.
  - **Client:** plain HTML and JS with no bundler. The wallet is Phantom's injected provider. The server builds the transaction, the client signs it, and the server submits it.
  - **Tests:** `node:test`.
- **Why:**
  - It's the fastest path to a runnable demo.
  - Keeping all Solana and CoinGecko logic on the server keeps the key off the client.
  - No bundler means less to break.
- **Alternatives:** Next.js (heavier), Anchor program (not needed: no custom on-chain logic).

## 2026-12-10: no code shared with Knife Guard
- **Decision:** a separate repo with no shared modules.
- **Why:** this avoids any "one project in several tracks" doubt. If code is reused later, say so in both READMEs.

## 2026-12-11: replay cache is committed
- **Decision:** `cache/` (raw CoinGecko responses, keyed by a hash of the endpoint) is committed to the repo.
- **Why:** the Analyst key expires Dec 31 and judges have no key; replay lets the demo run without one. The files hold response data only, never the key (checked).
- **Before submission:** clear `cache/` and refill it with only the demo tokens.

## 2026-12-11: line 1 stays on CoinGecko reserves (Jupiter cross-check passed)
- **Decision:** the "sell on the DEX now" line uses the constant-product formula on CoinGecko `reserve_in_usd`.
- **Why:** on 5 real pools (Chadmas, ABR, FUNNY on PumpSwap; Luigi, P4C on Raydium), at $1k and $5k, the formula was within 0.5pp of Jupiter's direct-route impact (the bar was 3pp).
- **Alternatives:** a Jupiter quote for line 1 is not needed.

## 2026-12-11: `meteora` is refused; universe from DEX pool lists, not megafilter
- **Decision:** CoinGecko's `meteora` dex id is treated as non-constant-product and refused. Only `pumpswap`, `raydium` and `meteora-damm-v2` are quoted. The universe comes from `/onchain/networks/solana/dexes/{dex}/pools` (thin, older than 3 days, SOL or USDC quote) plus a fixed 7-token demo set, two of which are there to show refusals.
- **Why:** `meteora` is listed apart from `meteora-damm-v2` and covers DLMM-style pools, so guessing would risk fabricated numbers. Megafilter returned big caps first and gives no `dex_id`. The pool lists give `dex_id` and reserves directly.

## 2026-12-11: top-10 share from `tokens/{mint}/info`, not `top_holders`
- **Decision:** use `holders.distribution_percentage.top_10` from `info`. The same call gives mint and freeze authority, which became a refusal rule.
- **Why:** one call instead of two. `top_holders` stays in the endpoint list for later.

## 2026-12-11: settlement without a funded desk
- **Decision:** when the desk wallet has no devnet SOL, the server still builds the real atomic transaction, partially signs it, has the wallet co-sign, checks it offline (same message bytes, both signatures, both legs), asks devnet to simulate it, and labels the result "co-signed, not sent". Inventory counts the fill, because both parties signed. Once funded, the same code path creates mints, deposits the stand-in, and sends.
- **Why:** the faucet needs a human CAPTCHA, and the Solana CLI isn't installed. LiteSVM, the in-process simulator, has no Windows build.
- **Alternatives:** a mock settlement, rejected as staged.

## 2026-12-11: Verify runs the desk's own code in the browser
- **Decision:** esbuild bundles `src/quote.ts` and `src/canonical.ts` on server start and serves them at `/lib/desk.js`. The browser recomputes the floor with them, and the seal with Web Crypto. The seal covers inputs, size, mandate and inventory, so the floor is fully reproducible. `@solana/web3.js`'s IIFE build is served at `/vendor/web3.js`, for signing only.
- **Why:** "the same published formula" without a client build step, and no drift between server and browser maths.

## 2026-12-11: if the user asks below the standing offer, they get the standing offer
- **Decision:** `respond()` accepts at the desk's last offer, not at the user's lower ask.
- **Why:** a desk that takes a worse price than it already offered looks predatory, and it would undercut the "didn't bluff" story.

## 2026-12-12: narrower risk charge, plus pool fee and locked-liquidity inputs
- **Decision:** risk charge = min(24h vol / 3, 10%) (was min(vol / 2, 15%)). Add 1% premium when under 50% of the pool's liquidity is locked. Use `pool_fee_percentage` when CoinGecko reports it.
- **Why:** the old charge ate almost all of the DEX slippage on volatile tokens (about $100 saved on $5k), which hid the point of the desk. The desk unloads over about a day, so a third of a day-sigma is a defensible holding charge. All three inputs are in the sealed data, so Verify still recomputes the floor exactly.

## 2026-12-14: concessions depend on the ask and on the sealed salt
- **Decision:** each round's concession fraction comes from the seal's secret salt (0.3–0.7). It is scaled by how reasonable the ask is (`0.4 + 0.6 × pull`, where pull = room left ÷ what was asked), and cut to 15% when the ask is above the pool's price. Verify replays every counter.
- **Why:** a fixed half-the-gap step gave the floor away after one counter (floor = 2·c1 − opening), and the user's ask had no effect, so the "haggle" was a fixed ladder (judge review, Dec 13).
- **Alternatives:** random steps not covered by the seal (unverifiable); a fixed ladder (leaks the floor).

## 2026-12-14: typed asks are read by rules, still no LLM
- **Decision:** `src/intent.ts` parses prices, percentages, "middle", "why", "deal" and "walk". Replies stay templates.
- **Why:** the judges marked it down because the agent didn't react to what was typed, more than because it had no model. A parser costs $0 and can't change a number.
- **Status of the open LLM question:** still open. It is now optional polish only; nothing depends on it.

## 2026-12-14: hosted demo runs without any key
- **Decision:** the hosted copy runs with `REPLAY_ONLY=1`, `SEAL_MEMO=0` and no desk keypair. Settlement is co-signed and checked but not sent, and the page links the two real devnet deals.
- **Why:** the desk key stays on the builder's machine, visitors never spend devnet SOL, and judges still see the real transaction mechanics.
- **Alternative:** a funded desk key as a host secret, so every visitor's deal really settles. Rejected for now: it puts a key on a third-party host, and each visit costs SOL.


## 2026-12-15: Jupiter cross-check re-run and committed
- `scripts/jupiter-check.ts` (`npm run check:jupiter`) writes `docs/jupiter-check.json`.
- Re-run on the 5 demo pools at $1k and $5k: 9 of 10 checks within the 3pp bar (max 1.13pp on the four deeper pools). The exception is FUNNY at $5k (3.55pp), where the sale is nearly the whole pool and our x·y=k number is the higher, more cautious one.
- Decision unchanged: line 1 stays on CoinGecko reserves. The README now states the measured result instead of the Dec 11 "within 0.5pp".
