/** Owner: how online orders and scan & pay went in a period, and the carts and orders that were left behind. */
import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { registerStrings, useI18n } from '../../i18n/i18n';
import { formatDate, istDate } from '../../lib/dates';
import { formatINR, type Paise } from '../../lib/money';
import { formatQty, type Unit } from '../../lib/qty';
import { periodRange, type Period } from '../../services/reportService';
import { friendlyError, supabaseCloud } from '../../sync/supabaseCloud';
import { Chips } from '../../ui/inputs';
import { Card, PageHeader, SectionTitle } from '../../ui/kit';

registerStrings({
  'onr.pickup': 'Pickup and delivery orders',
  'onr.placed': 'Placed', 'onr.collected': 'Collected or delivered', 'onr.cancelled': 'Cancelled by customer', 'onr.rejected': 'Refused by you',
  'onr.expired': 'Not collected in time', 'onr.open': 'Still open',
  'onr.sales': 'Money from collected orders', 'onr.avgReady': 'Average time to get ready', 'onr.minutes': '{n} min',
  'onr.rate': '{n}% of orders were collected',
  'onr.scan': 'Scan & pay in store',
  'onr.started': 'Carts started', 'onr.verified': 'Paid and checked', 'onr.scanRejected': 'Payment not received', 'onr.abandoned': 'Left without paying',
  'onr.flagged': 'Flagged by you', 'onr.scanSales': 'Money from scan & pay',
  'onr.customers': 'Customers', 'onr.customersN': '{n} customers bought online', 'onr.returning': '{n} of them had bought online before',
  'onr.hours': 'Busiest hours', 'onr.top': 'Top items online', 'onr.complaints': 'Complaints: {new} new in this period, {open} not resolved yet',
  'onr.none': 'No online orders in this period.',
  'onr.left': 'Left behind (last 7 days)',
  'onr.leftHint': 'Pickup orders nobody came for, and scan & pay carts left without paying. Put the items back on the shelf; a friendly call can help.',
  'onr.leftNone': 'Nothing left behind. 👍',
  'onr.kind.pickup': 'Pickup, not collected', 'onr.kind.self_checkout': 'Scan & pay, not paid',
  'onr.items': '{n} items',
}, {
  'onr.pickup': 'पिकअप और डिलीवरी ऑर्डर',
  'onr.placed': 'आए', 'onr.collected': 'ले गए या पहुँचाए', 'onr.cancelled': 'ग्राहक ने रद्द किए', 'onr.rejected': 'आपने मना किए',
  'onr.expired': 'समय पर नहीं ले गए', 'onr.open': 'अभी चालू',
  'onr.sales': 'लिए गए ऑर्डर से पैसे', 'onr.avgReady': 'तैयार होने का औसत समय', 'onr.minutes': '{n} मिनट',
  'onr.rate': '{n}% ऑर्डर ले जाए गए',
  'onr.scan': 'दुकान में स्कैन और भुगतान',
  'onr.started': 'कार्ट शुरू हुए', 'onr.verified': 'भुगतान जाँचा गया', 'onr.scanRejected': 'भुगतान नहीं मिला', 'onr.abandoned': 'बिना भुगतान छोड़े',
  'onr.flagged': 'आपने चिह्नित किए', 'onr.scanSales': 'स्कैन और भुगतान से पैसे',
  'onr.customers': 'ग्राहक', 'onr.customersN': '{n} ग्राहकों ने ऑनलाइन ख़रीदा', 'onr.returning': 'इनमें से {n} पहले भी ख़रीद चुके थे',
  'onr.hours': 'सबसे व्यस्त समय', 'onr.top': 'ऑनलाइन सबसे ज़्यादा बिके', 'onr.complaints': 'शिकायतें: इस दौरान {new} नई, {open} अभी हल नहीं',
  'onr.none': 'इस दौरान कोई ऑनलाइन ऑर्डर नहीं।',
  'onr.left': 'छोड़े गए (पिछले 7 दिन)',
  'onr.leftHint': 'पिकअप ऑर्डर जो कोई लेने नहीं आया, और स्कैन वाले कार्ट जो बिना भुगतान छोड़े गए। सामान वापस शेल्फ़ पर रखें; एक कॉल मदद कर सकता है।',
  'onr.leftNone': 'कुछ नहीं छोड़ा गया। 👍',
  'onr.kind.pickup': 'पिकअप, नहीं ले गए', 'onr.kind.self_checkout': 'स्कैन, भुगतान नहीं',
  'onr.items': '{n} सामान',
});

