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

/** Database errors come back as "code: message" (see the SQL functions); show the friendly part. */
export function friendlyError(e: unknown): string {
  const msg = e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e);
  return msg.replace(/^[a-z_]+: /, '');
}

export const supabaseCloud: CloudApi = {
  async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    const { data, error } = await supabase().rpc(fn, args);
    if (error) throw new Error(friendlyError(error));
    return data as T;
  },
};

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

export async function signIn(email: string, password: string): Promise<void> {
  const { error } = await supabase().auth.signInWithPassword({ email: email.trim(), password, options: { captchaToken: await captcha() } });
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

/** Forgot password: Supabase emails a link that opens the owner sign-in screen, where a new password is chosen. */
export async function sendPasswordReset(email: string): Promise<void> {
  const { error } = await supabase().auth.resetPasswordForEmail(email.trim(), { redirectTo: `${location.origin}/admin/`, captchaToken: await captcha() });
  if (error) throw new Error(error.message);
}

export async function setNewPassword(password: string): Promise<void> {
  const { error } = await supabase().auth.updateUser({ password });
  if (error) throw new Error(error.message);
}

export async function signOut(): Promise<void> {
  await supabase().auth.signOut();
}
