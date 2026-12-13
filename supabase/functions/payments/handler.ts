/**
 * The "payments" Edge Function, as plain code that takes its connections from outside (deps). index.ts runs it on
 * Supabase; scripts/local-cloud.mjs runs the very same code against a pretend gateway for the browser tests.
 *
 *   POST /payments/start              {order_id}    customer's sign-in → payment_start, create at the gateway, attach
 *   POST /payments/check              {payment_id}  customer's (or shop's) sign-in → ask the gateway, confirm if paid
 *   POST /payments/webhook/razorpay   raw body, signature checked with RAZORPAY_WEBHOOK_SECRET
 *   POST /payments/webhook/cashfree   raw body, signature checked with CASHFREE_SECRET_KEY
 *   GET  /payments/health             which gateways have keys (yes/no only, never the keys)
 *
 * The phone never decides that something is paid: only a signed webhook or the gateway's own API does.
 */
import { GATEWAYS, GatewayError } from './gateways.ts';
import type { Env, StartInfo } from './gateways.ts';

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
/** "service" = the server's own key; otherwise the caller's sign-in token (so the database checks who they are). */
export type Caller = 'service' | { token: string };

export interface Deps {
  env: Env;
  /** Calls to Razorpay / Cashfree. */
  gatewayFetch: Fetch;
  /** Call a database function. Throws RpcError for "code: message" errors from the database. */
  rpc<T>(as: Caller, fn: string, args: Record<string, unknown>): Promise<T>;
}

export class RpcError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status: number) { super(message); this.code = code; this.status = status; }
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function bearer(req: Request): string | null {
  const t = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  return t || null;
}
async function readJson(req: Request): Promise<Record<string, unknown>> {
  try {
    const v: unknown = await req.json();
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch { return {}; }
}

interface Lookup { payment_id: string; order_id: string; gateway: string; status: string; gateway_order_id: string | null; amount: number }

export async function handlePayments(req: Request, deps: Deps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const path = new URL(req.url).pathname;
  const route = /\/(start|check|health|webhook\/(razorpay|cashfree))\/?$/.exec(path);
  if (!route) return json(404, { code: 'not_found', message: 'Unknown address' });
  const { env } = deps;

  try {
    if (route[1] === 'health' && req.method === 'GET') {
      return json(200, Object.fromEntries(Object.entries(GATEWAYS).map(([k, g]) => [k, { ready: g.configured(env), test: g.configured(env) && g.testMode(env) }])));
    }
    if (req.method !== 'POST') return json(405, { code: 'bad_request', message: 'Use POST' });

    // ---- the gateway tells us about a payment
    if (route[2]) {
      const gw = GATEWAYS[route[2]]!;
      if (!gw.configured(env)) return json(503, { code: 'gateway_unconfigured', message: 'Not set up' });
      const raw = await req.text();
      if (raw.length > 100_000 || !(await gw.verifyWebhook(raw, req.headers, env))) return json(401, { code: 'bad_signature', message: 'Signature does not match' });
      let body: unknown;
      try { body = JSON.parse(raw); } catch { return json(400, { code: 'bad_request', message: 'Not JSON' }); }
      const ev = gw.parseWebhook(body);
      if (!ev) return json(200, { ok: true, ignored: true });
      if (ev.type === 'failed') {
        await deps.rpc('service', 'payment_failed', { p_gateway: route[2], p_gateway_order: ev.gatewayOrderId, p_reason: ev.reason });
        return json(200, { ok: true });
      }
      const r = await deps.rpc('service', 'payment_confirm', {
        p_gateway: route[2], p_gateway_order: ev.gatewayOrderId, p_gateway_payment: ev.paymentId, p_amount: ev.amount, p_method: ev.method,
      });
      return json(200, { ok: true, result: r });
    }

    // ---- the customer's phone
    const token = bearer(req);
    if (!token || token === env.get('SUPABASE_ANON_KEY')) return json(401, { code: 'forbidden', message: 'Sign in first' });
    const body = await readJson(req);

    if (route[1] === 'start') {
      const orderId = String(body.order_id ?? '');
      if (!UUID.test(orderId)) return json(400, { code: 'bad_request', message: 'Which order?' });
      const info = await deps.rpc<StartInfo>({ token }, 'payment_start', { p_order: orderId });
      const gw = GATEWAYS[info.gateway];
      if (!gw || !gw.configured(env)) return json(503, { code: 'gateway_unconfigured', message: 'Online payment is not set up yet. Please pay by UPI.' });
      let created = info.gateway_order_id ? { gatewayOrderId: info.gateway_order_id, checkoutRef: info.checkout_ref } : null;
      if (!created) {
        const c = await gw.createOrder(info, env, deps.gatewayFetch);
        const kept = await deps.rpc<{ gateway_order_id: string; checkout_ref: string | null }>('service', 'payment_attach',
          { p_payment: info.payment_id, p_gateway_order: c.gatewayOrderId, p_checkout_ref: c.checkoutRef });
        created = { gatewayOrderId: kept.gateway_order_id, checkoutRef: kept.checkout_ref };
      }
      return json(200, { payment_id: info.payment_id, test: gw.testMode(env), ...gw.checkout(info, created, env) });
    }

    // check
    const paymentId = String(body.payment_id ?? '');
    if (!UUID.test(paymentId)) return json(400, { code: 'bad_request', message: 'Which payment?' });
    let l = await deps.rpc<Lookup>({ token }, 'payment_lookup', { p_payment: paymentId });
    const gw = GATEWAYS[l.gateway];
    if ((l.status === 'created' || l.status === 'failed') && l.gateway_order_id && gw?.configured(env)) {
      const ev = await gw.fetchPaid(l.gateway_order_id, env, deps.gatewayFetch);
      if (ev) {
        await deps.rpc('service', 'payment_confirm', {
          p_gateway: l.gateway, p_gateway_order: l.gateway_order_id, p_gateway_payment: ev.paymentId, p_amount: ev.amount, p_method: ev.method,
        });
        l = await deps.rpc<Lookup>({ token }, 'payment_lookup', { p_payment: paymentId });
      }
    }
    return json(200, { status: l.status, order_id: l.order_id });
  } catch (e) {
    if (e instanceof RpcError) return json(e.status, { code: e.code, message: e.message });
    if (e instanceof GatewayError) return json(502, { code: e.code, message: 'The payment company did not answer. Please try again, or pay by UPI.' });
    return json(500, { code: 'error', message: 'Something went wrong' });
  }
}

/** Turn a PostgREST error into RpcError ("code: message" from our SQL functions). Used by index.ts and the local cloud. */
export function rpcErrorFrom(status: number, body: unknown): RpcError {
  const msg = body && typeof body === 'object' && 'message' in body ? String((body as { message: unknown }).message) : `Error ${status}`;
  const m = /^([a-z_]+): (.*)$/s.exec(msg);
  if (m) return new RpcError(m[1]!, m[2]!, m[1] === 'not_found' ? 404 : m[1] === 'forbidden' ? 403 : m[1] === 'rate_limited' ? 429 : 400);
  return new RpcError(status === 401 || status === 403 ? 'forbidden' : 'error', msg, status >= 400 ? status : 500);
}
