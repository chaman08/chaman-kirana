/**
 * Owner: scan & pay at the counter. Live bills (customer says paid → check your UPI app → verify),
 * reject with a reason or flag to look at later, recently verified, and a 7-day log to review.
 * Scan & pay is a trust system: the money is only "received" when YOU have seen it in your UPI app.
 */
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { registerStrings, useI18n } from '../../i18n/i18n';
import { formatINR, type Paise } from '../../lib/money';
import { effectiveQty, istDayKey, istTime, type Order } from '../../lib/orders';
import { formatQty } from '../../lib/qty';
import { displayName } from '../../services/productService';
import { syncNow } from '../../sync/engine';
import { refreshOwnerOrders } from '../../sync/orderWatch';
import { friendlyError, supabaseCloud } from '../../sync/supabaseCloud';
import { Button, Card, Field, PageHeader, SectionTitle, Sheet } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { upsertOwnerOrder, useOwnerOrders } from './orderStore';

registerStrings({
  'sc.title': 'Scan & pay',
  'sc.hint': 'Customers who scanned and paid on their phone. Check the money in your UPI app, then verify. The bill code is on their screen.',
  'sc.find': 'Bill code on the customer\'s screen',
  'sc.none': 'No scan & pay bills open right now.',
  'sc.waitingPay': 'Not paid yet',
  'sc.saysPaid': 'Says paid at {time}',
  'sc.ref': 'UPI ref {ref}',
  'sc.far': 'Phone was {m} m from the shop',
  'sc.flagged': 'Flagged: {note}',
  'sc.expires': 'Held until {time}',
  'sc.items': '{n} items',
  'sc.verify': 'Money received: verify',
  'sc.verifyTitle': 'Did the money arrive?',
  'sc.verifyText': 'Open your UPI app and check that {amount} arrived from this customer (ref {ref}). Only then verify.',
  'sc.verifyGo': 'Yes, {amount} arrived',
  'sc.verified': 'Verified. Bill {no} made.',
  'sc.reject': 'Reject',
  'sc.rejectTitle': 'Reject this bill?',
  'sc.reason': 'Reason (the customer sees this)',
  'sc.r.noMoney': 'Payment not received',
  'sc.r.wrongAmount': 'Amount paid is wrong',
  'sc.r.items': 'Items do not match',
  'sc.rejectGo': 'Reject',
  'sc.flag': 'Flag',
  'sc.flagTitle': 'Flag to look at later',
  'sc.flagNote': 'Note for yourself',
  'sc.flagGo': 'Save flag',
  'sc.recent': 'Verified in the last 3 hours',
  'sc.log': 'Scan & pay log (7 days)',
  'sc.logHint': 'Every scan & pay bill: paid, verified, rejected, timed out or cancelled. Flags and distance help you spot problems.',
  'sc.byPhone': 'Today per phone',
  'sc.st.awaiting_payment': 'Not paid',
  'sc.st.payment_claimed': 'Says paid',
  'sc.st.verified': 'Verified',
  'sc.st.rejected': 'Rejected',
  'sc.st.expired': 'Timed out',
  'sc.st.cancelled': 'Cancelled',
  'sc.refresh': 'Refresh',
}, {
  'sc.title': 'स्कैन और पेमेंट',
  'sc.hint': 'जिन ग्राहकों ने फ़ोन से स्कैन करके पेमेंट किया। अपने UPI ऐप में पैसे देखें, फिर पक्का करें। बिल कोड उनकी स्क्रीन पर है।',
  'sc.find': 'ग्राहक की स्क्रीन वाला बिल कोड',
  'sc.none': 'अभी कोई स्कैन-पेमेंट बिल खुला नहीं।',
  'sc.waitingPay': 'अभी पेमेंट नहीं',
  'sc.saysPaid': '{time} पर पेमेंट बताया',
  'sc.ref': 'UPI रेफ़ {ref}',
  'sc.far': 'फ़ोन दुकान से {m} मीटर दूर था',
  'sc.flagged': 'निशान: {note}',
  'sc.expires': '{time} तक रुका',
  'sc.items': '{n} सामान',
  'sc.verify': 'पैसे आ गए: पक्का करें',
  'sc.verifyTitle': 'क्या पैसे आए?',
  'sc.verifyText': 'अपना UPI ऐप खोलकर देखें कि इस ग्राहक से {amount} आए (रेफ़ {ref})। तभी पक्का करें।',
  'sc.verifyGo': 'हाँ, {amount} आ गए',
  'sc.verified': 'पक्का हुआ। बिल {no} बना।',
  'sc.reject': 'मना करें',
  'sc.rejectTitle': 'यह बिल मना करें?',
  'sc.reason': 'कारण (ग्राहक को दिखेगा)',
  'sc.r.noMoney': 'पेमेंट नहीं आया',
  'sc.r.wrongAmount': 'ग़लत रक़म आई',
  'sc.r.items': 'सामान मेल नहीं खाता',
  'sc.rejectGo': 'मना करें',
  'sc.flag': 'निशान लगाएँ',
  'sc.flagTitle': 'बाद में देखने के लिए निशान',
  'sc.flagNote': 'अपने लिए नोट',
  'sc.flagGo': 'निशान सेव करें',
  'sc.recent': 'पिछले 3 घंटे में पक्के',
  'sc.log': 'स्कैन-पेमेंट रिकॉर्ड (7 दिन)',
  'sc.logHint': 'हर स्कैन-पेमेंट बिल: पेमेंट, पक्का, मना, समय ख़त्म या रद्द। निशान और दूरी से गड़बड़ पकड़ें।',
  'sc.byPhone': 'आज हर फ़ोन नंबर पर',
  'sc.st.awaiting_payment': 'पेमेंट नहीं',
  'sc.st.payment_claimed': 'पेमेंट बताया',
  'sc.st.verified': 'पक्का',
  'sc.st.rejected': 'मना',
  'sc.st.expired': 'समय ख़त्म',
  'sc.st.cancelled': 'रद्द',
  'sc.refresh': 'ताज़ा करें',
});

