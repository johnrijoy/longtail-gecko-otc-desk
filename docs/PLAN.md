# Plan: Gecko OTC Desk

**Track:** AI Agents (Long Tail: CoinGecko × Superteam, Solana)
**Deadline:** Dec 15, 23:59:59 UTC
**Network:** Solana **devnet only**
**Budget:** $0
**Build slot:** about 10–12 hours. This is **portfolio priority 4**, after Knife Guard, Gecko Bump and Promise Jar.
**Fold rule:** if the haggle → co-sign → reveal loop does not run end to end by **build hour 6**, fold this entry and move the time to the higher-priority entries.

---

## 1. Goal and pitch

**One line:** "Selling $5k of a thin memecoin on a DEX costs you 18%. Haggle with the Gecko instead. It shows its maths, and you both sign one transaction."

**Goal:** ship an AI market maker for long-tail Solana tokens that a judge can use without help in under a minute. The judge:
1. haggles in chat
2. sees every price explained from CoinGecko data
3. co-signs one atomic devnet transaction
4. verifies that the desk didn't bluff

**Target score:** the independent judge gave 43/70, and about 45–46/70 once the five must-dos are in. That would place it ahead of Guardian AI and ApeGuard (44) in the visible AI Agents field.

**Track lens:** "Does it act reliably on its own, and are its answers grounded in data?"
- **Acts on its own:** the desk prices, counters, refuses and settles within a fixed mandate, with nobody stepping in.
- **Grounded:** every number links to the CoinGecko call that produced it.

## 2. User story

Maya holds $6,000 of a 3-week-old Solana memecoin and wants out before the holidays.
- A DEX would cost her about $1,000 in slippage. Splitting the sale herself takes a day of watching charts.
- She opens the Desk and sees three options side by side.
- She haggles the Gecko from 0.0039 to 0.0042, signs once, then presses **Verify**. The Gecko's sealed floor was 0.0041, so it didn't bluff her.

**Who it's for:** holders exiting $2–10k of a thin long-tail token, where DEX slippage is 10–30%. OTC desks don't serve the long tail; this one does.

## 3. Agent design: the rules decide, the LLM only writes the words

### 3.1 The rules decide every number
Everything below is deterministic and runs server-side in `src/quote.ts` and `src/agent.ts`.

