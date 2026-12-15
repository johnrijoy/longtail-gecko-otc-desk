// Cross-checks line 1 (the constant-product exit cost from CoinGecko pool reserves) against Jupiter.
// For each demo pool and size, it compares our price impact (x·y=k on reserve_in_usd, fee excluded)
// with Jupiter's direct-route priceImpactPct for selling the same dollar amount of the token.
// Usage: npm run check:jupiter            (needs COINGECKO_API_KEY in .env, or replays cache/)
// Writes docs/jupiter-check.json and prints a table. Mainnet reads only: nothing is signed or sent.
import { writeFile } from 'node:fs/promises';
import { gatherInputs } from '../src/agent.js';
import { CP_DEXES } from '../src/quote.js';

const MINTS = [
  'ACb7gZZvc73phDQfaLxUffHcdBymyiJsGCqioFQrpump', // Chadmas (PumpSwap)
  'GVzhPxhxLNBvV7jQJBBa5RvzGexxm6PxcE2NGohLpump', // FUNNY (PumpSwap)
  '4qsoLNAv7EwPSuGMaMqU76wyVT5Be4h7Sg2AMdF7pump', // ABR (PumpSwap)
  '5XyKkFaJpAmsH4Tf2EFj3S61W3hC5cJhxNZQQ5h1pump', // Luigi (Raydium AMM)
  'BTbudhowbmkPNrrbu8P12cTWccCkgdPUbiZh9fqQaray', // P4C (Raydium CP)
];
const SIZES = [1000, 5000];
const SOL = 'So11111111111111111111111111111111111111112';
const RPC = 'https://api.mainnet-beta.solana.com';
const BAR_PP = 3; // decision bar from docs/PLAN.md

async function decimals(mint: string): Promise<number> {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTokenSupply', params: [mint] }) });
  const j: any = await r.json();
  return Number(j.result.value.decimals);
}

async function jupiterImpact(mint: string, rawAmount: bigint): Promise<{ impactPct: number; label: string }> {
  const url = `https://lite-api.jup.ag/swap/v1/quote?inputMint=${mint}&outputMint=${SOL}&amount=${rawAmount}&slippageBps=5000&onlyDirectRoutes=true`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Jupiter ${r.status}`);
  const j: any = await r.json();
  return { impactPct: Number(j.priceImpactPct) * 100, label: j.routePlan?.[0]?.swapInfo?.label ?? '?' };
}

const rows: any[] = [];
for (const mint of MINTS) {
  try {
    const { inputs } = await gatherInputs(mint);
    if (!CP_DEXES[inputs.dexId]) { console.log(`${inputs.symbol}: ${inputs.dexId} is not constant-product, skipped`); continue; }
    const dec = await decimals(mint);
    for (const size of SIZES) {
      const side = inputs.reserveUsd / 2;
      const ours = (size / (side + size)) * 100; // impact only, fee excluded, as Jupiter reports it
      const tokens = size / inputs.priceUsd;
      const raw = BigInt(Math.floor(tokens * 10 ** dec));
      const jup = await jupiterImpact(mint, raw);
      const gap = Math.abs(ours - jup.impactPct);
      rows.push({ symbol: inputs.symbol, dex: inputs.dexId, reserveUsd: Math.round(inputs.reserveUsd), sizeUsd: size,
        oursPct: +ours.toFixed(2), jupiterPct: +jup.impactPct.toFixed(2), jupiterRoute: jup.label, gapPp: +gap.toFixed(2), withinBar: gap <= BAR_PP });
      await new Promise((r) => setTimeout(r, 1200)); // be polite to the free Jupiter endpoint
    }
  } catch (e) { console.log(`${mint}: ${(e as Error).message}`); }
}

console.table(rows);
const maxGap = rows.length ? Math.max(...rows.map((r) => r.gapPp)) : NaN;
console.log(`max gap ${maxGap}pp across ${rows.length} checks (bar ${BAR_PP}pp)`);
await writeFile('docs/jupiter-check.json', JSON.stringify({ ranAt: new Date().toISOString(), barPp: BAR_PP, maxGapPp: maxGap, rows }, null, 2) + '\n');
console.log('wrote docs/jupiter-check.json');
