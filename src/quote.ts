// Deterministic quote engine. The rules decide every number; nothing here calls an LLM.
// Constant-product pools only: reserves give an honest exit-cost curve only for x*y=k pools.

/**
 * Constant-product DEX ids we can price honestly, with their default swap fee.
 * Checked 2026-12-11 (docs/DECISIONS.md): the x*y=k impact on CoinGecko reserves matched Jupiter within 0.5pp; re-run 2026-12-15 (docs/jupiter-check.json): 9 of 10 within 3pp
 * on 5 real pools (3 PumpSwap, 2 Raydium). Fee levels are defaults; PumpSwap and DAMM v2 fees can vary per pool.
 */
export const CP_DEXES: Record<string, { fee: number; label: string }> = {
  pumpswap: { fee: 0.0025, label: 'PumpSwap' },
  raydium: { fee: 0.0025, label: 'Raydium AMM' }, // AMM v4 and CPMM both report as `raydium`
  'meteora-damm-v2': { fee: 0.0025, label: 'Meteora DAMM v2' },
};

/**
 * Pools we refuse on screen. `meteora` is CoinGecko's id for Meteora DLMM-style pools, so it is refused
 * rather than guessed. Bonding curves (pump-fun, meteora-dbc, raydium-launchlab) are not pools we can exit into.
 */
export const CL_DEXES = new Set(['raydium-clmm', 'meteora-dlmm-pro', 'meteora-dlmm', 'meteora', 'orca']);

export interface Mandate {
  maxInventoryUsdPerToken: number;
  maxInventoryUsdTotal: number;
  minEdge: number; // desk's minimum profit share, e.g. 0.01 = 1%
  maxCounters: number;
  quoteTtlMs: number;
  maxTop10Share: number; // refuse above this
  maxPriceMoveBeforeRequote: number; // fresh check each turn: re-quote if the pool price moved more than this
  minPoolAgeHours: number;
  liquidityRemovalLookbackHours: number;
}

export const DEFAULT_MANDATE: Mandate = {
  maxInventoryUsdPerToken: 15_000,
  maxInventoryUsdTotal: 50_000,
  minEdge: 0.01,
  maxCounters: 3,
  quoteTtlMs: 60_000,
  maxTop10Share: 0.8,
  minPoolAgeHours: 24,
  liquidityRemovalLookbackHours: 6,
  maxPriceMoveBeforeRequote: 0.02,
};

/** Market inputs, all taken from CoinGecko (see agent.ts for the endpoint of each). */
export interface QuoteInputs {
  symbol: string;
  mint: string;
  pool: string;
  dexId: string;
  priceUsd: number; // fair value per token
  reserveUsd: number; // total pool reserve in USD
  poolCreatedAt: string; // ISO
  hourlyCloses: number[]; // oldest -> newest
  top10Share: number | null; // 0..1, null = unknown
  recentLiquidityRemovals: number | null; // count in lookback window, null = not covered for this DEX
  authoritiesRevoked: boolean | null; // mint and freeze authority both revoked; null = unknown
  poolFee?: number | null; // pool_fee_percentage / 100 when CoinGecko reports it; else the CP_DEXES default
  lockedLiquidityShare?: number | null; // locked_liquidity_percentage / 100; unlocked LP can be pulled
  now: string; // ISO; part of the sealed inputs
}

export type Refusal = { kind: 'refuse'; reason: string; data: Record<string, unknown> };

export interface QuoteLine { label: string; priceUsd: number; totalUsd: number; note: string; source: string }

export interface Quote {
  kind: 'quote';
  sizeUsd: number;
  tokens: number;
  lines: { dex: QuoteLine; split24h: QuoteLine & { lowUsd: number; highUsd: number }; desk: QuoteLine };
  floorPrice: number; // desk walk-away price per token (sealed)
  openingPrice: number;
  components: { exitCost: number; fee: number; vol24h: number; riskCharge: number; premium: number; inventoryCharge: number; minEdge: number };
  expiresAt: string;
}

/** Selling q_usd into one side of a constant-product pool holding R_usd per side. Returns the fraction lost. */
export function cpExitCost(reserveUsdTotal: number, sizeUsd: number, fee: number): number {
  const side = reserveUsdTotal / 2;
  if (side <= 0 || sizeUsd <= 0) return 1;
  const received = (side * sizeUsd) / (side + sizeUsd) * (1 - fee);
  return 1 - received / sizeUsd;
}