interface Report {
  pickup: { placed: number; collected: number; cancelled: number; rejected: number; expired: number; open: number; sales: Paise; avg_ready_minutes: number | null };
  scan: { started: number; verified: number; rejected: number; abandoned: number; open: number; sales: Paise; flagged: number };
  customers: number; returning: number;
  hours: { hour: number; orders: number }[];
  top_items: { product_id: string; name_en: string; name_hi: string; unit: Unit; qty: number; amount: Paise }[];
  complaints: { new: number; open_now: number };
}
interface Left { id: string; order_no: string; kind: 'pickup' | 'self_checkout'; name: string; phone: string; total: Paise; created_at: string; items: number }
type Choice = Extract<Period, 'today' | 'week' | 'month'>;

const hourLabel = (h: number) => `${((h + 11) % 12) + 1}${h < 12 ? 'am' : 'pm'}`;

export function OnlineReportPage() {
  const { t, lang } = useI18n();
  const [, navigate] = useLocation();
  const [choice, setChoice] = useState<Choice>('week');
  const [r, setR] = useState<Report | null>(null);
  const [left, setLeft] = useState<Left[] | null>(null);
  const [err, setErr] = useState('');
  const [from, to] = periodRange(choice, istDate());

  useEffect(() => {
    setR(null); setErr('');
    supabaseCloud.rpc<Report>('owner_online_report', { p_from: from, p_to: to }).then(setR).catch((e) => setErr(friendlyError(e)));
  }, [from, to]);
  useEffect(() => { supabaseCloud.rpc<Left[]>('owner_abandoned', { p_days: 7 }).then(setLeft).catch(() => setLeft([])); }, []);

  const row = (label: string, value: string | number, strong = false) => (
    <><dt className={strong ? 'font-semibold' : ''}>{label}</dt><dd className={`tabular text-right ${strong ? 'font-bold' : 'font-semibold'}`}>{value}</dd></>
  );
  const maxHour = Math.max(1, ...(r?.hours ?? []).map((h) => h.orders));
  const maxItem = r?.top_items[0]?.amount ?? 1;
  const decided = r ? r.pickup.collected + r.pickup.expired : 0;

  return (
    <div className="px-3 pb-6">
      <PageHeader title={t('rep.online')} onBack={() => navigate('/')} />
      <Chips<Choice> label={t('rep.period')} value={choice} onChange={setChoice} options={[
        { value: 'today', label: t('rep.today') }, { value: 'week', label: t('rep.week') }, { value: 'month', label: t('rep.month') },
      ]} />
      <p className="my-2 text-sm font-semibold text-gray-600">{from === to ? formatDate(from) : `${formatDate(from)} – ${formatDate(to)}`}</p>
      {err && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">{err}</p>}
      {!r && !err && <p className="p-6 text-center">{t('common.loading')}</p>}

      {r && (
        <div className="flex flex-col gap-3">
          {r.pickup.placed + r.scan.started === 0 && <p className="py-2 text-center text-gray-600">{t('onr.none')}</p>}
          <Card>
            <h2 className="mb-2 text-lg font-bold">{t('onr.pickup')}</h2>
            <dl className="grid grid-cols-[1fr_auto] gap-y-1" data-testid="onr-pickup">
              {row(t('onr.placed'), r.pickup.placed)}
              {row(t('onr.collected'), r.pickup.collected)}
              {row(t('onr.cancelled'), r.pickup.cancelled)}
              {row(t('onr.rejected'), r.pickup.rejected)}
              {row(t('onr.expired'), r.pickup.expired)}
              {r.pickup.open > 0 && row(t('onr.open'), r.pickup.open)}
              {row(t('onr.sales'), formatINR(r.pickup.sales), true)}
              {r.pickup.avg_ready_minutes !== null && row(t('onr.avgReady'), t('onr.minutes', { n: r.pickup.avg_ready_minutes }))}
            </dl>
            {decided > 0 && <p className="mt-2 text-sm text-gray-700">{t('onr.rate', { n: Math.round((r.pickup.collected / decided) * 100) })}</p>}
          </Card>

          <Card>
            <h2 className="mb-2 text-lg font-bold">{t('onr.scan')}</h2>
            <dl className="grid grid-cols-[1fr_auto] gap-y-1" data-testid="onr-scan">
              {row(t('onr.started'), r.scan.started)}
              {row(t('onr.verified'), r.scan.verified)}
              {row(t('onr.scanRejected'), r.scan.rejected)}
              {row(t('onr.abandoned'), r.scan.abandoned)}
              {r.scan.flagged > 0 && row(t('onr.flagged'), r.scan.flagged)}
              {row(t('onr.scanSales'), formatINR(r.scan.sales), true)}
            </dl>
          </Card>

          <Card>
            <h2 className="mb-1 text-lg font-bold">{t('onr.customers')}</h2>
            <p>{t('onr.customersN', { n: r.customers })}</p>
            {r.customers > 0 && <p className="text-gray-700">{t('onr.returning', { n: r.returning })}</p>}
            <p className="mt-2 text-sm text-gray-700">{t('onr.complaints', { new: r.complaints.new, open: r.complaints.open_now })}</p>
          </Card>

          {r.hours.length > 0 && (
            <Card>
              <h2 className="mb-2 text-lg font-bold">{t('onr.hours')}</h2>
              <ul className="flex flex-col gap-1">
                {r.hours.map((h) => (
                  <li key={h.hour} className="grid grid-cols-[3.5rem_1fr_2rem] items-center gap-2 text-sm">
                    <span>{hourLabel(h.hour)}</span>
                    <span className="h-3 rounded bg-brand" style={{ width: `${Math.max(4, (h.orders / maxHour) * 100)}%` }} />
                    <span className="tabular text-right font-semibold">{h.orders}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {r.top_items.length > 0 && (
            <Card>
              <h2 className="mb-2 text-lg font-bold">{t('onr.top')}</h2>
              <ol className="flex flex-col gap-2">
                {r.top_items.map((i) => (
                  <li key={i.product_id}>
                    <div className="flex justify-between gap-2">
                      <span className="font-semibold">{lang === 'hi' ? i.name_hi || i.name_en : i.name_en || i.name_hi}</span>
                      <span className="tabular font-semibold">{formatINR(i.amount)}</span>
                    </div>
                    <div className="h-2 rounded bg-gray-100"><div className="h-2 rounded bg-brand" style={{ width: `${(i.amount / maxItem) * 100}%` }} /></div>
                    <div className="text-sm text-gray-600">{t('rep.qtySold', { qty: formatQty(i.qty, i.unit) })}</div>
                  </li>
                ))}
              </ol>
            </Card>
          )}
        </div>
      )}

      <SectionTitle>{t('onr.left')}</SectionTitle>
      <p className="mb-2 px-1 text-sm text-gray-700">{t('onr.leftHint')}</p>
      {left?.length === 0 && <p className="px-1 text-gray-700">{t('onr.leftNone')}</p>}
      <ul className="flex flex-col gap-2" data-testid="onr-left">
        {(left ?? []).map((o) => (
          <li key={o.id}>
            <Card className="space-y-0.5">
              <p className="flex justify-between gap-2"><span className="font-bold">{o.order_no}</span><span className="tabular font-semibold">{formatINR(o.total)}</span></p>
              <p className="text-sm text-gray-700">{t(`onr.kind.${o.kind}`)} · {t('onr.items', { n: o.items })} ·{' '}
                {new Date(o.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })}</p>
              <p>{o.name}{o.phone && <a href={`tel:${o.phone}`} className="ml-2 font-semibold text-brand underline">{o.phone}</a>}</p>
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}
