# Gecko OTC Desk

> An autonomous market-making agent for thin long-tail Solana tokens. The Gecko **is** the counterparty: it seals the lowest price it would accept before you haggle, and proves it afterwards.

**Track:** AI Agents · **Hackathon:** Long Tail (CoinGecko × Superteam, Solana) · **Live demo:** _TBD_ · **Demo video:** _TBD_

## What it does
Selling $5k of a thin memecoin on a DEX can cost 10-30% in slippage. Gecko OTC Desk is an autonomous market-making agent for long-tail Solana tokens. It quotes from CoinGecko data, refuses what it can't price honestly, and keeps its own mandate and inventory. You haggle with it in plain words, and you both sign one atomic devnet transaction. Its walk-away price is sealed before you start (and written to a devnet Memo when the desk wallet is funded), so afterwards your own browser can check that it never bluffed.

**Rules set every number; templates word the replies; there is deliberately no LLM in the money path,** so it can't hallucinate a price. Every reply is traceable to a rule and a CoinGecko endpoint.

**How it differs from a fair-price OTC tool** (e.g. [Fair Block](https://github.com/Taewoo-Won/fair-block), which tells two people a fair band and lets them both sign): here the Gecko *is* the buyer. It decides, negotiates and settles on its own, commits to its limit before the conversation starts, and lets you prove it afterwards.

**The loop:**
1. Pick a token. The desk shows three ways out at your size: sell on the DEX now; split it yourself over 24h (24 smaller sells, each still paying impact and the fee, plus a day of price risk shown as a range); or the Gecko's firm price, now.
2. Haggle in chat, in plain words: *"can you do 0.00031?"*, *"3% more"*, *"meet me in the middle"*, *"why so low?"* (it explains its price from the quote's components), *"deal"* or *"I walk"*. The Gecko re-checks CoinGecko every turn. How far it moves depends on your ask: a reasonable ask moves it further than a greedy one, and an ask above the pool's own price barely moves it. It counters at most 3 times and never goes past its sealed floor, then says "final". Its step sizes come from the sealed salt, so its counters don't give the floor away.
3. Take the deal and sign once (Phantom on devnet, or a labelled in-browser demo wallet). One transaction holds both transfers.
4. Press **Verify**. Your browser recomputes the seal and the floor from the revealed CoinGecko inputs with the desk's own code, then replays every counter from your asks and the sealed steps (6 checks).

**The agent refuses on screen** when it can't price honestly or safely: concentrated-liquidity pools, top-10 holders above 80%, pools under 24h old, recent liquidity removals, live mint or freeze authority, mandate limits, or when the DEX is already cheaper for you. A mandate panel shows its limits and its moving inventory (each fill widens the next quote for that token), and a decision trace shows which rule decided each turn and that a template wrote the words.

> Settlement uses a **devnet stand-in token**. Savings are **hypothetical, at real mainnet prices**. Built from scratch from Dec 1, 2026.

## Screenshots
![Quote and haggle, with Show the API on](docs/screenshots/01-quote-and-haggle.jpg)
![Deal settled on devnet, transaction checks and Verify](docs/screenshots/02-settled-on-devnet-and-verify.jpg)
![Refusals: a concentrated-liquidity pool and an 81% top-10 token](docs/screenshots/03-refusals.jpg)
![Typed haggle: "why so low?", "can you do 0.00031?", "meet me in the middle"](docs/screenshots/04-typed-haggle.jpg)
![Hosted demo (no desk SOL): co-signed and checked, then Verify with all 6 checks](docs/screenshots/05-hosted-demo-verify.jpg)

## How CoinGecko API is used
| Feature | Endpoint | Why |
|---|---|---|
| Universe of quotable tokens | `/onchain/networks/solana/dexes/{dex}/pools?sort=h24_tx_count_desc` | Thin, older constant-product pools (PumpSwap, Raydium, Meteora DAMM v2), plus a fixed demo set |
| Token's top pool and its DEX | `/onchain/networks/solana/tokens/{mint}/pools` | Which pool to price; refuse concentrated liquidity |
| Reserves, price, pool age, fee, locked liquidity | `/onchain/networks/solana/pools/{pool}` | Exit cost on the DEX (x·y=k, constant-product pools only, pool fee when reported); unlocked-LP premium; re-read every haggle turn |
| Volatility | `/onchain/networks/solana/pools/{pool}/ohlcv/hour` | Desk's inventory risk, and the risk range on "split it yourself over 24h" |
| Holder concentration, authorities | `/onchain/networks/solana/tokens/{mint}/info` | Top-10 share (premium, refusal) and mint/freeze authority (refusal) |
| Liquidity removals | `/onchain/networks/solana/pools/{pool}/liquidity_events` | Refusals (PumpSwap and Meteora DAMM v2) |

The key is used server-side only (header `x-cg-pro-api-key`). Toggle **Show the API** to see the endpoint, time and cache state behind every number. The constant-product exit cost is checked against Jupiter's direct-route price impact on 5 real pools at $1k and $5k (`npm run check:jupiter`, output in [docs/jupiter-check.json](docs/jupiter-check.json)). On Dec 15, 9 of 10 checks were within 3 percentage points (most within 1.2pp). The outlier is a $5k sale into FUNNY's $5.6k pool: we said 64.1% and Jupiter said 60.5%. There our maths is the more cautious one, overstating the cost.

## How Solana is used
Devnet only.
- **Seal:** `sha256(salt | walk-away | dataHash | mint | session)` is computed before the haggle starts and written to a devnet Memo by the desk wallet (when funded).
- **Settlement: one atomic transaction** built with `@solana/web3.js` and `@solana/spl-token`: the devnet stand-in token goes user → desk, test-USDC goes desk → user, plus a `GOD1-DEAL:<session>` Memo. Two signers; the desk partially signs and pays the fee, then your wallet signs. Both transfers succeed or neither does. No custom program.
- **Before sending,** the server checks the co-signed transaction is byte-for-byte the one it built, that both ed25519 signatures are valid, and that both legs carry the agreed amounts.
- The wallet is needed only at "Sign the deal". Without Phantom, a clearly labelled throwaway wallet is made in the browser tab.
- **Live on devnet** (desk [`EzurT1…m14f`](https://explorer.solana.com/address/EzurT1xdunRRyW9f6f9H264GBLuYwXcNsueCcsZDm14f?cluster=devnet), stand-in Chadmas mint [`GEW1…FzQ`](https://explorer.solana.com/address/GEW1pTZgSZt4eT5FU6g7G9Yq7MG1FTAAWtDjpjHgQzFJ?cluster=devnet), test-USDC mint [`734A…CA`](https://explorer.solana.com/address/734AG617KtLjBVpUB9KBN2hDf8WPZWk2yoFZiRWMPzCA?cluster=devnet)):
  - Deal 1, Dec 12, Chadmas $5k at 0.000329 (4,135 test-USDC): [seal Memo](https://explorer.solana.com/tx/5qXca3jRjX5jt41eVYVxKJuaTkjETr8i6zLV1Sp6Hjab7pznuGr4eVScEKJ4jXXesB6PaSHQsU9H4Pt4avQL1wmk?cluster=devnet) · [deposit](https://explorer.solana.com/tx/5bc3P4pWfkZcQf2N1Nc26er2y2AioxqJu8nfpoxj71ED8GwLzaUc9wtgRUTM6Beb4T8XjHWNVJgpM9BCL6CdfUiW?cluster=devnet) · [atomic deal](https://explorer.solana.com/tx/4EeNTy8DNoznaUoH6JWbp7A9NGbctLz17S69Xnyv47myEqHXVh1qWXmHbAWoWXAfj9LVrSfAFHk2CTmvDbHLh2qR?cluster=devnet)
  - Deal 2, Dec 12, Chadmas $5k at 0.000297 (4,302 test-USDC, $357 better than the DEX): [seal Memo](https://explorer.solana.com/tx/44c3erAgtQJVs3VEjSTAnZ7Yzo9yYDpZJKCFtLsowTfU8nstiBkt1Df37SrNVn5yJxPnFA5KGFf9K7hbmt3Z6FdZ?cluster=devnet) · [deposit](https://explorer.solana.com/tx/3i7sxz7Ez3YpRz9YxzkVfVAawzB2jbDzPzUigBcLgAiE9ssU6358ZN1oDDn4oYqrnQqGvME5M1hmsewy6gGnakLP?cluster=devnet) · [atomic deal](https://explorer.solana.com/tx/2MsdbmbZrdghf5myXQBQWuPPt7nBUQSZj1oRtv4LSpMr1EiJTGoWNVH3aqcaNVW58xDc5UJMA7XYamDYonwGKNQQ?cluster=devnet)
- If the desk wallet holds no devnet SOL (the hosted demo, or your own copy before funding it), the transaction is still built, co-signed and checked for real, but not sent; the page then links the real devnet deals above.

## Setup
```bash
git clone https://github.com/johnrijoy/longtail-gecko-otc-desk.git
cd longtail-gecko-otc-desk
npm install
cp .env.example .env     # optional: add your CoinGecko API key
npm run desk:keygen      # optional: git-ignored devnet keypair; fund it at faucet.solana.com
npm test
npm run dev              # http://localhost:8787
```
**No key? It still runs.** Without a real `COINGECKO_API_KEY` (the placeholder copied from `.env.example` counts as none), or with `REPLAY_ONLY=1`, the server replays the CoinGecko responses saved in `cache/` for the 7 demo tokens, and a banner says so. `cache/` is a small demo replay cache of those responses, not a dataset. Refresh it with `npm run cache:demo -- --prune` (needs a key).

**Seal Memo:** with a funded desk keypair, each quote writes its seal to a devnet Memo. Set `SEAL_MEMO=0` to turn that off.

## Deploy the hosted demo (replay mode)
`render.yaml` is a Render Blueprint for the free tier. In Render, choose New → Blueprint and pick this repo. It runs `npm ci` then `npm start` with:
- `REPLAY_ONLY=1`: no CoinGecko key on the host
- `SEAL_MEMO=0`: visits never spend devnet SOL
- no desk keypair: the desk key never leaves your machine; settlement is co-signed and checked, not sent

Any Node 20+ host works the same way: set those variables and run `npm start` (it listens on `PORT`).

## Project tracking
- [Devlog](docs/DEVLOG.md)
- [Tasks](docs/TASKS.md)
- [Decisions](docs/DECISIONS.md)

## License
MIT. See [LICENSE](LICENSE).

---
Data by [CoinGecko](https://www.coingecko.com/en/api)