const money = (p: Paise) => formatINR(p, { hideZeroPaise: true });

export function ScanPayPage() {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const { scan } = useOwnerOrders();
  const [recent, setRecent] = useState<Order[]>([]);
  const [code, setCode] = useState('');

  const load = () => {
    void refreshOwnerOrders();
    void supabaseCloud.rpc<Order[]>('owner_list_orders', { p_group: 'recent_verified' }).then(setRecent).catch(() => {});
  };
  // The counter needs answers fast: look every 8 seconds while this screen is open.
  useEffect(() => { load(); const timer = setInterval(load, 8000); return () => clearInterval(timer); }, []);

  const list = [...(scan ?? [])]
    .filter((o) => !code || (o.exit_code ?? '').startsWith(code))
    .sort((a, b) => Number(b.status === 'payment_claimed') - Number(a.status === 'payment_claimed') || Date.parse(b.created_at) - Date.parse(a.created_at));

  return (
    <div className="px-3 pb-6">
      <PageHeader title={t('sc.title')} onBack={() => navigate('/')}
        right={<Link href="/scan/log" className="flex min-h-12 items-center px-2 font-semibold text-brand underline">{t('sc.log')}</Link>} />
      <p className="mb-3 text-gray-700">{t('sc.hint')}</p>
      <Field label={t('sc.find')} value={code} autoComplete="off" autoCapitalize="characters"
        onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))} />
      {scan !== null && list.length === 0 && <p className="p-6 text-center text-gray-700">{t('sc.none')}</p>}
      <ul className="mt-3 space-y-3">{list.map((o) => <li key={o.id}><ScanCard order={o} onDone={load} /></li>)}</ul>
      {recent.length > 0 && (
        <>
          <SectionTitle>{t('sc.recent')}</SectionTitle>
          <ul className="space-y-2">
            {recent.map((o) => (
              <li key={o.id} className="flex justify-between gap-2 rounded-xl bg-white p-3 ring-1 ring-black/5">
                <span><b className="tabular tracking-widest">{o.exit_code}</b> · {o.contact_name}</span>
                <span className="tabular">{money(o.grand_total)} · {o.bill_no}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function ScanCard({ order: o, onDone }: { order: Order; onDone: () => void }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const [sheet, setSheet] = useState<'verify' | 'reject' | 'flag' | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const claimed = o.status === 'payment_claimed';
  const items = o.items.filter((i) => effectiveQty(i) > 0);

  const review = async (action: 'verify' | 'reject' | 'flag', note = '') => {
    setBusy(true);
    try {
      const next = await supabaseCloud.rpc<Order>('owner_review_self_checkout', { p_order: o.id, p_action: action, p_note: note });
      upsertOwnerOrder(next);
      setSheet(null); setText('');
      if (action === 'verify') {
        toast(t('sc.verified', { no: next.bill_no ?? '' }));
        void syncNow(supabaseCloud).catch(() => {}); // the bill and stock change come to this phone now
      }
      onDone();
    } catch (e) { toast(friendlyError(e), 'error'); }
    finally { setBusy(false); }
  };

  return (
    <Card className={claimed ? 'ring-2 ring-accent' : ''}>
      <div className="flex items-start justify-between gap-2">
        <span className="tabular text-3xl font-black tracking-[0.2em]">{o.exit_code}</span>
        <span className={`rounded-full px-2 py-0.5 text-sm font-bold ${claimed ? 'bg-accent text-black' : 'bg-gray-100'}`}>{t(`sc.st.${o.status}`)}</span>
      </div>
      <p className="mt-1 text-lg font-semibold">{o.contact_name} · <a className="text-brand underline" href={`tel:${o.contact_phone}`}>{o.contact_phone}</a></p>
      <p className="text-xl font-bold">{t('sc.items', { n: items.length })} · <span className="tabular">{money(o.grand_total)}</span></p>
      {claimed && o.paid_claimed_at
        ? <p className="font-semibold">{t('sc.saysPaid', { time: istTime(o.paid_claimed_at) })}{o.upi_ref ? ` · ${t('sc.ref', { ref: o.upi_ref })}` : ''}</p>
        : <p className="text-gray-700">{t('sc.waitingPay')} · {t('sc.expires', { time: istTime(o.expires_at) })}</p>}
      {o.checks?.distance_m != null && <p className="font-semibold text-amber-900">{t('sc.far', { m: o.checks.distance_m })}</p>}
      {o.checks?.flagged && <p className="font-semibold text-red-800">{t('sc.flagged', { note: o.checks.flag_note })}</p>}
      <details className="mt-1">
        <summary className="min-h-11 cursor-pointer py-2 font-semibold">{t('sc.items', { n: items.length })}</summary>
        <ul className="text-sm">
          {items.map((i) => <li key={i.id} className="flex justify-between"><span>{displayName(i, lang)} × {formatQty(effectiveQty(i), i.unit)}</span><span className="tabular">{money(i.line_total)}</span></li>)}
        </ul>
      </details>
      <div className="mt-2 grid grid-cols-3 gap-2">
        <Button className="col-span-3" big disabled={busy} onClick={() => setSheet('verify')}>{t('sc.verify')}</Button>
        <Button variant="secondary" disabled={busy} onClick={() => setSheet('reject')}>{t('sc.reject')}</Button>
        <Button variant="secondary" disabled={busy} onClick={() => setSheet('flag')}>{t('sc.flag')}</Button>
      </div>

      <Sheet open={sheet === 'verify'} onClose={() => setSheet(null)} title={t('sc.verifyTitle')}>
        <p className="mb-3 text-lg">{t('sc.verifyText', { amount: money(o.grand_total), ref: o.upi_ref ?? '—' })}</p>
        <Button big className="w-full" disabled={busy} onClick={() => void review('verify')}>{t('sc.verifyGo', { amount: money(o.grand_total) })}</Button>
      </Sheet>
      <Sheet open={sheet === 'reject'} onClose={() => setSheet(null)} title={t('sc.rejectTitle')}>
        <div className="mb-3 flex flex-wrap gap-2">
          {(['sc.r.noMoney', 'sc.r.wrongAmount', 'sc.r.items'] as const).map((k) => (
            <button key={k} type="button" onClick={() => setText(t(k))} className="min-h-11 rounded-xl bg-white px-3 font-semibold ring-2 ring-gray-300">{t(k)}</button>
          ))}
        </div>
        <Field label={t('sc.reason')} value={text} maxLength={200} onChange={(e) => setText(e.target.value)} />
        <Button big variant="danger" className="mt-3 w-full" disabled={busy || !text.trim()} onClick={() => void review('reject', text.trim())}>{t('sc.rejectGo')}</Button>
      </Sheet>
      <Sheet open={sheet === 'flag'} onClose={() => setSheet(null)} title={t('sc.flagTitle')}>
        <Field label={t('sc.flagNote')} value={text} maxLength={300} onChange={(e) => setText(e.target.value)} />
        <Button big className="mt-3 w-full" disabled={busy || !text.trim()} onClick={() => void review('flag', text.trim())}>{t('sc.flagGo')}</Button>
      </Sheet>
    </Card>
  );
}

export function ScanPayLog() {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const [list, setList] = useState<Order[] | null>(null);
  const [err, setErr] = useState('');
  const load = () => supabaseCloud.rpc<Order[]>('owner_list_orders', { p_group: 'all', p_limit: 300 })
    .then((all) => setList(all.filter((o) => o.kind === 'self_checkout'))).catch((e) => setErr(friendlyError(e)));
  useEffect(() => { void load(); }, []);

  const today = istDayKey(new Date());
  const perPhone = new Map<string, { name: string; total: number; n: number }>();
  for (const o of list ?? []) {
    if (istDayKey(o.created_at) !== today || !['awaiting_payment', 'payment_claimed', 'verified'].includes(o.status)) continue;
    const p = perPhone.get(o.contact_phone) ?? { name: o.contact_name, total: 0, n: 0 };
    p.total += o.grand_total; p.n += 1;
    perPhone.set(o.contact_phone, p);
  }

  return (
    <div className="px-3 pb-6">
      <PageHeader title={t('sc.log')} onBack={() => navigate('/scan')}
        right={<button type="button" onClick={() => void load()} className="min-h-12 px-2 font-semibold text-brand underline">{t('sc.refresh')}</button>} />
      <p className="mb-3 text-gray-700">{t('sc.logHint')}</p>
      {err && <p role="alert" className="text-red-800">{err}</p>}
      {perPhone.size > 0 && (
        <>
          <SectionTitle>{t('sc.byPhone')}</SectionTitle>
          <Card>
            <ul className="space-y-1">
              {[...perPhone].sort((a, b) => b[1].total - a[1].total).map(([phone, p]) => (
                <li key={phone} className="flex justify-between gap-2"><span>{p.name} · {phone} · {p.n}</span><span className="tabular font-semibold">{money(p.total)}</span></li>
              ))}
            </ul>
          </Card>
        </>
      )}
      <ul className="mt-3 space-y-2">
        {(list ?? []).map((o) => (
          <li key={o.id} className={`rounded-xl bg-white p-3 ring-1 ${o.checks?.flagged ? 'ring-2 ring-red-700' : 'ring-black/5'}`}>
            <span className="flex justify-between gap-2">
              <span><b className="tabular tracking-widest">{o.exit_code}</b> · {o.contact_name} · {o.contact_phone}</span>
              <span className="tabular font-semibold">{money(o.grand_total)}</span>
            </span>
            <span className="block text-sm text-gray-700">
              {new Date(o.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
              {' · '}{t(`sc.st.${o.status}`)}{o.bill_no ? ` · ${o.bill_no}` : ''}{o.upi_ref ? ` · ${t('sc.ref', { ref: o.upi_ref })}` : ''}
              {o.checks?.distance_m != null ? ` · ${o.checks.distance_m} m` : ''}
            </span>
            {o.reject_reason && <span className="block text-sm text-red-800">{o.reject_reason}</span>}
            {o.checks?.flagged && <span className="block text-sm font-semibold text-red-800">{t('sc.flagged', { note: o.checks.flag_note })}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
