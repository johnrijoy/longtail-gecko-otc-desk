// Browser side. No keys or secrets here: CoinGecko and the desk key stay on the server.
// Verify runs the desk's own quote engine (bundled at /lib/desk.js) and Web Crypto sha256.
import { buildQuote, respond, concessionSteps, canonicalJson, sealPreimage, floorText } from '/lib/desk.js';

// Real deals this desk settled on devnet (shown when this server's desk holds no SOL, e.g. the hosted demo).
const DEVNET_DEALS = [
  ['Deal 2: one transaction, two signers', 'https://explorer.solana.com/tx/2MsdbmbZrdghf5myXQBQWuPPt7nBUQSZj1oRtv4LSpMr1EiJTGoWNVH3aqcaNVW58xDc5UJMA7XYamDYonwGKNQQ?cluster=devnet'],
  ['its seal Memo', 'https://explorer.solana.com/tx/44c3erAgtQJVs3VEjSTAnZ7Yzo9yYDpZJKCFtLsowTfU8nstiBkt1Df37SrNVn5yJxPnFA5KGFf9K7hbmt3Z6FdZ?cluster=devnet'],
];

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const usd = (n) => '$' + Math.round(n).toLocaleString('en-US');
const px = (p) => (p >= 1 ? p.toFixed(4) : p.toPrecision(3));
const time = (iso) => new Date(iso).toLocaleTimeString();

let S = null; // current session view
let sealShown = null; // the seal as shown BEFORE haggling: Verify compares against this
let timerId = null;

$('showApi').addEventListener('change', (e) => document.body.classList.toggle('show-api', e.target.checked));

function say(who, text) {
  const p = document.createElement('p');
  p.className = `msg ${who}`;
  if (who === 'gecko') { p.innerHTML = '<span class="av">🦎</span><span></span>'; p.lastChild.textContent = text; }
  else p.textContent = text;
  $('chat').append(p); $('chat').scrollTop = $('chat').scrollHeight;
}

async function api(url, body) {
  const r = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j;
}

function renderTrace(rows = []) {
  $('trace').innerHTML = rows.slice().reverse().map((r) => `
    <div class="trow"><b>${esc(r.step)}</b> <span class="wb">worded by ${esc(r.wordedBy)}</span>
      <div class="rule">${esc(r.rule)}</div>
      <div class="api">${(r.calls || []).map((c) => `GET ${esc(c.endpoint)} · ${esc(time(c.fetchedAt))} · ${esc(c.fromCache)}`).join('<br>')}
        <pre>${esc(JSON.stringify(r.result, null, 1)).slice(0, 1500)}</pre></div>
    </div>`).join('');
}

async function renderMandate() {
  const m = await api('/api/mandate');
  const md = m.mandate;
  const bar = (v, max) => `<div class="bar"><span style="width:${Math.min(100, (v / max) * 100)}%"></span></div>`;
  const per = Object.entries(m.inventory).map(([mint, v]) => `<div class="inv"><code>${esc(mint.slice(0, 6))}…</code> ${usd(v)} / ${usd(md.maxInventoryUsdPerToken)}${bar(v, md.maxInventoryUsdPerToken)}</div>`).join('');
  $('mandate').innerHTML = `
    <ul class="mand">
      <li>Max per token <b>${usd(md.maxInventoryUsdPerToken)}</b>, total <b>${usd(md.maxInventoryUsdTotal)}</b></li>
      <li>Minimum edge <b>${md.minEdge * 100}%</b> · counters <b>≤ ${md.maxCounters}</b> · quote lives <b>${md.quoteTtlMs / 1000}s</b></li>
      <li>Refuse: concentrated liquidity, top-10 &gt; <b>${md.maxTop10Share * 100}%</b>, pool &lt; <b>${md.minPoolAgeHours}h</b>, liquidity pulled in <b>${md.liquidityRemovalLookbackHours}h</b>, live mint/freeze authority</li>
      <li>Re-check CoinGecko every turn; re-quote if price moves &gt; <b>${md.maxPriceMoveBeforeRequote * 100}%</b></li>
    </ul>
    <div class="inv">Total inventory ${usd(m.inventoryTotalUsd)} / ${usd(md.maxInventoryUsdTotal)}${bar(m.inventoryTotalUsd, md.maxInventoryUsdTotal)}</div>${per || '<p class="muted">No inventory yet. Each filled deal widens the next quote for that token.</p>'}`;
}

