// A pretend Supabase on your own computer, for trying the apps and for the automatic end-to-end tests.
// It runs the real migration files on PGlite (Postgres in WebAssembly, in memory: everything is lost when it stops)
// and answers the few web addresses the apps use:
//   POST /rest/v1/rpc/<function>       database functions, run as anon / signed-in user, exactly like Supabase
//   POST /auth/v1/signup               email + password sign-up (or a guest sign-in when no email is sent)
//   POST /auth/v1/token?grant_type=…   password sign-in and token refresh
//   GET  /auth/v1/user, POST /auth/v1/logout
//   POST /storage/v1/object/product-images/<path>, DELETE …/product-images, GET …/public/product-images/<path>
//        product photos, kept in memory; who may upload is decided by the real Storage policies (0008)
//   /functions/v1/payments/…           the REAL payments Edge Function code (supabase/functions/payments/handler.ts)
//        with a pretend Razorpay and Cashfree in memory (test keys below; no real money, no internet)
//   POST /__local/gateway/pay {order_id}  tests only: "the customer paid at the gateway" (what a real gateway records)
// It is NOT secure (tokens are not signed) and must never face the internet. It listens on 127.0.0.1 only.
//
// Usage:  node --experimental-strip-types scripts/local-cloud.mjs [--port 54321]   (or: npm run cloud:local)
// Then build or run the apps with  VITE_SUPABASE_URL=http://127.0.0.1:54321  VITE_SUPABASE_ANON_KEY=local-anon-key
import { PGlite } from '@electric-sql/pglite';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
// Node runs the TypeScript Edge Function code directly (--experimental-strip-types).
const { handlePayments, rpcErrorFrom } = await import('../supabase/functions/payments/handler.ts');

const ROOT = join(import.meta.dirname, '..', 'supabase');
const portArg = process.argv.indexOf('--port');
const PORT = Number(portArg > 0 ? process.argv[portArg + 1] : process.env.LOCAL_CLOUD_PORT ?? 54321);
export const ANON_KEY = 'local-anon-key';

// Build the database once, keep a copy, and start from that copy (and again on /__local/reset).
const builder = new PGlite();
await builder.exec(readFileSync(join(ROOT, 'tests', 'supabase-shim.sql'), 'utf8'));
for (const f of readdirSync(join(ROOT, 'migrations')).filter((f) => /^\d{4}_.+\.sql$/.test(f) && !f.endsWith('.down.sql')).sort()) {
  await builder.exec(readFileSync(join(ROOT, 'migrations', f), 'utf8'));
}
const template = await builder.dumpDataDir('none');
await builder.close();
let pg = new PGlite({ loadDataDir: template });
await pg.waitReady;

