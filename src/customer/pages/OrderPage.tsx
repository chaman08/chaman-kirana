/** One order: where it is, the pickup code and QR, what the shop changed, and what the customer can do now. */
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useOnline } from '../../app/useOnline';
import { customerCanCancel, DELIVERY_STEPS, effectiveQty, isDelivery, isFinal, istDayKey, istTime, PICKUP_STEPS, stepIndex, type Order } from '../../lib/orders';
import { qrSvg } from '../../lib/qr';
import { upiLink } from '../../lib/upi';
import { Icon } from '../../ui/Icon';
import { PageHeader, Sheet } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { rpcAuth } from '../auth';
import { itemName } from '../catalogue';
import { errorText } from '../errors';
import { useT } from '../i18n';
import { cartLines, setCart } from '../cartStore';
import { InstallNudge, NotifyCard, ShareButton, shareText } from '../extras';
import { OnlinePaidNote, PayOnlineButton } from '../PayOnlineButton';
import { refreshOrder, saveOrder, useOrder } from '../orderStore';
import { reorderLines } from '../reorder';
import { useShop } from '../store';
import { en, type CKey } from '../strings';
import { money, qtyLabel, statusLabel } from '../ui';
import { dayLabel } from '../SlotPicker';

const POLL_MS = 15_000;

