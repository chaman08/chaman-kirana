/**
 * The customer's orders, kept on the phone so the order page (with the pickup code) opens even with no signal.
 * Refreshed from the cloud while an order page is open (every 15 s) and on the orders list.
 */
import { useSyncExternalStore } from 'react';
import { isFinal, type Order } from '../lib/orders';
import { rpcAuth } from './auth';

const KEY = 'ckc.orders.v1';
const KEEP = 30;

function load(): Order[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? (v as Order[]) : [];
  } catch { return []; }
}

let orders: Order[] = load();
const listeners = new Set<() => void>();
function emit() {
  try { localStorage.setItem(KEY, JSON.stringify(orders)); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}

export function useOrders(): Order[] {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => orders);
}

export function useOrder(id: string): Order | null {
  const all = useOrders();
  return all.find((o) => o.id === id) ?? null;
}

export function saveOrder(o: Order) {
  orders = [o, ...orders.filter((x) => x.id !== o.id)]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, KEEP);
  emit();
}

export function activeOrders(list: readonly Order[]): Order[] {
  return list.filter((o) => o.kind === 'pickup' && !isFinal(o.status));
}

export async function refreshOrder(id: string): Promise<Order> {
  const o = await rpcAuth<Order>('get_order', { p_order: id });
  saveOrder(o);
  return o;
}

export async function refreshMyOrders(shopId: string): Promise<void> {
  const list = await rpcAuth<Order[]>('get_my_orders', { p_shop: shopId, p_limit: KEEP });
  orders = list;
  emit();
}

// ---------- placing: one request id per cart, so a retry after a network drop never makes a second order

const REQ = 'ckc.req.v1';

export function cartHash(lines: readonly { product_id: string; qty: number }[]): string {
  return lines.map((l) => `${l.product_id}:${l.qty}`).sort().join('|');
}

/** The same cart gets the same id until an order is placed with it. */
export function requestIdFor(hash: string): string {
  try {
    const v = JSON.parse(localStorage.getItem(REQ) ?? 'null') as { id: string; hash: string } | null;
    if (v && v.hash === hash) return v.id;
  } catch { /* ignore */ }
  const id = crypto.randomUUID();
  try { localStorage.setItem(REQ, JSON.stringify({ id, hash })); } catch { /* ignore */ }
  return id;
}

export function clearRequestId() {
  try { localStorage.removeItem(REQ); } catch { /* ignore */ }
}