function setBanner(text) { $('banner').hidden = !text; $('banner').textContent = text || ''; }

function envelope(v) {
  const memo = v.memo.status === 'sent' ? `<a href="${esc(v.memo.url)}" target="_blank" rel="noopener">on devnet ↗</a>` : `<span>not on-chain: ${esc(v.memo.reason)}</span>`;
  return `<div id="envelope" class="envelope"><span class="wax">🦎</span><b>Walk-away price: sealed</b>
    <small>${esc(time(v.sealedAt))} · <code>${esc(v.seal.slice(0, 16))}…</code> · Memo ${memo}</small></div>`;
}

function renderQuote(v) {
  const l = v.quote.lines;
  const chip = `<a class="chip" href="${esc(v.poolUrl)}" target="_blank" rel="noopener">${esc(v.symbol)} · real ${esc(v.dexId)} pool ↗ · devnet stand-in</a>`;
  const split = `<div class="qline"><div><b>${esc(l.split24h.label)}</b><span class="amt">${usd(l.split24h.lowUsd)}–${usd(l.split24h.highUsd)}</span></div>
      <small>about ${usd(l.split24h.totalUsd)} if the price holds · ${esc(l.split24h.note)}</small><div class="api">${esc(v.sources.split24h)}</div></div>`;
  $('quote').innerHTML = chip
    + `<div class="versus">
        <div class="vs-box dex"><div class="lbl">Dump on the DEX</div><div class="big">${usd(l.dex.totalUsd)}</div><small>${esc(l.dex.note)}</small><div class="api">${esc(v.sources.dex)}</div></div>
        <div class="vs-mid">vs</div>
        <div class="vs-box gecko"><div class="lbl">Gecko pays, firm</div><div class="big">${usd(l.desk.totalUsd)}</div><small>${px(l.desk.priceUsd)}/token · ${esc(l.desk.note)}</small><div class="api">${esc(v.sources.desk)}</div></div>
      </div>
      <div class="gain">+${usd(l.desk.totalUsd - l.dex.totalUsd)} vs the DEX</div>`
    + envelope(v)
    + `<details class="fine"><summary>Third option: split it yourself</summary>${split}</details>`
    + `<p class="honesty small">Hypothetical, at real mainnet prices (CoinGecko, ${esc(time(v.dataAsOf))}). You sell ${Math.round(v.quote.tokens).toLocaleString('en-US')} ${esc(v.symbol)}.</p>`;
}

function startTimer(expiresAt) {
  clearInterval(timerId);
  timerId = setInterval(() => {
    const left = Math.max(0, Math.round((Date.parse(expiresAt) - Date.now()) / 1000));
    $('timer').textContent = left ? `quote expires in ${left}s` : 'quote expired';
    if (!left) clearInterval(timerId);
  }, 500);
}

function haggleButtons(on) { $('accept').disabled = !on; $('walk').disabled = !on; $('ask').disabled = !on; document.querySelectorAll('.chip-btn').forEach((b) => { b.disabled = !on; }); }
document.querySelectorAll('.chip-btn').forEach((b) => b.addEventListener('click', () => { $('ask').value = b.dataset.say; $('askForm').requestSubmit(); }));

async function loadUniverse() {
  $('getQuote').disabled = true; $('getQuote').textContent = 'Loading tokens…';
  try {
    const u = await api('/api/universe');
    $('universe').innerHTML = u.tokens.map((t) => `<option value="${esc(t.mint)}">${esc(t.symbol)} · ${esc(t.dexId)} · ${usd(t.reserveUsd)} pool · ${t.ageDays}d${t.note ? ' · ' + esc(t.note) : ''}</option>`).join('');
  } catch (e) { $('universe').innerHTML = `<option value="">${esc(e.message)}</option>`; }
  finally { $('getQuote').disabled = false; $('getQuote').textContent = 'Get a quote'; }
}

