export function uuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * The same parts always give the same id. Used for rows two phones may both create while offline
 * ("1 case = 24" for one product), so they become one row in the cloud instead of two.
 */
export function idFrom(...parts: string[]): string {
  const s = parts.map((p) => `${p.length}:${p}`).join('');
  let h = '';
  for (let seed = 1; seed <= 4; seed++) {
    let a = Math.imul(seed, 0x9e3779b1);
    for (let i = 0; i < s.length; i++) { a = Math.imul(a ^ s.charCodeAt(i), 0x5bd1e995); a ^= a >>> 15; }
    a = Math.imul(a ^ (a >>> 16), 0x85ebca6b);
    a = Math.imul(a ^ (a >>> 13), 0xc2b2ae35);
    h += ((a ^ (a >>> 16)) >>> 0).toString(16).padStart(8, '0');
  }
  // version 8 ("custom") in the UUID standard
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20)}`;
}

/** Characters that can't be confused when read aloud or on screen (no 0/O, 1/I/L). */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Short public bill code, e.g. "K7M2QX". */
export function publicCode(length = 6): string {
  const b = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(b, (x) => CODE_ALPHABET[x % CODE_ALPHABET.length]).join('');
}
