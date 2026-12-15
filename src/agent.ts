// The desk agent: gathers CoinGecko inputs, applies the rules, keeps the mandate and inventory,
// seals its walk-away price, re-checks the market every turn, and records a decision trace.
// Every number comes from quote.ts (rules). Wording comes from voice.ts (templates; no LLM). What the user types
// is read by intent.ts (rules).
import { randomUUID } from 'node:crypto';
import { PublicKey, Transaction } from '@solana/web3.js';
import { cg, endpoints, replayMode, type ApiCall } from './coingecko.js';
import { buildQuote, concessionSteps, respond, DEFAULT_MANDATE, type QuoteInputs, type Quote, type Decision } from './quote.js';
import { parseIntent } from './intent.js';
import { config } from './config.js';
import { makeSeal, type Seal } from './seal.js';
import { sayDecision, sayHelp, sayQuote, sayRefusal, sayRequote, sayWalk, sayWhy } from './voice.js';
import {
  DECIMALS, buildSwapTx, checkSwapTx, depositStandIn, desk, deskStatus, ensureDevnetMints, explorer, knownMints,
  latestBlockhash, sendMemo, sendSigned, type Check, type SwapParams,
} from './solana.js';

export interface TraceRow { at: string; step: string; calls: ApiCall[]; rule: string; result: unknown; wordedBy: 'template' | 'llm' }

/** Everything the floor depends on. Hashed into the seal, revealed after the deal, recomputed by Verify. */
export interface SealedData { inputs: QuoteInputs; sizeUsd: number; mandate: typeof DEFAULT_MANDATE; inventoryUsd: number; inventoryTotalUsd: number }

interface Meta { poolUrl: string; dexId: string; name: string; calls: ApiCall[] }
type State = 'haggling' | 'agreed' | 'settled' | 'walked';

interface Session {
  id: string; mint: string; symbol: string; sizeUsd: number; meta: Meta;
  sealed: SealedData; quote: Quote; seal: Seal; sealedAt: string; memo: MemoResult;
  lastOffer: number; round: number; lastAsk?: number; offers: Offer[];
  trace: TraceRow[]; state: State; agreedPrice?: number; dealExpiresAt?: number;
  settlement?: { params: SwapParams; tx: Transaction; mode: 'devnet' | 'offline' };
}
/** One move in the haggle. `ask` is what the user asked for (Verify replays each counter from it). */
export interface Offer { round: number; price: number; action: string; ask?: number }
type MemoResult = { status: 'sent'; sig: string; url: string } | { status: 'not sent'; reason: string };

const sessions = new Map<string, Session>();
const inventoryUsd = new Map<string, number>(); // moving inventory per mint (the desk's book)
export const mandate = DEFAULT_MANDATE;
const MAX_SESSIONS = 500;

const totalInventory = () => [...inventoryUsd.values()].reduce((a, b) => a + b, 0);
export function inventorySnapshot() {
  return { mandate, inventory: Object.fromEntries(inventoryUsd), inventoryTotalUsd: totalInventory() };
}
const now = () => new Date().toISOString();
const usedCache = (calls: ApiCall[]) => calls.find((c) => c.fromCache === 'disk')?.fetchedAt ?? null;

