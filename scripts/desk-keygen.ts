// Creates the desk's devnet keypair in a git-ignored file. Prints only the PUBLIC key.
import { existsSync, writeFileSync } from 'node:fs';
import { Keypair } from '@solana/web3.js';

const path = process.env.DESK_KEYPAIR_PATH ?? '.desk-keypair.json';
if (existsSync(path)) {
  console.log(`${path} already exists; not overwriting.`);
} else {
  const kp = Keypair.generate();
  writeFileSync(path, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
  console.log(`Desk public key: ${kp.publicKey.toBase58()}`);
  console.log('Fund it on devnet: https://faucet.solana.com (choose devnet)');
}
