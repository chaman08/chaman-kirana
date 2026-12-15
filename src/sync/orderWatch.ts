/**
 * Watches the cloud for online orders while the owner app is open: every 20 seconds, when the app comes to
 * the front and when the internet returns. A new order plays a loud alert and vibrates.
 * A push notification (phase 5) reaches the phone even when the app is closed, and refreshes this list at once when open.
 */
import { newOrderAlert, unlockAudioOnFirstTouch } from '../features/orders/alert';
import { setOwnerOrders, type JoinRequest } from '../features/orders/orderStore';
import type { Order } from '../lib/orders';
import { onPushMessage } from '../lib/push';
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
    const [orders, scan, joins] = await Promise.all([
      supabaseCloud.rpc<Order[]>('owner_list_orders', { p_group: 'active' }),
      supabaseCloud.rpc<Order[]>('owner_list_orders', { p_group: 'self_checkout' }),
      supabaseCloud.rpc<JoinRequest[]>('owner_join_requests').catch(() => []), // orders must keep working without it
    ]);
    // something to act on: a new pickup order, or a scan & pay customer who says they paid
    const keys = [...orders.filter((o) => o.status === 'placed').map((o) => o.id), ...scan.filter((o) => o.status === 'payment_claimed').map((o) => 'paid:' + o.id), ...joins.map((j) => 'join:' + j.id)];
    const fresh = keys.filter((k) => !seen.has(k));
    keys.forEach((k) => seen.add(k));
    // (orders already waiting when the app opens also deserve a sound)
    if (fresh.length) newOrderAlert();
    setOwnerOrders({ joins, orders, scan, at: Date.now(), error: '' });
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
  onPushMessage(() => void refreshOwnerOrders());
}
