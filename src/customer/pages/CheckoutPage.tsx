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
import { cachedProfile, getProfile, NOTICE_VERSION, saveProfile, type Profile } from '../profile';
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

function DetailsForm({ shopId, initial, onSaved }: { shopId: string; initial: Profile | null; onSaved: (p: Profile) => void }) {
  const { t, lang } = useT();
  const [name, setName] = useState(initial?.name ?? '');
  const [phone, setPhone] = useState(initial?.phone ?? '');
  const needConsent = initial?.consent?.version !== NOTICE_VERSION;
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const phoneOk = /^[6-9]\d{9}$/.test(phone);
  const ok = name.trim().length >= 2 && phoneOk && (!needConsent || agree);

  return (
    <form className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-black/5" onSubmit={(e) => {
      e.preventDefault();
      if (!ok) return;
      setBusy(true); setErr('');
      saveProfile(shopId, { name: name.trim(), phone, lang, consentText: needConsent ? t('consent.text') : undefined })
        .then(onSaved).catch((x) => setErr(errorText(t, x))).finally(() => setBusy(false));
    }}>
      <h2 className="text-lg font-bold">{t('co.you')}</h2>
      <label className="block">
        <span className="mb-1 block font-semibold">{t('co.name')}</span>
        <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60}
          className="h-14 w-full rounded-xl border-2 border-gray-300 px-3 text-lg outline-none focus:border-brand" />
      </label>
      <label className="block">
        <span className="mb-1 block font-semibold">{t('co.phone')}</span>
        <span className="flex h-14 items-center rounded-xl border-2 border-gray-300 px-3 focus-within:border-brand">
          <span className="mr-2 text-gray-600">+91</span>
          <input value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(-10))} inputMode="numeric" autoComplete="tel-national"
            className="tabular h-full w-full text-lg outline-none" />
        </span>
        <span className="mt-1 block text-sm text-gray-600">{t('co.phoneHint')}</span>
      </label>
      {needConsent && (
        <div className="rounded-xl bg-surface p-3">
          <h3 className="font-bold">{t('consent.title')}</h3>
          <p className="mt-1 text-sm leading-relaxed text-gray-800">{t('consent.text')}</p>
          <label className="mt-2 flex min-h-12 items-center gap-3 font-semibold">
            <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="h-6 w-6 accent-[var(--color-brand)]" />
            {t('consent.tick')}
          </label>
        </div>
      )}
      {err && <p role="alert" className="font-semibold text-red-800">{err}</p>}
      <button type="submit" disabled={!ok || busy} className="min-h-14 w-full rounded-xl bg-brand text-lg font-bold text-white disabled:bg-gray-400">
        {busy ? t('loading') : t('co.saveDetails')}
      </button>
    </form>
  );
}
