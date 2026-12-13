/**
 * Watches the cloud for online orders while the owner app is open: every 20 seconds, when the app comes to
 * the front and when the internet returns. A new order plays a loud alert and vibrates.
 * (Push notifications when the app is closed come in phase 5.)
 */
import { newOrderAlert, unlockAudioOnFirstTouch } from '../features/orders/alert';
import { setOwnerOrders } from '../features/orders/orderStore';
import type { Order } from '../lib/orders';
import { getLink } from './engine';
import { currentSession, friendlyError, supabaseCloud } from './supabaseCloud';

const EVERY_MS = 20_000;
const seen = new Set<string>();
let busy = false;

export async function refreshOwnerOrders(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    if (!(await getLink()) || !(await currentSession())) return;
    const [orders, scan] = await Promise.all([
      supabaseCloud.rpc<Order[]>('owner_list_orders', { p_group: 'active' }),
      supabaseCloud.rpc<Order[]>('owner_list_orders', { p_group: 'self_checkout' }),
    ]);
    // something to act on: a new pickup order, or a scan & pay customer who says they paid
    const keys = [...orders.filter((o) => o.status === 'placed').map((o) => o.id), ...scan.filter((o) => o.status === 'payment_claimed').map((o) => 'paid:' + o.id)];
    const fresh = keys.filter((k) => !seen.has(k));
    keys.forEach((k) => seen.add(k));
    // (orders already waiting when the app opens also deserve a sound)
    if (fresh.length) newOrderAlert();
    setOwnerOrders({ orders, scan, at: Date.now(), error: '' });
  } catch (e) {
    setOwnerOrders({ error: friendlyError(e) });
  } finally {
    busy = false;
  }
}

export function watchOrders(): void {
  unlockAudioOnFirstTouch();
  const tick = () => { if (navigator.onLine && document.visibilityState === 'visible') void refreshOwnerOrders(); };
  tick();
  setInterval(tick, EVERY_MS);
  window.addEventListener('online', tick);
  document.addEventListener('visibilitychange', tick);
}
