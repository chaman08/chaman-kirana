/**
 * Push notifications on this phone, shared by the owner app and the customer app.
 * The phone asks the browser's push service for an address (a "subscription") and we save that address in the
 * database. The Edge Function sends to it. Nothing here needs a server secret: the VAPID public key is public.
 */

export type PushState = 'unsupported' | 'needs_install' | 'no_key' | 'denied' | 'off' | 'on';

export const vapidKey = (): string => (import.meta.env.VITE_VAPID_PUBLIC_KEY ?? '').trim();

export function isIos(ua: string = typeof navigator === 'undefined' ? '' : navigator.userAgent): boolean {
  return /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1);
}

export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function pushSupported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/** VAPID keys come as URL-safe base64; the browser wants bytes. */
export function urlBase64ToUint8Array(s: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const b64 = (s + pad).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** The service worker, or null if there is none within a few seconds (e.g. in development). */
async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!pushSupported()) return null;
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((r) => setTimeout(() => r(null), 4000)),
  ]);
}

export async function pushState(): Promise<PushState> {
  if (!pushSupported()) return isIos() && !isStandalone() ? 'needs_install' : 'unsupported';
  if (!vapidKey()) return 'no_key';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await registration();
  if (!reg) return 'unsupported';
  const sub = await reg.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

/**
 * Ask permission (must run from a tap), subscribe, and hand the subscription to `save` (the database call).
 * Returns the new state. If saving fails the subscription is kept, so the next tap just saves again.
 */
export async function enablePush(save: (sub: PushSubscriptionJSON) => Promise<unknown>): Promise<PushState> {
  const before = await pushState();
  if (before === 'unsupported' || before === 'needs_install' || before === 'no_key' || before === 'denied') return before;
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return perm === 'denied' ? 'denied' : 'off';
  const reg = await registration();
  if (!reg) return 'unsupported';
  const sub = (await reg.pushManager.getSubscription())
    ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(vapidKey()) });
  await save(sub.toJSON());
  return 'on';
}

export async function disablePush(remove: (endpoint: string) => Promise<unknown>): Promise<PushState> {
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await remove(sub.endpoint).catch(() => undefined);
    await sub.unsubscribe().catch(() => undefined);
  }
  return 'off';
}

/** Call `fn` whenever a push arrives while the app is open, so the screen refreshes at once. Returns an undo. */
export function onPushMessage(fn: (m: { kind: string | null; order_id: string | null }) => void): () => void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return () => undefined;
  const h = (e: MessageEvent) => {
    const d = e.data as { type?: string; kind?: string; order_id?: string } | null;
    if (d?.type === 'ck-push') fn({ kind: d.kind ?? null, order_id: d.order_id ?? null });
  };
  navigator.serviceWorker.addEventListener('message', h);
  return () => navigator.serviceWorker.removeEventListener('message', h);
}
