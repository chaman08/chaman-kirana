/** Orders → To buy: how much of each pre-order item is needed for a day, added up over all pre-orders (owner_purchase_lists, 0018). */
import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { registerStrings, useI18n, type TFn } from '../../i18n/i18n';
import { addDays, formatDate, istDate } from '../../lib/dates';
import type { Milli } from '../../lib/money';
import { istTime } from '../../lib/orders';
import { formatQty, type Unit } from '../../lib/qty';
import { displayName } from '../../services/productService';
import { friendlyError, supabaseCloud } from '../../sync/supabaseCloud';
import { Chips } from '../../ui/inputs';
import { Button, PageHeader } from '../../ui/kit';
import { whatsappLink } from '../billing/receipt';
import { prefillPurchase } from '../stock/prefill';

registerStrings({
  'buy.title': 'To buy (pre-orders)',
  'buy.day': 'For which day',
  'buy.today': 'Today ({n})',
  'buy.tomorrow': 'Tomorrow ({n})',
  'buy.on': '{day} ({n})',
  'buy.open': 'Orders for this day are still coming in until {time}. The list can grow.',
  'buy.closed': 'Ordering for this day is closed. This list is final.',
  'buy.waiting': '{n} orders are not accepted yet. Their amounts are included: accept or reject them before you buy.',
  'buy.orders': 'In {n} orders',
  'buy.notYet': '{qty} of it not accepted yet',
  'buy.stock': 'You have {qty} in the shop',
  'buy.none': 'No pre-orders for this day.',
  'buy.share': 'Send the list on WhatsApp',
  'buy.shareTitle': 'To buy for {day}:',
  'buy.enter': 'Bought it: enter the purchase',
  'buy.enterHint': 'The amounts are filled in. Type the prices you paid, so stock, cost and profit stay right.',
}, {
  'buy.title': 'ख़रीदना है (प्री-ऑर्डर)',
  'buy.day': 'किस दिन के लिए',
  'buy.today': 'आज ({n})',
  'buy.tomorrow': 'कल ({n})',
  'buy.on': '{day} ({n})',
  'buy.open': 'इस दिन के ऑर्डर {time} तक आते रहेंगे। सूची बढ़ सकती है।',
  'buy.closed': 'इस दिन के ऑर्डर बंद हो गए। यह सूची पक्की है।',
  'buy.waiting': '{n} ऑर्डर अभी स्वीकार नहीं हुए। उनकी मात्रा जुड़ी है: ख़रीदने से पहले उन्हें स्वीकार या मना करें।',
  'buy.orders': '{n} ऑर्डर में',
  'buy.notYet': 'इसमें से {qty} अभी स्वीकार नहीं',
  'buy.stock': 'दुकान में {qty} है',
  'buy.none': 'इस दिन के लिए कोई प्री-ऑर्डर नहीं।',
  'buy.share': 'सूची WhatsApp पर भेजें',
  'buy.shareTitle': '{day} के लिए ख़रीदना है:',
  'buy.enter': 'ख़रीद लिया: ख़रीद दर्ज करें',
  'buy.enterHint': 'मात्रा भरी हुई मिलेगी। जो दाम दिए वे लिखें, ताकि स्टॉक, लागत और मुनाफ़ा सही रहे।',
});

interface BuyRow { product_id: string; name_en: string; name_hi: string; unit: Unit; is_loose: boolean; qty: Milli; waiting_qty: Milli; orders: number; stock: Milli | null }
export interface BuyList { day: string; cutoff_at: string; closed: boolean; orders: number; waiting: number; items: BuyRow[] }

/** In the morning you shop for today; later in the day for tomorrow. */
export function firstList(lists: readonly BuyList[], now = new Date()): string {
  const today = istDate(now);
  const morning = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' }).format(now)) < 12;
  return morning && lists.some((l) => l.day === today && l.items.length) ? today : addDays(today, 1);
}

export function buyText(t: TFn, l: BuyList, lang: 'en' | 'hi'): string {
  return [t('buy.shareTitle', { day: formatDate(l.day) }), ...l.items.map((i) => `• ${displayName(i, lang)}: ${formatQty(i.qty, i.unit)}`)].join('\n');
}

export function PurchaseListPage() {
  const { t, lang } = useI18n();
  const [, navigate] = useLocation();
  const [lists, setLists] = useState<BuyList[] | null>(null);
  const [day, setDay] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    const load = () => void supabaseCloud.rpc<BuyList[]>('owner_purchase_lists')
      .then((l) => { setLists(l); setDay((d) => d || firstList(l)); setErr(''); }).catch((e) => setErr(friendlyError(e)));
    load();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 30_000);
    return () => clearInterval(timer);
  }, []);
  const l = lists?.find((x) => x.day === day);
  const label = (x: BuyList) => t(x.day === istDate() ? 'buy.today' : x.day === addDays(istDate(), 1) ? 'buy.tomorrow' : 'buy.on', { day: formatDate(x.day), n: x.orders });
  return (
    <div className="px-3 pb-6">
      <PageHeader title={t('buy.title')} onBack={() => navigate('/')} />
      {err && <p role="alert" className="mb-2 rounded-xl bg-red-50 p-3 text-red-800">{err}</p>}
      {!lists && !err && <p className="p-6 text-center">{t('common.loading')}</p>}
      {lists && <Chips label={t('buy.day')} value={day} onChange={setDay} options={lists.map((x) => ({ value: x.day, label: label(x) }))} />}
      {l && l.items.length === 0 && <p className="p-6 text-center text-gray-700">{t('buy.none')}</p>}
      {l && l.items.length > 0 && (
        <>
          <p role="status" className={`my-3 rounded-xl p-3 font-semibold ${l.closed ? 'bg-brand-light text-brand' : 'bg-amber-50 text-amber-950'}`}>{l.closed ? t('buy.closed') : t('buy.open', { time: `${formatDate(addDays(l.day, -1))}, ${istTime(l.cutoff_at)}` })}</p>
          {l.waiting > 0 && <p className="mb-3 rounded-xl bg-amber-50 p-3 text-amber-950">{t('buy.waiting', { n: l.waiting })}</p>}
          <ul className="space-y-2" data-testid="buy-list">
            {l.items.map((i) => (
              <li key={i.product_id} className="rounded-2xl bg-white p-4 ring-1 ring-black/5">
                <p className="flex justify-between gap-2 text-xl font-bold"><span>{displayName(i, lang)}</span><span className="tabular shrink-0">{formatQty(i.qty, i.unit)}</span></p>
                <p className="text-sm text-gray-700">{t('buy.orders', { n: i.orders })}{(i.stock ?? 0) > 0 ? ` · ${t('buy.stock', { qty: formatQty(i.stock!, i.unit) })}` : ''}</p>
                {i.waiting_qty > 0 && <p className="text-sm font-semibold text-amber-900">{t('buy.notYet', { qty: formatQty(i.waiting_qty, i.unit) })}</p>}
              </li>
            ))}
          </ul>
          <div className="mt-4 grid gap-2">
            <a href={whatsappLink(buyText(t, l, lang))} target="_blank" rel="noreferrer" className="flex min-h-12 items-center justify-center rounded-xl bg-white font-semibold ring-2 ring-gray-300">{t('buy.share')}</a>
            <Button big onClick={() => { prefillPurchase(l.items.map((i) => ({ product_id: i.product_id, qty: i.qty }))); navigate('~/admin/stock/purchase/new'); }}>{t('buy.enter')}</Button>
            <p className="text-sm text-gray-700">{t('buy.enterHint')}</p>
          </div>
        </>
      )}
    </div>
  );
}
