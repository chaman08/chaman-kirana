/**
 * "Add the shop to your home screen". Android Chrome offers its own install prompt (we keep it for a button);
 * iPhone has none, so we show the two steps instead. Shown after an order or from the second visit, never in the
 * installed app, and never again once dismissed.
 */
import { useSyncExternalStore } from 'react';
import { isIos, isStandalone } from '../lib/push';

interface BeforeInstallPromptEvent extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> }

const VISITS = 'ckc.visits';
const DISMISSED = 'ckc.installDismissed';

let deferred: BeforeInstallPromptEvent | null = null;
let dismissed = read(DISMISSED) === '1';
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function read(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } }
function write(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* ignore */ } }

/** Call once at start-up (main.tsx). */
export function watchInstall() {
  try {
    if (!sessionStorage.getItem('ckc.visitCounted')) {
      sessionStorage.setItem('ckc.visitCounted', '1');
      write(VISITS, String(Number(read(VISITS) ?? '0') + 1));
    }
  } catch { /* private mode */ }
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // we show our own, calmer, button
    deferred = e as BeforeInstallPromptEvent;
    emit();
  });
  window.addEventListener('appinstalled', () => { deferred = null; dismissed = true; write(DISMISSED, '1'); emit(); });
}

export type InstallWay = 'prompt' | 'ios' | null;

export function installWay(hasOrdered: boolean): InstallWay {
  if (dismissed || isStandalone()) return null;
  const visits = Number(read(VISITS) ?? '0');
  if (!hasOrdered && visits < 2) return null;
  if (deferred) return 'prompt';
  if (isIos()) return 'ios';
  return null;
}

export function useInstallWay(hasOrdered: boolean): InstallWay {
  useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => (deferred ? 1 : 0) + (dismissed ? 2 : 0));
  return installWay(hasOrdered);
}

export async function promptInstall(): Promise<void> {
  if (!deferred) return;
  const e = deferred;
  deferred = null;
  await e.prompt();
  const { outcome } = await e.userChoice;
  if (outcome === 'accepted') { dismissed = true; write(DISMISSED, '1'); }
  emit();
}

export function dismissInstall() {
  dismissed = true;
  write(DISMISSED, '1');
  emit();
}
