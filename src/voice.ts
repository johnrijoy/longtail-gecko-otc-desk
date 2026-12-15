// Wording only. Templates, no LLM: the rules in quote.ts decide every number, and these replies only react to
// what the user typed. validateNumbers() is kept for any future rephrasing layer: it must change no number.
import type { Decision, Quote, Refusal } from './quote.js';

export const fmtPrice = (p: number) => (p >= 1 ? p.toFixed(4) : p.toPrecision(3));
const pct = (x: number) => `${x >= 0 ? '+' : ''}${x.toFixed(1)}%`;
const usd = (n: number) => '$' + Math.round(n).toLocaleString('en-US');

export function sayQuote(q: Quote, symbol: string): string {
  return `Walk to the DEX and you'll pay ${(q.components.exitCost * 100).toFixed(1)}% at this size. I'll take your ${symbol} at ${fmtPrice(q.openingPrice)}, `
    + `and I've just sealed the lowest price I'd walk away at. Make me an offer: a price, "5% more", "why so low?", or "deal".`;
}
export function sayRefusal(r: Refusal): string {
  return `Won't quote. ${r.reason}`;
}

export interface TurnContext {
  ask: number; how: 'price' | 'percent' | 'middle'; lastOffer: number; marketPrice: number; dexPrice: number; maxCounters: number;
}

/** React to the ask, then state the decision. Mentions the market and my last offer, never the sealed floor. */
export function sayDecision(d: Decision, maxCounters = 3, c?: TurnContext): string {
  const heard = !c ? '' : c.how === 'middle' ? `Middle ground is ${fmtPrice(c.ask)}. `
    : c.how === 'percent' ? `${pct((c.ask / c.lastOffer - 1) * 100)} on my offer is ${fmtPrice(c.ask)}. ` : '';
  switch (d.action) {
    case 'accept':
      if (!c) return `Deal at ${fmtPrice(d.price)}. Sign within 60 seconds and it's yours.`;
      return d.price === c.ask ? `${heard}${fmtPrice(d.price)} works inside my mandate. Deal. Sign within 60 seconds and it's yours.`
        : `${heard}That's below what I already offered, so you get my ${fmtPrice(d.price)}. Deal. Sign within 60 seconds.`;
    case 'counter': {
      if (!c) return `Can't do that. ${fmtPrice(d.price)} is my counter (${d.round} of ${maxCounters}).`;
      const moved = (d.price / c.lastOffer - 1) * 100;
      const why = c.ask > c.marketPrice
        ? `${fmtPrice(c.ask)} is above the pool's own price (${fmtPrice(c.marketPrice)}). Nobody pays over market for size, so I barely move:`
        : (c.ask / c.lastOffer - 1) * 100 > 15
          ? (c.how === 'price' ? `${fmtPrice(c.ask)} is ${pct((c.ask / c.lastOffer - 1) * 100)} on my offer. ` : '') + `That's a big jump; I'll meet you a little:`
          : c.how === 'price' ? `${fmtPrice(c.ask)}, ${pct((c.ask / c.lastOffer - 1) * 100)} on my offer. Reasonable, so I'll move:` : `Reasonable, so I'll move:`;
      return `${heard}${why} ${fmtPrice(d.price)} (${pct(moved)}). Counter ${d.round} of ${maxCounters}.`;
    }
    case 'final':
      return `${heard}${fmtPrice(d.price)}, final: that's the price I sealed before we started. Take it or walk, and either way you can verify it afterwards.`;
  }
}

/** "Why so low?": the breakdown of my price, from the quote's own components. Changes nothing. */
export function sayWhy(q: Quote, lastOffer: number, symbol: string): string {
  const c = q.components;
  const parts = [
    `selling on the DEX would cost you ${(c.exitCost * 100).toFixed(1)}% (pool fee ${(c.fee * 100).toFixed(2)}% included)`,
    `I hold your ${symbol} for about a day, and its 24h volatility is ${(c.vol24h * 100).toFixed(0)}%, so I charge ${(c.riskCharge * 100).toFixed(1)}% for that risk`,
  ];
  if (c.premium > 0) parts.push(`${(c.premium * 100).toFixed(0)}% for concentrated holders or unlocked liquidity`);
  if (c.inventoryCharge > 0) parts.push(`${(c.inventoryCharge * 100).toFixed(1)}% because I already hold some of this token`);
  parts.push(`and I keep a ${(c.minEdge * 100).toFixed(0)}% minimum edge`);
  const sp = q.lines.split24h;
  const text = `Fair question: ${parts.join('; ')}. My ${fmtPrice(lastOffer)} beats the DEX's ${fmtPrice(q.lines.dex.priceUsd)} by ${usd((lastOffer - q.lines.dex.priceUsd) * q.tokens)}, now and certain. `
    + `Splitting it yourself over a day might fetch about ${usd(sp.totalUsd)}, but you'd carry the risk: about a 1-in-6 chance of ending under ${usd(sp.lowUsd)}. That risk is what I'm pricing. Your move.`;
  return text;
}

export function sayHelp(lastOffer: number): string {
  return `I didn't catch a price. Try "can you do ${fmtPrice(lastOffer * 1.05)}?", "3% more", "meet me in the middle", "why so low?", "deal" or "I walk".`;
}
export function sayRequote(move: number, q: Quote, symbol: string): string {
  return `Hold on: the pool moved ${(move * 100).toFixed(1)}% since my quote. Fresh price for your ${symbol}: ${fmtPrice(q.openingPrice)}, newly sealed.`;
}
export function sayWalk(): string {
  return 'Fair enough. My floor is unsealed now: press Verify and check I never bluffed.';
}

/** Every number in a rephrased text must appear in the template text, else fall back to the template. */
export function validateNumbers(llmText: string, templateText: string): boolean {
  const nums = (s: string) => new Set(s.match(/\d+(\.\d+)?/g) ?? []);
  const allowed = nums(templateText);
  return [...nums(llmText)].every((n) => allowed.has(n));
}
