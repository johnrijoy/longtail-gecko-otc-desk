import express from 'express';
import path from 'node:path';
import { build } from 'esbuild';
import { config } from './config.js';
import { replayMode } from './coingecko.js';
import { universe } from './universe.js';
import {
  startSession, haggle, acceptOffer, walkAway, reveal, inventorySnapshot, prepareSettlement, submitSettlement,
} from './agent.js';
import { deskStatus } from './solana.js';

const app = express();
app.use(express.json({ limit: '64kb' }));
app.use(express.static(path.resolve('public')));
// Browser build of @solana/web3.js, used only to sign with the wallet (no keys are served).
app.get('/vendor/web3.js', (_req, res) => res.sendFile(path.resolve('node_modules/@solana/web3.js/lib/index.iife.min.js')));

// The quote engine and canonical JSON, bundled from src/ so Verify runs the same code as the desk.
const clientLib = build({ entryPoints: ['src/client-lib.ts'], bundle: true, format: 'esm', write: false, platform: 'browser' })
  .then((r) => r.outputFiles[0].text);
app.get('/lib/desk.js', async (_req, res) => { res.type('application/javascript').send(await clientLib); });

// Simple per-IP rate limit for the API (protects the CoinGecko quota and the devnet desk).
const hits = new Map<string, { n: number; t: number }>();
app.use('/api', (req, res, next) => {
  const ip = req.ip ?? 'local', t = Date.now(), h = hits.get(ip);
  if (!h || t - h.t > 60_000) { hits.set(ip, { n: 1, t }); return next(); }
  if (++h.n > 60) return res.status(429).json({ error: 'Too many requests: wait a minute.' });
  next();
});

const wrap = (fn: (req: express.Request) => Promise<unknown> | unknown) =>
  async (req: express.Request, res: express.Response) => {
    try { res.json(await fn(req)); } catch (e) { res.status(400).json({ error: (e as Error).message }); }
  };

app.get('/api/health', wrap(async () => ({
  ok: true, cluster: config.solanaCluster, replay: replayMode(),
  coingeckoKey: config.coingeckoKey() ? 'set (server-side)' : 'missing: replay mode',
  desk: await deskStatus(),
})));
app.get('/api/universe', wrap(() => universe()));
app.get('/api/mandate', wrap(() => inventorySnapshot()));
app.post('/api/quote', wrap((req) => startSession(String(req.body.mint ?? '').trim(), Number(req.body.sizeUsd))));
app.post('/api/haggle', wrap((req) => haggle(String(req.body.sessionId), {
  ask: req.body.ask === undefined ? undefined : Number(req.body.ask),
  text: typeof req.body.text === 'string' ? req.body.text : undefined,
})));
app.post('/api/accept', wrap((req) => acceptOffer(String(req.body.sessionId))));
app.post('/api/walk', wrap((req) => walkAway(String(req.body.sessionId))));
app.post('/api/reveal', wrap((req) => reveal(String(req.body.sessionId))));
app.post('/api/settle/prepare', wrap((req) => prepareSettlement(String(req.body.sessionId), String(req.body.user))));
app.post('/api/settle/submit', wrap((req) => submitSettlement(String(req.body.sessionId), String(req.body.tx))));

app.listen(config.port, () => console.log(`Gecko OTC Desk on http://localhost:${config.port} (devnet${replayMode() ? ', replaying cached CoinGecko data' : ''})`));
