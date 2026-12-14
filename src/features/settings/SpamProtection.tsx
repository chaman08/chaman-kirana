/**
 * Spam protection (migration 0012): how many open orders one customer and all new customers together may have,
 * and the list of blocked customers. Customers are blocked from an order's screen (Online orders → order → Block).
 */
import { useEffect, useState } from 'react';
import { registerStrings, useI18n } from '../../i18n/i18n';
import { formatDate } from '../../lib/dates';
import { friendlyError, supabaseCloud } from '../../sync/supabaseCloud';
import { Button, Card, Field, SectionTitle } from '../../ui/kit';
import { useToast } from '../../ui/toast';

registerStrings({
  'spam.title': 'Spam protection',
  'spam.hint': 'Stops fake orders from filling your pickup times. Orders already paid online never count.',
  'spam.perCustomer': 'Open orders a regular customer can have',
  'spam.perCustomerHint': 'Regular = signed in with Google, or has collected an order here. Counted by phone number and by mobile. 1 to 20. Usual: 2.',
  'spam.newCustomers': 'Open orders from new customers, all together',
  'spam.newCustomersHint': 'New = never collected an order here. Regular customers can always order. 1 to 500. Usual: 10.',
  'spam.perGuest': 'Open orders a guest can have',
  'spam.perGuestHint': 'Guest = not signed in with Google and never collected an order. 1 to 20. Usual: 1.',
  'spam.prepay': 'Missed pickups before they must pay first',
  'spam.prepayHint': 'Orders that were ready but not collected, in the last 60 days. After this many, new orders must be paid online first (needs a payment company, More → Online shop). 0 = never. Usual: 2.',
  'spam.save': 'Save limits',
  'spam.saved': 'Limits saved',
  'spam.invalid': 'Enter a number in the range',
  'spam.blocked': 'Blocked customers',
  'spam.none': 'Nobody is blocked. To block someone, open their order and tap "Block this customer".',
  'spam.unblock': 'Unblock',
  'spam.unblockConfirm': 'Unblock {phone}? They can order online again.',
  'spam.unblocked': 'Unblocked',
}, {
  'spam.title': 'स्पैम से बचाव',
  'spam.hint': 'नकली ऑर्डर से आपके पिकअप समय नहीं भरेंगे। ऑनलाइन भुगतान हो चुके ऑर्डर कभी नहीं गिने जाते।',
  'spam.perCustomer': 'पुराने ग्राहक के कितने खुले ऑर्डर हो सकते हैं',
  'spam.perCustomerHint': 'पुराना = Google से साइन इन, या यहाँ से ऑर्डर ले जा चुके। फ़ोन नंबर और मोबाइल दोनों से गिना जाता है। 1 से 20। आम तौर पर: 2।',
  'spam.newCustomers': 'नए ग्राहकों के कुल खुले ऑर्डर',
  'spam.newCustomersHint': 'नया = यहाँ से कभी ऑर्डर नहीं ले गए। पुराने ग्राहक हमेशा ऑर्डर कर सकते हैं। 1 से 500। आम तौर पर: 10।',
  'spam.perGuest': 'मेहमान ग्राहक के कितने खुले ऑर्डर',
  'spam.perGuestHint': 'मेहमान = Google से साइन इन नहीं और कभी ऑर्डर नहीं ले गए। 1 से 20। आम तौर पर: 1।',
  'spam.prepay': 'कितने ऑर्डर न लेने पर पहले पेमेंट',
  'spam.prepayHint': 'जो ऑर्डर तैयार थे पर पिछले 60 दिन में नहीं ले गए। इतने होने पर नए ऑर्डर का पहले ऑनलाइन पेमेंट होगा (पेमेंट कंपनी चाहिए)। 0 = कभी नहीं। आम तौर पर: 2।',
  'spam.save': 'सीमा सेव करें',
  'spam.saved': 'सीमा सेव हो गई',
  'spam.invalid': 'दी गई सीमा में नंबर डालें',
  'spam.blocked': 'ब्लॉक किए ग्राहक',
  'spam.none': 'कोई ब्लॉक नहीं है। ब्लॉक करने के लिए उनका ऑर्डर खोलें और "इस ग्राहक को ब्लॉक करें" दबाएँ।',
  'spam.unblock': 'अनब्लॉक',
  'spam.unblockConfirm': '{phone} को अनब्लॉक करें? वे फिर से ऑनलाइन ऑर्डर कर सकेंगे।',
  'spam.unblocked': 'अनब्लॉक हो गया',
});

interface Blocked { id: string; phone: string; name: string; reason: string; blocked_at: string }
/** The last two come with 0013; a cloud with only 0012 leaves them out. */
interface Guard { max_open_per_customer: number; max_open_new_customers: number; max_open_per_guest?: number; prepay_after_no_shows?: number; blocked: Blocked[] }

