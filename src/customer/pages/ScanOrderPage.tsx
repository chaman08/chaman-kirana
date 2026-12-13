/**
 * A scan & pay bill: pay by UPI, say "I have paid", then a full-screen pass for the counter.
 * The pass has a live clock and a moving bar, so a screenshot of an old pass is easy to spot.
 */
import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { useOnline } from '../../app/useOnline';
import { effectiveQty, istTime, type Order } from '../../lib/orders';
import { upiLink } from '../../lib/upi';
import { PageHeader, Sheet } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { rpcAuth } from '../auth';
import { itemName } from '../catalogue';
import { OnlinePaidNote, PayOnlineButton } from '../PayOnlineButton';
import { errorText } from '../errors';
import { useT } from '../i18n';
import { refreshOrder, saveOrder, useOrder } from '../orderStore';
import { countdown } from '../scanStore';
import { useShop } from '../store';
import { money, qtyLabel } from '../ui';

export default function ScanOrderPage({ id }: { id: string }) {
  const { t, lang } = useT();
  const toast = useToast();
  const online = useOnline();
  const { info } = useShop();
  const order = useOrder(id);
  const [now, setNow] = useState(Date.now());
  const [sheet, setSheet] = useState<'paid' | 'cancel' | null>(null);
  const [ref, setRef] = useState('');
  const [busy, setBusy] = useState(false);
  const open = order?.status === 'awaiting_payment' || order?.status === 'payment_claimed';
  const gatewayOn = !!info && info.settings.payment_gateway !== 'none';

  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  // While the shop is checking, look for its answer every 5 seconds.
  useEffect(() => {
    if (!online) return;
    void refreshOrder(id).catch(() => {});
    if (!open) return;
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void refreshOrder(id).catch(() => {}); }, 5000);
    return () => clearInterval(timer);
  }, [id, online, open]);

  if (!order) return <div className="p-6 text-center">{t('loading')}</div>;
  const count = order.items.filter((i) => effectiveQty(i) > 0).length;
  const left = Date.parse(order.expires_at) - now;

  const act = async (fn: string, args: Record<string, unknown>) => {
    setBusy(true);
    try { saveOrder(await rpcAuth<Order>(fn, { p_order: order.id, ...args })); setSheet(null); }
    catch (e) { toast(errorText(t, e), 'error'); }
    finally { setBusy(false); }
  };

  if (order.status === 'payment_claimed') {
    const clock = new Date(now).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
    return (
      <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 overflow-hidden bg-brand p-6 text-center text-white" role="dialog" aria-modal="true" aria-label={t('sp.showTitle')}>
        <div className="pass-bar absolute inset-x-0 top-0 h-3 bg-accent" aria-hidden="true" />
        <p className="text-xl font-bold">{t('sp.showTitle')}</p>
        <p className="text-lg">{info?.shop.name}</p>
        <p className="text-base opacity-90">{t('sp.code')}</p>
        <p className="tabular rounded-2xl bg-white px-5 py-3 text-6xl font-black tracking-[0.2em] text-brand-dark" aria-label={`${t('sp.code')} ${order.exit_code?.split('').join(' ')}`}>{order.exit_code}</p>
        <p className="text-2xl font-bold">{t('sp.items', { n: count })} · <span className="tabular">{money(order.grand_total)}</span></p>
        <p className="text-lg">{order.paid_claimed_at ? t('sp.paidAt', { time: istTime(order.paid_claimed_at) }) : ''}</p>
        <p className="tabular text-4xl font-bold" aria-live="off">{clock}</p>
        <p className="text-lg font-semibold">{t('sp.checking')}</p>
        <p className="text-base opacity-90">{t('sp.validFor', { time: countdown(left) })}</p>
        <div className="pass-bar absolute inset-x-0 bottom-0 h-3 bg-accent" aria-hidden="true" />
      </div>
    );
  }

  const ended = { verified: t('sp.verified'), rejected: t('sp.rejected'), expired: t('sp.expired'), cancelled: t('sp.cancelledMsg') } as Record<string, string>;
  return (
    <div>
      <PageHeader title={order.order_no} />
      <div className="space-y-3 px-3 pb-6">
        {order.status !== 'verified' && <OnlinePaidNote order={order} />}
        {ended[order.status] && (
          <section role="status" className={`rounded-2xl p-5 text-center ${order.status === 'verified' ? 'bg-green-700 text-white' : 'bg-red-50 text-red-900 ring-2 ring-red-700'}`}>
            <p className="text-2xl font-bold">{ended[order.status]}</p>
            {order.status === 'verified' && <p className="tabular mt-1 text-lg">{order.bill_no} · {money(order.grand_total)}</p>}
            {order.status === 'verified' && order.paid_online_at && <p className="mt-1 font-semibold" data-testid="paid-online">✓ {t('pay.paid')}</p>}
            {order.reject_reason && <p className="mt-1">{order.reject_reason}</p>}
          </section>
        )}

        {order.status === 'awaiting_payment' && info && (
          <section className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-black/5">
            <h2 className="text-2xl font-bold">{t('sp.payStep', { amount: money(order.grand_total) })}</h2>
            <p className="font-semibold text-gray-700">{t('sp.held', { time: countdown(left) })}</p>
            {gatewayOn && <PayOnlineButton order={order} onPaid={() => void refreshOrder(id).catch(() => {})} />}
            {info.settings.upi_id && (
              <>
                {gatewayOn && <h3 className="pt-2 font-semibold">{t('pay.or')}</h3>}
                <a href={upiLink({ upiId: info.settings.upi_id, payeeName: info.settings.upi_name || info.shop.name, amount: order.grand_total, billNo: order.order_no })}
                  className={gatewayOn ? 'flex min-h-12 items-center justify-center rounded-xl border-2 border-brand bg-white font-bold text-brand-dark'
                    : 'flex min-h-16 items-center justify-center rounded-xl bg-brand text-xl font-bold text-white'}>{t('sp.payOpen')}</a>
                <button type="button" disabled={!online} onClick={() => setSheet('paid')}
                  className="min-h-14 w-full rounded-xl border-2 border-brand bg-white text-lg font-bold text-brand-dark disabled:opacity-50">{t('sp.paid')}</button>
                <p className="text-sm text-gray-700">{t('sp.claimNote')}</p>
              </>
            )}
          </section>
        )}

        <section className="rounded-2xl bg-white p-4 ring-1 ring-black/5">
          <ul className="divide-y divide-gray-100">
            {order.items.filter((i) => effectiveQty(i) > 0).map((i) => (
              <li key={i.id} className="flex justify-between gap-2 py-2">
                <span>{itemName(i, lang)} <span className="text-sm text-gray-600">× {qtyLabel(t, effectiveQty(i), i.unit, i.is_loose)}</span></span>
                <span className="tabular font-semibold">{money(i.line_total)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 flex justify-between border-t border-gray-200 pt-2 text-xl font-bold"><span>{t('ord.total')}</span><span className="tabular">{money(order.grand_total)}</span></p>
        </section>

        {order.status === 'awaiting_payment' && (
          <button type="button" disabled={!online} onClick={() => setSheet('cancel')}
            className="min-h-12 rounded-xl border-2 border-red-700 bg-white px-4 font-semibold text-red-800">{t('sp.cancel')}</button>
        )}
        {!open && <Link href="/scan" className="flex min-h-14 items-center justify-center rounded-xl bg-brand text-lg font-bold text-white">{t('sp.newScan')}</Link>}
      </div>

      <Sheet open={sheet === 'paid'} onClose={() => setSheet(null)} title={t('sp.paid')}>
        <p className="mb-3">{t('sp.claimNote')}</p>
        <label className="block">
          <span className="mb-1 block font-semibold">{t('sp.paidRef')}</span>
          <input value={ref} onChange={(e) => setRef(e.target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 40))} inputMode="numeric"
            className="tabular h-14 w-full rounded-xl border-2 border-gray-300 px-3 text-lg" />
        </label>
        <button type="button" disabled={busy} onClick={() => void act('claim_paid', { p_upi_ref: ref })}
          className="mt-3 min-h-14 w-full rounded-xl bg-brand text-lg font-bold text-white">{t('sp.paid')}</button>
      </Sheet>
      <Sheet open={sheet === 'cancel'} onClose={() => setSheet(null)} title={t('sp.cancelConfirm')}>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => setSheet(null)} className="min-h-14 rounded-xl border-2 border-gray-300 bg-white font-semibold">{t('no')}</button>
          <button type="button" disabled={busy} onClick={() => void act('cancel_my_order', { p_reason: '' })} className="min-h-14 rounded-xl bg-red-700 font-semibold text-white">{t('yes')}</button>
        </div>
      </Sheet>
    </div>
  );
}