/** Hourly log-return volatility scaled to a horizon in hours. */
export function horizonVol(closes: number[], hours = 24): number {
  const rets: number[] = [];
  for (let i = 1; i < closes.length; i++) if (closes[i - 1] > 0 && closes[i] > 0) rets.push(Math.log(closes[i] / closes[i - 1]));
  if (rets.length < 2) return 0.5; // unknown: assume very volatile
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, r) => a + (r - mean) ** 2, 0) / (rets.length - 1);
  return Math.sqrt(variance) * Math.sqrt(hours);
}

export function refusalFor(i: QuoteInputs, sizeUsd: number, m: Mandate, inventoryUsd: number, inventoryTotalUsd = inventoryUsd): Refusal | null {
  if (!(sizeUsd > 0) || !(i.priceUsd > 0) || !(i.reserveUsd > 0)) {
    return { kind: 'refuse', reason: 'Missing price, reserve or size.', data: { sizeUsd, priceUsd: i.priceUsd, reserveUsd: i.reserveUsd } };
  }
  if (CL_DEXES.has(i.dexId)) {
    return { kind: 'refuse', reason: `Concentrated-liquidity pool (${i.dexId}): I can't compute your exit cost from reserves honestly, so no quote.`, data: { dexId: i.dexId } };
  }
  if (!CP_DEXES[i.dexId]) {
    return { kind: 'refuse', reason: `Unsupported pool type (${i.dexId}): I only price constant-product pools.`, data: { dexId: i.dexId } };
  }
  if (i.authoritiesRevoked === false) {
    return { kind: 'refuse', reason: 'The mint or freeze authority is still active: the supply or your tokens could be changed under us.', data: { authoritiesRevoked: false } };
  }
  if (i.top10Share !== null && i.top10Share > m.maxTop10Share) {
    return { kind: 'refuse', reason: `Top-10 holders own ${(i.top10Share * 100).toFixed(0)}%.`, data: { top10Share: i.top10Share } };
  }
  const ageH = (Date.parse(i.now) - Date.parse(i.poolCreatedAt)) / 3.6e6;
  if (ageH < m.minPoolAgeHours) {
    return { kind: 'refuse', reason: `Pool is only ${ageH.toFixed(1)}h old.`, data: { poolAgeHours: ageH } };
  }
  if ((i.recentLiquidityRemovals ?? 0) > 0) {
    return { kind: 'refuse', reason: `Liquidity was removed in the last ${m.liquidityRemovalLookbackHours}h.`, data: { removals: i.recentLiquidityRemovals } };
  }
  if (inventoryUsd + sizeUsd > m.maxInventoryUsdPerToken) {
    return { kind: 'refuse', reason: `That would push my inventory of this token past my $${m.maxInventoryUsdPerToken.toLocaleString('en-US')} mandate (I hold $${Math.round(inventoryUsd).toLocaleString('en-US')}).`, data: { inventoryUsd, sizeUsd, limit: m.maxInventoryUsdPerToken } };
  }
  if (inventoryTotalUsd + sizeUsd > m.maxInventoryUsdTotal) {
    return { kind: 'refuse', reason: `That would push my total inventory past my $${m.maxInventoryUsdTotal.toLocaleString('en-US')} mandate.`, data: { inventoryTotalUsd, sizeUsd, limit: m.maxInventoryUsdTotal } };
  }
  return null;
}

