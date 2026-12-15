import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, Transaction } from '@solana/web3.js';
import { buildSwapTx, checkSwapTx, type SwapParams } from '../src/solana.js';

const deskKp = Keypair.generate(), userKp = Keypair.generate();
const params: SwapParams = {
  desk: deskKp.publicKey, user: userKp.publicKey,
  standIn: Keypair.generate().publicKey, usdcMint: Keypair.generate().publicKey,
  tokensRaw: 16_000_000n * 1_000_000n, usdcRaw: 4_650n * 1_000_000n, sessionId: 'S1',
  blockhash: '11111111111111111111111111111111',
};

/** Desk signs, the bytes travel to the wallet and back, the wallet signs. */
function roundTrip(p = params) {
  const built = buildSwapTx(p); built.partialSign(deskKp);
  const wire = built.serialize({ requireAllSignatures: false, verifySignatures: false });
  const inWallet = Transaction.from(wire); inWallet.partialSign(userKp);
  return { built, signed: Transaction.from(inWallet.serialize()) };
}

test('co-signed atomic swap passes every offline check', () => {
  const { built, signed } = roundTrip();
  const checks = checkSwapTx(signed, built, params);
  assert.ok(checks.every((c) => c.ok), JSON.stringify(checks.filter((c) => !c.ok)));
  assert.equal(signed.instructions.length, 5); // 2 idempotent ATA creates, 2 transfers, 1 memo
});

test('a transaction missing the user signature is rejected', () => {
  const built = buildSwapTx(params); built.partialSign(deskKp);
  const unsigned = Transaction.from(built.serialize({ requireAllSignatures: false, verifySignatures: false }));
  assert.ok(checkSwapTx(unsigned, built, params).some((c) => !c.ok));
});

test('a wallet that swaps in different amounts is rejected', () => {
  const { built } = roundTrip();
  const { signed: other } = roundTrip({ ...params, usdcRaw: params.usdcRaw * 2n });
  const checks = checkSwapTx(other, built, params);
  assert.equal(checks.find((c) => c.name.startsWith('Same transaction'))!.ok, false);
});
