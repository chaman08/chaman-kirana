/**
 * More → Online shop: everything the customer app shows or obeys. Saved in the cloud (needs cloud backup on).
 * Loaded only when opened.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import { useApp } from '../../app/AppContext';
import { registerStrings, useI18n, type TFn } from '../../i18n/i18n';
import { qrSvg } from '../../lib/qr';
import { DAYS, validateHours, type Hours, type Interval } from '../../lib/hours';
import { formatINR, paiseToInput, parseRupees } from '../../lib/money';
import { parseQty, qtyToInput } from '../../lib/qty';
import { formatDate } from '../../lib/dates';
import { isValidUpiId } from '../../lib/upi';
import { getLink } from '../../sync/engine';
import { customerAppUrl, onlineApi, paymentsHealth, scanPayUrl, type Announcement, type OnlineSettings, type PaymentsHealth } from '../../sync/onlineApi';
import { currentSession, friendlyError, supabaseCloud } from '../../sync/supabaseCloud';
import { Chips, MoneyInput, QtyInput } from '../../ui/inputs';
import { Button, Card, Field, PageHeader, SectionTitle, Sheet, Toggle } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { DeliverySettings } from './DeliverySettings';
import { SpamProtection } from './SpamProtection';

const api = onlineApi(supabaseCloud);

registerStrings({
  'on.title': 'Online shop',
  'on.needCloud': 'The online shop uses your cloud. Switch on cloud backup first.',
  'on.goCloud': 'Open Backup & cloud',
  'on.accepting': 'Taking pickup orders now',
  'on.acceptingHint': 'Switch off any time (busy, closing early). Customers see "Not taking orders right now".',
  'on.acceptingOn': 'Orders are ON',
  'on.acceptingOff': 'Orders are OFF',
  'on.customerLink': 'Customer app: {url}',
  'on.hours': 'Opening hours',
  'on.closed': 'Closed',
  'on.addBreak': 'Add second time',
  'on.removeBreak': 'Remove second time',
  'on.copyAll': 'Use {day} for every day',
  'on.pickup': 'Pickup orders',
  'on.slot': 'Pickup slot length',
  'on.prep': 'Time you need to pack an order',
  'on.maxPerSlot': 'Most orders in one slot',
  'on.daysAhead': 'How many days ahead customers can book',
  'on.grace': 'Keep a packed order for (after its slot ends)',
  'on.minOrder': 'Minimum order (0 = none)',
  'on.cutoff': 'Pre-orders for the next day close at',
  'on.cutoffHint': 'For items marked "Pre-order only". Later orders come one day later.',
  'on.payNow': 'Allow "Pay now by UPI"',
  'on.payNowHint': 'Customers pay once you mark the order ready, so the amount is final after weighing.',
  'on.mins': '{n} min',
  'on.hrs': '{n} hr',
  'on.stock': 'Stock shown to customers',
  'on.stockHint': 'Customers only see "In stock", "Few left" or "Out of stock". These amounts are never offered online, so you never promise your last units.',
  'on.holdPacked': 'Keep back, packed items',
  'on.holdLoose': 'Keep back, loose items',
  'on.payment': 'UPI for online payments',
  'on.upiHint': 'Leave empty to use the UPI ID on your bills ({upi}).',
  'on.upiName': 'Name shown in UPI apps',
  'on.gateway': 'Payment company (automatic confirmation)',
  'on.gatewayHint': 'With Razorpay or Cashfree, customers pay by UPI, card or net banking and the payment is confirmed automatically: nothing to check by hand. The company charges a small fee per payment. Set up its keys first (README, "Online payments").',
  'on.gw.none': 'Off',
  'on.gwReady': 'Keys found on the server ✓',
  'on.gwTest': 'Test keys: no real money moves. Switch to live keys before opening.',
  'on.gwMissing': 'Keys are not set on the server yet. Until they are, customers are asked to pay by UPI.',
  'on.gwUnknown': 'Could not reach the payment service to check the keys.',
  'on.sc': 'Scan & pay in store',
  'on.scOn': 'Allow scan & pay in store',
  'on.scHint': 'Customers scan items with their phone and pay by UPI. You check the money arrived before they leave.',
  'on.cap': 'Most one phone number can pay this way per day',
  'on.cartMins': 'Hold scanned items while the customer pays',
  'on.loc': 'Warn if the phone is far from the shop',
  'on.locHint': 'Only a warning to you. Customers are never blocked because of location.',
  'on.locSet': 'Use this phone\'s location as the shop',
  'on.locSaved': 'Shop location: {lat}, {lng}',
  'on.locNone': 'Shop location not set yet',
  'on.radius': 'Counts as "in the shop" within',
  'on.rotate': 'Rotate shop QR',
  'on.qrPoster': 'Shop QR for posters',
  'on.qrPosterHint': 'Print it and stick it inside the shop. It keeps working until you rotate it. Use "Print posters" for ready-made A4 posters.',
  'on.posters': 'Print posters (A4)',
  'on.qrDaily': 'Today\'s QR',
  'on.qrDailyHint': 'Changes every day. Show it on a screen or phone at the counter if you want extra safety.',
  'on.qrAfterSave': 'Save to see the shop QR codes.',
  'on.rotateHint': 'Makes old scan & pay QR codes stop working. Print new posters afterwards.',
  'on.rotateConfirm': 'Old QR posters will stop working. Rotate now?',
  'on.rotated': 'QR rotated. Print new posters.',
  'on.details': 'Shop details and legal',
  'on.detailsHint': 'Shown on the "Shop details" page in the customer app. Required for online selling in India.',
  'on.legalName': 'Legal name of the business',
  'on.email': 'Email for customers',
  'on.grievanceName': 'Grievance officer name',
  'on.grievanceContact': 'Grievance officer phone or email',
  'on.landmark': 'Landmark / how to find the shop',
  'on.refundEn': 'Refund and cancellation policy (English)',
  'on.refundHi': 'Refund and cancellation policy (Hindi)',
  'on.save': 'Save online shop settings',
  'on.saved': 'Saved. Customers see the change now.',
  'on.news': 'Offers and announcements',
  'on.newsAdd': 'Add offer or announcement',
  'on.newsEdit': 'Edit',
  'on.newsNone': 'Nothing posted yet.',
  'on.kindOffer': 'Offer',
  'on.kindNotice': 'Notice',
  'on.titleEn': 'Title (English)',
  'on.titleHi': 'Title (Hindi)',
  'on.bodyEn': 'Details (English, optional)',
  'on.bodyHi': 'Details (Hindi, optional)',
  'on.from': 'Show from (optional)',
  'on.to': 'Show until (optional)',
  'on.active': 'Show to customers',
  'on.hidden': 'hidden',
  'on.invalid': 'Please check this value',
  'on.loadFail': 'Could not load the online shop settings: {msg}',
}, {
  'on.title': 'ऑनलाइन दुकान',
  'on.needCloud': 'ऑनलाइन दुकान आपके क्लाउड से चलती है। पहले क्लाउड बैकअप चालू करें।',
  'on.goCloud': 'बैकअप और क्लाउड खोलें',
  'on.accepting': 'अभी पिकअप ऑर्डर ले रहे हैं',
  'on.acceptingHint': 'कभी भी बंद करें (भीड़ है, जल्दी बंद कर रहे हैं)। ग्राहकों को "अभी ऑर्डर नहीं ले रहे" दिखेगा।',
  'on.acceptingOn': 'ऑर्डर चालू हैं',
  'on.acceptingOff': 'ऑर्डर बंद हैं',
  'on.customerLink': 'ग्राहक ऐप: {url}',
  'on.hours': 'दुकान का समय',
  'on.closed': 'बंद',
  'on.addBreak': 'दूसरा समय जोड़ें',
  'on.removeBreak': 'दूसरा समय हटाएँ',
  'on.copyAll': '{day} का समय हर दिन लगाएँ',
  'on.pickup': 'पिकअप ऑर्डर',
  'on.slot': 'पिकअप स्लॉट कितना लंबा',
  'on.prep': 'ऑर्डर पैक करने में लगने वाला समय',
  'on.maxPerSlot': 'एक स्लॉट में ज़्यादा से ज़्यादा ऑर्डर',
  'on.daysAhead': 'ग्राहक कितने दिन आगे तक बुक कर सकते हैं',
  'on.grace': 'स्लॉट ख़त्म होने के बाद पैक ऑर्डर कितनी देर रखें',
  'on.minOrder': 'कम से कम ऑर्डर (0 = कोई सीमा नहीं)',
  'on.cutoff': 'अगले दिन के प्री-ऑर्डर बंद होने का समय',
  'on.cutoffHint': '"सिर्फ़ प्री-ऑर्डर" वाले सामान के लिए। इसके बाद के ऑर्डर एक दिन बाद मिलते हैं।',
  'on.payNow': '"अभी UPI से भुगतान" की सुविधा दें',
  'on.payNowHint': 'ग्राहक तब भुगतान करते हैं जब आप ऑर्डर तैयार कर दें, ताकि तौल के बाद रकम पक्की हो।',
  'on.mins': '{n} मिनट',
  'on.hrs': '{n} घंटे',
  'on.stock': 'ग्राहकों को दिखने वाला स्टॉक',
  'on.stockHint': 'ग्राहकों को सिर्फ़ "स्टॉक में", "कुछ ही बचे" या "स्टॉक ख़त्म" दिखता है। यह मात्रा ऑनलाइन कभी नहीं दी जाती, ताकि आख़िरी सामान का वादा न हो।',
  'on.holdPacked': 'रोक कर रखें, पैक सामान',
  'on.holdLoose': 'रोक कर रखें, खुला सामान',
  'on.payment': 'ऑनलाइन भुगतान के लिए UPI',
  'on.upiHint': 'खाली छोड़ें तो बिल वाली UPI ID लगेगी ({upi})।',
  'on.upiName': 'UPI ऐप में दिखने वाला नाम',
  'on.gateway': 'पेमेंट कंपनी (अपने आप पुष्टि)',
  'on.gatewayHint': 'Razorpay या Cashfree से ग्राहक UPI, कार्ड या नेट बैंकिंग से पेमेंट करते हैं और पेमेंट अपने आप पक्का हो जाता है: हाथ से कुछ जाँचना नहीं। कंपनी हर पेमेंट पर थोड़ी फ़ीस लेती है। पहले उसकी चाबियाँ (keys) लगाएँ (README, "Online payments")।',
  'on.gw.none': 'बंद',
  'on.gwReady': 'सर्वर पर चाबियाँ मिल गईं ✓',
  'on.gwTest': 'टेस्ट चाबियाँ: असली पैसे नहीं चलते। दुकान खोलने से पहले लाइव चाबियाँ लगाएँ।',
  'on.gwMissing': 'सर्वर पर चाबियाँ अभी नहीं लगीं। तब तक ग्राहकों को UPI से पेमेंट करने को कहा जाएगा।',
  'on.gwUnknown': 'चाबियाँ जाँचने के लिए पेमेंट सेवा से संपर्क नहीं हो सका।',
  'on.sc': 'दुकान में स्कैन करके भुगतान',
  'on.scOn': 'दुकान में स्कैन करके भुगतान की सुविधा दें',
  'on.scHint': 'ग्राहक अपने फ़ोन से सामान स्कैन करके UPI से भुगतान करते हैं। उनके जाने से पहले आप पैसा आया है यह देखते हैं।',
  'on.cap': 'एक फ़ोन नंबर से दिन में ज़्यादा से ज़्यादा इतना',
  'on.cartMins': 'ग्राहक के भुगतान तक स्कैन किया सामान रोक कर रखें',
  'on.loc': 'फ़ोन दुकान से दूर हो तो चेतावनी दें',
  'on.locHint': 'यह सिर्फ़ आपके लिए चेतावनी है। जगह की वजह से ग्राहक को कभी रोका नहीं जाता।',
  'on.locSet': 'इस फ़ोन की जगह को दुकान की जगह मानें',
  'on.locSaved': 'दुकान की जगह: {lat}, {lng}',
  'on.locNone': 'दुकान की जगह अभी सेट नहीं है',
  'on.radius': 'इतनी दूरी तक "दुकान में" माना जाए',
  'on.rotate': 'दुकान का QR बदलें',
  'on.posters': 'पोस्टर छापें (A4)',
  'on.qrPoster': 'पोस्टर के लिए दुकान का QR',
  'on.qrPosterHint': 'छापकर दुकान के अंदर लगाएँ। जब तक आप QR न बदलें, यह चलता रहेगा। तैयार A4 पोस्टर के लिए "पोस्टर छापें" दबाएँ।',
  'on.qrDaily': 'आज का QR',
  'on.qrDailyHint': 'हर दिन बदलता है। ज़्यादा सुरक्षा के लिए काउंटर पर स्क्रीन या फ़ोन पर दिखाएँ।',
  'on.qrAfterSave': 'दुकान के QR देखने के लिए सेव करें।',
  'on.rotateHint': 'पुराने स्कैन-एंड-पे QR काम करना बंद कर देंगे। उसके बाद नए पोस्टर छापें।',
  'on.rotateConfirm': 'पुराने QR पोस्टर काम नहीं करेंगे। अभी बदलें?',
  'on.rotated': 'QR बदल गया। नए पोस्टर छापें।',
  'on.details': 'दुकान की जानकारी और क़ानूनी',
  'on.detailsHint': 'ग्राहक ऐप के "दुकान की जानकारी" पेज पर दिखेगा। भारत में ऑनलाइन बिक्री के लिए ज़रूरी है।',
  'on.legalName': 'व्यापार का क़ानूनी नाम',
  'on.email': 'ग्राहकों के लिए ईमेल',
  'on.grievanceName': 'शिकायत अधिकारी का नाम',
  'on.grievanceContact': 'शिकायत अधिकारी का फ़ोन या ईमेल',
  'on.landmark': 'पास की पहचान / दुकान कैसे पहुँचें',
  'on.refundEn': 'रिफ़ंड और कैंसिल नीति (अंग्रेज़ी)',
  'on.refundHi': 'रिफ़ंड और कैंसिल नीति (हिंदी)',
  'on.save': 'ऑनलाइन दुकान की सेटिंग सेव करें',
  'on.saved': 'सेव हो गया। ग्राहकों को बदलाव अभी दिखेगा।',
  'on.news': 'ऑफ़र और सूचनाएँ',
  'on.newsAdd': 'ऑफ़र या सूचना जोड़ें',
  'on.newsEdit': 'बदलें',
  'on.newsNone': 'अभी कुछ नहीं डाला गया।',
  'on.kindOffer': 'ऑफ़र',
  'on.kindNotice': 'सूचना',
  'on.titleEn': 'शीर्षक (अंग्रेज़ी)',
  'on.titleHi': 'शीर्षक (हिंदी)',
  'on.bodyEn': 'विवरण (अंग्रेज़ी, वैकल्पिक)',
  'on.bodyHi': 'विवरण (हिंदी, वैकल्पिक)',
  'on.from': 'कब से दिखाएँ (वैकल्पिक)',
  'on.to': 'कब तक दिखाएँ (वैकल्पिक)',
  'on.active': 'ग्राहकों को दिखाएँ',
  'on.hidden': 'छुपा हुआ',
  'on.invalid': 'यह मान जाँचें',
  'on.loadFail': 'ऑनलाइन दुकान की सेटिंग नहीं खुली: {msg}',
});

const DAY_NAMES: Record<'en' | 'hi', string[]> = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  hi: ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'],
};

/** Form values: numbers as typed text until saving. */
interface Form {
  opening_hours: Hours;
  slot_minutes: number; prep_minutes: number; max_orders_per_slot: string; slot_days_ahead: number; pickup_grace_minutes: number;
  min_order: string; pay_now_enabled: boolean; preorder_cutoff: string;
  default_hold_back_packed: string; default_hold_back_loose: string;
  online_upi_id: string; online_upi_name: string; payment_gateway: OnlineSettings['payment_gateway'];
  self_checkout_enabled: boolean; self_checkout_daily_cap: string; self_checkout_cart_minutes: number;
  location_check_enabled: boolean; shop_lat: number | null; shop_lng: number | null; location_radius_m: number;
  legal_name: string; email: string; grievance_name: string; grievance_contact: string; landmark: string;
  refund_policy_en: string; refund_policy_hi: string;
}