export function SpamProtection() {
  const { t } = useI18n();
  const toast = useToast();
  const [g, setG] = useState<Guard | null>(null);
  const [per, setPer] = useState('');
  const [newer, setNewer] = useState('');
  const [guest, setGuest] = useState('');
  const [prepay, setPrepay] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const show = (x: Guard) => {
    setG(x); setPer(String(x.max_open_per_customer)); setNewer(String(x.max_open_new_customers));
    setGuest(String(x.max_open_per_guest ?? '')); setPrepay(String(x.prepay_after_no_shows ?? ''));
  };
  useEffect(() => {
    // older clouds (0012 not run yet) don't have this: say so instead of breaking the page
    supabaseCloud.rpc<Guard>('owner_get_order_guard').then(show).catch((e) => setErr(friendlyError(e)));
  }, []);

  if (err) return (<><SectionTitle>{t('spam.title')}</SectionTitle><Card><p className="text-red-700" role="alert">{err}</p></Card></>);
  if (!g) return null;

  const perN = Number.parseInt(per, 10);
  const newN = Number.parseInt(newer, 10);
  const perBad = !(perN >= 1 && perN <= 20);
  const newBad = !(newN >= 1 && newN <= 500);
  const has0013 = g.max_open_per_guest !== undefined;
  const guestN = Number.parseInt(guest, 10);
  const prepayN = Number.parseInt(prepay, 10);
  const guestBad = has0013 && !(guestN >= 1 && guestN <= 20);
  const prepayBad = has0013 && !(prepayN >= 0 && prepayN <= 10);

  const save = async () => {
    setBusy(true);
    try {
      show(await supabaseCloud.rpc<Guard>('owner_save_order_guard', {
        p: { max_open_per_customer: perN, max_open_new_customers: newN, ...(has0013 ? { max_open_per_guest: guestN, prepay_after_no_shows: prepayN } : {}) },
      }));
      toast(t('spam.saved'));
    } catch (e) { toast(friendlyError(e), 'error'); } finally { setBusy(false); }
  };
  const unblock = async (b: Blocked) => {
    if (!window.confirm(t('spam.unblockConfirm', { phone: b.phone || b.name }))) return;
    try {
      const blocked = await supabaseCloud.rpc<Blocked[]>('owner_unblock_customer', { p_block: b.id });
      setG({ ...g, blocked });
      toast(t('spam.unblocked'));
    } catch (e) { toast(friendlyError(e), 'error'); }
  };

  return (
    <>
      <SectionTitle>{t('spam.title')}</SectionTitle>
      <Card className="flex flex-col gap-3">
        <p className="text-sm text-gray-600">{t('spam.hint')}</p>
        <Field label={t('spam.perCustomer')} hint={t('spam.perCustomerHint')} inputMode="numeric" value={per}
          error={perBad ? t('spam.invalid') : null} onChange={(e) => setPer(e.target.value.replace(/\D/g, '').slice(0, 2))} />
        <Field label={t('spam.newCustomers')} hint={t('spam.newCustomersHint')} inputMode="numeric" value={newer}
          error={newBad ? t('spam.invalid') : null} onChange={(e) => setNewer(e.target.value.replace(/\D/g, '').slice(0, 3))} />
        {has0013 && (
          <>
            <Field label={t('spam.perGuest')} hint={t('spam.perGuestHint')} inputMode="numeric" value={guest}
              error={guestBad ? t('spam.invalid') : null} onChange={(e) => setGuest(e.target.value.replace(/\D/g, '').slice(0, 2))} />
            <Field label={t('spam.prepay')} hint={t('spam.prepayHint')} inputMode="numeric" value={prepay}
              error={prepayBad ? t('spam.invalid') : null} onChange={(e) => setPrepay(e.target.value.replace(/\D/g, '').slice(0, 2))} />
          </>
        )}
        <Button variant="secondary" disabled={busy || perBad || newBad || guestBad || prepayBad} onClick={() => void save()}>{t('spam.save')}</Button>
      </Card>

      <SectionTitle>{t('spam.blocked')}</SectionTitle>
      <Card>
        {g.blocked.length === 0 ? <p className="text-gray-600">{t('spam.none')}</p> : (
          <ul className="divide-y divide-gray-100">
            {g.blocked.map((b) => (
              <li key={b.id} className="flex items-center justify-between gap-2 py-2">
                <span>
                  <span className="block font-semibold">{b.phone || '—'}{b.name ? ` · ${b.name}` : ''}</span>
                  <span className="block text-sm text-gray-600">{formatDate(b.blocked_at)}{b.reason ? ` · ${b.reason}` : ''}</span>
                </span>
                <button type="button" onClick={() => void unblock(b)} className="min-h-12 shrink-0 rounded-xl px-3 font-semibold text-brand underline">
                  {t('spam.unblock')}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
