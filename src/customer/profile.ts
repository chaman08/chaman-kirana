/** Name, phone and the privacy notice the customer accepted (stored in the cloud with the time). */
import { rpcAuth } from './auth';

export interface Profile {
  id: string; name: string; phone: string; lang: 'en' | 'hi'; phone_verified: boolean;
  house?: string; block?: string; // for home delivery
  consent?: { version: string; lang: string; accepted_at: string } | null;
}

/** Bump when the notice text changes: customers are asked to accept the new one. */
export const NOTICE_VERSION = '2026-12-v2';

const KEY = 'ckc.profile.v1';
export function cachedProfile(): Profile | null {
  try { return JSON.parse(localStorage.getItem(KEY) ?? 'null') as Profile | null; } catch { return null; }
}
function cache(p: Profile | null) {
  try { if (p) localStorage.setItem(KEY, JSON.stringify(p)); else localStorage.removeItem(KEY); } catch { /* ignore */ }
}

export async function getProfile(shopId: string): Promise<Profile | null> {
  const p = await rpcAuth<Profile | null>('get_profile', { p_shop: shopId });
  cache(p);
  return p;
}

async function sha256(text: string): Promise<string> {
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch { return ''; }
}

export async function saveAddress(shopId: string, p: Profile, house: string, block: string): Promise<Profile> {
  const full = { ...p, ...(await rpcAuth<{ house: string; block: string }>('save_address', { p_shop: shopId, p_house: house, p_block: block })) };
  cache(full);
  return full;
}

export async function saveProfile(shopId: string, p: { name: string; phone: string; lang: 'en' | 'hi'; consentText?: string }): Promise<Profile> {
  const consent = p.consentText ? { version: NOTICE_VERSION, lang: p.lang, text_hash: await sha256(p.consentText) } : null;
  const saved = await rpcAuth<Profile>('save_profile', { p_shop: shopId, p_name: p.name, p_phone: p.phone, p_lang: p.lang, p_consent: consent });
  const before = cachedProfile();
  const full = { house: before?.house, block: before?.block, ...saved, consent: consent ? { version: NOTICE_VERSION, lang: p.lang, accepted_at: new Date().toISOString() } : cachedProfile()?.consent ?? null };
  cache(full);
  return full;
}
