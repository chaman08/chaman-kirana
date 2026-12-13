/**
 * Owner: payments made through the payment company (Razorpay / Cashfree), phase 8. Refunds first: money that
 * arrived for an order that was closed, or for the wrong amount, is never billed; you send it back from the
 * company's dashboard and then mark it here.
 */
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { registerStrings, useI18n } from '../../i18n/i18n';
import { formatINR } from '../../lib/money';
import { onlineApi, type OnlinePaymentRow } from '../../sync/onlineApi';
import { friendlyError, supabaseCloud } from '../../sync/supabaseCloud';
import { Button, Card, Field, PageHeader, SectionTitle, Sheet } from '../../ui/kit';
import { useToast } from '../../ui/toast';

registerStrings({
  'op.title': 'Online payments',
  'op.hint': 'Payments confirmed by the payment company in the last 30 days. Money is settled to your bank account by the company, usually in 1 to 2 working days.',
  'op.none': 'No online payments yet.',
  'op.refunds': 'Refund these',
  'op.refundHint': 'The money arrived but no bill was made. Open the payment company\'s dashboard, find the payment by its number, refund it, then mark it here.',
  'op.recent': 'Recent',
  'op.st.paid': 'Paid', 'op.st.failed': 'Failed', 'op.st.refund_needed': 'Refund needed', 'op.st.refunded': 'Refunded',
  'op.ref': 'Payment no. {ref}',
  'op.markRefunded': 'I refunded it',
  'op.note': 'Note (optional), e.g. refund number',
  'op.saved': 'Marked as refunded.',
  'op.order': 'Order {no}',
  'op.scan': 'Scan & pay',
  'op.pickup': 'Pickup',
}, {
  'op.title': 'ऑनलाइन पेमेंट',
  'op.hint': 'पिछले 30 दिन के पेमेंट जो पेमेंट कंपनी ने पक्के किए। कंपनी पैसे आपके बैंक खाते में आम तौर पर 1–2 कामकाजी दिन में भेजती है।',
  'op.none': 'अभी कोई ऑनलाइन पेमेंट नहीं।',
  'op.refunds': 'ये पैसे लौटाने हैं',
  'op.refundHint': 'पैसे आए पर बिल नहीं बना। पेमेंट कंपनी का डैशबोर्ड खोलें, पेमेंट नंबर से ढूँढें, पैसे लौटाएँ, फिर यहाँ दर्ज करें।',
  'op.recent': 'हाल के',
  'op.st.paid': 'मिला', 'op.st.failed': 'नहीं हुआ', 'op.st.refund_needed': 'लौटाना है', 'op.st.refunded': 'लौटा दिया',
  'op.ref': 'पेमेंट नंबर {ref}',
  'op.markRefunded': 'मैंने लौटा दिया',
  'op.note': 'नोट (चाहें तो), जैसे रिफ़ंड नंबर',
  'op.saved': 'लौटाया हुआ दर्ज हो गया।',
  'op.order': 'ऑर्डर {no}',
  'op.scan': 'स्कैन और भुगतान',
  'op.pickup': 'पिकअप',
});

const money = (p: number) => formatINR(p, { hideZeroPaise: true });
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

export function OnlinePaymentsPage() {
  const { t } = useI18n();
  const toast = useToast();
  const [, navigate] = useLocation();
  const api = onlineApi(supabaseCloud);
  const [rows, setRows] = useState<OnlinePaymentRow[] | null>(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<OnlinePaymentRow | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => api.onlinePayments(30).then((r) => setRows(r.items)).catch((e) => setErr(friendlyError(e)));
  useEffect(() => { void load(); }, []);

  const markRefunded = async () => {
    if (!open) return;
    setBusy(true);
    try { await api.markRefunded(open.id, note); setOpen(null); setNote(''); toast(t('op.saved')); await load(); }
    catch (e) { toast(friendlyError(e), 'error'); } finally { setBusy(false); }
  };

  const refunds = (rows ?? []).filter((r) => r.status === 'refund_needed');
  const rest = (rows ?? []).filter((r) => r.status !== 'refund_needed');
  const Row = ({ r }: { r: OnlinePaymentRow }) => (
    <Card className={`space-y-1 ${r.status === 'refund_needed' ? 'ring-2 ring-red-700' : ''}`}>
      <p className="flex justify-between gap-2">
        <span className="font-bold">{r.name || '—'} · {r.phone}</span>
        <span className="tabular text-lg font-bold">{money(r.amount)}</span>
      </p>
      <p className="text-sm text-gray-700">
        <Link href={`/${r.kind === 'pickup' ? r.order_id : 'scan/log'}`} className="font-semibold text-brand underline">{t('op.order', { no: r.order_no })}</Link>
        {' · '}{t(r.kind === 'pickup' ? 'op.pickup' : 'op.scan')} · {r.gateway === 'razorpay' ? 'Razorpay' : 'Cashfree'}{r.method ? ` (${r.method})` : ''}
      </p>
      <p className="text-sm">
        <span className={`font-semibold ${r.status === 'paid' ? 'text-green-800' : r.status === 'refund_needed' ? 'text-red-800' : 'text-gray-700'}`}>{t(`op.st.${r.status}`)}</span>
        {' · '}{when(r.paid_at ?? r.created_at)}{r.bill_no ? ` · ${r.bill_no}` : ''}
      </p>
      {r.payment_ref && <p className="tabular text-sm text-gray-700">{t('op.ref', { ref: r.payment_ref })}</p>}
      {r.problem && r.status !== 'paid' && <p className="text-sm text-red-800">{r.problem}</p>}
      {r.note && <p className="text-sm text-gray-700">{r.note}</p>}
      {r.status === 'refund_needed' && <Button className="mt-1" onClick={() => { setNote(''); setOpen(r); }}>{t('op.markRefunded')}</Button>}
    </Card>
  );

  return (
    <div className="px-3 pb-6">
      <PageHeader title={t('op.title')} onBack={() => navigate('/')} />
      <p className="mb-2 px-1 text-gray-700">{t('op.hint')}</p>
      {err && <p role="alert" className="mb-2 rounded-xl bg-red-50 p-3 text-red-800">{err}</p>}
      {rows === null && !err && <p className="p-6 text-center">{t('common.loading')}</p>}
      {rows?.length === 0 && <p className="p-6 text-center text-gray-700">{t('op.none')}</p>}
      {refunds.length > 0 && (
        <>
          <SectionTitle>{t('op.refunds')}</SectionTitle>
          <p className="mb-2 px-1 text-sm text-gray-700">{t('op.refundHint')}</p>
          <ul className="space-y-2">{refunds.map((r) => <li key={r.id}><Row r={r} /></li>)}</ul>
        </>
      )}
      {rest.length > 0 && (
        <>
          <SectionTitle>{t('op.recent')}</SectionTitle>
          <ul className="space-y-2" data-testid="op-list">{rest.map((r) => <li key={r.id}><Row r={r} /></li>)}</ul>
        </>
      )}
      <Sheet open={!!open} onClose={() => setOpen(null)} title={t('op.markRefunded')}>
        {open && <p className="mb-3">{open.name} · {money(open.amount)} · {open.payment_ref}</p>}
        <Field label={t('op.note')} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} className="mb-3" />
        <Button big className="w-full" disabled={busy} onClick={() => void markRefunded()}>{t('op.markRefunded')}</Button>
      </Sheet>
    </div>
  );
}