/** Collect every input from CoinGecko, recording each call for "Show the API". */
export async function gatherInputs(mint: string): Promise<{ inputs: QuoteInputs; meta: Meta }> {
  const calls: ApiCall[] = [];
  const pools = await cg<any>(endpoints.tokenPools(mint)); calls.push(pools.call);
  const top = pools.data?.data?.[0];
  if (!top) throw new Error('No pool found for this token on CoinGecko');
  const poolAddr: string = top.attributes.address;
  const dexId: string = top.relationships?.dex?.data?.id ?? 'unknown';
  const pool = await cg<any>(endpoints.pool(poolAddr)); calls.push(pool.call);
  const a = pool.data.data.attributes;

  let hourlyCloses: number[] = [];
  try {
    const o = await cg<any>(endpoints.ohlcvHour(poolAddr)); calls.push(o.call);
    hourlyCloses = (o.data.data.attributes.ohlcv_list as number[][]).map((r) => r[4]).reverse(); // oldest -> newest
  } catch { /* unknown volatility -> horizonVol assumes high */ }

  let top10Share: number | null = null;
  let authoritiesRevoked: boolean | null = null;
  try {
    const info = await cg<any>(endpoints.tokenInfo(mint)); calls.push(info.call);
    const at = info.data?.data?.attributes ?? {};
    const t10 = Number(at.holders?.distribution_percentage?.top_10);
    if (Number.isFinite(t10)) top10Share = t10 / 100;
    if (at.mint_authority != null || at.freeze_authority != null) authoritiesRevoked = at.mint_authority === 'no' && at.freeze_authority === 'no';
  } catch { /* leave unknown */ }

  let recentLiquidityRemovals: number | null = null;
  if (dexId === 'pumpswap' || dexId === 'meteora-damm-v2') {
    try {
      const ev = await cg<any>(endpoints.liquidityEvents(poolAddr)); calls.push(ev.call);
      const cutoff = Date.now() - mandate.liquidityRemovalLookbackHours * 3.6e6;
      recentLiquidityRemovals = (ev.data?.data ?? []).filter((e: any) =>
        String(e.attributes?.kind ?? '').includes('remove') && Date.parse(e.attributes?.block_timestamp) >= cutoff).length;
    } catch { /* not covered: neutral, not "safe" */ }
  }

  const name = String(a.name ?? '');
  const inputs: QuoteInputs = {
    symbol: name.split(' / ')[0] || 'TOKEN',
    mint, pool: poolAddr, dexId,
    priceUsd: Number(a.base_token_price_usd),
    reserveUsd: Number(a.reserve_in_usd),
    poolCreatedAt: a.pool_created_at,
    hourlyCloses, top10Share, recentLiquidityRemovals, authoritiesRevoked,
    poolFee: a.pool_fee_percentage != null ? Number(a.pool_fee_percentage) / 100 : null,
    lockedLiquidityShare: a.locked_liquidity_percentage != null ? Number(a.locked_liquidity_percentage) / 100 : null,
    now: now(),
  };
  return { inputs, meta: { poolUrl: `https://www.geckoterminal.com/solana/pools/${poolAddr}`, dexId, name, calls } };
}

/** Seal the floor and (if the desk is funded) write the seal to a devnet Memo. Never blocks the haggle for long. */
async function sealFloor(id: string, mint: string, floor: number, sealed: SealedData) {
  const seal = makeSeal({ floor, inputs: sealed, mint, sessionId: id });
  let memo: MemoResult;
  const st = await deskStatus();
  if (!config.sealMemo) memo = { status: 'not sent', reason: 'seal Memo turned off on this server (hosted demo: visits never spend devnet SOL)' };
  else if (!st.funded) memo = { status: 'not sent', reason: `desk wallet ${st.pubkey.slice(0, 6)}… ${st.note}` };
  else {
    try { const sig = await sendMemo(`GOD1:${seal.seal}`); memo = { status: 'sent', sig, url: explorer(sig) }; }
    catch (e) { memo = { status: 'not sent', reason: (e as Error).message }; }
  }
  return { seal, memo, sealedAt: now() };
}

function lineSources(meta: Meta) {
  const ep = (part: string) => meta.calls.find((c) => c.endpoint.includes(part))?.endpoint ?? '';
  const poolEp = meta.calls.find((c) => /\/pools\/[^/]+$/.test(c.endpoint))?.endpoint ?? '';
  return {
    dex: `${poolEp} → reserve_in_usd, base_token_price_usd; x·y=k impact at your size (checked against Jupiter: 9 of 10 within 3pp, docs/jupiter-check.json)`,
    split24h: `${ep('/ohlcv/')} → 48 hourly closes; 24h volatility band`,
    desk: `rules in src/quote.ts, using pool (fee, locked liquidity) + ${ep('/info')} (top-10 share, authorities)${ep('/liquidity_events') ? ' + ' + ep('/liquidity_events') : ''}`,
  };
}

