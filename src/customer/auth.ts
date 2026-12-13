/**
 * Customer sign-in. Every customer first gets a guest account (Supabase anonymous sign-in): no password,
 * no OTP, nothing to type. Name and phone are saved with it at the first order. Later (phase 5) the same
 * account can be upgraded to Google, and the server is ready for phone OTP (see CUSTOMER_PLAN.md §6).
 * Uses plain fetch against Supabase Auth, so the customer app never loads the Supabase library.
 */
import { ApiError, apiBase, rpc } from './api';

const KEY = 'ckc.auth.v1';
const ANON = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

interface Stored { access_token: string; refresh_token: string; expires_at: number; user_id: string }

function load(): Stored | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Stored | null;
    return v && v.access_token && v.refresh_token ? v : null;
  } catch { return null; }
}
function save(s: Stored | null) {
  try { if (s) localStorage.setItem(KEY, JSON.stringify(s)); else localStorage.removeItem(KEY); } catch { /* ignore */ }
}

async function authCall(path: string, body: unknown): Promise<Stored> {
  if (!apiBase || !ANON) throw new ApiError('unconfigured', 'This app is not connected to the shop yet.');
  let res: Response;
  try {
    res = await fetch(`${apiBase}/auth/v1/${path}`, {
      method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError('offline', 'No internet connection');
  }
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const msg = String(j.msg ?? j.error_description ?? j.message ?? `Error ${res.status}`);
    throw new ApiError(res.status === 429 ? 'rate_limited' : 'auth', msg, res.status);
  }
  const user = j.user as { id: string } | undefined;
  return {
    access_token: String(j.access_token), refresh_token: String(j.refresh_token),
    expires_at: Number(j.expires_at ?? Math.floor(Date.now() / 1000) + Number(j.expires_in ?? 3600)), user_id: user?.id ?? '',
  };
}

let pending: Promise<Stored> | null = null;

/** A valid session: the saved one, refreshed if it is about to run out, or a new guest account. */
export function session(): Promise<Stored> {
  pending ??= (async () => {
    try {
      const s = load();
      if (s && s.expires_at - 60 > Date.now() / 1000) return s;
      if (s) {
        try {
          const r = await authCall('token?grant_type=refresh_token', { refresh_token: s.refresh_token });
          save(r);
          return r;
        } catch (e) {
          if (e instanceof ApiError && e.code === 'offline') throw e;
          // refresh token no longer valid: fall through to a new guest account
        }
      }
      const r = await authCall('signup', { data: {} });
      save(r);
      return r;
    } finally {
      pending = null;
    }
  })();
  return pending;
}

export function hasSession(): boolean { return load() !== null; }

/** Call a database function as this customer. Retries once with a fresh token if the old one was refused. */
export async function rpcAuth<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const s = await session();
  try {
    return await rpc<T>(fn, args, { token: s.access_token });
  } catch (e) {
    if (e instanceof ApiError && (e.status === 401 || e.code === 'PGRST301')) {
      save({ ...s, expires_at: 0 });
      return rpc<T>(fn, args, { token: (await session()).access_token });
    }
    throw e;
  }
}

/** "Delete my data" (phase 6) and tests: forget this phone's account. */
export function forgetSession() { save(null); }
