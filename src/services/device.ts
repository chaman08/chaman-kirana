/**
 * Settings that belong to THIS phone only (never synced): device id, language, PIN hash, demo mode.
 * Kept in localStorage because they are tiny and needed before the database opens.
 */
import type { Lang } from '../db/types';
import type { PinRecord } from '../lib/pin';
import { uuid } from '../lib/ids';

const K = {
  device: 'ck.deviceId',
  lang: 'ck.lang',
  pin: 'ck.pin',
  demo: 'ck.demo',
  lockAfter: 'ck.lockAfterMin',
  beep: 'ck.beep',
  pinFails: 'ck.pinFails',
} as const;

function get(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function set(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { /* private mode: ignore */ }
}

export function deviceId(): string {
  let id = get(K.device);
  if (!id) { id = uuid(); set(K.device, id); }
  return id;
}

/** Short tag for this device, used inside bill numbers so two phones never clash. */
export function deviceTag(): string {
  return deviceId().replace(/-/g, '').slice(0, 2).toUpperCase();
}

export function getLang(): Lang { return get(K.lang) === 'hi' ? 'hi' : 'en'; }
export function setLang(l: Lang): void { set(K.lang, l); }

export function getPinRecord(): PinRecord | null {
  const v = get(K.pin);
  if (!v) return null;
  try { return JSON.parse(v) as PinRecord; } catch { return null; }
}
export function setPinRecord(r: PinRecord | null): void { set(K.pin, r ? JSON.stringify(r) : null); }

export function isDemo(): boolean { return get(K.demo) === '1'; }
export function setDemo(on: boolean): void { set(K.demo, on ? '1' : null); }

/** Minutes the app may be in the background before asking for the PIN again. 0 = every time. -1 = never. */
export function getLockAfterMinutes(): number {
  const v = Number(get(K.lockAfter));
  return get(K.lockAfter) === null || Number.isNaN(v) ? 5 : v;
}
export function setLockAfterMinutes(m: number): void { set(K.lockAfter, String(m)); }

export function beepEnabled(): boolean { return get(K.beep) !== '0'; }
export function setBeepEnabled(on: boolean): void { set(K.beep, on ? '1' : '0'); }

export interface PinFails { count: number; until: number }
export function getPinFails(): PinFails {
  try { return JSON.parse(get(K.pinFails) ?? '') as PinFails; } catch { return { count: 0, until: 0 }; }
}
export function setPinFails(f: PinFails): void { set(K.pinFails, JSON.stringify(f)); }

/** Thermal printer paper width for receipts. */
export function getPaperWidth(): 58 | 80 { return get('ck.paper') === '58' ? 58 : 80; }
export function setPaperWidth(w: 58 | 80): void { set('ck.paper', String(w)); }

/** Keep the camera open on the billing screen. */
export function getBillCamera(): boolean { return get('ck.billCam') !== '0'; }
export function setBillCamera(on: boolean): void { set('ck.billCam', on ? '1' : '0'); }

/** Cloud backup switched on for this phone's real shop. Checked before loading any cloud code. */
export function cloudSyncOn(): boolean { return get('ck.cloud') === '1'; }
export function setCloudSyncOn(on: boolean): void { set('ck.cloud', on ? '1' : null); }