function publicView(s: Session) {
  const { floorPrice: _hidden, ...q } = s.quote;
  return {
    sessionId: s.id, symbol: s.symbol, mint: s.mint, sizeUsd: s.sizeUsd, state: s.state,
    quote: q, sources: lineSources(s.meta), poolUrl: s.meta.poolUrl, dexId: s.meta.dexId,
    seal: s.seal.seal, sealedAt: s.sealedAt, memo: s.memo,
    dataAsOf: s.sealed.inputs.now, cachedFrom: usedCache(s.meta.calls),
    lastOffer: s.lastOffer, round: s.round, maxCounters: mandate.maxCounters,
  };
}

async function newQuote(mint: string, sizeUsd: number, id: string = randomUUID()) {
  const { inputs, meta } = await gatherInputs(mint);
  const inv = inventoryUsd.get(mint) ?? 0, invTotal = totalInventory();
  const q = buildQuote(inputs, sizeUsd, mandate, inv, invTotal);
  return { id, inputs, meta, q, inv, invTotal };
}

export async function startSession(mint: string, sizeUsd: number) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) throw new Error('That is not a Solana mint address');
  if (!(sizeUsd >= 100 && sizeUsd <= 100_000)) throw new Error('Size must be between $100 and $100,000');
  const { id, inputs, meta, q, inv, invTotal } = await newQuote(mint, sizeUsd);
  const row = (step: string, rule: string, result: unknown): TraceRow => ({ at: now(), step, calls: meta.calls, rule, result, wordedBy: 'template' });

  if (q.kind === 'refuse') {
    return { refused: true, message: sayRefusal(q), refusal: q, symbol: inputs.symbol, poolUrl: meta.poolUrl, dexId: meta.dexId,
      cachedFrom: usedCache(meta.calls), trace: [row('quote', 'refusal rules (src/quote.ts refusalFor)', q)] };
  }
  const sealed: SealedData = { inputs, sizeUsd, mandate, inventoryUsd: inv, inventoryTotalUsd: invTotal };
  const { seal, memo, sealedAt } = await sealFloor(id, mint, q.floorPrice, sealed);
  const s: Session = {
    id, mint, symbol: inputs.symbol, sizeUsd, meta, sealed, quote: q, seal, sealedAt, memo,
    lastOffer: q.openingPrice, round: 0, offers: [{ round: 0, price: q.openingPrice, action: 'open' }],
    trace: [], state: 'haggling',
  };
  s.trace.push(row('quote', 'three-line quote + sealed walk-away (floor hidden until the deal ends)', { lines: q.lines, components: q.components, seal: seal.seal, memo }));
  if (sessions.size >= MAX_SESSIONS) sessions.delete(sessions.keys().next().value!);
  sessions.set(id, s);
  return { refused: false, message: sayQuote(q, inputs.symbol), ...publicView(s), trace: s.trace };
}

function get(sessionId: string) {
  const s = sessions.get(sessionId);
  if (!s) throw new Error('Unknown session: ask for a fresh quote');
  return s;
}

