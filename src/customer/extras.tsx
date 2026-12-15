/** Phase 5 pieces for the customer screens: notifications, add-to-home-screen, send-to-family, Google. */
import { useEffect, useState } from 'react';
import type { Order } from '../lib/orders';
import { disablePush, enablePush, pushState, type PushState } from '../lib/push';
import { Icon } from '../ui/Icon';
import { useToast } from '../ui/toast';
import { ApiError } from './api';
import { googleOn, isGuest, linkGoogle, rpcAuth, signInWithGoogle } from './auth';
import { errorText } from './errors';
import { useT, type CT } from './i18n';
import { dismissInstall, promptInstall, useInstallWay } from './install';

export function usePushState(): [PushState | null, (s: PushState) => void] {
  const [s, setS] = useState<PushState | null>(null);
  useEffect(() => { let live = true; void pushState().then((v) => { if (live) setS(v); }); return () => { live = false; }; }, []);
  return [s, setS];
}

/** "Turn on notifications" (or how to on iPhone). Shows nothing where push cannot work or is not set up. */
export function NotifyCard({ shopId, hint }: { shopId: string; hint?: string }) {
  const { t } = useT();
  const toast = useToast();
  const [state, setState] = usePushState();
  const [busy, setBusy] = useState(false);
  if (state === null || state === 'unsupported' || state === 'no_key') return null;

  if (state === 'needs_install') {
    return <p className="rounded-2xl bg-white p-4 text-sm ring-1 ring-black/5" data-testid="push.ios"><Icon name="bell" size={18} /> {t('push.ios')}</p>;
  }
  if (state === 'on') {
    return (
      <p className="flex items-center justify-between gap-2 text-sm text-gray-700">
        <span><Icon name="bell" size={16} /> {t('push.isOn')}</span>
        <button type="button" className="min-h-12 px-2 font-semibold underline"
          onClick={() => void disablePush((ep) => rpcAuth('delete_push_subscription', { p_endpoint: ep })).then(setState)}>{t('push.turnOff')}</button>
      </p>
    );
  }
  return (
    <section className="space-y-2 rounded-2xl bg-white p-4 ring-1 ring-black/5">
      <h2 className="flex items-center gap-2 font-bold"><Icon name="bell" />{t('push.title')}</h2>
      {hint && <p className="text-sm text-gray-700">{hint}</p>}
      {state === 'denied' ? <p className="text-sm font-semibold text-red-800">{t('push.denied')}</p> : (
        <button type="button" disabled={busy} className="min-h-12 w-full rounded-xl bg-brand font-semibold text-white disabled:bg-gray-400"
          onClick={() => {
            setBusy(true);
            enablePush((sub) => rpcAuth('save_push_subscription', { p_shop: shopId, p_sub: sub }))
              .then(setState)
              .catch((e) => toast(e instanceof ApiError ? errorText(t, e) : t('push.failed'), 'error'))
              .finally(() => setBusy(false));
          }}>{t('push.on')}</button>
      )}
    </section>
  );
}

/** "Add the shop to your home screen": Android button, or the two iPhone steps. */
export function InstallNudge({ hasOrdered }: { hasOrdered: boolean }) {
  const { t } = useT();
  const way = useInstallWay(hasOrdered);
  if (!way) return null;
  return (
    <section className="space-y-2 rounded-2xl bg-white p-4 ring-1 ring-black/5" data-testid="install.nudge">
      <h2 className="font-bold">{t('install.title')}</h2>
      <p className="text-sm text-gray-700">{way === 'ios' ? t('install.ios') : t('install.text')}</p>
      <div className="flex gap-2">
        {way === 'prompt' && (
          <button type="button" onClick={() => void promptInstall()} className="min-h-12 flex-1 rounded-xl bg-brand font-semibold text-white">{t('install.btn')}</button>
        )}
        <button type="button" onClick={dismissInstall} className="min-h-12 rounded-xl border-2 border-gray-300 bg-white px-4 font-semibold">{t('install.later')}</button>
      </div>
    </section>
  );
}

/** The message for family: order number, time and (if there is one) the code, so someone else can collect. */
export function shareText(t: CT, o: Pick<Order, 'order_no' | 'pickup_code' | 'fulfilment'>, shop: string, when: string): string {
  if (o.fulfilment === 'delivery') return t('share.textDelivery', { no: o.order_no, shop, when });
  return o.pickup_code ? t('share.text', { no: o.order_no, shop, when, code: o.pickup_code }) : t('share.textNoCode', { no: o.order_no, shop, when });
}

/** WhatsApp link (works everywhere); uses the phone's own share sheet when it has one. */
export function ShareButton({ text }: { text: string }) {
  const { t } = useT();
  return (
    <a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer" data-testid="share.family"
      className="inline-flex min-h-12 items-center gap-2 rounded-xl border-2 border-gray-300 bg-white px-4 font-semibold"
      onClick={(e) => {
        if (typeof navigator.share === 'function') {
          e.preventDefault();
          navigator.share({ text }).catch(() => undefined);
        }
      }}>
      <Icon name="share" />{t('share.family')}
    </a>
  );
}

/** Save this guest account with Google, so orders follow the customer to a new phone. Hidden until set up. */
export function GoogleCard() {
  const { t } = useT();
  const toast = useToast();
  if (!googleOn()) return null;
  if (!isGuest()) return <p className="text-sm text-gray-700">{t('google.saved')}</p>;
  return (
    <section className="space-y-2 rounded-2xl bg-white p-4 ring-1 ring-black/5">
      <h2 className="font-bold">{t('google.title')}</h2>
      <button type="button" className="min-h-12 w-full rounded-xl border-2 border-gray-300 bg-white font-semibold"
        onClick={() => linkGoogle().catch((e) => toast(errorText(t, e), 'error'))}>{t('google.save')}</button>
      <button type="button" className="min-h-12 w-full font-semibold underline" onClick={signInWithGoogle}>{t('google.signIn')}</button>
    </section>
  );
}
