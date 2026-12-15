import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Shop } from '../db/types';
import { getSetting } from '../db/write';
import { useI18n } from '../i18n/i18n';
import { getLockAfterMinutes, getPinRecord, isDemo } from '../services/device';
import { getShop, loadShop } from '../services/shopService';
import { cloudConfigured, cloudOwnerShop } from '../sync/cloudCheck';
import { AppContext } from './AppContext';
import { LockScreen } from './LockScreen';
import { SetupScreen } from './SetupScreen';

const OwnerSignIn = lazy(() => import('./OwnerSignIn'));

type Phase = 'loading' | 'setup' | 'signin' | 'locked' | 'ready' | 'error';

/**
 * Is this phone allowed to open the owner app without signing in?
 * Yes if it is linked to the cloud for this very shop (the owner's own phone; works offline),
 * or if the cloud has no owner yet (first setup). A phone with no shop, or another shop
 * (a customer's phone, a demo), must sign in with the owner account.
 * Returns 'offline' when that cannot be checked and the phone has no shop to fall back on.
 */
async function ownerCheck(shop: Shop | null): Promise<'ok' | 'signin' | 'offline'> {
  if (!cloudConfigured()) return 'ok'; // no cloud: a phone-only shop, nothing online to protect
  const link = await getSetting<{ shop_id: string } | null>('cloud_linked', null);
  if (shop && link?.shop_id === shop.id) return 'ok';
  const owner = await cloudOwnerShop();
  if (owner === undefined) return shop ? 'ok' : 'offline'; // keep working offline on a phone that has its shop
  if (owner === null) return 'ok';
  return shop?.id === owner ? 'ok' : 'signin';
}

/** Owner area guard: owner sign-in or first-run setup, then PIN lock, then the app. */
export function AdminGate({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<Phase>('loading');
  const [shop, setShop] = useState<Shop | null>(null);
  const [hasPin, setHasPin] = useState(!!getPinRecord());
  const [offline, setOffline] = useState(false);
  const [err, setErr] = useState('');
  const hiddenAt = useRef<number | null>(null);

  const boot = useCallback(async () => {
    try {
      setPhase('loading');
      let s = await loadShop();
      const check = await ownerCheck(s);
      if (check !== 'ok') {
        setShop(s);
        setOffline(check === 'offline');
        setPhase('signin');
        return;
      }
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

  const loading = <div className="flex min-h-dvh items-center justify-center text-lg">{t('common.loading')}</div>;
  if (phase === 'loading') return loading;
  if (phase === 'error') return <div className="p-6 text-lg text-red-700" role="alert">{t('common.error', { msg: err })}</div>;
  if (phase === 'signin') {
    // a delivery helper's phone: the installed app opens /admin, their screen is /admin/helper
    if (localStorage.getItem('ck.helper') === '1') { location.replace('/admin/helper'); return loading; }
    return (
      <Suspense fallback={loading}>
        <OwnerSignIn hasLocal={!!shop} offline={offline} onRetry={() => void boot()}
          onDone={() => { refreshPin(); void boot().then(() => setPhase('ready')); }} />
      </Suspense>
    );
  }
  if (phase === 'setup') return <SetupScreen onDone={() => { refreshPin(); void boot().then(() => setPhase('ready')); }} />;
  if (!shop) return null;
  if (phase === 'locked') return <LockScreen shopName={shop.name} onUnlock={() => setPhase('ready')} />;
  return (
    <AppContext.Provider value={{ shop, reloadShop, lock, hasPin, refreshPin }}>
      {children}
    </AppContext.Provider>
  );
}