/** email → { id, password } and refresh token → user id. In memory only. */
const users = new Map();
const refreshTokens = new Map();
/** Storage: "bucket/path" → { type, bytes }. */
const files = new Map();

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function session(user) {
  const now = Math.floor(Date.now() / 1000);
  const claims = { sub: user.id, role: 'authenticated', aud: 'authenticated', email: user.email ?? '', is_anonymous: !user.email, iat: now, exp: now + 3600 };
  const refresh = randomUUID();
  refreshTokens.set(refresh, user);
  return {
    access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(claims)}.local`,
    token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, refresh_token: refresh, user: userJson(user),
  };
}
function userJson(u) {
  return {
    id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email ?? '', is_anonymous: !u.email,
    app_metadata: { provider: u.email ? 'email' : 'anonymous' }, user_metadata: {}, created_at: u.created_at,
    email_confirmed_at: u.email ? u.created_at : null,
  };
}
async function newUser(email, password) {
  const u = { id: randomUUID(), email: email || null, password, created_at: new Date().toISOString() };
  await pg.query('insert into auth.users(id, email, is_anonymous) values ($1, $2, $3)', [u.id, u.email, !u.email]);
  if (u.email) users.set(u.email, u);
  return u;
}

/** Who is calling: null = anon key, otherwise the token's claims. */
function claimsOf(req) {
  const tok = (req.headers.authorization ?? '').replace(/^Bearer /i, '');
  if (!tok || tok === ANON_KEY) return null;
  try { return JSON.parse(Buffer.from(tok.split('.')[1], 'base64url').toString()); } catch { return undefined; }
}

/** The payments function's secrets in this pretend cloud. Test values only. */
export const LOCAL_PAYMENT_SECRETS = {
  RAZORPAY_KEY_ID: 'rzp_test_local', RAZORPAY_KEY_SECRET: 'local-key-secret', RAZORPAY_WEBHOOK_SECRET: 'local-webhook-secret',
  CASHFREE_APP_ID: 'cf_local', CASHFREE_SECRET_KEY: 'local-cf-secret', CASHFREE_ENV: 'sandbox',
};
/** A pretend payment company: gateway order id → { gateway, amount, payments }. */
const gatewayOrders = new Map();
async function gatewayFetch(url, init = {}) {
  const u = new URL(url);
  const method = init.method ?? 'GET';
  const body = init.body ? JSON.parse(String(init.body)) : null;
  const headers = init.headers ?? {};
  if (u.hostname === 'api.razorpay.com') {
    const auth = 'Basic ' + Buffer.from(`${LOCAL_PAYMENT_SECRETS.RAZORPAY_KEY_ID}:${LOCAL_PAYMENT_SECRETS.RAZORPAY_KEY_SECRET}`).toString('base64');
    if (headers.Authorization !== auth) return Response.json({ error: { description: 'Authentication failed' } }, { status: 401 });
    if (method === 'POST' && u.pathname === '/v1/orders') {
      const id = 'order_local' + randomUUID().replace(/-/g, '').slice(0, 10);
      gatewayOrders.set(id, { gateway: 'razorpay', amount: body.amount, payments: [] });
      return Response.json({ id, amount: body.amount, currency: 'INR', receipt: body.receipt, status: 'created' });
    }
    const m = /^\/v1\/orders\/([^/]+)\/payments$/.exec(u.pathname);
    if (m) return Response.json({ items: gatewayOrders.get(decodeURIComponent(m[1]))?.payments ?? [] });
  }
  if (u.hostname === 'sandbox.cashfree.com') {
    if (headers['x-client-secret'] !== LOCAL_PAYMENT_SECRETS.CASHFREE_SECRET_KEY) return Response.json({ message: 'authentication Failed' }, { status: 401 });
    if (method === 'POST' && u.pathname === '/pg/orders') {
      gatewayOrders.set(body.order_id, { gateway: 'cashfree', amount: Math.round(body.order_amount * 100), payments: [] });
      return Response.json({ order_id: body.order_id, payment_session_id: 'session_local_' + randomUUID().slice(0, 8), order_status: 'ACTIVE' });
    }
    const m = /^\/pg\/orders\/([^/]+)\/payments$/.exec(u.pathname);
    if (m) return Response.json(gatewayOrders.get(decodeURIComponent(m[1]))?.payments ?? []);
  }
  return Response.json({ message: `Not in the pretend gateway: ${method} ${url}` }, { status: 404 });
}
/** Tests: the customer paid (optionally a different amount) at the pretend gateway. */
function gatewayPay(orderId, amount) {
  const o = gatewayOrders.get(orderId);
  if (!o) return null;
  const paid = amount ?? o.amount;
  if (o.gateway === 'razorpay') {
    const p = { id: 'pay_local' + randomUUID().replace(/-/g, '').slice(0, 10), order_id: orderId, amount: paid, currency: 'INR', status: 'captured', method: 'upi' };
    o.payments.push(p);
    return { gateway: 'razorpay', payment_id: p.id, order_id: orderId, amount: paid, entity: p };
  }
  const p = { cf_payment_id: String(Date.now()), payment_status: 'SUCCESS', payment_amount: paid / 100, payment_group: 'upi' };
  o.payments.push(p);
  return { gateway: 'cashfree', payment_id: p.cf_payment_id, order_id: orderId, amount: paid, entity: p };
}

async function callRpc(fn, args, claims) {
  const names = Object.keys(args ?? {});
  if (!names.every((n) => /^[a-z_][a-z0-9_]*$/.test(n))) throw Object.assign(new Error('bad argument name'), { code: '42601' });
  const sql = `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as r`;
  const params = names.map((n) => { const v = args[n]; return v !== null && typeof v === 'object' ? JSON.stringify(v) : v; });
  return pg.transaction(async (tx) => {
    if (claims === 'service') {
      await tx.exec(`set local role service_role; set local request.jwt.claims = '{"role":"service_role"}'`);
    } else if (claims) {
      await tx.exec('set local role authenticated');
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    } else {
      await tx.exec(`set local role anon; set local request.jwt.claims = '{"role":"anon"}'`);
    }
    return (await tx.query(sql, params)).rows[0]?.r ?? null;
  });
}

/** What the payments function gets on Supabase, here: database calls as the customer or as the server, and the pretend gateway. */
const paymentDeps = {
  env: { get: (k) => ({ ...LOCAL_PAYMENT_SECRETS, SUPABASE_URL: `http://127.0.0.1:${PORT}`, SUPABASE_ANON_KEY: ANON_KEY })[k] },
  gatewayFetch,
  async rpc(as, fn, args) {
    let claims = 'service';
    if (as !== 'service') {
      claims = claimsOf({ headers: { authorization: `Bearer ${as.token}` } });
      if (!claims) throw rpcErrorFrom(401, { message: 'JWT invalid' });
    }
    try { return await callRpc(fn, args, claims); }
    catch (e) { throw rpcErrorFrom(e.code === '42501' ? 403 : 400, { message: e.message }); }
  },
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'apikey, authorization, content-type, x-client-info, x-supabase-api-version, prefer, accept-profile, content-profile, x-retry-count, x-upsert, cache-control, x-metadata',
  'Access-Control-Max-Age': '600',
};