function toForm(s: OnlineSettings): Form {
  return {
    opening_hours: s.opening_hours,
    slot_minutes: s.slot_minutes, prep_minutes: s.prep_minutes, max_orders_per_slot: String(s.max_orders_per_slot),
    slot_days_ahead: s.slot_days_ahead, pickup_grace_minutes: s.pickup_grace_minutes,
    min_order: paiseToInput(s.min_order), pay_now_enabled: s.pay_now_enabled, preorder_cutoff: s.preorder_cutoff ?? '20:00',
    default_hold_back_packed: qtyToInput(s.default_hold_back_packed), default_hold_back_loose: qtyToInput(s.default_hold_back_loose),
    online_upi_id: s.online_upi_id, online_upi_name: s.online_upi_name, payment_gateway: s.payment_gateway,
    self_checkout_enabled: s.self_checkout_enabled, self_checkout_daily_cap: paiseToInput(s.self_checkout_daily_cap),
    self_checkout_cart_minutes: s.self_checkout_cart_minutes,
    location_check_enabled: s.location_check_enabled, shop_lat: s.shop_lat, shop_lng: s.shop_lng, location_radius_m: s.location_radius_m,
    legal_name: s.legal_name, email: s.email, grievance_name: s.grievance_name, grievance_contact: s.grievance_contact,
    landmark: s.landmark, refund_policy_en: s.refund_policy_en, refund_policy_hi: s.refund_policy_hi,
  };
}

