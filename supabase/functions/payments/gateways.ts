/**
 * Payment gateway adapters: Razorpay and Cashfree. Pure code (Web Crypto + fetch), so the same file runs in the
 * Supabase Edge Function (Deno), in the unit tests (tests/unit/gateways.test.ts) and in the local test cloud.
 *
 * Each adapter can: create a payment at the gateway, give the customer's phone what it needs to open the gateway's
 * payment window, check a webhook's signature, read a webhook, and ask the gateway whether an order was paid.
 * Keys come only from server-side secrets (env); nothing secret is ever sent to the phone.
 */

export interface Env { get(name: string): string | undefined }
type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** What payment_start() returns (0009_payments.sql). */
export interface StartInfo {
  payment_id: string; gateway: 'razorpay' | 'cashfree'; amount: number; order_id: string; order_no: string;
  kind: 'pickup' | 'self_checkout'; name: string; phone: string; shop_name: string;
  gateway_order_id: string | null; checkout_ref: string | null;
}
export interface Created { gatewayOrderId: string; checkoutRef: string | null }
export interface PaidEvent { type: 'paid'; gatewayOrderId: string; paymentId: string; amount: number; method: string }
export interface FailedEvent { type: 'failed'; gatewayOrderId: string; reason: string }
export type GatewayEvent = PaidEvent | FailedEvent | null;

export interface Gateway {
  /** Are this gateway's secrets set on the server? */
  configured(env: Env): boolean;
  /** Test keys / sandbox (no real money). */
  testMode(env: Env): boolean;
  createOrder(info: StartInfo, env: Env, fetchFn: Fetch): Promise<Created>;
  /** What the phone needs to open the payment window. Public values only. */
  checkout(info: StartInfo, created: Created, env: Env): Record<string, unknown>;
  verifyWebhook(rawBody: string, headers: Headers, env: Env): Promise<boolean>;
  parseWebhook(body: unknown): GatewayEvent;
  fetchPaid(gatewayOrderId: string, env: Env, fetchFn: Fetch): Promise<PaidEvent | null>;
}

export class GatewayError extends Error {
  code = 'gateway_error';
  constructor(message: string) { super(message); }
}

// ---------------------------------------------------------------- small helpers

export async function hmacSha256(key: string, message: string): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(message)));
}
export const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
export const toBase64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));

/** Compare without stopping at the first difference (so timing gives nothing away). */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const paise = (n: unknown): number | null => {
  const v = typeof n === 'string' ? Number(n) : n;
  return typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : null;
};
/** Cashfree sends rupees with decimals: 43.5 → 4350 paise. */
const rupeesToPaise = (n: unknown): number | null => {
  const v = typeof n === 'string' ? Number(n) : n;
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v * 100) : null;
};
const str = (v: unknown, max = 80): string => (typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, max) : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

async function gatewayJson(res: Response, who: string): Promise<unknown> {
  const text = await res.text();
  if (!res.ok) throw new GatewayError(`${who} said ${res.status}: ${text.slice(0, 200)}`);
  try { return JSON.parse(text); } catch { throw new GatewayError(`${who} sent something unreadable`); }
}

// ---------------------------------------------------------------- Razorpay
// Secrets: RAZORPAY_KEY_ID (rzp_test_… or rzp_live_…), RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET.
// Webhook (Razorpay dashboard → Webhooks): events order.paid, payment.captured, payment.failed.
// Docs: https://razorpay.com/docs/api/orders/ and https://razorpay.com/docs/webhooks/validate-test/

const RZP = 'https://api.razorpay.com/v1';
const rzpAuth = (env: Env) => 'Basic ' + btoa(`${env.get('RAZORPAY_KEY_ID')}:${env.get('RAZORPAY_KEY_SECRET')}`);

function rzpPayment(p: Record<string, unknown>): PaidEvent | null {
  const amount = paise(p.amount);
  const gatewayOrderId = str(p.order_id);
  const paymentId = str(p.id);
  if (!amount || !gatewayOrderId || !paymentId) return null;
  return { type: 'paid', gatewayOrderId, paymentId, amount, method: str(p.method, 30) };
}

export const razorpay: Gateway = {
  configured: (env) => !!(env.get('RAZORPAY_KEY_ID') && env.get('RAZORPAY_KEY_SECRET') && env.get('RAZORPAY_WEBHOOK_SECRET')),
  testMode: (env) => (env.get('RAZORPAY_KEY_ID') ?? '').startsWith('rzp_test_'),

  async createOrder(info, env, fetchFn) {
    const res = await fetchFn(`${RZP}/orders`, {
      method: 'POST',
      headers: { Authorization: rzpAuth(env), 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: info.amount, currency: 'INR', receipt: info.payment_id, notes: { order_no: info.order_no, payment_id: info.payment_id } }),
    });
    const j = obj(await gatewayJson(res, 'Razorpay'));
    const id = str(j.id);
    if (!id) throw new GatewayError('Razorpay did not return an order id');
    return { gatewayOrderId: id, checkoutRef: null };
  },

  checkout: (info, created, env) => ({
    gateway: 'razorpay', key: env.get('RAZORPAY_KEY_ID'), order_id: created.gatewayOrderId, amount: info.amount, currency: 'INR',
    name: info.shop_name, description: info.order_no, prefill: { name: info.name, contact: info.phone },
  }),

  async verifyWebhook(rawBody, headers, env) {
    const sig = headers.get('x-razorpay-signature') ?? '';
    const secret = env.get('RAZORPAY_WEBHOOK_SECRET');
    if (!sig || !secret) return false;
    return safeEqual(toHex(await hmacSha256(secret, rawBody)), sig);
  },

  parseWebhook(body) {
    const b = obj(body);
    const p = obj(obj(obj(b.payload).payment).entity);
    if (b.event === 'order.paid' || b.event === 'payment.captured') return rzpPayment(p);
    if (b.event === 'payment.failed' && str(p.order_id)) {
      return { type: 'failed', gatewayOrderId: str(p.order_id), reason: str(p.error_description, 200) || 'Payment failed' };
    }
    return null;
  },

  async fetchPaid(gatewayOrderId, env, fetchFn) {
    const res = await fetchFn(`${RZP}/orders/${encodeURIComponent(gatewayOrderId)}/payments`, { headers: { Authorization: rzpAuth(env) } });
    const items = obj(await gatewayJson(res, 'Razorpay')).items;
    for (const p of Array.isArray(items) ? items : []) {
      const e = obj(p);
      if (e.status === 'captured') return rzpPayment({ ...e, order_id: e.order_id ?? gatewayOrderId });
    }
    return null;
  },
};