/** One haggling turn: read what the user typed, then a fresh market check, then the concession curve. */
export async function haggle(sessionId: string, input: { ask?: number; text?: string }) {
  const s = get(sessionId);
  const ctx = { lastOffer: s.lastOffer, marketPrice: s.sealed.inputs.priceUsd, lastAsk: s.lastAsk };
  const intent = input.text !== undefined && input.text.trim() !== ''
    ? parseIntent(input.text.slice(0, 300), ctx)
    : Number(input.ask) > 0 ? { kind: 'ask' as const, price: Number(input.ask), how: 'price' as const } : { kind: 'help' as const };
  if (s.state === 'haggling') {
    if (intent.kind === 'accept') return acceptOffer(sessionId);
    if (intent.kind === 'walk') return walkAway(sessionId);
    if (intent.kind === 'why' || intent.kind === 'help') {
      s.trace.push({ at: now(), step: intent.kind === 'why' ? 'explain' : 'not understood', calls: [], rule: `intent.ts: "${intent.kind}" (no price, so no counter is used up)`, result: { text: input.text ?? null }, wordedBy: 'template' });
      const message = intent.kind === 'why' ? sayWhy(s.quote, s.lastOffer, s.symbol) : sayHelp(s.lastOffer);
      return { decision: null, message, ...publicView(s), trace: s.trace };
    }
  }
  const userAsk = intent.kind === 'ask' ? intent.price : NaN;
  const how = intent.kind === 'ask' ? intent.how : 'price';
  if (s.state !== 'haggling') throw new Error(s.state === 'agreed' ? 'We already have a deal: sign it or walk away.' : 'This haggle is over: ask for a fresh quote.');
  if (Date.now() > Date.parse(s.quote.expiresAt)) {
    s.state = 'walked';
    throw new Error('My quote expired (60s). The floor is revealed: press Verify, then ask for a fresh quote.');
  }

  // Fresh check each turn: re-read the pool (15s cache). If the price moved more than the mandate allows, re-quote.
  const fresh = await cg<any>(endpoints.pool(s.sealed.inputs.pool));
  const freshPrice = Number(fresh.data?.data?.attributes?.base_token_price_usd);
  const move = freshPrice / s.sealed.inputs.priceUsd - 1;
  const checkRow: TraceRow = { at: now(), step: 'fresh check', calls: [fresh.call], rule: `re-quote if the price moved > ${mandate.maxPriceMoveBeforeRequote * 100}%`,
    result: { sealedPrice: s.sealed.inputs.priceUsd, freshPrice, movePct: +(move * 100).toFixed(2) }, wordedBy: 'template' };
  s.trace.push(checkRow);

  if (Number.isFinite(move) && Math.abs(move) > mandate.maxPriceMoveBeforeRequote) {
    const r = await newQuote(s.mint, s.sizeUsd, s.id);
    if (r.q.kind === 'refuse') {
      s.state = 'walked';
      s.trace.push({ at: now(), step: 're-quote', calls: r.meta.calls, rule: 'refusal rules', result: r.q, wordedBy: 'template' });
      return { decision: null, message: sayRefusal(r.q), ...publicView(s), trace: s.trace };
    }
    const sealed: SealedData = { inputs: r.inputs, sizeUsd: s.sizeUsd, mandate, inventoryUsd: r.inv, inventoryTotalUsd: r.invTotal };
    const sf = await sealFloor(s.id, s.mint, r.q.floorPrice, sealed);
    Object.assign(s, { sealed, quote: r.q, meta: r.meta, seal: sf.seal, memo: sf.memo, sealedAt: sf.sealedAt, lastOffer: r.q.openingPrice, round: 0, lastAsk: undefined });
    s.offers.push({ round: 0, price: r.q.openingPrice, action: 'requote' });
    s.trace.push({ at: now(), step: 're-quote', calls: r.meta.calls, rule: 'price moved: new quote, new seal, counters reset', result: { lines: r.q.lines, seal: sf.seal.seal }, wordedBy: 'template' });
    return { decision: null, requoted: true, message: sayRequote(move, r.q, s.symbol), ...publicView(s), trace: s.trace };
  }

  // The floor as sealed (10 significant digits) and the salted steps: exactly what Verify will replay.
  const floor = Number(s.seal.floorText);
  const d: Decision = respond(userAsk, s.lastOffer, floor, s.round, mandate.maxCounters,
    { steps: concessionSteps(s.seal.salt, mandate.maxCounters), marketPrice: s.sealed.inputs.priceUsd });
  const turn = { ask: userAsk, how, lastOffer: s.lastOffer, marketPrice: s.sealed.inputs.priceUsd, dexPrice: s.quote.lines.dex.priceUsd, maxCounters: mandate.maxCounters };
  s.round = d.round; s.lastOffer = d.price; s.lastAsk = userAsk;
  s.offers.push({ round: d.round, price: d.price, action: d.action, ask: userAsk });
  if (d.action === 'accept') { s.state = 'agreed'; s.agreedPrice = d.price; s.dealExpiresAt = Date.now() + mandate.quoteTtlMs; }
  s.trace.push({ at: now(), step: 'haggle', calls: [], rule: `concession curve: ${d.action} (step from the sealed salt, larger for a reasonable ask, never past the sealed floor, max ${mandate.maxCounters} counters)`, result: { userAsk, how, ...d }, wordedBy: 'template' });
  return { decision: d, message: sayDecision(d, mandate.maxCounters, turn), ...publicView(s), trace: s.trace };
}

