// Server-side CoinGecko client. The key is sent as a header and never leaves the server.
// Every call is recorded (endpoint + time) so the UI can "Show the API" for each number.
// Responses are also saved to cache/ so the demo can replay without a key (key expires Dec 31).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { config } from './config.js';

export interface ApiCall { endpoint: string; fetchedAt: string; fromCache: 'memory' | 'disk' | 'live' }
export interface ApiResult<T = any> { data: T; call: ApiCall }

const TTL_MS = 15_000;
const memory = new Map<string, { at: number; data: unknown; fetchedAt: string }>();
const CACHE_DIR = path.resolve('cache');

function cacheFile(endpoint: string) {
  return path.join(CACHE_DIR, createHash('sha256').update(endpoint).digest('hex').slice(0, 24) + '.json');
}

/** True when no key is set or REPLAY_ONLY=1: every call is served from the committed cache/ folder. */
export const replayMode = () => !config.coingeckoKey() || config.replayOnly;

export async function cg<T = any>(endpoint: string, ttlMs = TTL_MS): Promise<ApiResult<T>> {
  const hit = memory.get(endpoint);
  if (hit && Date.now() - hit.at < ttlMs) {
    return { data: hit.data as T, call: { endpoint, fetchedAt: hit.fetchedAt, fromCache: 'memory' } };
  }
  const key = config.coingeckoKey();
  if (replayMode() || !key) {
    let saved: { fetchedAt: string; data: T };
    try { saved = JSON.parse(await readFile(cacheFile(endpoint), 'utf8')); }
    catch { throw new Error(`Replay mode: ${endpoint} is not in the cached demo data. Pick a demo token, or set COINGECKO_API_KEY.`); }
    return { data: saved.data as T, call: { endpoint, fetchedAt: saved.fetchedAt, fromCache: 'disk' } };
  }
  const res = await fetch(config.coingeckoBase + endpoint, {
    headers: { accept: 'application/json', 'x-cg-pro-api-key': key },
  });
  if (!res.ok) throw new Error(`CoinGecko ${res.status} for ${endpoint}`);
  const data = (await res.json()) as T;
  const fetchedAt = new Date().toISOString();
  memory.set(endpoint, { at: Date.now(), data, fetchedAt });
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(cacheFile(endpoint), JSON.stringify({ endpoint, fetchedAt, data }));
  return { data, call: { endpoint, fetchedAt, fromCache: 'live' } };
}

const NET = '/onchain/networks/solana';

// All paths confirmed with the Analyst key on 2026-12-11 (6 real tokens; see docs/DEVLOG.md).
export const endpoints = {
  dexPools: (dex: string, page = 1) => `${NET}/dexes/${dex}/pools?sort=h24_tx_count_desc&page=${page}`, // universe scan
  tokenPools: (mint: string) => `${NET}/tokens/${mint}/pools`, // pools sorted by liquidity; [0] is the top pool
  pool: (pool: string) => `${NET}/pools/${pool}`, // reserve_in_usd, base_token_price_usd, pool_created_at
  ohlcvHour: (pool: string) => `${NET}/pools/${pool}/ohlcv/hour?aggregate=1&limit=48`, // [ts, o, h, l, c, v], newest first
  tokenInfo: (mint: string) => `${NET}/tokens/${mint}/info`, // holders.distribution_percentage.top_10, mint/freeze authority
  topHolders: (mint: string) => `${NET}/tokens/${mint}/top_holders`, // holders[].percentage, capped at 40 rows (not used yet)
  liquidityEvents: (pool: string) => `${NET}/pools/${pool}/liquidity_events`, // pumpswap + meteora-damm-v2 only
};