$('getQuote').addEventListener('click', async () => {
  const mint = $('mint').value.trim() || $('universe').value;
  if (!mint) return say('sys', 'Pick a token first.');
  $('getQuote').disabled = true; $('deal').hidden = true; $('verifyOut').innerHTML = ''; $('settleOut').innerHTML = '';
  try {
    const res = await api('/api/quote', { mint, sizeUsd: Number($('size').value) });
    renderTrace(res.trace);
    setBanner(res.cachedFrom ? `Replaying cached CoinGecko data from ${new Date(res.cachedFrom).toLocaleString()} (no API key on this server).` : '');
    if (res.refused) {
      S = null; haggleButtons(false); $('verify').disabled = true;
      $('quote').innerHTML = `<div class="refusal"><div class="stamp">WON'T QUOTE</div><p>${esc(res.refusal.reason)}</p><a href="${esc(res.poolUrl)}" target="_blank" rel="noopener">${esc(res.symbol)} pool (${esc(res.dexId)}) ↗</a>
        <div class="api">${esc(JSON.stringify(res.refusal.data))}</div></div>`;
      return say('gecko', res.message);
    }
    S = res; sealShown = res.seal;
    renderQuote(res); startTimer(res.quote.expiresAt); haggleButtons(true); $('verify').disabled = true;
    say('gecko', res.message); $('ask').focus();
  } catch (e) { say('gecko', e.message); } finally { $('getQuote').disabled = false; }
});

function afterTurn(res) {
  S = { ...S, ...res };
  renderTrace(res.trace);
  if (res.requoted) { sealShown = res.seal; renderQuote(res); startTimer(res.quote.expiresAt); }
  if (res.decision?.action === 'accept') showDeal(res);
  if (res.state === 'walked') { haggleButtons(false); $('verify').disabled = false; $('deal').hidden = true; }
}

$('askForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!S) return say('sys', 'Get a quote first.');
  const text = $('ask').value.trim();
  if (!text) return say('sys', 'Type a price, like "can you do 0.00031?", or ask "why so low?".');
  say('you', text); $('ask').value = '';
  try { const res = await api('/api/haggle', { sessionId: S.sessionId, text }); say('gecko', res.message); afterTurn(res); }
  catch (err) { say('gecko', err.message); if (/revealed/.test(err.message)) { haggleButtons(false); $('verify').disabled = false; } }
});

$('accept').addEventListener('click', async () => {
  try { const res = await api('/api/accept', { sessionId: S.sessionId }); say('you', 'Deal.'); say('gecko', res.message); afterTurn(res); }
  catch (e) { say('gecko', e.message); }
});
$('walk').addEventListener('click', async () => {
  try { const res = await api('/api/walk', { sessionId: S.sessionId }); say('you', 'I walk.'); say('gecko', res.message); afterTurn(res); $('deal').hidden = true; }
  catch (e) { say('gecko', e.message); }
});

function showDeal(res) {
  haggleButtons(false); clearInterval(timerId); $('timer').textContent = 'deal agreed: sign within 60s';
  const tokens = res.quote.tokens, price = res.decision.price, total = price * tokens, dex = res.quote.lines.dex.totalUsd;
  $('dealCard').innerHTML = `<div class="ticket"><div class="t-head">Deal ticket · Gecko OTC Desk · devnet</div>
    <div class="t-main">${Math.round(tokens).toLocaleString('en-US')} ${esc(res.symbol)} → ${usd(total)} test-USDC</div>
    <div>at ${px(price)} · <span class="t-save">+${usd(total - dex)} vs the DEX (${usd(dex)})</span></div>
    <small>Hypothetical, at real mainnet prices (CoinGecko, ${esc(time(res.dataAsOf))}). Settles a devnet stand-in for ${esc(res.symbol)} against test-USDC.</small></div>`;
  $('deal').hidden = false; $('verify').disabled = false;
  $('signPhantom').disabled = !window.phantom?.solana; $('signDemo').disabled = false;
  if (!window.phantom?.solana) $('signPhantom').title = 'Phantom not detected';
}

// ---- signing ----
const W3 = () => window.solanaWeb3;
const b64ToBytes = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
const bytesToB64 = (u) => { let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s); };

