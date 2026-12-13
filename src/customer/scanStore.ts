/**
 * Scan & pay in the shop: the shop QR token and the basket of scanned items, both kept on this phone.
 * The basket is separate from the pickup cart, so the two never mix.
 */
import { useSyncExternalStore } from 'react';
import type { CartLine } from './cart';

const TOKEN = 'ckc.scanToken.v1';
const BASKET = 'ckc.scan.v1';
const TOKEN_HOURS = 12;

/** Read the shop token from a scanned QR or opened link: /shop/?in_store=1&t=abc123 */
export function tokenFromQr(text: string): string | null {
  try {
    const u = new URL(text.trim(), 'https://x.invalid');
    if (!/\/shop\/?$/.test(u.pathname)) return null;
    const t = u.searchParams.get('t') ?? '';
    return /^[0-9a-f]{6,32}$/i.test(t) ? t : null;
  } catch { return null; }
}

export function saveToken(token: string) {
  try { localStorage.setItem(TOKEN, JSON.stringify({ token, at: Date.now() })); } catch { /* ignore */ }
}
export function savedToken(): string | null {
  try {
    const v = JSON.parse(localStorage.getItem(TOKEN) ?? 'null') as { token: string; at: number } | null;
    return v && Date.now() - v.at < TOKEN_HOURS * 3_600_000 ? v.token : null;
  } catch { return null; }
}
export function clearToken() {
  try { localStorage.removeItem(TOKEN); } catch { /* ignore */ }
}

/** "4:05" (minutes:seconds) for a countdown; never negative. */
export function countdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function load(): CartLine[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(BASKET) ?? '[]');
    return Array.isArray(v) ? (v as CartLine[]) : [];
  } catch { return []; }
}
let lines: CartLine[] = load();
const listeners = new Set<() => void>();

export function useBasket(): CartLine[] {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => lines);
}
export function setBasket(next: CartLine[] | ((prev: CartLine[]) => CartLine[])) {
  lines = typeof next === 'function' ? next(lines) : next;
  try { localStorage.setItem(BASKET, JSON.stringify(lines)); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}
