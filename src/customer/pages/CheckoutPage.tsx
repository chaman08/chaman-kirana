/** Name and phone (once), privacy notice (once), pickup time, how to pay, then place the order. */
import { useEffect, useState } from 'react';
import { Redirect, useLocation } from 'wouter';
import { useOnline } from '../../app/useOnline';
import { daysFromToday, groupSlots, istTime, type Order, type Slot } from '../../lib/orders';
import { PageHeader } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { rpc } from '../api';
import { cartTotals } from '../cart';
import { setCart, useCart } from '../cartStore';
import { errorText } from '../errors';
import { useT, type CT } from '../i18n';
import { cachedProfile, getProfile, NOTICE_VERSION, type Profile } from '../profile';
import { DetailsForm } from '../DetailsForm';
import { rpcAuth } from '../auth';
import { cartHash, clearRequestId, requestIdFor, saveOrder } from '../orderStore';
import { useShop } from '../store';
import { money } from '../ui';

type PlaceResult = { result: 'ok'; order: Order; repeat: boolean } | { result: 'changed'; changes: unknown[] };

export function dayLabel(t: CT, lang: string, dayKey: string): string {
  const n = daysFromToday(dayKey);
  if (n === 0) return t('co.today');
  if (n === 1) return t('co.tomorrow');
  return new Date(dayKey + 'T12:00:00+05:30').toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' });
}