function demoWallet() {
  const saved = sessionStorage.getItem('demoWallet');
  const kp = saved ? W3().Keypair.fromSecretKey(Uint8Array.from(JSON.parse(saved))) : W3().Keypair.generate();
  if (!saved) sessionStorage.setItem('demoWallet', JSON.stringify(Array.from(kp.secretKey)));
  return { publicKey: kp.publicKey, sign: async (tx) => { tx.partialSign(kp); return tx; }, label: 'demo wallet (in-browser)' };
}
async function phantomWallet() {
  const p = window.phantom.solana;
  const { publicKey } = await p.connect();
  return { publicKey, sign: (tx) => p.signTransaction(tx), label: 'Phantom' };
}

async function settle(getWallet) {
  $('signPhantom').disabled = $('signDemo').disabled = true;
  $('settleOut').innerHTML = '<p class="muted">Building the transaction…</p>';
  try {
    const w = await getWallet();
    const prep = await api('/api/settle/prepare', { sessionId: S.sessionId, user: w.publicKey.toBase58() });
    const tx = W3().Transaction.from(b64ToBytes(prep.txBase64));
    say('sys', `${w.label} ${w.publicKey.toBase58().slice(0, 6)}… signs one transaction with two transfers; the desk already signed and pays the fee.`);
    const signed = await w.sign(tx);
    const out = await api('/api/settle/submit', { sessionId: S.sessionId, tx: bytesToB64(signed.serialize({ requireAllSignatures: true })) });
    renderTrace(out.trace); renderMandate();
    const okN = out.checks.filter((c) => c.ok).length;
    $('settleOut').innerHTML = `<p class="status">${okN === out.checks.length ? '✓' : '✗'} ${esc(out.status)} ${out.url ? `<a href="${esc(out.url)}" target="_blank" rel="noopener">explorer ↗</a>` : ''} <small class="muted">· ${okN}/${out.checks.length} checks</small></p>
      <details class="fine" id="settleChecks"><summary>What the desk checked before sending</summary><ul class="checks">${out.checks.map((c) => `<li class="${c.ok ? 'ok' : 'bad'}">${c.ok ? '✓' : '✗'} ${esc(c.name)} <small>${esc(c.detail)}</small></li>`).join('')}</ul>
      ${prep.notes.map((n) => `<p class="muted">${esc(n)}</p>`).join('')}</details>
      ${out.offline ? `<p class="muted">This server's desk holds no devnet SOL, so it stops after checking both signatures. The same transaction, sent for real: ${DEVNET_DEALS.map(([t, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)} ↗</a>`).join(' · ')}</p>` : ''}`;
    say('gecko', out.sig ? 'Settled on devnet. Now press Verify.' : 'Both signatures check out and both legs match the deal. This desk holds no devnet SOL, so I stop here: the links show the same transaction sent for real. Press Verify.');
  } catch (e) { $('settleOut').innerHTML = `<p class="bad">${esc(e.message)}</p>`; $('signDemo').disabled = false; $('signPhantom').disabled = !window.phantom?.solana; }
}
$('signDemo').addEventListener('click', () => settle(async () => demoWallet()));
$('signPhantom').addEventListener('click', () => settle(phantomWallet));

