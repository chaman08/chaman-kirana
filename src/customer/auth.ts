/**
 * Customer sign-in. Every customer first gets a guest account (Supabase anonymous sign-in): no password,
 * no OTP, nothing to type. Name and phone are saved with it at the first order. Later (phase 5) the same
 * account can be upgraded to Google, and the server is ready for phone OTP (see CUSTOMER_PLAN.md §6).
 * Uses plain fetch against Supabase Auth, so the customer app never loads the Supabase library.
 */
import { ApiError, apiBase, rpc } from './api';
import { CaptchaError, captchaToken } from '../lib/turnstile';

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
    const code = res.status === 429 ? 'rate_limited' : j.error_code === 'captcha_failed' ? 'captcha' : 'auth';
    throw new ApiError(code, msg, res.status);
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
      // a new guest account: the bot check (if switched on) stops scripts making thousands of them
      let captcha: string | undefined;
      try {
        captcha = await captchaToken(document.documentElement.lang.startsWith('hi') ? 'hi' : 'en');
      } catch (e) {
        throw new ApiError(e instanceof CaptchaError && e.reason === 'offline' ? 'offline' : 'captcha', 'Bot check failed');
      }
      const r = await authCall('signup', { data: {}, ...(captcha ? { gotrue_meta_security: { captcha_token: captcha } } : {}) });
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

// ---------- Google (optional, phase 5): keep the same account on a new phone ----------
// Off until the owner switches on Google in Supabase and sets VITE_GOOGLE_AUTH=1 (README "Google sign-in").
// Linking keeps the guest account (same id, same orders); it just adds Google as a way to sign in again.

export const googleOn = (): boolean => import.meta.env.VITE_GOOGLE_AUTH === '1';

function claims(token: string): Record<string, unknown> {
  try {
    const part = token.split('.')[1] ?? '';
    return JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))) as Record<string, unknown>;
  } catch { return {}; }
}

/** True while this phone uses a guest account (not yet saved with Google). */
export function isGuest(): boolean {
  const s = load();
  return !s || claims(s.access_token).is_anonymous !== false;
}

const back = (path = '/shop/orders') => `${location.origin}${path}`;

/** Add Google to this guest account: opens Google, comes back to the orders page (or `path`, e.g. the checkout). */
export async function linkGoogle(path?: string): Promise<void> {
  const s = await session();
  let res: Response;
  try {
    res = await fetch(`${apiBase}/auth/v1/user/identities/authorize?provider=google&skip_http_redirect=true&redirect_to=${encodeURIComponent(back(path))}`, {
      headers: { apikey: ANON ?? '', Authorization: `Bearer ${s.access_token}` },
    });
  } catch { throw new ApiError('offline', 'No internet connection'); }
  const j = (await res.json().catch(() => ({}))) as { url?: string; msg?: string };
  if (!res.ok || !j.url) throw new ApiError('auth', j.msg ?? `Error ${res.status}`, res.status);
  location.assign(j.url);
}

/** On a new phone: sign in with Google to get the saved account back. */
export function signInWithGoogle() {
  location.assign(`${apiBase}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(back())}`);
}

/** Coming back from Google, the tokens are in the address (#access_token=…). Save them and clean the address. */
export function takeTokensFromHash(): boolean {
  if (!location.hash.includes('access_token=')) return false;
  const h = new URLSearchParams(location.hash.slice(1));
  const access = h.get('access_token'); const refresh = h.get('refresh_token');
  if (!access || !refresh) return false;
  save({
    access_token: access, refresh_token: refresh,
    expires_at: Number(h.get('expires_at') ?? Math.floor(Date.now() / 1000) + Number(h.get('expires_in') ?? 3600)),
    user_id: String(claims(access).sub ?? ''),
  });
  history.replaceState(null, '', location.pathname + location.search);
  return true;
}
