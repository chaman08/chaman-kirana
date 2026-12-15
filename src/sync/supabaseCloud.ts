/**
 * The owner app's connection to Supabase. Loaded only when cloud backup is used (keeps the first download small).
 * Only the public "anon" key is in the app; everything else is decided by the database functions and RLS.
 */
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import type { CloudApi } from './engine';
import { CaptchaError, captchaToken } from '../lib/turnstile';

const URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export function cloudConfigured(): boolean {
  return !!URL && !!KEY;
}

let client: SupabaseClient | null = null;
export function supabase(): SupabaseClient {
  if (!URL || !KEY) throw new Error('Cloud is not set up for this app (see README: "Setting environment variables")');
  client ??= createClient(URL, KEY, {
    // separate from the customer app's sign-in, which lives under /shop
    auth: { storageKey: 'ck-owner-auth', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  return client;
}

/** A delivery helper's sign-in (/admin/helper). Kept apart, so a helper using the owner's phone does not sign the owner out. */
let helperClient: SupabaseClient | null = null;
export function helperSupabase(): SupabaseClient {
  if (!URL || !KEY) throw new Error('Cloud is not set up for this app');
  helperClient ??= createClient(URL, KEY, {
    auth: { storageKey: 'ck-helper-auth', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  return helperClient;
}

/** Database errors come back as "code: message" (see the SQL functions); show the friendly part. */
export function friendlyError(e: unknown): string {
  const msg = e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e);
  return msg.replace(/^[a-z_]+: /, '');
}

const cloudFor = (client: () => SupabaseClient): CloudApi => ({
  async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    const { data, error } = await client().rpc(fn, args);
    if (error) throw new Error(friendlyError(error));
    return data as T;
  },
});
export const supabaseCloud: CloudApi = cloudFor(supabase);
export const helperCloud: CloudApi = cloudFor(helperSupabase);

export async function currentSession(): Promise<Session | null> {
  const { data } = await supabase().auth.getSession();
  return data.session;
}

/** Bot check token for sign-in, sign-up and password reset (undefined when switched off). See lib/turnstile.ts. */
async function captcha(): Promise<string | undefined> {
  try {
    return await captchaToken(document.documentElement.lang.startsWith('hi') ? 'hi' : 'en');
  } catch (e) {
    throw new Error(e instanceof CaptchaError && e.reason === 'offline' ? 'No internet connection' : 'Bot check failed. Please try again.');
  }
}

export async function signIn(email: string, password: string, c = supabase()): Promise<void> {
  const { error } = await c.auth.signInWithPassword({ email: email.trim(), password, options: { captchaToken: await captcha() } });
  if (error) throw new Error(error.message);
}

/** New owner account. Supabase sends a confirmation email; the link brings you back to this screen. */
export async function signUp(email: string, password: string): Promise<{ needsConfirm: boolean }> {
  const { data, error } = await supabase().auth.signUp({
    email: email.trim(), password, options: { emailRedirectTo: `${location.origin}/admin/more/cloud`, captchaToken: await captcha() },
  });
  if (error) throw new Error(error.message);
  return { needsConfirm: !data.session };
}

/**
 * A login for a delivery helper, made from the owner's phone without touching the owner's own sign-in.
 * If it was made before but could not be registered (the internet dropped), the same email and password find it again.
 */
export async function createHelperLogin(email: string, password: string): Promise<{ userId: string; needsConfirm: boolean }> {
  if (!URL || !KEY) throw new Error('Cloud is not set up for this app');
  const c = createClient(URL, KEY, { auth: { storageKey: 'ck-new-helper', persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const mail = email.trim();
  const { data, error } = await c.auth.signUp({
    email: mail, password, options: { emailRedirectTo: `${location.origin}/admin/helper`, captchaToken: await captcha() },
  });
  const taken = error ? /already/i.test(error.message) : data.user?.identities?.length === 0; // Supabase hides a used email this way
  if (error && !taken) throw new Error(error.message);
  if (!taken && data.user) return { userId: data.user.id, needsConfirm: !data.session };
  const again = await c.auth.signInWithPassword({ email: mail, password, options: { captchaToken: await captcha() } });
  if (again.error || !again.data.user) throw new Error('This email already has a login. Use another email, or the password it already has.');
  return { userId: again.data.user.id, needsConfirm: false };
}

/** Forgot password: Supabase emails a link that opens the owner sign-in screen, where a new password is chosen. */
export async function sendPasswordReset(email: string, c = supabase(), page = '/admin/'): Promise<void> {
  const { error } = await c.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${location.origin}${page}`, captchaToken: await captcha() });
  if (error) throw new Error(error.message);
}

export async function setNewPassword(password: string, c = supabase()): Promise<void> {
  const { error } = await c.auth.updateUser({ password });
  if (error) throw new Error(error.message);
}

export async function signOut(c = supabase()): Promise<void> {
  await c.auth.signOut();
}
