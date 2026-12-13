/**
 * Back-in-stock requests ("tell me when it is back"). Kept on the phone too, so the home screen can show
 * "back in stock" from the catalogue alone, even without push notifications.
 */
import { useSyncExternalStore } from 'react';
import { rpcAuth } from './auth';

const KEY = 'ckc.alerts.v1';

function load(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch { return []; }
}

let ids: string[] = load();
const listeners = new Set<() => void>();
function set(next: string[]) {
  ids = next;
  try { localStorage.setItem(KEY, JSON.stringify(ids)); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}

export function useAlerts(): string[] {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => ids);
}

export async function addAlert(shopId: string, productId: string): Promise<void> {
  await rpcAuth('add_stock_alert', { p_shop: shopId, p_product: productId });
  if (!ids.includes(productId)) set([...ids, productId]);
}

export async function removeAlert(shopId: string, productId: string): Promise<void> {
  set(ids.filter((x) => x !== productId));
  await rpcAuth('remove_stock_alert', { p_shop: shopId, p_product: productId }).catch(() => undefined);
}

/** The customer has seen the "back in stock" note: stop showing it (the cloud already marked it done). */
export function dismissAlerts(productIds: readonly string[]) {
  const drop = new Set(productIds);
  set(ids.filter((x) => !drop.has(x)));
}
