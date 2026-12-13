/** The cart, kept on this phone (localStorage) so it survives closing the app or losing signal. */
import { useSyncExternalStore } from 'react';
import type { CartLine } from './cart';

const KEY = 'ckc.cart.v1';

function load(): CartLine[] {
  try {
    const raw = localStorage.getItem(KEY);
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? (v as CartLine[]).filter((l) => l && typeof l.product_id === 'string' && Number.isSafeInteger(l.qty)) : [];
  } catch { return []; }
}

let lines: CartLine[] = load();
const listeners = new Set<() => void>();

export function useCart(): CartLine[] {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => lines);
}
export function cartLines(): CartLine[] { return lines; }

export function setCart(next: CartLine[] | ((prev: CartLine[]) => CartLine[])) {
  lines = typeof next === 'function' ? next(lines) : next;
  try { localStorage.setItem(KEY, JSON.stringify(lines)); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}

// Another tab changed the cart: follow it.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) { lines = load(); listeners.forEach((l) => l()); }
  });
}