// ---------------------------------------------------------------- Cashfree
// Secrets: CASHFREE_APP_ID, CASHFREE_SECRET_KEY, CASHFREE_ENV ("production" for real money; anything else = sandbox).
// The webhook address is sent with each order (order_meta.notify_url), so no dashboard setup is needed for it.
// Docs: https://www.cashfree.com/docs/api-reference/payments/latest/orders/create
//       https://www.cashfree.com/docs/payments/online/webhooks/signature-verification

const CF_VERSION = '2023-08-01';
const cfBase = (env: Env) => (env.get('CASHFREE_ENV') === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg');
const cfHeaders = (env: Env) => ({
  'x-client-id': env.get('CASHFREE_APP_ID') ?? '', 'x-client-secret': env.get('CASHFREE_SECRET_KEY') ?? '',
  'x-api-version': CF_VERSION, 'Content-Type': 'application/json', Accept: 'application/json',
});

function cfPayment(p: Record<string, unknown>, gatewayOrderId: string): PaidEvent | null {
  const amount = rupeesToPaise(p.payment_amount);
  const paymentId = str(p.cf_payment_id);
  if (!amount || !paymentId || !gatewayOrderId) return null;
  return { type: 'paid', gatewayOrderId, paymentId, amount, method: str(p.payment_group, 30) };
}

export const cashfree: Gateway = {
  configured: (env) => !!(env.get('CASHFREE_APP_ID') && env.get('CASHFREE_SECRET_KEY')),
  testMode: (env) => env.get('CASHFREE_ENV') !== 'production',

  async createOrder(info, env, fetchFn) {
    const fnUrl = (env.get('SUPABASE_URL') ?? '').replace(/\/$/, '') + '/functions/v1/payments/webhook/cashfree';
    const res = await fetchFn(`${cfBase(env)}/orders`, {
      method: 'POST', headers: cfHeaders(env),
      body: JSON.stringify({
        order_id: info.payment_id, order_amount: info.amount / 100, order_currency: 'INR', order_note: info.order_no,
        customer_details: { customer_id: `ck_${info.phone}`, customer_phone: info.phone, customer_name: info.name },
        ...(fnUrl.startsWith('https://') ? { order_meta: { notify_url: fnUrl } } : {}),
      }),
    });
    const j = obj(await gatewayJson(res, 'Cashfree'));
    const session = str(j.payment_session_id, 400);
    if (!session) throw new GatewayError('Cashfree did not return a payment session');
    return { gatewayOrderId: str(j.order_id) || info.payment_id, checkoutRef: session };
  },

  checkout: (_info, created, env) => ({
    gateway: 'cashfree', mode: env.get('CASHFREE_ENV') === 'production' ? 'production' : 'sandbox', payment_session_id: created.checkoutRef,
  }),

  async verifyWebhook(rawBody, headers, env) {
    const sig = headers.get('x-webhook-signature') ?? '';
    const ts = headers.get('x-webhook-timestamp') ?? '';
    const secret = env.get('CASHFREE_SECRET_KEY');
    if (!sig || !ts || !secret) return false;
    return safeEqual(toBase64(await hmacSha256(secret, ts + rawBody)), sig);
  },

  parseWebhook(body) {
    const b = obj(body);
    const d = obj(b.data);
    const gatewayOrderId = str(obj(d.order).order_id);
    const p = obj(d.payment);
    if (b.type === 'PAYMENT_SUCCESS_WEBHOOK' && p.payment_status === 'SUCCESS') return cfPayment(p, gatewayOrderId);
    if (b.type === 'PAYMENT_FAILED_WEBHOOK' && gatewayOrderId) {
      return { type: 'failed', gatewayOrderId, reason: str(p.payment_message, 200) || 'Payment failed' };
    }
    return null;
  },

  async fetchPaid(gatewayOrderId, env, fetchFn) {
    const res = await fetchFn(`${cfBase(env)}/orders/${encodeURIComponent(gatewayOrderId)}/payments`, { headers: cfHeaders(env) });
    const list = await gatewayJson(res, 'Cashfree');
    for (const p of Array.isArray(list) ? list : []) {
      const e = obj(p);
      if (e.payment_status === 'SUCCESS') return cfPayment(e, gatewayOrderId);
    }
    return null;
  },
};

export const GATEWAYS: Record<string, Gateway> = { razorpay, cashfree };