/** Take the desk's standing offer (e.g. after "final"). */
export function acceptOffer(sessionId: string) {
  const s = get(sessionId);
  if (s.state !== 'haggling') throw new Error('Nothing to accept right now.');
  if (Date.now() > Date.parse(s.quote.expiresAt)) throw new Error('My quote expired: ask for a fresh one.');
  const d: Decision = { action: 'accept', price: s.lastOffer, round: s.round };
  s.state = 'agreed'; s.agreedPrice = d.price; s.dealExpiresAt = Date.now() + mandate.quoteTtlMs;
  s.offers.push({ round: s.round, price: d.price, action: 'accept' });
  s.trace.push({ at: now(), step: 'accept', calls: [], rule: 'user took the standing offer', result: d, wordedBy: 'template' });
  return { decision: d, message: sayDecision(d, mandate.maxCounters), ...publicView(s), trace: s.trace };
}

export function walkAway(sessionId: string) {
  const s = get(sessionId);
  if (s.state === 'settled') throw new Error('Already settled.');
  s.state = 'walked';
  s.trace.push({ at: now(), step: 'walk away', calls: [], rule: 'no deal: floor can be revealed', result: { lastOffer: s.lastOffer }, wordedBy: 'template' });
  return { message: sayWalk(), ...publicView(s), trace: s.trace };
}

/** Reveal for the Verify button. Only after the haggle has ended, so the floor never leaks mid-haggle. */
export function reveal(sessionId: string) {
  const s = get(sessionId);
  if (s.state === 'haggling') throw new Error('The floor is revealed only after a deal or a walk-away.');
  return {
    sessionId: s.id, mint: s.mint, sealed: s.sealed, salt: s.seal.salt, floorText: s.seal.floorText,
    dataHash: s.seal.dataHash, seal: s.seal.seal, sealedAt: s.sealedAt, memo: s.memo, offers: s.offers, state: s.state,
  };
}

// ---- settlement ----
const toRaw = (n: number) => BigInt(Math.round(n * 10 ** DECIMALS));