export function buildQuote(i: QuoteInputs, sizeUsd: number, m: Mandate = DEFAULT_MANDATE, inventoryUsd = 0, inventoryTotalUsd = inventoryUsd): Quote | Refusal {
  const refusal = refusalFor(i, sizeUsd, m, inventoryUsd, inventoryTotalUsd);
  if (refusal) return refusal;

  const fee = i.poolFee != null && i.poolFee >= 0 && i.poolFee < 0.1 ? i.poolFee : CP_DEXES[i.dexId].fee;
  const exitCost = cpExitCost(i.reserveUsd, sizeUsd, fee);
  const vol = horizonVol(i.hourlyCloses, 24);
  // The desk holds the bag and unloads it over about a day: charge a third of a day-sigma, capped at 10%.
  const riskCharge = Math.min(vol / 3, 0.10);
  const premium = ((i.top10Share ?? 0.5) > 0.5 ? 0.01 : 0) // concentration premium
    + ((i.lockedLiquidityShare ?? 1) < 0.5 ? 0.01 : 0); // most LP unlocked: it can be pulled while the desk holds
  const inventoryCharge = 0.03 * (inventoryUsd / m.maxInventoryUsdPerToken); // moving inventory widens quotes
  const deskCut = riskCharge + premium + inventoryCharge + m.minEdge;

  // The desk only quotes if it beats the DEX for the user. Otherwise refuse honestly.
  if (deskCut >= exitCost) {
    return { kind: 'refuse', reason: 'The DEX is already cheaper for you at this size. Sell there.', data: { exitCost, deskCut } };
  }
  const floorPrice = i.priceUsd * (1 - deskCut - 0.25 * (exitCost - deskCut)); // walk-away: keeps 25% of the saving as room
  const openingPrice = i.priceUsd * (1 - exitCost + 0.35 * (exitCost - deskCut)); // opens closer to the DEX price
  const tokens = sizeUsd / i.priceUsd;
  const band = Math.min(vol, 0.9);
  const dexPrice = i.priceUsd * (1 - exitCost);
  // Doing it yourself is not free either: 24 smaller sells still pay impact and the fee on each one.
  const sliceCost = cpExitCost(i.reserveUsd, sizeUsd / 24, fee);
  const splitPrice = i.priceUsd * (1 - sliceCost);
  const now = Date.parse(i.now);

  return {
    kind: 'quote',
    sizeUsd,
    tokens,
    lines: {
      dex: { label: 'Sell on the DEX now', priceUsd: dexPrice, totalUsd: dexPrice * tokens, note: `price impact ${(exitCost * 100).toFixed(1)}% incl. fee`, source: 'pool' },
      split24h: {
        label: 'Split it yourself over 24h',
        priceUsd: splitPrice,
        totalUsd: splitPrice * tokens,
        lowUsd: splitPrice * tokens * (1 - band),
        highUsd: splitPrice * tokens * (1 + band),
        note: `24 sells of $${Math.round(sizeUsd / 24).toLocaleString('en-US')}, ${(sliceCost * 100).toFixed(1)}% impact + fee each if the pool refills between them; you carry the price risk all day (±${(band * 100).toFixed(0)}% from hourly volatility: about a 1-in-6 chance of ending below the low end)`,
        source: 'ohlcv',
      },
      desk: { label: "The Gecko's firm price", priceUsd: openingPrice, totalUsd: openingPrice * tokens, note: `expires in ${m.quoteTtlMs / 1000}s`, source: 'rules' },
    },
    floorPrice,
    openingPrice,
    components: { exitCost, fee, vol24h: vol, riskCharge, premium, inventoryCharge, minEdge: m.minEdge },
    expiresAt: new Date(now + m.quoteTtlMs).toISOString(),
  };
}

export type Decision =
  | { action: 'accept'; price: number; round: number }
  | { action: 'counter'; price: number; round: number }
  | { action: 'final'; price: number; round: number };

/**
 * Per-round concession fractions, drawn from the seal's secret salt (64 hex chars), each in [0.3, 0.7).
 * The salt is hidden until the deal ends and is covered by the seal, so the steps can't be read from the
 * counters mid-haggle (a fixed fraction would give the floor away: floor = 2·counter1 − opening),
 * and Verify can recompute every counter afterwards.
 */
export function concessionSteps(salt: string, n = DEFAULT_MANDATE.maxCounters): number[] {
  return Array.from({ length: n }, (_, i) => {
    const word = parseInt(salt.slice((i * 8) % 56, (i * 8) % 56 + 8), 16);
    return 0.3 + 0.4 * ((Number.isFinite(word) ? word : 0x7fffffff) / 0x100000000);
  });
}

export interface RespondOpts { steps?: number[]; marketPrice?: number }

/**
 * Concession curve. The desk buys from the user, so a higher price is better for the user.
 * It never offers above the floor (its walk-away). How far it moves depends on the ask:
 * a reasonable ask (close to what the desk can do) moves it further than a greedy one, and an ask above the
 * pool's own price barely moves it. The step size per round comes from the sealed salt (concessionSteps).
 */
export function respond(userAsk: number, lastOffer: number, floor: number, round: number, maxCounters: number, opts: RespondOpts = {}): Decision {
  if (!(userAsk > 0)) throw new Error('Send a price per token, e.g. 0.0042');
  if (userAsk <= lastOffer) return { action: 'accept', price: lastOffer, round }; // you asked for less than my offer: you get my offer
  if (userAsk <= floor) return { action: 'accept', price: userAsk, round };
  if (round >= maxCounters) return { action: 'final', price: floor, round };
  const step = opts.steps?.[round] ?? 0.5;
  const pull = Math.min(1, (floor - lastOffer) / (userAsk - lastOffer)); // 1 = ask just above my room, → 0 = greedy
  const k = opts.marketPrice !== undefined && userAsk > opts.marketPrice ? step * 0.15 : step * (0.4 + 0.6 * pull);
  const next = Math.min(floor, lastOffer + k * (floor - lastOffer));
  return { action: 'counter', price: next, round: round + 1 };
}