| Decision | Rule |
|---|---|
| **Universe** | Today's quotable tokens: megafilter (Solana, liquidity and volume bands), then filtered to pools whose `dex_id` is constant-product. |
| **Refusal** | No quote if any of these hold: the pool is concentrated-liquidity, top-10 holders own more than 80%, the pool is under 24h old, liquidity was removed in the last 6h, or the size is above the inventory headroom. Every refusal states its reason and its data. |
| **Exit cost (DEX)** | Constant-product price impact at the user's size (see §5). |
| **Inventory risk** | OHLCV volatility over the desk's holding horizon (default 24h), used for line 2 of the quote and the desk's risk charge. |
| **Risk premium** | Points added for holder concentration, pool age and recent liquidity removals. |
| **Floor** (desk's walk-away) | `fair value × (1 − exit cost share − risk charge − premium − minimum edge)`. It is always better for the user than the DEX, or the desk refuses. |
| **Opening offer** | The floor minus a spread (the desk's room to concede). |
| **Concession curve** | At most **3 counter-offers**. Each concedes a fixed share of the remaining gap toward the floor and **never goes past it**. A user bid at or above the floor is accepted; below it, the desk counters, and after 3 rounds it makes a final offer. |
| **Mandate** | Maximum inventory per token (in USD), total inventory limit, minimum edge, maximum counters, and the quote time-to-live (60s). Shown in the mandate panel and enforced in code. |
| **Moving inventory** | Each filled deal adds to the desk's inventory of that token. Later quotes for that token widen in proportion to the inventory used, and the desk refuses once the limit is reached. The judge can see a second quote get worse after a first deal. |
| **Fresh check each turn** | Every counter re-fetches the pool (cached for 15s). If the price moved more than 2%, the desk re-quotes and says so. A final re-check runs when the transaction is built. |

### 3.2 The LLM only writes the wording
- **Input:** the structured decision, for example `{action: "counter", price, reasons[], deltas}`.
- **Output:** one or two sentences in the Gecko's voice.
- **It can't change numbers.** The server checks that every number in the LLM's text matches the decision. If one doesn't match, or the LLM is off, rate-limited or fails, the **template fallback** writes the reply instead.
- **The app must run fully with no LLM.** That is the default.
- **Which LLM** is an open question for the user; see `DECISIONS.md`. No paid key is ever added.

### 3.3 Decision trace (makes the agent visible)
Every turn appends a trace row: the inputs fetched (endpoint, time), the rule outcome, the price, and the "Worded by" field (template or LLM). The UI shows it as a collapsible panel beside the chat. This answers the judge's worry that it "looks like a calculator": you can see a mandate, inventory, a decision and a voice.

## 4. The three-line quote

Every quote shows three ways out at the user's size:

| Line | What | Source |
|---|---|---|
| 1. **Sell on the DEX now** | Expected fill after price impact, in USD and % | Pool reserves and dex id (constant-product maths) |
| 2. **Split it yourself over 24h** | The 24h range from OHLCV volatility, assuming the impact of smaller clips; "maybe better, maybe worse" | OHLCV |
| 3. **The Gecko's firm price** | Price, total and expiry time, plus the counter count | The rules in §3.1 |

Each line has a "Show the API" link that reveals the exact endpoint and the fields used.

**Honesty label on every savings figure:** "hypothetical, at real mainnet prices".

## 5. Pricing maths (constant-product only)

- **Supported `dex_id`:** `pumpswap`, `raydium` (AMM v4 and CPMM), `meteora-damm-v2` (and `meteora` DAMM v1).
- **Refused, with an on-screen reason:** `raydium-clmm`, `meteora-dlmm-pro`, `orca` whirlpools, and anything unknown. *"Concentrated-liquidity pool: we can't compute your exit cost from reserves honestly, so no quote."*
- **Reserves:** the pool endpoint gives `reserve_in_usd`. For a constant-product pool, each side holds about half: `R_usd = reserve_in_usd / 2`.
- **Selling `q_usd` worth of the token:**
  - `received_usd = R_usd × q_usd / (R_usd + q_usd)`, minus the pool fee (default 0.25%; per-DEX table).
  - `impact = 1 − received_usd / q_usd`.
- **Cross-check (data task 1, before building the UI):** for 5 pools, compare this with a Jupiter quote at the same size. If the gap is over 3 percentage points, line 1 uses the Jupiter quote and the CoinGecko numbers move to the risk lines, and `DECISIONS.md` records why.

## 6. The seal and the Verify button

The seal makes the desk's honesty checkable.

1. **At haggle start** (before any wallet connects), the server computes:
   - `dataHash = sha256(canonical JSON of the CoinGecko inputs used for this quote)`
   - `salt` = 32 random bytes
   - `seal = sha256(salt ‖ floor ‖ dataHash ‖ tokenMint ‖ sessionId)`

   It writes `GOD1:<seal>` in a **devnet Memo** transaction, signed by the desk wallet, and shows the transaction link immediately ("sealed before we started").
2. **After the deal, or when the user walks away,** the reveal publishes the salt, the floor, `dataHash` and the cached input JSON. A second Memo is optional.
3. **The Verify button** runs in the browser:
   - recompute `sha256` over the revealed values and compare it with the on-chain Memo
   - recompute the floor from the revealed input JSON with the same published formula (a shared, client-safe module)
   - show "Floor was 0.0041 ✓ sealed at <time> ✓ inputs match ✓"

**Why salted and data-bound:** an unsalted hash of one price can be brute-forced in milliseconds. Binding the data hash proves the floor came from the stated CoinGecko inputs, not from what the desk wanted.

## 7. Settlement: a two-signer atomic transaction on devnet

- **Tokens:** a desk-created devnet SPL mint **per quotable token**, labelled "devnet stand-in for <SYMBOL>" with a link to the real mainnet pool, and a desk-created **test-USDC** mint.
- **Flow (wallet-free until signing):**
  1. The user haggles with no wallet.
  2. At "Sign the deal", the user connects Phantom (devnet) or uses the labelled in-browser demo wallet.
  3. The desk mints the stand-in token to the user (the "deposit", so the user has something to sell). There's no popup, because the desk is the mint authority.
  4. The server re-checks CoinGecko (if moved more than 2%, re-quote), then builds **one** transaction with:
     - an SPL transfer of the stand-in token from the user to the desk
     - an SPL transfer of test-USDC from the desk to the user
     - the Memo `GOD1-DEAL:<sessionId>`
  5. **Fee payer = the desk.** The desk partially signs, and the user signs in the wallet. The server submits and confirms, and the UI shows the explorer link.
- **Atomic:** both transfers succeed or neither does. Neither side can cheat.
- **No custom program,** so there's no deployment risk.
- **Desk keypair:** generated locally, stored in a git-ignored file (`.desk-keypair.json`, covered by `*keypair*.json`), and funded from the devnet faucet. It is never sent to the client.

## 8. Honesty labels (gate: no fabricated or simulated results shown as real)

- Every token chip reads **"devnet stand-in for <SYMBOL>"**, linked to the real pool.
- Every savings figure and deal card reads **"hypothetical, at real mainnet prices (CoinGecko, <time>)"**.
- If the demo runs from cached data, it shows a **"replaying cached CoinGecko data from <time>"** banner. The cache exists so judges can run it after the key expires on Dec 31.
- **Attribution:** "Data by CoinGecko" in the footer and next to every quote card, following the attribution guide.

## 9. CoinGecko endpoints

Paths are confirmed in `DATA_CHECKS.md` where noted.

| Use | Endpoint | Status |
|---|---|---|
| Universe of quotable tokens | `GET /coins/megafilter?vs_currency=usd&asset_platform_id=solana&…` | Confirmed 200 (needs `vs_currency=usd`; 422 without) |
| Universe (replaces megafilter, 2026-12-11) | `GET /onchain/networks/solana/dexes/{dex}/pools?sort=h24_tx_count_desc` | Confirmed; gives `dex_id` directly |
| Token's pools (top pool, `dex_id`) | `GET /onchain/networks/solana/tokens/{mint}/pools` | Standard path; check on day 1 |
| Pool reserves, `dex_id`, `pool_created_at`, price | `GET /onchain/networks/solana/pools/{pool}` | Confirmed (`pool_created_at` present) |
| Recent trades (sanity check, average fill size) | `GET /onchain/networks/solana/pools/{pool}/trades` | Confirmed 200 |
| Volatility for the 24h band | `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour?aggregate=1&limit=48` | Standard path; check on day 1 |
| Holder concentration | `GET /onchain/networks/solana/tokens/{mint}/top_holders` | Capped at 40 rows on Solana |
| Recent liquidity removals | `GET /onchain/networks/solana/pools/{pool}/liquidity_events` | Confirmed 200, but **only `pumpswap` and `meteora-damm-v2`**, and sparse; treat "no data" as neutral, not as safe |
| Token info (mint authority, for refusal) | `GET /onchain/networks/solana/tokens/{mint}/info` | Standard path |

**Client rules:**
- server-side only
- header `x-cg-pro-api-key`
- base URL from `COINGECKO_API_BASE`
- in-memory cache with a 15s time-to-live for live turns, plus an on-disk replay cache (`cache/`, committed: response data only, no key, so judges can run the demo without a key; refreshed before submission)
- stay well under the 500 calls a minute limit

## 10. UI

One page:
- **Left:** a token picker (today's universe), the size input, and the three-line quote card.
- **Centre:** the chat with the Gecko. It opens mid-quote with the input focused, and **no wallet is needed to haggle**.
- **Right, collapsible:** the mandate panel (limits plus a live inventory bar) and the decision trace.
- **"Show the API" toggle:** reveals the endpoint, time and fields beside every number.
- **After a deal:** the deal card ("You saved $X vs the DEX: hypothetical, at real mainnet prices"), the **Verify** button, and the explorer links (seal, deal).
- **Footer:** "Data by CoinGecko", devnet badge, repo link.

## 11. Demo video (3 minutes or less): open with the judge haggling live

| Time | Beat |
|---|---|
| 0:00–0:06 | Mid-haggle on a real token. The user types "0.0039 or I walk." The Gecko replies: "Walk to the DEX and you'll pay 17.9% at this size. I'll do 0.0043." Voice-over: "I'm haggling with an AI market maker over a memecoin." |
| 0:06–0:13 | The three-line quote, each line with its endpoint and labelled hypothetical. Voice-over: "OTC desks don't serve the long tail. This one does, and it shows its maths." |
| 0:13–0:20 | "0.0042, final." Co-sign once, confirmed on devnet. Then "Floor was 0.0041. Verify ✓". |
| 0:20–1:00 | The problem in one breath, then the mandate panel and the decision trace (rules vs wording). |
| 1:00–1:40 | A refusal ("concentrated-liquidity pool", or "top-10 hold 91%"), then moving inventory: a second quote is worse. |
| 1:40–2:30 | The seal Memo link, the reveal, and Verify recomputing from the hashed CoinGecko inputs. Then the atomic transaction on the explorer (two transfers, one transaction, desk pays the fee). |
| 2:30–3:00 | Why it matters (agent commerce: an AI counterparty you can check), CoinGecko attribution, and how to run it. |

All numbers above are placeholders. Record them from the real pool on the day.

## 12. README and submission checklist (from `HACKATHON_BRIEF.md`)

**Repo and app:**
- [ ] Public GitHub repo, MIT LICENSE
- [ ] Live app or demo link (static host plus a small server; if no free server host works, a recorded live run plus a cached-replay mode that runs locally with no key)
- [ ] README with setup steps and `.env.example`
- [ ] "How CoinGecko API is used" section, with an endpoint table
- [ ] "How Solana is used" section
- [ ] 2–4 screenshots or GIFs in `docs/screenshots/`
- [ ] "Data by CoinGecko" attribution wherever data appears
- [ ] A "Built from Dec 1" note (all new work)

**Earn form:**
- [ ] Repo, a video of 3 minutes or less (YouTube, Loom or X, public link), name and pitch, the CoinGecko role, the Solana use, X handles, optional API feedback

**Hygiene:**
- [ ] `git grep -iE "api[_-]?key|secret|private"` is clean
- [ ] `.env` and the keypair are ignored
- [ ] No key in client code

## 13. Risks and the fold rule

| Risk | Mitigation |
|---|---|
| Reserves maths doesn't match real fills | Jupiter cross-check (data task 1). Fall back to a Jupiter quote for line 1. |
| The stand-in token feels staged | Labels on every screen, plus the real pool link |
| Looks like a calculator | Mandate panel, moving inventory, decision trace |
| Free LLM limits or abuse | Templates by default, IP rate limit, number validation |
| Devnet RPC flakiness | Retry with backoff, show the explorer link and a "pending" state. Fallback: an alternative public devnet RPC. |
| Faucet limits for the desk wallet | Fund early. The desk pays very small fees. |
| Quote goes stale | 60s time-to-live, plus a re-check at build time |
| Key expires Dec 31 | Replay cache plus a banner |
| Overlap with Knife Guard (Trading) | Separate repo, no shared code. Different pitch: Knife Guard is rug protection, the Desk is a better exit price. If any code is later reused, disclose it in both READMEs. |
| Time (priority 4) | **Fold rule:** if the haggle → co-sign → reveal loop isn't running end to end by build hour 6, fold. |

## 14. Schedule: 12 build hours, after the higher-priority entries

| Hour | Work | Done when |
|---|---|---|
| 0–1 | Data task 1: pool, token pools, OHLCV and top-holders paths on 5 real pools; Jupiter cross-check; constant-product `dex_id` table | Numbers agree within 3pp, or the fallback is decided |
| 1–3 | Quote engine: universe, refusals, three lines, floor, concession curve, mandate and inventory; unit tests | `npm test` is green on fixtures |
| 3–4 | Seal: salt and data hash, Memo on devnet; desk keypair and faucet | Seal transaction link printed |
| 4–6 | Settlement: mints, deposit, a two-signer atomic transaction with the desk as fee payer; Phantom sign path | **One end-to-end deal on devnet (hour 6 checkpoint; fold rule)** |
| 6–8 | UI: chat, quote card, trace and mandate panels, Show the API, honesty labels, deal card and Verify | A judge can run the full loop |
| 8–9 | Replay cache, rate limit, template voice polish; optional LLM wording | It works offline from cache |
| 9–10 | README, screenshots, deploy | Live link |
| 10–11 | Record the video (haggle-first opening) | Video of 3 minutes or less uploaded |
| 11–12 | Buffer, secrets scan, submit on Earn | Submitted |
