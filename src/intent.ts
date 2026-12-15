// Reads what the user typed in the haggle box. Rules only, no LLM: it finds a price, a percentage,
// or one of a few intents ("why?", "deal", "I walk", "meet me in the middle"). Pure, so it is unit-tested.

export type Intent =
  | { kind: 'ask'; price: number; how: 'price' | 'percent' | 'middle' }
  | { kind: 'why' }
  | { kind: 'accept' }
  | { kind: 'walk' }
  | { kind: 'help' };

export interface IntentContext { lastOffer: number; marketPrice: number; lastAsk?: number }

const NUM = /\$?\s*((?:\d+\.?\d*|\.\d+)(?:e-?\d+)?)/gi;

export function parseIntent(text: string, ctx: IntentContext): Intent {
  const t = text.trim().toLowerCase();
  if (!t) return { kind: 'help' };

  // "5% more", "+3%", "up 2 %": a percentage on top of my current offer.
  const pct = t.match(/([+]?\d+(?:\.\d+)?)\s*%/);
  if (pct) {
    const p = Number(pct[1]);
    if (p > 0 && p < 100) return { kind: 'ask', price: ctx.lastOffer * (1 + p / 100), how: 'percent' };
  }

  // A price: if several numbers appear ("I have 5000 tokens, can you do 0.0003?"), take the one nearest my offer.
  const nums = [...t.matchAll(NUM)].map((m) => Number(m[1])).filter((n) => Number.isFinite(n) && n > 0);
  if (nums.length) {
    const near = (n: number) => Math.abs(Math.log(n / ctx.lastOffer));
    const price = nums.reduce((best, n) => (near(n) < near(best) ? n : best));
    return { kind: 'ask', price, how: 'price' };
  }

  if (/\b(walk|no deal|forget it|bye|pass|no thanks)\b/.test(t)) return { kind: 'walk' };
  if (/\b(middle|halfway|half way|split the difference|meet me)\b/.test(t)) {
    const other = ctx.lastAsk ?? ctx.marketPrice;
    return { kind: 'ask', price: (ctx.lastOffer + other) / 2, how: 'middle' };
  }
  if (/\b(why|how come|explain|so low|lowball|breakdown|justify)\b/.test(t)) return { kind: 'why' };
  if (/^(ok|okay|deal|yes|yep|sure|fine|done|accept|agreed|i'?ll take it|take it)\b/.test(t)) return { kind: 'accept' };
  return { kind: 'help' };
}
