import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildQuote, concessionSteps, respond, DEFAULT_MANDATE, type QuoteInputs } from '../src/quote.js';
import { parseIntent } from '../src/intent.js';
import { config } from '../src/config.js';

const salt = 'a3f1c2d4e5b6978812345678deadbeef00ff11ee22dd33cc44bb55aa66997788';
const steps = concessionSteps(salt);
const open = 0.000285, floor = 0.000301, market = 0.000335;

test('concession steps come from the salt, stay in range, and differ between salts', () => {
  assert.equal(steps.length, DEFAULT_MANDATE.maxCounters);
  for (const s of steps) assert.ok(s >= 0.3 && s < 0.7);
  assert.deepEqual(concessionSteps(salt), steps); // deterministic: Verify can replay it
  assert.notDeepEqual(concessionSteps('0'.repeat(64)), steps);
});

test('the first counter no longer gives the floor away (2·counter − opening ≠ floor)', () => {
  const d = respond(0.00031, open, floor, 0, 3, { steps, marketPrice: market });
  assert.equal(d.action, 'counter');
  assert.ok(Math.abs((2 * d.price - open) - floor) > floor * 1e-3);
});

test('a reasonable ask moves the desk further than a greedy one, and an ask above market barely moves it', () => {
  const reasonable = respond(0.000303, open, floor, 0, 3, { steps, marketPrice: market });
  const greedy = respond(0.000330, open, floor, 0, 3, { steps, marketPrice: market });
  const aboveMarket = respond(0.0004, open, floor, 0, 3, { steps, marketPrice: market });
  assert.ok(reasonable.price > greedy.price && greedy.price > aboveMarket.price && aboveMarket.price > open);
  for (const d of [reasonable, greedy, aboveMarket]) assert.ok(d.price <= floor);
});

test('a greedy seller still ends at the sealed floor, never above it', () => {
  let last = open, round = 0;
  for (let i = 0; i < 6; i++) {
    const d = respond(0.0004, last, floor, round, 3, { steps, marketPrice: market });
    assert.ok(d.price <= floor);
    if (d.action === 'final') { assert.equal(d.price, floor); return; }
    last = d.price; round = d.round;
  }
  assert.fail('never reached final');
});

test('typed asks: prices, percentages, middle ground and intents', () => {
  const ctx = { lastOffer: 0.000293, marketPrice: market, lastAsk: 0.00032 };
  assert.deepEqual(parseIntent('can you do 0.0003?', ctx), { kind: 'ask', price: 0.0003, how: 'price' });
  assert.deepEqual(parseIntent('$0.00031', ctx), { kind: 'ask', price: 0.00031, how: 'price' });
  assert.deepEqual(parseIntent('I have 5000 tokens, how about 3.1e-4', ctx), { kind: 'ask', price: 3.1e-4, how: 'price' });
  const p = parseIntent('5% more please', ctx);
  assert.equal(p.kind, 'ask'); if (p.kind === 'ask') assert.ok(Math.abs(p.price - 0.000293 * 1.05) < 1e-12);
  const m = parseIntent('meet me in the middle', ctx);
  assert.equal(m.kind, 'ask'); if (m.kind === 'ask') assert.ok(Math.abs(m.price - (0.000293 + 0.00032) / 2) < 1e-12);
  assert.equal(parseIntent('why so low?', ctx).kind, 'why');
  assert.equal(parseIntent('deal', ctx).kind, 'accept');
  assert.equal(parseIntent('no thanks, I walk', ctx).kind, 'walk');
  assert.equal(parseIntent('hello there', ctx).kind, 'help');
});

const inputs: QuoteInputs = {
  symbol: 'TEST', mint: 'M', pool: 'P', dexId: 'pumpswap', priceUsd: 0.000335, reserveUsd: 37_600,
  poolCreatedAt: '2026-11-01T00:00:00Z', hourlyCloses: Array.from({ length: 48 }, (_, k) => 0.000335 * (1 + 0.01 * Math.sin(k))),
  top10Share: 0.3, recentLiquidityRemovals: 0, authoritiesRevoked: true, now: '2026-12-12T00:00:00Z',
};

test('"split it yourself" pays impact and fees too, so it is below the spot value', () => {
  const q = buildQuote(inputs, 5000);
  assert.equal(q.kind, 'quote'); if (q.kind !== 'quote') return;
  const s = q.lines.split24h;
  assert.ok(s.totalUsd < 5000 && s.totalUsd > q.lines.dex.totalUsd);
  assert.ok(s.lowUsd < s.totalUsd && s.highUsd > s.totalUsd);
});

test('a placeholder key copied from .env.example counts as no key (replay mode)', () => {
  const saved = process.env.COINGECKO_API_KEY;
  try {
    process.env.COINGECKO_API_KEY = 'your_coingecko_analyst_key_here';
    assert.equal(config.coingeckoKey(), undefined);
    process.env.COINGECKO_API_KEY = '';
    assert.equal(config.coingeckoKey(), undefined);
    process.env.COINGECKO_API_KEY = 'CG-test-value-not-a-real-key';
    assert.equal(config.coingeckoKey(), 'CG-test-value-not-a-real-key');
  } finally {
    if (saved === undefined) delete process.env.COINGECKO_API_KEY; else process.env.COINGECKO_API_KEY = saved;
  }
});
