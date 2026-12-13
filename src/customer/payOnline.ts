/**
 * "Pay online" through the shop's payment gateway (Razorpay or Cashfree), phase 8.
 *
 * The phone only opens the gateway's own payment window. Whether the money arrived is decided on the server
 * (supabase/functions/payments): it asks the gateway itself or checks the gateway's signed message. So nothing
 * the phone says can mark an order as paid. The gateway's script is loaded from its own site only when the
 * customer taps "Pay online", so it costs nothing on every other screen.
 */
import { ApiError, apiBase } from './api';
import { session } from './auth';

const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

interface RazorpayCheckout { gateway: 'razorpay'; payment_id: string; test: boolean; key: string; order_id: string; amount: number; currency: string; name: string; description: string; prefill: { name: string; contact: string } }
interface CashfreeCheckout { gateway: 'cashfree'; payment_id: string; test: boolean; mode: 'sandbox' | 'production'; payment_session_id: string }
type Checkout = RazorpayCheckout | CashfreeCheckout;

/** paid = the server confirmed it; pending = not confirmed (yet); closed = the customer left the payment window; refund = money came but can't be used. */
export type PayResult = 'paid' | 'pending' | 'closed' | 'refund';

declare global {
  interface Window {
    Razorpay?: new (o: Record<string, unknown>) => { open(): void; on(ev: string, cb: (r: unknown) => void): void };
    Cashfree?: (o: { mode: string }) => { checkout(o: Record<string, unknown>): Promise<{ error?: unknown; paymentDetails?: unknown; redirect?: boolean }> };
  }
}

async function call<T>(route: 'start' | 'check', body: Record<string, unknown>): Promise<T> {
  if (!apiBase || !KEY) throw new ApiError('unconfigured', 'This app is not connected to the shop yet.');
  const s = await session();
  let res: Response;
  try {
    res = await fetch(`${apiBase}/functions/v1/payments/${route}`, {
      method: 'POST',
      headers: { apikey: KEY, Authorization: `Bearer ${s.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError('offline', 'No internet connection');
  }
  const j = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
  if (!res.ok) {
    // Our own codes are lower_case; anything else (function not deployed, …) means online payment isn't available.
    const code = j.code && /^[a-z_]+$/.test(j.code) ? j.code : 'pay_unavailable';
    throw new ApiError(code, j.message ?? `Error ${res.status}`, res.status);
  }
  return j as T;
}

const scripts = new Map<string, Promise<void>>();
function loadScript(src: string): Promise<void> {
  let p = scripts.get(src);
  if (!p) {
    p = new Promise<void>((resolve, reject) => {
      const el = document.createElement('script');
      el.src = src;
      el.async = true;
      el.onload = () => resolve();
      el.onerror = () => { scripts.delete(src); reject(new ApiError('pay_unavailable', 'Could not load the payment page')); };
      document.head.appendChild(el);
    });
    scripts.set(src, p);
  }
  return p;
}

// The attempt is remembered on the phone, so that if the phone reloads the page while the customer is in the UPI app,
// the order page can still ask the server about it when they come back.
const memKey = (orderId: string) => `ckc.pay.${orderId}`;
export function rememberedPayment(orderId: string): string | null {
  try { return localStorage.getItem(memKey(orderId)); } catch { return null; }
}
function remember(orderId: string, paymentId: string | null) {
  try { if (paymentId) localStorage.setItem(memKey(orderId), paymentId); else localStorage.removeItem(memKey(orderId)); } catch { /* ignore */ }
}

/** Opens the gateway's window; true when it reports success (still checked on the server). */
function openRazorpay(c: RazorpayCheckout): Promise<boolean> {
  return new Promise((resolve, reject) => {
    if (!window.Razorpay) { reject(new ApiError('pay_unavailable', 'Payment page did not load')); return; }
    const rz = new window.Razorpay({
      key: c.key, order_id: c.order_id, amount: c.amount, currency: c.currency, name: c.name, description: c.description,
      prefill: c.prefill, theme: { color: '#9a3412' },
      handler: () => resolve(true),
      modal: { ondismiss: () => resolve(false), confirm_close: true },
    });
    rz.open();
  });
}
async function openCashfree(c: CashfreeCheckout): Promise<boolean> {
  if (!window.Cashfree) throw new ApiError('pay_unavailable', 'Payment page did not load');
  const r = await window.Cashfree({ mode: c.mode }).checkout({ paymentSessionId: c.payment_session_id, redirectTarget: '_modal' });
  return !r?.error && !!r?.paymentDetails;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Ask the server whether this order's last online payment went through. */
export async function checkPayment(orderId: string, tries = 1): Promise<PayResult> {
  const id = rememberedPayment(orderId);
  if (!id) return 'closed';
  for (let i = 0; i < tries; i++) {
    const r = await call<{ status: string }>('check', { payment_id: id });
    if (r.status === 'paid') { remember(orderId, null); return 'paid'; }
    if (r.status === 'refund_needed' || r.status === 'refunded') { remember(orderId, null); return 'refund'; }
    if (i < tries - 1) await sleep(2500);
  }
  return 'pending';
}

/** The whole "Pay online" tap: start, open the gateway's window, then let the server confirm. */
export async function payOnline(orderId: string, onOpening?: (test: boolean) => void): Promise<PayResult> {
  const c = await call<Checkout>('start', { order_id: orderId });
  remember(orderId, c.payment_id);
  onOpening?.(c.test);
  let finished: boolean;
  if (c.gateway === 'razorpay') {
    await loadScript('https://checkout.razorpay.com/v1/checkout.js');
    finished = await openRazorpay(c);
  } else {
    await loadScript('https://sdk.cashfree.com/js/v3/cashfree.js');
    finished = await openCashfree(c);
  }
  // Even when the window says "closed", the money may have gone (UPI apps sometimes return late): always ask once.
  const r = await checkPayment(orderId, finished ? 5 : 1);
  return r === 'pending' && !finished ? 'closed' : r;
}
