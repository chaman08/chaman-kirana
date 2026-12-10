import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Shop } from '../db/types';
import { useI18n } from '../i18n/i18n';
import { getLockAfterMinutes, getPinRecord, isDemo } from '../services/device';
import { getShop, loadShop } from '../services/shopService';
import { AppContext } from './AppContext';
import { LockScreen } from './LockScreen';
import { SetupScreen } from './SetupScreen';

type Phase = 'loading' | 'setup' | 'locked' | 'ready' | 'error';

/** Owner area guard: first-run setup, then PIN lock, then the app. */
export function AdminGate({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<Phase>('loading');
  const [shop, setShop] = useState<Shop | null>(null);
  const [hasPin, setHasPin] = useState(!!getPinRecord());
  const [err, setErr] = useState('');
  const hiddenAt = useRef<number | null>(null);

  const boot = useCallback(async () => {
    try {
      let s = await loadShop();
      if (!s && isDemo()) {
        const { seedDemo } = await import('../db/seed');
        await seedDemo();
        s = await loadShop();
      }
      if (!s) { setPhase('setup'); return; }
      setShop(s);
      setPhase(getPinRecord() ? 'locked' : 'ready');
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setPhase('error');
    }
  }, []);

  useEffect(() => { void boot(); }, [boot]);

  // Lock again when the app has been in the background longer than the chosen time.
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'hidden') { hiddenAt.current = Date.now(); return; }
      const mins = getLockAfterMinutes();
      if (hiddenAt.current !== null && getPinRecord() && mins >= 0 && Date.now() - hiddenAt.current >= mins * 60000) {
        setPhase((p) => (p === 'ready' ? 'locked' : p));
      }
      hiddenAt.current = null;
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const reloadShop = useCallback(async () => { setShop(await getShop()); }, []);
  const lock = useCallback(() => { if (getPinRecord()) setPhase('locked'); }, []);
  const refreshPin = useCallback(() => setHasPin(!!getPinRecord()), []);

  if (phase === 'loading') return <div className="flex min-h-dvh items-center justify-center text-lg">{t('common.loading')}</div>;
  if (phase === 'error') return <div className="p-6 text-lg text-red-700" role="alert">{t('common.error', { msg: err })}</div>;
  if (phase === 'setup') return <SetupScreen onDone={() => { refreshPin(); void boot().then(() => setPhase('ready')); }} />;
  if (!shop) return null;
  if (phase === 'locked') return <LockScreen shopName={shop.name} onUnlock={() => setPhase('ready')} />;
  return (
    <AppContext.Provider value={{ shop, reloadShop, lock, hasPin, refreshPin }}>
      {children}
    </AppContext.Provider>
  );
}
