// Devnet-only Solana helpers. The desk keypair lives in a git-ignored file and never reaches the client.
// Settlement is ONE transaction with two signers: the user's stand-in tokens go to the desk and the desk's
// test-USDC goes to the user, in the same transaction, so both happen or neither does. No custom program.
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import {
  Connection, Keypair, PublicKey, Transaction, TransactionInstruction, VersionedTransaction,
} from '@solana/web3.js';
import {
  TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createMint, createTransferCheckedInstruction,
  decodeTransferCheckedInstruction, getAssociatedTokenAddressSync, getOrCreateAssociatedTokenAccount, mintTo,
} from '@solana/spl-token';
import { config } from './config.js';

export const MEMO_PROGRAM_ID = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
export const DECIMALS = 6; // stand-in tokens and test-USDC
const STATE_PATH = '.desk-state.json'; // devnet mint addresses only (public); git-ignored as local state
const MIN_FUNDED_SOL = 0.05;
const RPC_TIMEOUT_MS = 8_000;

export const connection = new Connection(config.solanaRpcUrl, 'confirmed');
export const explorer = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
export const explorerAddress = (a: string) => `https://explorer.solana.com/address/${a}?cluster=devnet`;

export function withTimeout<T>(p: Promise<T>, ms = RPC_TIMEOUT_MS, what = 'devnet RPC'): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`${what} timed out after ${ms / 1000}s`)), ms))]);
}

export function loadDesk(): Keypair | null {
  if (!existsSync(config.deskKeypairPath)) return null;
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(config.deskKeypairPath, 'utf8'))));
}

let ephemeral: Keypair | null = null;
/** The desk signer. Falls back to an in-memory key (never saved) so the app still runs before keygen. */
export function desk(): { kp: Keypair; persistent: boolean } {
  const kp = loadDesk();
  if (kp) return { kp, persistent: true };
  ephemeral ??= Keypair.generate();
  return { kp: ephemeral, persistent: false };
}

export interface DeskStatus { pubkey: string; persistent: boolean; balanceSol: number | null; funded: boolean; note: string }
export async function deskStatus(): Promise<DeskStatus> {
  const { kp, persistent } = desk();
  const pubkey = kp.publicKey.toBase58();
  try {
    const lamports = await withTimeout(connection.getBalance(kp.publicKey));
    const balanceSol = lamports / 1e9;
    const funded = persistent && balanceSol >= MIN_FUNDED_SOL;
    return { pubkey, persistent, balanceSol, funded, note: funded ? 'funded on devnet' : `needs ≥ ${MIN_FUNDED_SOL} devnet SOL (faucet.solana.com)` };
  } catch (e) {
    return { pubkey, persistent, balanceSol: null, funded: false, note: (e as Error).message };
  }
}

// ---- devnet mints (only when the desk is funded) ----
interface DeskState { usdcMint?: string; standIns: Record<string, string> }
const loadState = (): DeskState => (existsSync(STATE_PATH) ? JSON.parse(readFileSync(STATE_PATH, 'utf8')) : { standIns: {} });
const saveState = (s: DeskState) => writeFileSync(STATE_PATH, JSON.stringify(s, null, 2));

/** Address used for a stand-in that has not been created on devnet yet (desk unfunded). Derived, so it is stable. */
export function placeholderMint(label: string, realMint: string): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from(label), new PublicKey(realMint).toBuffer()], desk().kp.publicKey)[0];
}

export function knownMints(realMint: string): { usdcMint: PublicKey; standIn: PublicKey; created: boolean } {
  const s = loadState();
  const created = Boolean(s.usdcMint && s.standIns[realMint]);
  return {
    usdcMint: s.usdcMint ? new PublicKey(s.usdcMint) : placeholderMint('test-usdc', realMint),
    standIn: s.standIns[realMint] ? new PublicKey(s.standIns[realMint]) : placeholderMint('stand-in', realMint),
    created,
  };
}

/** Funded desk only: create test-USDC and this token's stand-in mint on devnet (desk is mint authority). */
export async function ensureDevnetMints(realMint: string): Promise<{ usdcMint: PublicKey; standIn: PublicKey; sigs: string[] }> {
  const { kp } = desk();
  const s = loadState();
  if (!s.usdcMint) {
    const m = await createMint(connection, kp, kp.publicKey, null, DECIMALS);
    const ata = await getOrCreateAssociatedTokenAccount(connection, kp, m, kp.publicKey);
    await mintTo(connection, kp, m, ata.address, kp, 10_000_000n * 10n ** BigInt(DECIMALS)); // 10M test-USDC float
    s.usdcMint = m.toBase58(); saveState(s);
  }
  if (!s.standIns[realMint]) {
    const m = await createMint(connection, kp, kp.publicKey, null, DECIMALS);
    s.standIns[realMint] = m.toBase58(); saveState(s);
  }
  return { usdcMint: new PublicKey(s.usdcMint!), standIn: new PublicKey(s.standIns[realMint]), sigs: [] };
}

/** Funded desk only: the "deposit". Mints stand-in tokens to the user, so they hold what they are selling. */
export async function depositStandIn(user: PublicKey, standIn: PublicKey, raw: bigint): Promise<string> {
  const { kp } = desk();
  const ata = await getOrCreateAssociatedTokenAccount(connection, kp, standIn, user);
  return mintTo(connection, kp, standIn, ata.address, kp, raw);
}

// ---- the atomic swap ----
export interface SwapParams {
  desk: PublicKey; user: PublicKey; standIn: PublicKey; usdcMint: PublicKey;
  tokensRaw: bigint; usdcRaw: bigint; sessionId: string; blockhash: string;
}

export function memoIx(text: string): TransactionInstruction {
  return new TransactionInstruction({ keys: [], programId: MEMO_PROGRAM_ID, data: Buffer.from(text, 'utf8') });
}

