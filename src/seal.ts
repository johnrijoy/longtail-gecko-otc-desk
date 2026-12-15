// Salted, data-bound seal of the desk's walk-away floor.
// seal = sha256(salt | floor | dataHash | mint | sessionId), shown (and written to a devnet Memo when the desk is funded)
// before the haggle starts. After the deal the salt and inputs are revealed and anyone can recompute it (Verify button).
import { createHash, randomBytes } from 'node:crypto';
import { canonicalJson, floorText as fmtFloor, sealPreimage } from './canonical.js';

export { canonicalJson };

export const sha256Hex = (s: string) => createHash('sha256').update(s).digest('hex');

export interface SealInput { floor: number; inputs: unknown; mint: string; sessionId: string }
export interface Seal { seal: string; salt: string; dataHash: string; floorText: string }

export function makeSeal({ floor, inputs, mint, sessionId }: SealInput, salt = randomBytes(32).toString('hex')): Seal {
  const dataHash = sha256Hex(canonicalJson(inputs));
  const floorText = fmtFloor(floor);
  const seal = sha256Hex(sealPreimage(salt, floorText, dataHash, mint, sessionId));
  return { seal, salt, dataHash, floorText };
}

export function verifySeal(s: Seal & { mint: string; sessionId: string; inputs: unknown }): boolean {
  const dataHash = sha256Hex(canonicalJson(s.inputs));
  return dataHash === s.dataHash && sha256Hex(sealPreimage(s.salt, s.floorText, dataHash, s.mint, s.sessionId)) === s.seal;
}
