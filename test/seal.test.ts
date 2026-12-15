import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeSeal, verifySeal, canonicalJson } from '../src/seal.js';

test('canonical JSON is key-order independent', () => {
  assert.equal(canonicalJson({ b: 1, a: [2, { d: 3, c: 4 }] }), canonicalJson({ a: [2, { c: 4, d: 3 }], b: 1 }));
});

test('seal verifies and detects tampering', () => {
  const inputs = { price: 0.005, reserve: 60000 };
  const s = makeSeal({ floor: 0.0041, inputs, mint: 'M', sessionId: 'S' });
  assert.ok(verifySeal({ ...s, mint: 'M', sessionId: 'S', inputs }));
  assert.ok(!verifySeal({ ...s, floorText: (0.0043).toPrecision(10), mint: 'M', sessionId: 'S', inputs }));
  assert.ok(!verifySeal({ ...s, mint: 'M', sessionId: 'S', inputs: { ...inputs, price: 0.006 } }));
});

test('salt makes identical floors produce different seals', () => {
  const a = makeSeal({ floor: 0.0041, inputs: {}, mint: 'M', sessionId: 'S' });
  const b = makeSeal({ floor: 0.0041, inputs: {}, mint: 'M', sessionId: 'S' });
  assert.notEqual(a.seal, b.seal);
});
