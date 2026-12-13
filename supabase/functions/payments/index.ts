// Supabase Edge Function "payments" (Deno, free tier). The logic is in handler.ts and gateways.ts.
//
// Secrets (set with `npx supabase secrets set …`, see README "Online payments"). Only the ones for the gateway you use:
//   Razorpay: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET
//   Cashfree: CASHFREE_APP_ID, CASHFREE_SECRET_KEY, CASHFREE_ENV=production (leave out for the sandbox)
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
//
// Deploy: npx supabase functions deploy payments --no-verify-jwt
// (--no-verify-jwt because the gateways' webhooks carry no Supabase sign-in; they are checked by their signature,
//  and customers' calls are checked by the database with their own sign-in token.)

import { handlePayments, rpcErrorFrom, type Caller } from './handler.ts';

declare const Deno: { env: { get(name: string): string | undefined }; serve(h: (r: Request) => Promise<Response>): void };

const env = { get: (k: string) => Deno.env.get(k) };

async function rpc<T>(as: Caller, fn: string, args: Record<string, unknown>): Promise<T> {
  const anon = env.get('SUPABASE_ANON_KEY') ?? '';
  const service = env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const key = as === 'service' ? service : anon;
  const res = await fetch(`${env.get('SUPABASE_URL')}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${as === 'service' ? service : as.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  const body: unknown = text ? JSON.parse(text) : null;
  if (!res.ok) throw rpcErrorFrom(res.status, body);
  return body as T;
}

Deno.serve((req) => handlePayments(req, { env, gatewayFetch: (u, i) => fetch(u, i), rpc }));