/** Build the two-signer atomic transaction for the agreed deal. The desk signs first; the wallet signs second. */
export async function prepareSettlement(sessionId: string, user: string) {
  const s = get(sessionId);
  if (s.state !== 'agreed' || s.agreedPrice === undefined) throw new Error('No agreed deal to settle.');
  if (Date.now() > (s.dealExpiresAt ?? 0)) { s.state = 'walked'; throw new Error('The deal expired (60s). The floor is revealed: press Verify.'); }
  let userKey: PublicKey;
  try { userKey = new PublicKey(user); } catch { throw new Error('Bad wallet address'); }

  // Final re-check before building, as the plan says.
  const fresh = await cg<any>(endpoints.pool(s.sealed.inputs.pool));
  const move = Number(fresh.data?.data?.attributes?.base_token_price_usd) / s.sealed.inputs.priceUsd - 1;
  s.trace.push({ at: now(), step: 'pre-settlement check', calls: [fresh.call], rule: `cancel if moved > ${mandate.maxPriceMoveBeforeRequote * 100}%`, result: { movePct: +(move * 100).toFixed(2) }, wordedBy: 'template' });
  if (Math.abs(move) > mandate.maxPriceMoveBeforeRequote) { s.state = 'walked'; throw new Error(`The price moved ${(move * 100).toFixed(1)}% since we agreed. Deal off; ask for a fresh quote.`); }

  const st = await deskStatus();
  const { kp } = desk();
  const tokens = s.quote.tokens;
  const notes: string[] = [];
  let mints = knownMints(s.mint);
  let mode: 'devnet' | 'offline' = 'offline';
  let depositSig: string | null = null;
  if (st.funded) {
    const m = await ensureDevnetMints(s.mint);
    mints = { ...m, created: true };
    depositSig = await depositStandIn(userKey, m.standIn, toRaw(tokens));
    mode = 'devnet';
    notes.push(`Deposited ${tokens.toFixed(0)} stand-in ${s.symbol} to your wallet: ${explorer(depositSig)}`);
  } else {
    notes.push(`Desk ${st.pubkey.slice(0, 6)}… has no devnet SOL on this server, so no stand-in deposit is made; the transaction is still built and signed for real.`);
  }
  const { blockhash, live } = await latestBlockhash();
  if (!live) notes.push('Devnet RPC unreachable: placeholder blockhash used.');
  const params: SwapParams = {
    desk: kp.publicKey, user: userKey, standIn: mints.standIn, usdcMint: mints.usdcMint,
    tokensRaw: toRaw(tokens), usdcRaw: toRaw(s.agreedPrice * tokens), sessionId: s.id, blockhash,
  };
  const tx = buildSwapTx(params);
  tx.partialSign(kp);
  s.settlement = { params, tx, mode };
  s.trace.push({ at: now(), step: 'build settlement', calls: [], rule: 'one transaction, two signers, desk pays the fee', result: { mode, tokens, usdc: s.agreedPrice * tokens, standIn: mints.standIn.toBase58(), usdcMint: mints.usdcMint.toBase58() }, wordedBy: 'template' });
  return {
    mode, notes, depositSig,
    txBase64: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64'),
    summary: { tokens, usdc: s.agreedPrice * tokens, price: s.agreedPrice, symbol: s.symbol,
      standIn: mints.standIn.toBase58(), usdcMint: mints.usdcMint.toBase58(), mintsCreated: mints.created, desk: kp.publicKey.toBase58() },
  };
}

/** Check the co-signed transaction, then send it (funded desk). An unfunded desk (hosted demo) checks it and stops there. */
export async function submitSettlement(sessionId: string, txBase64: string) {
  const s = get(sessionId);
  if (s.state !== 'agreed' || !s.settlement) throw new Error('Nothing to submit: build the settlement first.');
  let signed: Transaction;
  try { signed = Transaction.from(Buffer.from(txBase64, 'base64')); } catch { throw new Error('Could not read the signed transaction'); }
  const checks: Check[] = checkSwapTx(signed, s.settlement.tx, s.settlement.params);
  const allOk = checks.every((c) => c.ok);
  let sig: string | null = null, status: string;
  if (!allOk) status = 'rejected: checks failed';
  else if (s.settlement.mode === 'devnet') {
    sig = await sendSigned(signed);
    status = 'settled on devnet';
  } else {
    // A devnet simulation would only fail on the desk's empty fee account, so it is not run.
    status = 'co-signed and checked, not sent: this desk holds no devnet SOL (hosted demo)';
  }
  if (allOk) {
    s.state = 'settled';
    const usd = s.sizeUsd;
    inventoryUsd.set(s.mint, (inventoryUsd.get(s.mint) ?? 0) + usd); // moving inventory: the next quote for this token widens
  }
  s.trace.push({ at: now(), step: 'settle', calls: [], rule: 'offline checks, then send (funded desk) or stop (unfunded desk)', result: { status, sig, checks }, wordedBy: 'template' });
  return { status, checks, sig, url: sig ? explorer(sig) : null, offline: s.settlement.mode === 'offline', inventory: inventorySnapshot(), trace: s.trace, replay: replayMode() };
}
