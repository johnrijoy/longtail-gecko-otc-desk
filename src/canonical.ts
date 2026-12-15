// Deterministic JSON (sorted keys). Pure, so the browser's Verify button uses the very same code.
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return '{' + Object.keys(obj).sort().filter((k) => obj[k] !== undefined)
      .map((k) => JSON.stringify(k) + ':' + canonicalJson(obj[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

/** The exact string hashed into the seal. Shared by the server and the browser. */
export const sealPreimage = (salt: string, floorText: string, dataHash: string, mint: string, sessionId: string) =>
  [salt, floorText, dataHash, mint, sessionId].join('|');

/** How the floor is written into the seal: 10 significant digits. */
export const floorText = (floor: number) => floor.toPrecision(10);
