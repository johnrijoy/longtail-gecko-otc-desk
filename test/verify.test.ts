// The Verify button's maths, run in Node with the same modules the browser gets from /lib/desk.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildQuote, respond, DEFAULT_MANDATE, type QuoteInputs } from '../src/quote.js';
import { floorText } from '../src/canonical.js';
import { makeSeal, verifySeal } from '../src/seal.js';

const inputs: QuoteInputs = {
  symbol: 'Chadmas', mint: 'ACb7gZZvc73phDQfaLxUffHcdBymyiJsGCqioFQrpump', pool: '4xhLMdWLPbwpjRhrCxz2XhjGzWMTFtqNzQNLPKYVRahX',
  dexId: 'pumpswap', priceUsd: 0.0003, reserveUsd: 35_400, poolCreatedAt: '2026-11-30T00:00:00Z',
  hourlyCloses: Array.from({ length: 48 }, (_, i) => 0.0003 * (1 + 0.02 * Math.sin(i / 3))),
  top10Share: 0.249, recentLiquidityRemovals: 0, authoritiesRevoked: true, now: '2026-12-11T02:00:00.000Z',
};

test('revealed data recomputes the sealed floor exactly', () => {
  const sealed = { inputs, sizeUsd: 5000, mandate: DEFAULT_MANDATE, inventoryUsd: 0, inventoryTotalUsd: 0 };
  const q = buildQuote(inputs, 5000, DEFAULT_MANDATE, 0, 0);
  assert.equal(q.kind, 'quote'); if (q.kind !== 'quote') return;
  const seal = makeSeal({ floor: q.floorPrice, inputs: sealed, mint: inputs.mint, sessionId: 'S' });
  // What the browser does after the reveal: JSON round trip, recompute, compare.
  const revealed = JSON.parse(JSON.stringify({ sealed, ...seal }));
  const again = buildQuote(revealed.sealed.inputs, revealed.sealed.sizeUsd, revealed.sealed.mandate, revealed.sealed.inventoryUsd, revealed.sealed.inventoryTotalUsd);
  assert.ok(again.kind === 'quote' && floorText(again.floorPrice) === seal.floorText);
  assert.ok(verifySeal({ ...revealed, inputs: revealed.sealed, mint: inputs.mint, sessionId: 'S' }));
});

test('a full haggle never offers above the floor and "final" is the floor', () => {
  const q = buildQuote(inputs, 5000);
  assert.equal(q.kind, 'quote'); if (q.kind !== 'quote') return;
  let last = q.openingPrice, round = 0;
  const greedy = q.floorPrice * 1.2;
  for (let i = 0; i < 6; i++) {
    const d = respond(greedy, last, q.floorPrice, round, DEFAULT_MANDATE.maxCounters);
    assert.ok(d.price <= q.floorPrice);
    if (d.action === 'final') { assert.equal(d.price, q.floorPrice); assert.equal(round, DEFAULT_MANDATE.maxCounters); return; }
    last = d.price; round = d.round;
  }
  assert.fail('never reached a final offer');
});

test('asking below the standing offer gets the standing offer', () => {
  const d = respond(0.0001, 0.00025, 0.00027, 1, 3);
  assert.deepEqual(d, { action: 'accept', price: 0.00025, round: 1 });
});

test('refuses live mint authority, Meteora DLMM and total-inventory breaches', () => {
  assert.equal(buildQuote({ ...inputs, authoritiesRevoked: false }, 5000).kind, 'refuse');
  assert.equal(buildQuote({ ...inputs, dexId: 'meteora' }, 5000).kind, 'refuse');
  assert.equal(buildQuote(inputs, 5000, DEFAULT_MANDATE, 0, 48_000).kind, 'refuse');
});

test('a deep pool is refused because the DEX is already cheaper', () => {
  const q = buildQuote({ ...inputs, reserveUsd: 5_000_000 }, 1000);
  assert.equal(q.kind, 'refuse');
});

test('uses the pool fee CoinGecko reports and charges for unlocked liquidity', () => {
  const a = buildQuote(inputs, 5000), hiFee = buildQuote({ ...inputs, poolFee: 0.0125 }, 5000);
  const unlocked = buildQuote({ ...inputs, lockedLiquidityShare: 0.002 }, 5000);
  assert.ok(a.kind === 'quote' && hiFee.kind === 'quote' && unlocked.kind === 'quote');
  if (a.kind !== 'quote' || hiFee.kind !== 'quote' || unlocked.kind !== 'quote') return;
  assert.ok(hiFee.components.exitCost > a.components.exitCost);
  assert.ok(unlocked.components.premium > a.components.premium && unlocked.floorPrice < a.floorPrice);
});
