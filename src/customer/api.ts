/**
 * Talks to the shop's cloud (Supabase) with plain fetch: a few hundred bytes instead of the 59 KB library,
 * so browsing the catalogue opens fast on a cheap phone. Every call is one database function (see 0002_customer.sql).
 */
const BASE = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const apiBase = BASE;
export function apiConfigured(): boolean { return !!BASE && !!KEY; }

export class ApiError extends Error {
  /** "offline" when the request never reached the cloud; otherwise the code from the database ("slot_full", …). */
  constructor(public code: string, message: string, public status = 0) { super(message); }
}

/** Errors from our SQL functions look like "code: friendly message". */
function parseError(status: number, body: unknown): ApiError {
  const msg = body && typeof body === 'object' && 'message' in body ? String((body as { message: unknown }).message) : `Error ${status}`;
  const m = /^([a-z_]+): (.*)$/s.exec(msg);
  return m ? new ApiError(m[1]!, m[2]!, status) : new ApiError(status === 401 || status === 403 ? 'forbidden' : 'error', msg, status);
}

export async function rpc<T>(fn: string, args: Record<string, unknown> = {}, opts: { token?: string; timeoutMs?: number } = {}): Promise<T> {
  if (!BASE || !KEY) throw new ApiError('unconfigured', 'This app is not connected to the shop yet.');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 15_000);
  let res: Response;
  try {
    res = await fetch(`${BASE}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: KEY, Authorization: `Bearer ${opts.token ?? KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
      signal: ctl.signal,
    });
  } catch {
    throw new ApiError('offline', 'No internet connection');
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  const body: unknown = text ? JSON.parse(text) : null;
  if (!res.ok) throw parseError(res.status, body);
  return body as T;
}