/** Builds the two-signer settlement transaction. Pure: no RPC calls. Fee payer = desk. */
export function buildSwapTx(p: SwapParams): Transaction {
  const userStandIn = getAssociatedTokenAddressSync(p.standIn, p.user);
  const deskStandIn = getAssociatedTokenAddressSync(p.standIn, p.desk);
  const deskUsdc = getAssociatedTokenAddressSync(p.usdcMint, p.desk);
  const userUsdc = getAssociatedTokenAddressSync(p.usdcMint, p.user);
  const tx = new Transaction({ feePayer: p.desk, recentBlockhash: p.blockhash });
  tx.add(
    createAssociatedTokenAccountIdempotentInstruction(p.desk, deskStandIn, p.desk, p.standIn),
    createAssociatedTokenAccountIdempotentInstruction(p.desk, userUsdc, p.user, p.usdcMint),
    createTransferCheckedInstruction(userStandIn, p.standIn, deskStandIn, p.user, p.tokensRaw, DECIMALS), // user -> desk
    createTransferCheckedInstruction(deskUsdc, p.usdcMint, userUsdc, p.desk, p.usdcRaw, DECIMALS), // desk -> user
    memoIx(`GOD1-DEAL:${p.sessionId}`),
  );
  return tx;
}

export interface Check { name: string; ok: boolean; detail: string }

/** Offline checks on the co-signed transaction: it is exactly what the desk built, and both signatures are valid. */
export function checkSwapTx(signed: Transaction, expected: Transaction, p: SwapParams): Check[] {
  const checks: Check[] = [];
  const same = signed.serializeMessage().equals(expected.serializeMessage());
  checks.push({ name: 'Same transaction the desk built', ok: same, detail: same ? 'message bytes match' : 'the signed message differs' });
  checks.push({ name: 'Fee payer is the desk', ok: signed.feePayer?.equals(p.desk) ?? false, detail: p.desk.toBase58() });
  const signers = signed.signatures.map((s) => s.publicKey.toBase58());
  const twoSigners = signers.length === 2 && signers.includes(p.desk.toBase58()) && signers.includes(p.user.toBase58());
  checks.push({ name: 'Two signers: desk and you', ok: twoSigners, detail: signers.join(', ') });
  let sigsOk = false;
  try { sigsOk = signed.verifySignatures(true); } catch { sigsOk = false; }
  checks.push({ name: 'Both signatures valid (ed25519)', ok: sigsOk, detail: sigsOk ? 'verified' : 'missing or invalid signature' });
  const transfers = signed.instructions.filter((ix) => ix.programId.equals(TOKEN_PROGRAM_ID)).map((ix) => decodeTransferCheckedInstruction(ix));
  const tIn = transfers.find((t) => t.keys.mint.pubkey.equals(p.standIn));
  const tOut = transfers.find((t) => t.keys.mint.pubkey.equals(p.usdcMint));
  checks.push({ name: 'Leg 1: your stand-in tokens to the desk', ok: !!tIn && tIn.data.amount === p.tokensRaw && tIn.keys.owner.pubkey.equals(p.user),
    detail: tIn ? `${fmtRaw(tIn.data.amount)} tokens, signed by you` : 'missing' });
  checks.push({ name: 'Leg 2: desk test-USDC to you', ok: !!tOut && tOut.data.amount === p.usdcRaw && tOut.keys.owner.pubkey.equals(p.desk),
    detail: tOut ? `${fmtRaw(tOut.data.amount)} test-USDC, signed by the desk` : 'missing' });
  checks.push({ name: 'Both legs in one transaction (atomic)', ok: !!tIn && !!tOut, detail: 'Solana runs every instruction or none' });
  return checks;
}

export const fmtRaw = (raw: bigint) => (Number(raw) / 10 ** DECIMALS).toLocaleString('en-US', { maximumFractionDigits: 2 });

/** Ask devnet to simulate the transaction. Before the desk is funded this reports the real error (no account). */
export async function simulateOnDevnet(tx: Transaction): Promise<{ ok: boolean; err: string | null; logs: string[] }> {
  try {
    const v = VersionedTransaction.deserialize(tx.serialize({ requireAllSignatures: false, verifySignatures: false }));
    const r = await withTimeout(connection.simulateTransaction(v, { sigVerify: false, replaceRecentBlockhash: true }));
    return { ok: r.value.err === null, err: r.value.err ? JSON.stringify(r.value.err) : null, logs: (r.value.logs ?? []).slice(-6) };
  } catch (e) {
    return { ok: false, err: (e as Error).message, logs: [] };
  }
}

export async function latestBlockhash(): Promise<{ blockhash: string; live: boolean }> {
  try {
    const b = await withTimeout(connection.getLatestBlockhash('confirmed'));
    return { blockhash: b.blockhash, live: true };
  } catch {
    // Devnet unreachable: a fixed placeholder lets the transaction still be built and checked offline.
    return { blockhash: '11111111111111111111111111111111', live: false };
  }
}

/** Write a memo signed (and paid) by the desk. Used for the seal. */
export async function sendMemo(text: string): Promise<string> {
  const { kp, persistent } = desk();
  if (!persistent) throw new Error('No desk keypair: run `npm run desk:keygen` and fund it from the devnet faucet');
  const tx = new Transaction().add(memoIx(text));
  return withTimeout(connection.sendTransaction(tx, [kp]));
}

export async function sendSigned(tx: Transaction): Promise<string> {
  const sig = await withTimeout(connection.sendRawTransaction(tx.serialize()), 15_000);
  await withTimeout(connection.confirmTransaction(sig, 'confirmed'), 30_000, 'confirmation');
  return sig;
}