function TimeBox({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <input type="time" aria-label={label} value={value === '24:00' ? '23:59' : value} onChange={(e) => onChange(e.target.value)}
      className="h-12 w-32 rounded-xl border-2 border-gray-300 bg-white px-2 text-lg" />
  );
}

function HoursEditor({ hours, onChange, t, lang }: { hours: Hours; onChange: (h: Hours) => void; t: TFn; lang: 'en' | 'hi' }) {
  const setDay = (d: string, ivs: Interval[]) => onChange({ ...hours, [d]: ivs });
  // Monday first, the way shops think about the week
  const order = [...DAYS.slice(1), DAYS[0]];
  return (
    <div className="flex flex-col divide-y divide-gray-100">
      {order.map((d) => {
        const ivs = hours[d] ?? [];
        const name = DAY_NAMES[lang][Number(d)]!;
        return (
          <div key={d} className="flex flex-col gap-2 py-3">
            <div className="flex items-center justify-between">
              <span className="text-lg font-semibold">{name}</span>
              <label className="flex items-center gap-2">
                <input type="checkbox" className="h-6 w-6" checked={ivs.length === 0}
                  onChange={(e) => setDay(d, e.target.checked ? [] : [['08:00', '21:00']])} />
                {t('on.closed')}
              </label>
            </div>
            {ivs.map((iv, i) => (
              <div key={i} className="flex items-center gap-2">
                <TimeBox label={`${name} open ${i + 1}`} value={iv[0]} onChange={(v) => setDay(d, ivs.map((x, j) => (j === i ? [v, x[1]] : x)))} />
                <span aria-hidden="true">–</span>
                <TimeBox label={`${name} close ${i + 1}`} value={iv[1]} onChange={(v) => setDay(d, ivs.map((x, j) => (j === i ? [x[0], v] : x)))} />
              </div>
            ))}
            {ivs.length === 1 && (
              <Button variant="ghost" className="self-start" icon="plus" onClick={() => setDay(d, [...ivs, ['16:00', '21:00']])}>{t('on.addBreak')}</Button>
            )}
            {ivs.length === 2 && (
              <Button variant="ghost" className="self-start" icon="minus" onClick={() => setDay(d, ivs.slice(0, 1))}>{t('on.removeBreak')}</Button>
            )}
          </div>
        );
      })}
      <Button variant="secondary" className="mt-3" onClick={() => onChange(Object.fromEntries(DAYS.map((d) => [d, hours['1'] ?? []])))}>
        {t('on.copyAll', { day: DAY_NAMES[lang][1]! })}
      </Button>
    </div>
  );
}