function send(res, status, body) {
  res.writeHead(status, { ...CORS, 'Content-Type': 'application/json' });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

async function readRaw(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks);
}

/** Run SQL as the caller (anon or signed-in user), so row level security applies exactly as in Supabase. */
async function asCaller(claims, fn) {
  return pg.transaction(async (tx) => {
    if (claims) {
      await tx.exec('set local role authenticated');
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    } else {
      await tx.exec(`set local role anon; set local request.jwt.claims = '{"role":"anon"}'`);
    }
    return fn(tx);
  });
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const text = Buffer.concat(chunks).toString();
  return text ? JSON.parse(text) : {};
}

createServer(async (req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); res.end(); return; }
  const url = new URL(req.url ?? '/', 'http://x');
  try {
    // Public photos are fetched by <img> tags, which send no key (same as Supabase).
    const pub = /^\/storage\/v1\/object\/public\/([a-z0-9-]+)\/(.+)$/.exec(url.pathname);
    if (pub && req.method === 'GET') {
      const f = files.get(`${pub[1]}/${decodeURIComponent(pub[2])}`);
      if (!f) return send(res, 404, { message: 'Object not found' });
      res.writeHead(200, { ...CORS, 'Content-Type': f.type, 'Cache-Control': 'max-age=60' });
      res.end(f.bytes);
      return;
    }
    // Edge Functions deployed with --no-verify-jwt take calls without a key (gateway webhooks); the function checks them itself.
    if (url.pathname.startsWith('/functions/v1/payments/')) {
      const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readRaw(req);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      const out = await handlePayments(new Request(`http://127.0.0.1:${PORT}${req.url}`, { method: req.method, headers, body }), paymentDeps);
      res.writeHead(out.status, Object.fromEntries(out.headers));
      res.end(await out.text());
      return;
    }
    if (req.headers.apikey !== ANON_KEY && url.pathname !== '/health') return send(res, 401, { message: 'Invalid API key' });

    const up = /^\/storage\/v1\/object\/([a-z0-9-]+)\/(.+)$/.exec(url.pathname);
    if (up && (req.method === 'POST' || req.method === 'PUT')) {
      const claims = claimsOf(req);
      if (claims === undefined) return send(res, 401, { statusCode: '401', error: 'Unauthorized', message: 'JWT invalid' });
      const [bucket, name] = [up[1], decodeURIComponent(up[2])];
      const raw = await readRaw(req);
      let type = String(req.headers['content-type'] ?? '');
      let bytes = raw;
      if (type.startsWith('multipart/form-data')) {
        const form = await new Request('http://x', { method: 'POST', headers: { 'content-type': type }, body: raw }).formData();
        const file = [...form.values()].find((v) => typeof v !== 'string');
        if (!file) return send(res, 400, { statusCode: '400', error: 'Bad Request', message: 'No file' });
        type = file.type; bytes = Buffer.from(await file.arrayBuffer());
      }
      const b = (await pg.query('select file_size_limit, allowed_mime_types from storage.buckets where id = $1', [bucket])).rows[0];
      if (!b) return send(res, 404, { statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' });
      if (b.allowed_mime_types && !b.allowed_mime_types.includes(type)) return send(res, 415, { statusCode: '415', error: 'invalid_mime_type', message: `mime type ${type} is not supported` });
      if (b.file_size_limit && bytes.length > Number(b.file_size_limit)) return send(res, 413, { statusCode: '413', error: 'Payload too large', message: 'The object exceeded the maximum allowed size' });
      try {
        await asCaller(claims, (tx) => tx.query('insert into storage.objects(bucket_id, name) values ($1, $2)', [bucket, name]));
      } catch (e) {
        return send(res, 403, { statusCode: '403', error: 'Unauthorized', message: String(e.message) });
      }
      files.set(`${bucket}/${name}`, { type, bytes });
      return send(res, 200, { Id: randomUUID(), Key: `${bucket}/${name}` });
    }
    // A private file: only for callers who may see its row (same as Supabase).
    if (up && req.method === 'GET') {
      const claims = claimsOf(req);
      if (claims === undefined) return send(res, 401, { message: 'JWT invalid' });
      const name = decodeURIComponent(up[2]), f = files.get(`${up[1]}/${name}`);
      const seen = await asCaller(claims, (tx) => tx.query('select 1 from storage.objects where bucket_id = $1 and name = $2', [up[1], name]));
      if (!f || !seen.rows.length) return send(res, 400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
      res.writeHead(200, { ...CORS, 'Content-Type': f.type });
      res.end(f.bytes);
      return;
    }
    const del = /^\/storage\/v1\/object\/([a-z0-9-]+)$/.exec(url.pathname);
    if (del && req.method === 'DELETE') {
      const claims = claimsOf(req);
      if (claims === undefined) return send(res, 401, { message: 'JWT invalid' });
      const { prefixes = [] } = await readBody(req);
      const gone = await asCaller(claims, (tx) => tx.query('delete from storage.objects where bucket_id = $1 and name = any($2) returning name', [del[1], prefixes]));
      for (const r of gone.rows) files.delete(`${del[1]}/${r.name}`);
      return send(res, 200, gone.rows.map((r) => ({ name: r.name, bucket_id: del[1] })));
    }

    const rpcMatch = /^\/rest\/v1\/rpc\/([a-z_][a-z0-9_]*)$/.exec(url.pathname);
    if (rpcMatch && req.method === 'POST') {
      const claims = claimsOf(req);
      if (claims === undefined) return send(res, 401, { code: 'PGRST301', message: 'JWT invalid' });
      try {
        return send(res, 200, await callRpc(rpcMatch[1], await readBody(req), claims));
      } catch (e) {
        const code = e.code ?? 'XX000';
        const status = code === '42501' ? (claims ? 403 : 401) : code === '42883' ? 404 : 400;
        return send(res, status, { code, message: e.message, details: e.detail ?? null, hint: e.hint ?? null });
      }
    }

    if (url.pathname === '/auth/v1/signup' && req.method === 'POST') {
      const { email, password } = await readBody(req);
      if (!email) return send(res, 200, session(await newUser(null, null))); // guest (anonymous) sign-in
      if (users.has(email)) return send(res, 422, { code: 'user_already_exists', msg: 'User already registered', message: 'User already registered' });
      if (!password || password.length < 6) return send(res, 422, { code: 'weak_password', msg: 'Password should be at least 6 characters', message: 'Password should be at least 6 characters' });
      return send(res, 200, session(await newUser(email, password)));
    }
    if (url.pathname === '/auth/v1/token' && req.method === 'POST') {
      const body = await readBody(req);
      if (url.searchParams.get('grant_type') === 'password') {
        const u = users.get(body.email);
        if (!u || u.password !== body.password) return send(res, 400, { code: 'invalid_credentials', error: 'invalid_grant', error_description: 'Invalid login credentials', msg: 'Invalid login credentials' });
        return send(res, 200, session(u));
      }
      if (url.searchParams.get('grant_type') === 'refresh_token') {
        const u = refreshTokens.get(body.refresh_token);
        if (!u) return send(res, 400, { code: 'refresh_token_not_found', error: 'invalid_grant', msg: 'Invalid Refresh Token' });
        return send(res, 200, session(u));
      }
      return send(res, 400, { msg: 'unsupported grant_type' });
    }
    if (url.pathname === '/auth/v1/user' && req.method === 'GET') {
      const c = claimsOf(req);
      const u = c && [...refreshTokens.values()].find((x) => x.id === c.sub);
      return u ? send(res, 200, userJson(u)) : send(res, 401, { msg: 'not signed in' });
    }
    if (url.pathname === '/auth/v1/logout' && req.method === 'POST') { res.writeHead(204, CORS); res.end(); return; }
    if (url.pathname === '/health') return send(res, 200, { ok: true });
    if (url.pathname === '/__local/gateway/pay' && req.method === 'POST') {
      const { order_id, amount } = await readBody(req);
      const r = gatewayPay(order_id, amount);
      return r ? send(res, 200, r) : send(res, 404, { message: 'No such gateway order' });
    }
    // Tests only: this order's time runs out now (as if its pickup time and grace period had passed), and the
    // scheduler's expiry job runs. Used to make "missed pickups" without waiting hours.
    if (url.pathname === '/__local/expire' && req.method === 'POST') {
      const { order_id } = await readBody(req);
      await pg.query(`update public.orders set expires_at = now() - interval '1 minute' where id = $1`, [order_id]);
      const r = await pg.query('select private.expire_due() as n');
      return send(res, 200, { expired: r.rows[0].n });
    }
    // Tests only: throw everything away and start with an empty cloud.
    if (url.pathname === '/__local/reset' && req.method === 'POST') {
      const old = pg;
      pg = new PGlite({ loadDataDir: template });
      await pg.waitReady;
      await old.close();
      users.clear();
      refreshTokens.clear();
      files.clear();
      gatewayOrders.clear();
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { message: `Not available in the local cloud: ${req.method} ${url.pathname}` });
  } catch (e) {
    return send(res, 500, { message: String(e?.message ?? e) });
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Local cloud (pretend Supabase, data in memory) on http://127.0.0.1:${PORT}  anon key: ${ANON_KEY}`);
});