export default function OrderPage({ id }: { id: string }) {
  const { t, lang } = useT();
  const toast = useToast();
  const online = useOnline();
  const { info, items, shopId } = useShop();
  const [, go] = useLocation();
  const order = useOrder(id);
  const [loadErr, setLoadErr] = useState('');
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [sheet, setSheet] = useState<'cancel' | 'paid' | null>(null);
  const [busy, setBusy] = useState(false);
  const [upiRef, setUpiRef] = useState('');
  const done = order ? isFinal(order.status) : false;

  // Live updates: ask the cloud now and every 15 s while the page is open and the order is still going.
  useEffect(() => {
    if (!online) return;
    let live = true;
    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      refreshOrder(id).then(() => { if (live) { setCheckedAt(Date.now()); setLoadErr(''); } })
        .catch((e) => { if (live) setLoadErr(errorText(t, e)); });
    };
    tick();
    if (done) return () => { live = false; };
    const timer = setInterval(tick, POLL_MS);
    document.addEventListener('visibilitychange', tick);
    return () => { live = false; clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, [id, online, done, t]);

  if (!order) {
    return <div><PageHeader title="" onBack={() => history.back()} /><p className="p-6 text-center">{loadErr || t('loading')}</p></div>;
  }

  const act = async (fn: string, args: Record<string, unknown>, okMsg?: string) => {
    setBusy(true);
    try {
      saveOrder(await rpcAuth<Order>(fn, { p_order: order.id, ...args }));
      if (okMsg) toast(okMsg);
      setSheet(null);
    } catch (e) {
      toast(errorText(t, e), 'error');
    } finally { setBusy(false); }
  };

  const orderAgain = () => {
    const r = reorderLines(order, items, cartLines());
    if (!r.added.length) { toast(t('reorder.none'), 'error'); return; }
    setCart(r.lines);
    toast(t('reorder.done', { n: r.added.length }) + (r.missing.length ? ` · ${t('reorder.missing', { names: r.missing.join(', ') })}` : ''));
    go('/cart');
  };

  const step = stepIndex(order);
  const until = order.status !== 'awaiting_prepayment' && order.preorder_until ? order.preorder_until : null; // pre-order: cancel only before the cutoff
  const canCancel = customerCanCancel(order.status) && order.status !== 'awaiting_confirmation' && (!until || Date.now() < Date.parse(until));
  const ended = order.status === 'rejected' || order.status === 'cancelled' || order.status === 'expired';
  const delivery = isDelivery(order);
  const dMsg = `ord.dmsg.${order.status}` as CKey;
  const msgKey = delivery && dMsg in en ? dMsg : `ord.msg.${order.status}` as CKey;
  const prepay = order.status === 'awaiting_prepayment';
  const showCode = order.pickup_code && !ended && !prepay && order.status !== 'collected';
  const removed = new Set(order.items.filter((i) => i.substitute_for).map((i) => i.substitute_for));
  const byId = new Map(order.items.map((i) => [i.id, i]));
  const shopEvents = order.events.filter((e) => (e.actor === 'owner' || e.actor === 'staff' || e.actor === 'helper') && e.message);
  const gatewayOn = !!info && info.settings.payment_gateway !== 'none';
  const canPay = order.payment_choice === 'upi_now' && order.status === 'ready' && (!!info?.settings.upi_id || gatewayOn);

  return (
    <div>
      <PageHeader title={t('ord.title', { no: order.order_no })} onBack={() => history.back()} />
      <div className="space-y-3 px-3 pb-6">
        {!online && <p className="rounded-xl bg-gray-900 p-3 text-sm font-semibold text-white">{t('offline.banner')}</p>}

        <section className={`rounded-2xl p-4 ${ended ? 'bg-red-50 ring-2 ring-red-700' : order.status === (delivery ? 'out_for_delivery' : 'ready') ? 'bg-green-50 ring-2 ring-green-700' : 'bg-white ring-1 ring-black/5'}`} aria-live="polite">
          <p className="text-2xl font-bold">{statusLabel(t, order.status, delivery)}</p>
          {msgKey in en && <p className="mt-1 text-lg">{t(msgKey)}</p>}
          {order.reject_reason && <p className="mt-1 font-semibold">{t('ord.reason', { reason: order.reject_reason })}</p>}
          {order.slot_start && order.slot_end && !ended && (
            <p className="mt-2 flex items-center gap-2 font-semibold"><Icon name="clock" size={20} />
              {t(delivery ? 'ord.dslot' : 'ord.slot', { day: dayLabel(t, lang, istDayKey(order.slot_start)), from: istTime(order.slot_start), to: istTime(order.slot_end) })}</p>
          )}
          {delivery && order.delivery_address && <p className="mt-1 flex items-center gap-2"><Icon name="pin" size={20} />{order.delivery_address}</p>}
          {order.bill_no && <p className="mt-1 font-semibold">{t('ord.billNo', { no: order.bill_no })}</p>}
        </section>

        {!done && shopId && <NotifyCard shopId={shopId} />}
        {!done && <InstallNudge hasOrdered />}

        {!ended && (
          <ol className="flex justify-between gap-1" aria-label="Progress">
            {(delivery ? DELIVERY_STEPS : PICKUP_STEPS).map((s, i) => (
              <li key={s} className="flex flex-1 flex-col items-center gap-1 text-center text-xs font-semibold" aria-current={i === step ? 'step' : undefined}>
                <span className={`flex h-8 w-8 items-center justify-center rounded-full ${i <= step ? 'bg-brand text-white' : 'bg-gray-200 text-gray-600'}`}>
                  {i < step ? <Icon name="check" size={18} /> : i + 1}
                </span>
                <span className={i === step ? 'text-brand-dark' : 'text-gray-600'}>{statusLabel(t, s, delivery)}</span>
              </li>
            ))}
          </ol>
        )}

        {order.status === 'awaiting_confirmation' && (
          <section role="alert" className="space-y-3 rounded-2xl border-2 border-amber-500 bg-amber-50 p-4">
            <h2 className="text-lg font-bold">{t('ord.confirmTitle')}</h2>
            <p>{t('ord.confirmText', { new: money(order.grand_total), old: money(order.confirmed_total) })}</p>
            <button type="button" disabled={busy || !online} onClick={() => void act('confirm_revised_total', { p_accept: true })}
              className="min-h-14 w-full rounded-xl bg-brand text-lg font-bold text-white disabled:bg-gray-400">{t('ord.confirmYes')}</button>
            <button type="button" disabled={busy || !online} onClick={() => void act('confirm_revised_total', { p_accept: false }, t('ord.cancelled'))}
              className="min-h-12 w-full rounded-xl border-2 border-red-700 bg-white font-semibold text-red-800">{t('ord.confirmNo')}</button>
          </section>
        )}

        {showCode && (
          <section className="flex items-center gap-4 rounded-2xl bg-white p-4 ring-1 ring-black/5">
            <div className="h-28 w-28 shrink-0" aria-hidden="true" dangerouslySetInnerHTML={{ __html: qrSvg(`CKP:${order.id}:${order.pickup_code}`) }} />
            <div>
              <p className="font-semibold text-gray-700">{t('ord.code')}</p>
              <p className="tabular text-5xl font-bold tracking-widest" aria-label={`${t('ord.code')} ${order.pickup_code!.split('').join(' ')}`}>{order.pickup_code}</p>
              <p className="text-sm text-gray-700">{t('ord.codeHint')}</p>
            </div>
          </section>
        )}

        {prepay && (
          <section className="space-y-2 rounded-2xl border-2 border-amber-500 bg-amber-50 p-4" data-testid="prepay">
            <h2 className="text-lg font-bold">{t('ord.prepayTitle', { amount: money(order.grand_total) })}</h2>
            <p>{t('ord.prepayWhy')}</p>
            {gatewayOn ? <PayOnlineButton order={order} onPaid={() => void refreshOrder(order.id).catch(() => {})} />
              : <p className="font-semibold text-red-900">{t('err.prepay_unavailable')}</p>}
          </section>
        )}

        {!canPay && !prepay && order.online_payment && <OnlinePaidNote order={order} />}

        {canPay && (
          <section className="space-y-2 rounded-2xl bg-white p-4 ring-1 ring-black/5">
            <h2 className="text-lg font-bold">{t('ord.payTitle', { amount: money(order.grand_total) })}</h2>
            <OnlinePaidNote order={order} />
            {order.paid_online_at ? null : order.paid_claimed_at ? <p className="font-semibold text-green-800">{t('ord.paidClaimed')}</p> : (
              <>
                {gatewayOn && <PayOnlineButton order={order} onPaid={() => void refreshOrder(order.id).catch(() => {})} />}
                {info!.settings.upi_id && (
                  <>
                    {gatewayOn && <h3 className="pt-2 font-semibold">{t('pay.or')}</h3>}
                    <a href={upiLink({ upiId: info!.settings.upi_id, payeeName: info!.settings.upi_name || info!.shop.name, amount: order.grand_total, billNo: order.order_no })}
                      className={gatewayOn ? 'flex min-h-12 items-center justify-center rounded-xl border-2 border-brand bg-white font-bold text-brand-dark'
                        : 'flex min-h-14 items-center justify-center rounded-xl bg-brand text-lg font-bold text-white'}>{t('ord.payOpen')}</a>
                    <button type="button" onClick={() => setSheet('paid')} className="min-h-12 w-full rounded-xl border-2 border-gray-300 bg-white font-semibold">{t('ord.paid')}</button>
                    <p className="text-sm text-gray-700">{t('ord.paidNote')}</p>
                  </>
                )}
              </>
            )}
          </section>
        )}

        {shopEvents.length > 0 && (
          <section className="rounded-2xl bg-white p-4 ring-1 ring-black/5">
            <h2 className="mb-1 font-bold">{t('ord.updates')}</h2>
            <ul className="space-y-1">
              {shopEvents.map((e) => <li key={e.at}><span className="text-sm text-gray-600">{istTime(e.at)}</span> · {e.message}</li>)}
            </ul>
          </section>
        )}

        <section className="rounded-2xl bg-white p-4 ring-1 ring-black/5">
          <h2 className="mb-2 font-bold">{t('ord.items')}</h2>
          <ul className="divide-y divide-gray-100">
            {order.items.map((i) => {
              const q = effectiveQty(i);
              const gone = q === 0;
              const instead = i.substitute_for ? byId.get(i.substitute_for) : null;
              return (
                <li key={i.id} className="flex justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className={`block font-semibold ${gone ? 'text-gray-500 line-through' : ''}`}>{itemName(i, lang)}</span>
                    <span className="block text-sm text-gray-700">
                      {qtyLabel(t, i.requested_qty, i.unit, i.is_loose)} × {money(i.unit_price)}
                      {i.final_qty !== null && i.final_qty > 0 && i.final_qty !== i.requested_qty && ` · ${t('ord.weighed', { qty: qtyLabel(t, i.final_qty, i.unit, i.is_loose) })}`}
                    </span>
                    {gone && !removed.has(i.id) && <span className="block text-sm font-semibold text-red-800">{t('ord.removed')}</span>}
                    {instead && <span className="block text-sm font-semibold text-amber-900">{t('ord.substitute', { name: itemName(instead, lang) })}</span>}
                  </span>
                  <span className="tabular shrink-0 font-semibold">{gone ? '' : money(i.line_total)}</span>
                </li>
              );
            })}
          </ul>
          {delivery && (
            <p className="mt-2 flex justify-between border-t border-gray-200 pt-2">
              <span>{t(order.delivery_fee ? 'ord.fee' : 'ord.feeFree')}</span><span className="tabular font-semibold">{order.delivery_fee ? money(order.delivery_fee) : ''}</span>
            </p>
          )}
          <p className="mt-2 flex justify-between border-t border-gray-200 pt-2 text-xl font-bold">
            <span>{t('ord.total')}</span><span className="tabular">{money(order.grand_total)}</span>
          </p>
          {order.has_loose && !done && step < (delivery ? 2 : 3) && <p className="text-sm text-gray-700">{t('ord.estimate')}</p>}
          {!prepay && !(delivery && (done || order.paid_online_at)) && <p className="mt-1 text-sm text-gray-700">{t(delivery ? 'ord.payDoor' : order.payment_choice === 'upi_now' ? 'ord.payUpi' : 'ord.payAtShop')}</p>}
        </section>

        <div className="flex flex-wrap gap-2">
          {info?.shop.phone && (
            <a href={`tel:${info.shop.phone}`} className="inline-flex min-h-12 items-center gap-2 rounded-xl border-2 border-gray-300 bg-white px-4 font-semibold">
              <Icon name="phone" />{t('ord.callShop')}
            </a>
          )}
          {!done && (
            <ShareButton text={shareText(t, order, info?.shop.name ?? t('app.name'),
              order.slot_start && order.slot_end ? `${dayLabel(t, lang, istDayKey(order.slot_start))}, ${istTime(order.slot_start)} – ${istTime(order.slot_end)}` : '')} />
          )}
          {done && (
            <button type="button" onClick={orderAgain} data-testid="reorder"
              className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-brand px-4 font-semibold text-white"><Icon name="repeat" />{t('reorder.btn')}</button>
          )}
          {canCancel && (
            <button type="button" disabled={!online} onClick={() => setSheet('cancel')}
              className="min-h-12 rounded-xl border-2 border-red-700 bg-white px-4 font-semibold text-red-800 disabled:opacity-50">{t('ord.cancel')}</button>
          )}
        </div>
        {until && customerCanCancel(order.status) && (
          <p className="rounded-xl bg-sky-50 p-3 text-sky-950" data-testid="preorder-until">
            {canCancel ? t('pre.cancelUntil', { day: dayLabel(t, lang, istDayKey(until)), time: istTime(until) }) : t('pre.cancelOver')}
          </p>
        )}
        <p className="text-sm text-gray-600">
          {checkedAt ? t('ord.saved', { when: new Date(checkedAt).toLocaleTimeString(lang === 'hi' ? 'hi-IN' : 'en-IN', { hour: 'numeric', minute: '2-digit' }) }) : loadErr}
        </p>
        <Link href="/orders" className="inline-block min-h-12 py-3 font-semibold text-brand-dark underline">{t('ord.list')}</Link>
      </div>

      <Sheet open={sheet === 'cancel'} onClose={() => setSheet(null)} title={t('ord.cancelConfirm')}>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => setSheet(null)} className="min-h-14 rounded-xl border-2 border-gray-300 bg-white font-semibold">{t('no')}</button>
          <button type="button" disabled={busy} onClick={() => void act('cancel_my_order', { p_reason: '' }, t('ord.cancelled'))}
            className="min-h-14 rounded-xl bg-red-700 font-semibold text-white">{t('yes')}</button>
        </div>
      </Sheet>
      <Sheet open={sheet === 'paid'} onClose={() => setSheet(null)} title={t('ord.paid')}>
        <p className="mb-3">{t('ord.paidNote')}</p>
        <label className="block">
          <span className="mb-1 block font-semibold">{t('ord.paidRef')}</span>
          <input value={upiRef} onChange={(e) => setUpiRef(e.target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 40))} inputMode="numeric"
            className="tabular h-14 w-full rounded-xl border-2 border-gray-300 px-3 text-lg outline-none focus:border-brand" />
        </label>
        <button type="button" disabled={busy} onClick={() => void act('claim_paid', { p_upi_ref: upiRef })}
          className="mt-3 min-h-14 w-full rounded-xl bg-brand text-lg font-bold text-white">{t('ord.paid')}</button>
      </Sheet>
    </div>
  );
}