function TextArea({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-semibold text-gray-700">{label}</span>
      <textarea value={value} rows={4} maxLength={2000} onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-xl border-2 border-gray-300 bg-white p-3 text-base outline-none focus:border-brand" />
    </label>
  );
}

function AnnouncementSheet({ value, onClose, onSaved }: { value: Announcement | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [a, setA] = useState<Announcement | null>(value);
  useEffect(() => setA(value), [value]);
  if (!a) return null;
  const set = <K extends keyof Announcement>(k: K, v: Announcement[K]) => setA({ ...a, [k]: v });
  const save = async () => {
    try { await api.saveAnnouncement(a); onSaved(); onClose(); } catch (e) { toast(friendlyError(e), 'error'); }
  };
  return (
    <Sheet open onClose={onClose} title={a.id ? t('on.newsEdit') : t('on.newsAdd')}>
      <div className="flex flex-col gap-3">
        <Chips value={a.kind} onChange={(v) => set('kind', v)} options={[{ value: 'offer', label: t('on.kindOffer') }, { value: 'notice', label: t('on.kindNotice') }]} />
        <Field label={t('on.titleEn')} value={a.title_en} maxLength={120} onChange={(e) => set('title_en', e.target.value)} />
        <Field label={t('on.titleHi')} value={a.title_hi} maxLength={120} lang="hi" onChange={(e) => set('title_hi', e.target.value)} />
        <TextArea label={t('on.bodyEn')} value={a.body_en} onChange={(v) => set('body_en', v.slice(0, 600))} />
        <TextArea label={t('on.bodyHi')} value={a.body_hi} onChange={(v) => set('body_hi', v.slice(0, 600))} />
        <div className="grid grid-cols-2 gap-3">
          <Field type="date" label={t('on.from')} value={a.starts_on ?? ''} onChange={(e) => set('starts_on', e.target.value || null)} />
          <Field type="date" label={t('on.to')} value={a.ends_on ?? ''} onChange={(e) => set('ends_on', e.target.value || null)} />
        </div>
        <Toggle label={t('on.active')} checked={a.active} onChange={(v) => set('active', v)} />
        <Button big disabled={!a.title_en.trim() && !a.title_hi.trim()} onClick={() => void save()}>{t('common.save')}</Button>
      </div>
    </Sheet>
  );
}

/** Are the chosen payment company's keys set on the server? (Yes/no only; the keys never leave the server.) */
function GatewayStatus({ gateway, t }: { gateway: 'razorpay' | 'cashfree'; t: TFn }) {
  const [h, setH] = useState<PaymentsHealth | null | 'loading'>('loading');
  useEffect(() => { let live = true; void paymentsHealth().then((r) => { if (live) setH(r); }); return () => { live = false; }; }, []);
  if (h === 'loading') return <p className="text-sm text-gray-600">{t('common.loading')}</p>;
  const g = h?.[gateway];
  if (!h || !g) return <p className="text-sm font-semibold text-amber-800" role="status">{t('on.gwUnknown')}</p>;
  if (!g.ready) return <p className="text-sm font-semibold text-red-700" role="status" data-testid="gw-status">{t('on.gwMissing')}</p>;
  return (
    <p className="text-sm font-semibold text-green-800" role="status" data-testid="gw-status">
      {t('on.gwReady')}{g.test && <span className="block text-amber-800">{t('on.gwTest')}</span>}
    </p>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (<><SectionTitle>{title}</SectionTitle><Card className="flex flex-col gap-3">{children}</Card></>);
}

export default function OnlineShopPage() {
  const { t, lang } = useI18n();
  const { shop } = useApp();
  const toast = useToast();
  const [, navigate] = useLocation();
  const [state, setState] = useState<'loading' | 'needCloud' | 'ready' | 'error'>('loading');
  const [err, setErr] = useState('');
  const [s, setS] = useState<OnlineSettings | null>(null);
  const [f, setF] = useState<Form | null>(null);
  const [news, setNews] = useState<Announcement[]>([]);
  const [editing, setEditing] = useState<Announcement | null>(null);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);

  const load = async () => {
    try {
      if (!(await getLink()) || !(await currentSession())) { setState('needCloud'); return; }
      const [settings, list] = await Promise.all([api.getSettings(), api.listAnnouncements()]);
      setS(settings); setF(toForm(settings)); setNews(list); setState('ready');
    } catch (e) { setErr(friendlyError(e)); setState('error'); }
  };
  useEffect(() => { void load(); }, []);

  if (state === 'loading') return <div className="p-6 text-center">{t('common.loading')}</div>;
  const header = <PageHeader title={t('on.title')} onBack={() => navigate('/')} />;
  if (state === 'needCloud') {
    return (<div className="px-3">{header}<Card className="flex flex-col gap-3"><p>{t('on.needCloud')}</p>
      <Button icon="cloud" onClick={() => navigate('/cloud')}>{t('on.goCloud')}</Button></Card></div>);
  }
  if (state === 'error' || !s || !f) return <div className="px-3">{header}<p className="p-3 text-red-700" role="alert">{t('on.loadFail', { msg: err })}</p></div>;

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF({ ...f, [k]: v });
  const minOrder = parseRupees(f.min_order || '0');
  const cap = parseRupees(f.self_checkout_daily_cap || '0');
  const maxPer = Number.parseInt(f.max_orders_per_slot, 10);
  const holdPacked = parseQty(f.default_hold_back_packed || '0');
  const holdLoose = parseQty(f.default_hold_back_loose || '0');
  const hoursErr = validateHours(f.opening_hours);
  const upiErr = f.online_upi_id.trim() && !isValidUpiId(f.online_upi_id) ? 'name@bank' : null;
  const errors = {
    minOrder: minOrder === null || minOrder < 0, cap: cap === null, maxPer: !(maxPer >= 1 && maxPer <= 200),
    holdPacked: holdPacked === null, holdLoose: holdLoose === null,
  };
  const valid = !hoursErr && !upiErr && !Object.values(errors).some(Boolean);
  const bad = (b: boolean) => (tried && b ? t('on.invalid') : null);

  const toggleAccepting = async (v: boolean) => {
    try { const next = await api.saveSettings({ accepting_orders: v }); setS(next); toast(v ? t('on.acceptingOn') : t('on.acceptingOff')); }
    catch (e) { toast(friendlyError(e), 'error'); }
  };
  const save = async () => {
    setTried(true);
    if (!valid) return;
    setBusy(true);
    try {
      const next = await api.saveSettings({
        opening_hours: f.opening_hours, slot_minutes: f.slot_minutes, prep_minutes: f.prep_minutes, max_orders_per_slot: maxPer,
        slot_days_ahead: f.slot_days_ahead, pickup_grace_minutes: f.pickup_grace_minutes, min_order: minOrder!, pay_now_enabled: f.pay_now_enabled, preorder_cutoff: f.preorder_cutoff || '20:00',
        default_hold_back_packed: holdPacked!, default_hold_back_loose: holdLoose!,
        online_upi_id: f.online_upi_id.trim(), online_upi_name: f.online_upi_name.trim(), payment_gateway: f.payment_gateway,
        self_checkout_enabled: f.self_checkout_enabled, self_checkout_daily_cap: cap!, self_checkout_cart_minutes: f.self_checkout_cart_minutes,
        location_check_enabled: f.location_check_enabled, shop_lat: f.shop_lat, shop_lng: f.shop_lng, location_radius_m: f.location_radius_m,
        legal_name: f.legal_name.trim(), email: f.email.trim(), grievance_name: f.grievance_name.trim(),
        grievance_contact: f.grievance_contact.trim(), landmark: f.landmark.trim(),
        refund_policy_en: f.refund_policy_en.trim(), refund_policy_hi: f.refund_policy_hi.trim(),
      });
      setS(next); setF(toForm(next)); setTried(false);
      toast(t('on.saved'));
    } catch (e) { toast(friendlyError(e), 'error'); } finally { setBusy(false); }
  };
  const pickHere = () => navigator.geolocation?.getCurrentPosition(
    (pos) => setF({ ...f, shop_lat: Math.round(pos.coords.latitude * 1e6) / 1e6, shop_lng: Math.round(pos.coords.longitude * 1e6) / 1e6 }),
    (e) => toast(e.message, 'error'), { enableHighAccuracy: true, timeout: 15000 });
  const rotate = async () => {
    if (!window.confirm(t('on.rotateConfirm'))) return;
    try { setS(await api.rotateQr()); toast(t('on.rotated')); } catch (e) { toast(friendlyError(e), 'error'); }
  };
  const mins = (n: number) => (n >= 60 && n % 60 === 0 ? t('on.hrs', { n: n / 60 }) : t('on.mins', { n }));

  return (
    <div className="px-3 pb-24">
      {header}
      <Card className={`flex flex-col gap-1 ${s.accepting_orders ? 'ring-2 ring-brand' : ''}`}>
        <Toggle label={t('on.accepting')} hint={t('on.acceptingHint')} checked={s.accepting_orders} onChange={(v) => void toggleAccepting(v)} />
        <p className="break-all text-sm text-gray-600">{t('on.customerLink', { url: customerAppUrl() })}</p>
        <Button variant="secondary" icon="print" onClick={() => navigate('/posters')}>{t('on.posters')}</Button>
      </Card>

      <Section title={t('on.hours')}>
        <HoursEditor hours={f.opening_hours} onChange={(h) => set('opening_hours', h)} t={t} lang={lang} />
        {hoursErr && <p className="font-semibold text-red-700" role="alert">{hoursErr}</p>}
      </Section>

      <Section title={t('on.pickup')}>
        <Chips label={t('on.slot')} value={f.slot_minutes} onChange={(v) => set('slot_minutes', v)}
          options={[15, 30, 60, 120].map((n) => ({ value: n, label: mins(n) }))} />
        <Chips label={t('on.prep')} value={f.prep_minutes} onChange={(v) => set('prep_minutes', v)}
          options={[15, 30, 60, 120].map((n) => ({ value: n, label: mins(n) }))} />
        <Field label={t('on.maxPerSlot')} inputMode="numeric" value={f.max_orders_per_slot} error={bad(errors.maxPer)}
          onChange={(e) => set('max_orders_per_slot', e.target.value.replace(/\D/g, '').slice(0, 3))} />
        <Chips label={t('on.daysAhead')} value={f.slot_days_ahead} onChange={(v) => set('slot_days_ahead', v)}
          options={[0, 1, 2, 3, 7].map((n) => ({ value: n, label: String(n) }))} />
        <Chips label={t('on.grace')} value={f.pickup_grace_minutes} onChange={(v) => set('pickup_grace_minutes', v)}
          options={[60, 120, 240, 480].map((n) => ({ value: n, label: mins(n) }))} />
        <MoneyInput label={t('on.minOrder')} value={f.min_order} onChange={(v) => set('min_order', v)} error={bad(errors.minOrder)} />
        <Field label={t('on.cutoff')} hint={t('on.cutoffHint')} type="time" value={f.preorder_cutoff} onChange={(e) => set('preorder_cutoff', e.target.value)} />
        <Toggle label={t('on.payNow')} hint={t('on.payNowHint')} checked={f.pay_now_enabled} onChange={(v) => set('pay_now_enabled', v)} />
      </Section>

      <Section title={t('on.stock')}>
        <p className="text-sm text-gray-600">{t('on.stockHint')}</p>
        <div className="grid grid-cols-2 gap-3">
          <QtyInput label={t('on.holdPacked')} value={f.default_hold_back_packed} unit="pcs" decimals={false} error={bad(errors.holdPacked)}
            onChange={(v) => set('default_hold_back_packed', v)} />
          <QtyInput label={t('on.holdLoose')} value={f.default_hold_back_loose} unit="kg" decimals error={bad(errors.holdLoose)}
            onChange={(v) => set('default_hold_back_loose', v)} />
        </div>
      </Section>

      <Section title={t('on.payment')}>
        <Field label="UPI ID" value={f.online_upi_id} inputMode="email" autoCapitalize="none" error={upiErr}
          hint={t('on.upiHint', { upi: shop.upi_id || '—' })} onChange={(e) => set('online_upi_id', e.target.value.trim())} />
        <Field label={t('on.upiName')} value={f.online_upi_name} onChange={(e) => set('online_upi_name', e.target.value)} />
      </Section>

      <Section title={t('on.gateway')}>
        <p className="text-sm text-gray-700">{t('on.gatewayHint')}</p>
        <Chips label={t('on.gateway')} value={f.payment_gateway} onChange={(v) => set('payment_gateway', v)}
          options={[{ value: 'none' as const, label: t('on.gw.none') }, { value: 'razorpay' as const, label: 'Razorpay' }, { value: 'cashfree' as const, label: 'Cashfree' }]} />
        {f.payment_gateway !== 'none' && <GatewayStatus gateway={f.payment_gateway} t={t} />}
      </Section>

      <Section title={t('on.sc')}>
        <Toggle label={t('on.scOn')} hint={t('on.scHint')} checked={f.self_checkout_enabled} onChange={(v) => set('self_checkout_enabled', v)} />
        {f.self_checkout_enabled && (
          <>
            <MoneyInput label={t('on.cap')} value={f.self_checkout_daily_cap} onChange={(v) => set('self_checkout_daily_cap', v)}
              error={bad(errors.cap)} hint={cap !== null ? formatINR(cap) : undefined} />
            <Chips label={t('on.cartMins')} value={f.self_checkout_cart_minutes} onChange={(v) => set('self_checkout_cart_minutes', v)}
              options={[10, 15, 20, 30].map((n) => ({ value: n, label: mins(n) }))} />
            <Toggle label={t('on.loc')} hint={t('on.locHint')} checked={f.location_check_enabled} onChange={(v) => set('location_check_enabled', v)} />
            {f.location_check_enabled && (
              <>
                <p className="text-sm">{f.shop_lat !== null ? t('on.locSaved', { lat: f.shop_lat, lng: f.shop_lng ?? '' }) : t('on.locNone')}</p>
                <Button variant="secondary" onClick={pickHere}>{t('on.locSet')}</Button>
                <Chips label={t('on.radius')} value={f.location_radius_m} onChange={(v) => set('location_radius_m', v)}
                  options={[200, 500, 1000, 2000].map((n) => ({ value: n, label: n >= 1000 ? `${n / 1000} km` : `${n} m` }))} />
              </>
            )}
            {s.self_checkout_enabled && (
              <div className="mt-2 grid gap-3 sm:grid-cols-2">
                {([['on.qrPoster', 'on.qrPosterHint', s.poster_token], ['on.qrDaily', 'on.qrDailyHint', s.daily_token]] as const).map(([title, hint, tok]) => (
                  <figure key={title} className="rounded-xl bg-white p-3 ring-1 ring-black/10">
                    <figcaption className="font-semibold">{t(title)}</figcaption>
                    <div className="mx-auto my-2 w-44" aria-hidden="true" dangerouslySetInnerHTML={{ __html: qrSvg(scanPayUrl(tok)) }} />
                    <p className="text-sm text-gray-700">{t(hint)}</p>
                    <a href={scanPayUrl(tok)} target="_blank" rel="noreferrer" className="block break-all text-sm text-brand underline" data-testid={title}>{scanPayUrl(tok)}</a>
                  </figure>
                ))}
              </div>
            )}
            {!s.self_checkout_enabled && f.self_checkout_enabled && <p className="text-sm text-gray-700">{t('on.qrAfterSave')}</p>}
            <div className="mt-2 rounded-xl bg-gray-50 p-3">
              <p className="text-sm text-gray-700">{t('on.rotateHint')}</p>
              <Button variant="secondary" className="mt-2" onClick={() => void rotate()}>{t('on.rotate')}</Button>
            </div>
          </>
        )}
      </Section>

      <Section title={t('on.details')}>
        <p className="text-sm text-gray-600">{t('on.detailsHint')}</p>
        <Field label={t('on.legalName')} value={f.legal_name} maxLength={120} onChange={(e) => set('legal_name', e.target.value)} />
        <Field label={t('on.email')} type="email" value={f.email} maxLength={120} onChange={(e) => set('email', e.target.value)} />
        <Field label={t('on.grievanceName')} value={f.grievance_name} maxLength={80} onChange={(e) => set('grievance_name', e.target.value)} />
        <Field label={t('on.grievanceContact')} value={f.grievance_contact} maxLength={120} onChange={(e) => set('grievance_contact', e.target.value)} />
        <Field label={t('on.landmark')} value={f.landmark} maxLength={200} onChange={(e) => set('landmark', e.target.value)} />
        <TextArea label={t('on.refundEn')} value={f.refund_policy_en} onChange={(v) => set('refund_policy_en', v)} />
        <TextArea label={t('on.refundHi')} value={f.refund_policy_hi} onChange={(v) => set('refund_policy_hi', v)} />
      </Section>

      <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] mt-4">
        <Button big className="w-full shadow-lg" disabled={busy} onClick={() => void save()}>{t('on.save')}</Button>
      </div>

      <SectionTitle>{t('on.news')}</SectionTitle>
      <Card className="flex flex-col gap-2">
        {news.length === 0 && <p className="text-gray-600">{t('on.newsNone')}</p>}
        {news.map((a) => (
          <button key={a.id} type="button" onClick={() => setEditing(a)} className="flex min-h-12 items-center justify-between rounded-xl px-1 text-left active:bg-gray-100">
            <span>
              <span className="mr-2 rounded bg-accent px-1.5 text-xs font-bold">{a.kind === 'offer' ? t('on.kindOffer') : t('on.kindNotice')}</span>
              <span className="font-semibold">{lang === 'hi' && a.title_hi ? a.title_hi : a.title_en || a.title_hi}</span>
              {!a.active && <span className="ml-2 text-sm text-gray-500">({t('on.hidden')})</span>}
              {a.ends_on && <span className="ml-2 text-sm text-gray-500">→ {formatDate(a.ends_on)}</span>}
            </span>
            <span className="text-brand">{t('on.newsEdit')}</span>
          </button>
        ))}
        <Button variant="secondary" icon="plus" onClick={() => setEditing({
          kind: 'offer', title_en: '', title_hi: '', body_en: '', body_hi: '', starts_on: null, ends_on: null, active: true, sort_order: 0,
        })}>{t('on.newsAdd')}</Button>
      </Card>
      <AnnouncementSheet value={editing} onClose={() => setEditing(null)} onSaved={() => void api.listAnnouncements().then(setNews)} />

      <DeliverySettings s={s} onSaved={setS} />
      <SpamProtection />
    </div>
  );
}
