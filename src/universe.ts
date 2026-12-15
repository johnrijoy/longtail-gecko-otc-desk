// Today's quotable universe: thin, older constant-product pools, plus a fixed demo set that is always in the
// replay cache (so the app runs without a key). Every entry links to its real mainnet pool.
import { cg, endpoints, replayMode, type ApiCall } from './coingecko.js';
import { CP_DEXES } from './quote.js';

export interface UniverseToken { mint: string; symbol: string; dexId: string; pool: string; reserveUsd: number; ageDays: number; note?: string }

/** Demo set checked on 2026-12-11. Two of them are here on purpose to show refusals. */
export const DEMO_TOKENS: { mint: string; note?: string }[] = [
  { mint: 'ACb7gZZvc73phDQfaLxUffHcdBymyiJsGCqioFQrpump' }, // Chadmas, PumpSwap, ~$35k reserve
  { mint: 'GVzhPxhxLNBvV7jQJBBa5RvzGexxm6PxcE2NGohLpump' }, // FUNNY, PumpSwap
  { mint: '5XyKkFaJpAmsH4Tf2EFj3S61W3hC5cJhxNZQQ5h1pump' }, // Luigi, Raydium AMM
  { mint: 'BTbudhowbmkPNrrbu8P12cTWccCkgdPUbiZh9fqQaray' }, // P4C, Raydium CP, top-10 hold ~68%
  { mint: '4qsoLNAv7EwPSuGMaMqU76wyVT5Be4h7Sg2AMdF7pump' }, // ABR, PumpSwap, deep pool: DEX is cheaper
  { mint: 'BjcRmwm8e25RgjkyaFE56fc7bxRgGPw96JUkXRJFEroT', note: 'refusal demo: top-10 hold >80%' }, // IDLE
  { mint: 'AMC1qwR9KhiyrQBRPrxnfo4JfMeMZqEBvt5tgTytNNoc', note: 'refusal demo: concentrated liquidity' }, // AMC, Raydium CLMM
];

const UNIVERSE_TTL_MS = 5 * 60_000;
const SCAN_PAGES = 2;

function toToken(p: any): UniverseToken {
  const a = p.attributes;
  return {
    mint: String(p.relationships?.base_token?.data?.id ?? '').replace(/^solana_/, ''),
    symbol: String(a.name ?? '').split(' / ')[0],
    dexId: p.relationships?.dex?.data?.id ?? 'unknown',
    pool: a.address,
    reserveUsd: Math.round(Number(a.reserve_in_usd)),
    ageDays: Math.round((Date.now() - Date.parse(a.pool_created_at)) / 864e5),
  };
}

export async function universe(): Promise<{ tokens: UniverseToken[]; calls: ApiCall[] }> {
  const calls: ApiCall[] = [];
  const demo: UniverseToken[] = [];
  for (const d of DEMO_TOKENS) {
    try {
      const r = await cg<any>(endpoints.tokenPools(d.mint), UNIVERSE_TTL_MS); calls.push(r.call);
      const top = r.data?.data?.[0];
      if (top) demo.push({ ...toToken(top), mint: d.mint, note: d.note ?? 'demo set' });
    } catch { /* skip a token that has gone missing */ }
  }
  const live: UniverseToken[] = [];
  if (!replayMode()) {
    for (const dex of Object.keys(CP_DEXES)) for (let page = 1; page <= SCAN_PAGES; page++) {
      try {
        const r = await cg<any>(endpoints.dexPools(dex, page), UNIVERSE_TTL_MS); calls.push(r.call);
        for (const p of r.data?.data ?? []) {
          const t = toToken(p);
          const quote = String(p.attributes?.name ?? '').split(' / ')[1] ?? '';
          // Long tail: thin but real pools, older than 3 days, quoted in SOL or USDC.
          if (t.reserveUsd >= 20_000 && t.reserveUsd <= 400_000 && t.ageDays >= 3 && /^(SOL|USDC)$/.test(quote)) live.push(t);
        }
      } catch { break; }
    }
  }
  const seen = new Set<string>();
  const tokens = [...demo, ...live].filter((t) => t.mint && !seen.has(t.mint) && seen.add(t.mint));
  return { tokens, calls };
}
