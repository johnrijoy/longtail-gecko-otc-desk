// Server-side configuration. Never import this module from client code:
// the CoinGecko key must stay on the server.
import 'dotenv/config';

function env(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === '') throw new Error(`Missing ${name} in .env (see .env.example)`);
  return v;
}

export const config = {
  port: Number(process.env.PORT ?? 8787),
  coingeckoBase: env('COINGECKO_API_BASE', 'https://pro-api.coingecko.com/api/v3'),
  // Read lazily so the app can start in cached-replay mode without a key.
  // A placeholder copied from .env.example ("your_…_here") counts as no key, so the app falls back to replay mode.
  coingeckoKey: (): string | undefined => {
    const k = (process.env.COINGECKO_API_KEY ?? '').trim();
    return !k || /^your[_-]|_here$|placeholder|changeme/i.test(k) ? undefined : k;
  },
  solanaRpcUrl: env('SOLANA_RPC_URL', 'https://api.devnet.solana.com'),
  solanaCluster: env('SOLANA_CLUSTER', 'devnet'),
  deskKeypairPath: process.env.DESK_KEYPAIR_PATH ?? '.desk-keypair.json',
  replayOnly: process.env.REPLAY_ONLY === '1',
  // SEAL_MEMO=0 (hosted demo): never write the seal to a devnet Memo, so visits never spend devnet SOL.
  sealMemo: process.env.SEAL_MEMO !== '0',
};

if (config.solanaCluster !== 'devnet') {
  throw new Error('Gecko OTC Desk runs on devnet only. Set SOLANA_CLUSTER=devnet.');
}
