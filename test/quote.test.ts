import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildQuote, cpExitCost, respond, DEFAULT_MANDATE, type QuoteInputs } from '../src/quote.js';

const base: QuoteInputs = {
  symbol: 'TEST', mint: 'Mint111', pool: 'Pool111', dexId: 'pumpswap', priceUsd: 0.005, reserveUsd: 60_000,
  poolCreatedAt: '2026-11-15T00:00:00Z', hourlyCloses: Array.from({ length: 48 }, (_, i) => 0.005 * (1 + 0.01 * Math.sin(i))),
  top10Share: 0.35, recentLiquidityRemovals: 0, authoritiesRevoked: true, now: '2026-12-10T00:00:00Z',
};

test('constant-product exit cost grows with size', () => {
  const small = cpExitCost(60_000, 500, 0.0025), big = cpExitCost(60_000, 6_000, 0.0025);
  assert.ok(small < big);
  assert.ok(big > 0.15 && big < 0.2); // $6k into a $30k side ~ 17%
});

test('refuses concentrated-liquidity pools', () => {
  const q = buildQuote({ ...base, dexId: 'raydium-clmm' }, 5000);
  assert.equal(q.kind, 'refuse');
});

test('refuses top-heavy tokens and young pools', () => {
  assert.equal(buildQuote({ ...base, top10Share: 0.91 }, 5000).kind, 'refuse');
  assert.equal(buildQuote({ ...base, poolCreatedAt: '2026-12-09T20:00:00Z' }, 5000).kind, 'refuse');
});

test('desk beats the DEX and opens below its walk-away', () => {
  const q = buildQuote(base, 6000);
  assert.equal(q.kind, 'quote');
  if (q.kind !== 'quote') return;
  assert.ok(q.openingPrice > q.lines.dex.priceUsd, 'opening beats the DEX');
  assert.ok(q.floorPrice > q.openingPrice, 'walk-away is above the opening');
  assert.ok(q.floorPrice < base.priceUsd, 'desk keeps an edge');
});

test('moving inventory widens the quote and the mandate caps it', () => {
  const a = buildQuote(base, 6000, DEFAULT_MANDATE, 0), b = buildQuote(base, 6000, DEFAULT_MANDATE, 8000);
  assert.ok(a.kind === 'quote' && b.kind === 'quote' && b.floorPrice < a.floorPrice);
  assert.equal(buildQuote(base, 6000, DEFAULT_MANDATE, 12_000).kind, 'refuse');
});

test('concession curve never passes the walk-away and stops after 3 counters', () => {
  let last = 0.0040, round = 0; const floor = 0.0042;
  for (let i = 0; i < 5; i++) {
    const d = respond(0.0050, last, floor, round, 3);
    assert.ok(d.price <= floor);
    if (d.action === 'final') { assert.equal(d.price, floor); break; }
    last = d.price; round = d.round;
  }
  assert.equal(respond(0.0041, 0.0040, floor, 1, 3).action, 'accept');
});