// ---- verify ----
async function sha256Hex(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

$('verify').addEventListener('click', async () => {
  try {
    const r = await api('/api/reveal', { sessionId: S.sessionId });
    const sd = r.sealed;
    const dataHash = await sha256Hex(canonicalJson(sd));
    const seal = await sha256Hex(sealPreimage(r.salt, r.floorText, dataHash, r.mint, r.sessionId));
    const q = buildQuote(sd.inputs, sd.sizeUsd, sd.mandate, sd.inventoryUsd, sd.inventoryTotalUsd);
    const floor = Number(r.floorText);
    const sinceSeal = r.offers.slice(r.offers.map((o) => o.action).lastIndexOf(r.offers.some((o) => o.action === 'requote') ? 'requote' : 'open'));
    const neverAbove = sinceSeal.every((o) => o.price <= floor * (1 + 1e-9));
    const finals = sinceSeal.filter((o) => o.action === 'final');
    // Replay every counter from your ask, the sealed floor and the salted steps: no hidden move was possible.
    const steps = concessionSteps(r.salt, sd.mandate.maxCounters);
    let prev = sinceSeal[0]?.price, rnd = 0, replayOk = true, replayed = 0;
    for (const o of sinceSeal.slice(1)) {
      if (o.ask !== undefined) {
        const d = respond(o.ask, prev, floor, rnd, sd.mandate.maxCounters, { steps, marketPrice: sd.inputs.priceUsd });
        replayed++;
        if (d.action !== o.action || Math.abs(d.price - o.price) > Math.abs(o.price) * 1e-9) replayOk = false;
        rnd = d.round;
      }
      prev = o.price;
    }
    const checks = [
      ['Seal matches the one shown before the haggle', seal === sealShown, `${seal.slice(0, 16)}…`],
      ['Inputs hash matches (CoinGecko data was not swapped)', dataHash === r.dataHash, `${dataHash.slice(0, 16)}…`],
      ['Floor recomputed in your browser from the revealed inputs', q.kind === 'quote' && floorText(q.floorPrice) === r.floorText, `floor ${px(floor)}`],
      ['Every offer stayed at or below the floor', neverAbove, sinceSeal.map((o) => px(o.price)).join(' → ')],
      ['"Final" really was the floor', finals.every((o) => floorText(o.price) === r.floorText), finals.length ? 'checked' : 'no final offer was made'],
      ['Every counter follows from your ask and the sealed steps', replayOk, replayed ? `${replayed} move${replayed > 1 ? 's' : ''} replayed · steps ${steps.map((x) => x.toFixed(2)).join(', ')}` : 'no counters to replay'],
    ];
    const memo = r.memo.status === 'sent' ? `<a href="${esc(r.memo.url)}" target="_blank" rel="noopener">seal Memo on devnet ↗</a>` : `<span class="muted">Seal was not written on-chain (${esc(r.memo.reason)}), so this proves consistency with the seal shown on screen at ${esc(time(r.sealedAt))}.</span>`;
    const allOk = checks.every((c) => c[1]);
    const deal = sinceSeal.filter((o) => o.action === 'accept').pop();
    const dexTotal = S.quote.lines.dex.totalUsd, toks = S.quote.tokens;
    const banner = `<div class="verdict ${allOk ? '' : 'fail'}"><span class="stamp">${allOk ? 'NO BLUFF' : 'CHECK FAILED'}</span>
      <div>${allOk ? `${deal ? `You got <b>${usd(deal.price * toks)}</b>, <b>${usd(deal.price * toks - dexTotal)} more</b> than the DEX. ` : ''}Floor proven ✓` : 'A check failed: see below.'}</div></div>`;
    const env = $('envelope');
    if (env) { env.classList.add('open'); env.querySelector('b').innerHTML = `Walk-away price was <span class="floor">${esc(px(floor))}</span>`; }
    $('verifyOut').innerHTML = `${banner}<p>Walk-away price <b>${px(floor)}</b>, sealed ${esc(time(r.sealedAt))} · ${checks.filter((c) => c[1]).length}/${checks.length} checks re-run in your browser.</p>
      <details class="fine" id="verifyChecks" ${allOk ? '' : 'open'}><summary>The ${checks.length} checks</summary><ul class="checks">${checks.map(([n, ok, d]) => `<li class="${ok ? 'ok' : 'bad'}">${ok ? '✓' : '✗'} ${esc(n)} <small>${esc(d)}</small></li>`).join('')}</ul></details>${memo}
      <details class="api"><summary>Revealed data</summary><pre>${esc(JSON.stringify({ salt: r.salt, floorText: r.floorText, sealed: sd }, null, 1)).slice(0, 4000)}</pre></details>`;
    say('gecko', checks.every((c) => c[1]) ? `Floor was ${px(floor)}. Checked in your browser: no bluff.` : 'A check failed. Look at the Verify panel.');
  } catch (e) { say('gecko', e.message); }
});

// ---- boot ----
api('/api/health').then((h) => {
  if (h.replay) setBanner('Replaying cached CoinGecko data (no API key on this server). Prices are from the cache time shown on each quote.');
  $('deskInfo').innerHTML = `desk <a href="https://explorer.solana.com/address/${esc(h.desk.pubkey)}?cluster=devnet" target="_blank" rel="noopener">${esc(h.desk.pubkey.slice(0, 6))}…</a> (${esc(h.desk.balanceSol === null ? 'balance unknown' : h.desk.balanceSol + ' SOL')})`;
}).catch(() => {});
loadUniverse(); renderMandate(); haggleButtons(false);
