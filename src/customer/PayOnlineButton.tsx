/** The "Pay online" button (Razorpay / Cashfree) shared by the pickup order page and the scan & pay bill. */
import { useEffect, useState } from 'react';
import { useOnline } from '../app/useOnline';
import type { Order } from '../lib/orders';
import { useToast } from '../ui/toast';
import { errorText } from './errors';
import { useT } from './i18n';
import { checkPayment, payOnline, rememberedPayment, type PayResult } from './payOnline';
import { money } from './ui';

type State = 'idle' | 'busy' | Exclude<PayResult, 'paid'>;

export function PayOnlineButton({ order, onPaid }: { order: Order; onPaid: () => void }) {
  const { t } = useT();
  const toast = useToast();
  const online = useOnline();
  const [state, setState] = useState<State>('idle');
  const [test, setTest] = useState(false);

  const settle = (r: PayResult) => {
    if (r === 'paid' || r === 'refund') onPaid();
    setState(r === 'paid' ? 'idle' : r);
  };
  const run = async (f: () => Promise<PayResult>) => {
    setState('busy');
    try { settle(await f()); } catch (e) { setState('idle'); toast(errorText(t, e), 'error'); }
  };

  // Back from the UPI app (the page may have reloaded): ask the server once about the last attempt.
  useEffect(() => {
    if (!online || !rememberedPayment(order.id)) return;
    let live = true;
    setState('busy');
    checkPayment(order.id).then((r) => { if (live) settle(r === 'pending' ? 'pending' : r); }).catch(() => { if (live) setState('idle'); });
    return () => { live = false; };
  }, [order.id, online]);

  return (
    <div className="space-y-2">
      <button type="button" data-testid="pay-online" disabled={!online || state === 'busy'}
        onClick={() => void run(() => payOnline(order.id, setTest))}
        className="flex min-h-16 w-full items-center justify-center rounded-xl bg-brand px-3 text-xl font-bold text-white disabled:opacity-60">
        {state === 'busy' ? t('pay.checking') : t('pay.online', { amount: money(order.grand_total) })}
      </button>
      <p className="text-sm text-gray-700">{t('pay.onlineNote')}</p>
      {test && <p className="text-sm font-semibold text-amber-900">{t('pay.test')}</p>}
      {state === 'pending' && (
        <div role="status" className="space-y-2 rounded-xl bg-amber-50 p-3 text-amber-950 ring-1 ring-amber-700">
          <p>{t('pay.pending')}</p>
          <button type="button" disabled={!online} onClick={() => void run(() => checkPayment(order.id))}
            className="min-h-12 rounded-xl border-2 border-amber-800 bg-white px-4 font-semibold">{t('pay.checkAgain')}</button>
        </div>
      )}
      {state === 'closed' && <p role="status" className="font-semibold text-red-800">{t('pay.closed')}</p>}
    </div>
  );
}

/** Shown once the gateway has confirmed the money, or when it came but could not be used. */
export function OnlinePaidNote({ order }: { order: Order }) {
  const { t } = useT();
  const p = order.online_payment;
  if (p && (p.status === 'refund_needed' || p.status === 'refunded')) {
    return <p role="status" className="rounded-xl bg-amber-50 p-3 font-semibold text-amber-950 ring-1 ring-amber-700">{t('pay.refund')}</p>;
  }
  if (!order.paid_online_at) return null;
  return (
    <div role="status" className="rounded-xl bg-green-700 p-4 text-white" data-testid="paid-online">
      <p className="text-xl font-bold">✓ {t('pay.paid')} · <span className="tabular">{money(p?.amount ?? order.grand_total)}</span></p>
      {p?.payment_ref && <p className="tabular text-sm">{t('pay.paidRef', { ref: p.payment_ref })}</p>}
    </div>
  );
}