export default function CheckoutPage() {
  const { t, lang } = useT();
  const toast = useToast();
  const [, go] = useLocation();
  const online = useOnline();
  const { shopId, info } = useShop();
  const lines = useCart();
  const [profile, setProfile] = useState<Profile | null>(cachedProfile);
  const [editing, setEditing] = useState(false);
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [pay, setPay] = useState<'at_shop' | 'upi_now'>('at_shop');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!shopId || !online) return;
    let live = true;
    getProfile(shopId).then((p) => { if (live) setProfile(p); }).catch((e) => { if (live) setErr(errorText(t, e)); });
    rpc<Slot[]>('get_slots', { p_shop: shopId }).then((s) => {
      if (!live) return;
      setSlots(s);
      setSlot((cur) => (cur && s.some((x) => x.start === cur && x.remaining > 0) ? cur : s.find((x) => x.remaining > 0)?.start ?? null));
    }).catch((e) => { if (live) { setSlots([]); setErr(errorText(t, e)); } });
    return () => { live = false; };
  }, [shopId, online, t]);

  if (!info || !shopId) return null;
  const send = lines.filter((l) => l.issue !== 'out');
  if (send.length === 0) return <Redirect to="/cart" replace />;
  const totals = cartTotals(lines, info.shop.round_off_enabled);
  const needDetails = !profile || editing || profile.consent?.version !== NOTICE_VERSION;

  const place = async () => {
    if (!slot) return;
    setBusy(true); setErr('');
    try {
      const r = await rpcAuth<PlaceResult>('place_order', {
        p_shop: shopId,
        p_request: {
          client_request_id: requestIdFor(cartHash(send)), kind: 'pickup', slot_start: slot, payment_choice: pay, note: note.trim(),
          device: navigator.userAgent.slice(0, 120),
          lines: send.map((l) => ({ product_id: l.product_id, qty: l.qty, price: l.price, note: l.note, if_unavailable: l.if_unavailable })),
        },
      });
      if (r.result === 'changed') {
        toast(t('co.changed'), 'error');
        go('/cart');
        return;
      }
      saveOrder(r.order);
      setCart([]);
      clearRequestId();
      go(`/orders/${r.order.id}`, { replace: true });
    } catch (e) {
      setErr(errorText(t, e));
      // slot problems: fetch fresh times
      rpc<Slot[]>('get_slots', { p_shop: shopId }).then(setSlots).catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader title={t('co.title')} onBack={() => go('/cart')} />
      <div className="space-y-4 px-3 pb-40">
        {needDetails ? (
          <DetailsForm shopId={shopId} initial={profile} onSaved={(p) => { setProfile(p); setEditing(false); }} />
        ) : (
          <section className="flex items-center justify-between gap-3 rounded-2xl bg-white p-4 ring-1 ring-black/5">
            <div><p className="text-sm font-semibold text-gray-600">{t('co.you')}</p><p className="text-lg font-semibold">{profile.name}</p><p className="tabular">{profile.phone}</p></div>
            <button type="button" onClick={() => setEditing(true)} className="min-h-12 rounded-xl px-3 font-semibold text-brand-dark underline">{t('co.changeDetails')}</button>
          </section>
        )}

        {!needDetails && (
          <>
            <section className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-black/5">
              <h2 className="text-lg font-bold">{t('co.slot')}</h2>
              {slots === null ? <div className="skeleton h-24" /> : slots.length === 0 || !slots.some((s) => s.remaining > 0) ? (
                <p className="font-semibold text-red-800">{t('co.noSlots')}</p>
              ) : groupSlots(slots).map((g) => (
                <fieldset key={g.day}>
                  <legend className="mb-1 font-semibold">{dayLabel(t, lang, g.day)}</legend>
                  <div className="grid grid-cols-3 gap-2">
                    {g.slots.map((s) => (
                      <button key={s.start} type="button" disabled={s.remaining <= 0} aria-pressed={slot === s.start} onClick={() => setSlot(s.start)}
                        className={`min-h-12 rounded-xl border-2 px-1 text-base font-semibold disabled:border-gray-200 disabled:text-gray-400
                          ${slot === s.start ? 'border-brand bg-brand text-white' : 'border-gray-300 bg-white'}`}>
                        {istTime(s.start)}{s.remaining <= 0 && <span className="block text-xs">{t('co.full')}</span>}
                      </button>
                    ))}
                  </div>
                </fieldset>
              ))}
            </section>

            {info.settings.pay_now_enabled && (
              <section className="space-y-2 rounded-2xl bg-white p-4 ring-1 ring-black/5" role="radiogroup" aria-label={t('co.pay')}>
                <h2 className="text-lg font-bold">{t('co.pay')}</h2>
                {(['at_shop', 'upi_now'] as const).map((v) => (
                  <button key={v} type="button" role="radio" aria-checked={pay === v} onClick={() => setPay(v)}
                    className={`flex min-h-14 w-full items-center gap-3 rounded-xl border-2 px-3 text-left font-semibold ${pay === v ? 'border-brand bg-brand-light' : 'border-gray-300 bg-white'}`}>
                    <span className={`h-5 w-5 shrink-0 rounded-full border-2 ${pay === v ? 'border-brand bg-brand' : 'border-gray-400'}`} />
                    {t(v === 'at_shop' ? 'co.payShop' : 'co.payNow')}
                  </button>
                ))}
                {pay === 'upi_now' && <p className="text-sm text-gray-700">{t('co.payNowHint')}</p>}
              </section>
            )}

            <label className="block">
              <span className="mb-1 block font-semibold">{t('co.note')}</span>
              <textarea value={note} maxLength={300} rows={2} onChange={(e) => setNote(e.target.value)}
                className="w-full rounded-xl border-2 border-gray-300 bg-white p-3 text-base outline-none focus:border-brand" />
            </label>
            {totals.hasLoose && <p className="rounded-xl bg-brand-light p-3 text-brand-dark">{t('co.finalNote')}</p>}
          </>
        )}
        {err && <p role="alert" className="rounded-xl bg-red-50 p-3 font-semibold text-red-900">{err}</p>}
      </div>

      {!needDetails && (
        <div className="fixed inset-x-0 bottom-16 z-30 mb-[env(safe-area-inset-bottom)] border-t border-gray-200 bg-white p-3">
          <div className="mx-auto max-w-lg">
            {!online && <p className="mb-2 text-sm font-semibold text-red-800">{t('cart.offline')}</p>}
            <button type="button" disabled={!online || busy || !slot} onClick={() => void place()}
              className="min-h-14 w-full rounded-xl bg-brand px-4 text-lg font-bold text-white disabled:bg-gray-400">
              {busy ? t('co.placing') : t('co.place', { amount: money(totals.total) })}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
