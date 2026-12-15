// Refreshes cache/ (committed) with every CoinGecko response the demo needs, so the app runs without a key.
// Usage: npm run cache:demo            (needs COINGECKO_API_KEY in .env)
//        npm run cache:demo -- --prune (also deletes cache files this run did not touch)
import { readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { config } from '../src/config.js';
import { gatherInputs } from '../src/agent.js';
import { DEMO_TOKENS, universe } from '../src/universe.js';

if (!config.coingeckoKey() || config.replayOnly) {
  console.error('Set COINGECKO_API_KEY in .env (and REPLAY_ONLY=0) to refresh the cache.');
  process.exit(1);
}
const used = new Set<string>();
const note = (calls: { endpoint: string }[]) => calls.forEach((c) => used.add(c.endpoint));

const u = await universe(); note(u.calls);
console.log(`universe: ${u.tokens.length} tokens`);
for (const d of DEMO_TOKENS) {
  try {
    const { inputs, meta } = await gatherInputs(d.mint); note(meta.calls);
    console.log(`${inputs.symbol.padEnd(10)} ${meta.dexId.padEnd(16)} reserve $${Math.round(inputs.reserveUsd)}  ${meta.calls.length} calls`);
  } catch (e) { console.log(`${d.mint}: ${(e as Error).message}`); }
}

if (process.argv.includes('--prune')) {
  const keep = new Set([...used].map((e) => createHash('sha256').update(e).digest('hex').slice(0, 24) + '.json'));
  const dir = path.resolve('cache');
  let removed = 0;
  for (const f of await readdir(dir)) if (f.endsWith('.json') && !keep.has(f)) { await unlink(path.join(dir, f)); removed++; }
  console.log(`pruned ${removed} unused cache files`);
}
console.log(`cache/ holds ${used.size} responses for the demo (response data only, no key).`);
