// A pretend Supabase on your own computer, for trying the apps and for the automatic end-to-end tests.
// It runs the real migration files on PGlite (Postgres in WebAssembly, in memory: everything is lost when it stops)
// and answers the few web addresses the apps use:
//   POST /rest/v1/rpc/<function>       database functions, run as anon / signed-in user, exactly like Supabase
//   POST /auth/v1/signup               email + password sign-up (or a guest sign-in when no email is sent)
//   POST /auth/v1/token?grant_type=…   password sign-in and token refresh
//   GET  /auth/v1/user, POST /auth/v1/logout
// It is NOT secure (tokens are not signed) and must never face the internet. It listens on 127.0.0.1 only.
//
// Usage:  node scripts/local-cloud.mjs [--port 54321]
// Then build or run the apps with  VITE_SUPABASE_URL=http://127.0.0.1:54321  VITE_SUPABASE_ANON_KEY=local-anon-key
import { PGlite } from '@electric-sql/pglite';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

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

async function callRpc(fn, args, claims) {
  const names = Object.keys(args ?? {});
  if (!names.every((n) => /^[a-z_][a-z0-9_]*$/.test(n))) throw Object.assign(new Error('bad argument name'), { code: '42601' });
  const sql = `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as r`;
  const params = names.map((n) => { const v = args[n]; return v !== null && typeof v === 'object' ? JSON.stringify(v) : v; });
  return pg.transaction(async (tx) => {
    if (claims) {
      await tx.exec('set local role authenticated');
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    } else {
      await tx.exec(`set local role anon; set local request.jwt.claims = '{"role":"anon"}'`);
    }
    return (await tx.query(sql, params)).rows[0]?.r ?? null;
  });
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'apikey, authorization, content-type, x-client-info, x-supabase-api-version, prefer, accept-profile, content-profile, x-retry-count',
  'Access-Control-Max-Age': '600',
};

function send(res, status, body) {
  res.writeHead(status, { ...CORS, 'Content-Type': 'application/json' });
  res.end(body === undefined ? '' : JSON.stringify(body));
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
    if (req.headers.apikey !== ANON_KEY && url.pathname !== '/health') return send(res, 401, { message: 'Invalid API key' });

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
    // Tests only: throw everything away and start with an empty cloud.
    if (url.pathname === '/__local/reset' && req.method === 'POST') {
      const old = pg;
      pg = new PGlite({ loadDataDir: template });
      await pg.waitReady;
      await old.close();
      users.clear();
      refreshTokens.clear();
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { message: `Not available in the local cloud: ${req.method} ${url.pathname}` });
  } catch (e) {
    return send(res, 500, { message: String(e?.message ?? e) });
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Local cloud (pretend Supabase, data in memory) on http://127.0.0.1:${PORT}  anon key: ${ANON_KEY}`);
});
