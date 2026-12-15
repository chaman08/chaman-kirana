/** Home delivery pieces used by the owner's Orders screens and the helper's screen: slot text, taking the money, could not deliver. */
import { useState } from 'react';
import { registerStrings, useI18n, type TFn } from '../../i18n/i18n';
import { formatINR, type Paise } from '../../lib/money';
import { istDayKey, istTime } from '../../lib/orders';
import { qrSvg } from '../../lib/qr';
import { upiLink } from '../../lib/upi';
import { Chips } from '../../ui/inputs';
import { Button, Field, Sheet } from '../../ui/kit';

registerStrings({
  'dl.slot': '{day} {from}–{to}',
  'dl.today': 'Today',
  'dl.tomorrow': 'Tomorrow',
  'dl.deliver': 'Delivered: take {amount}',
  'dl.deliverPaid': 'Delivered (already paid)',
  'dl.deliverTitle': 'Order {no}: delivered?',
  'dl.payWith': 'The customer paid by',
  'dl.cash': 'Cash',
  'dl.upi': 'UPI',
  'dl.qrHint': 'The customer can scan this to pay {amount}. Check that their phone says the payment is done.',
  'dl.noUpi': 'No UPI ID is set in the shop. Take cash.',
  'dl.confirm': '{amount} received, delivered',
  'dl.confirmPaid': 'Yes, delivered',
  'dl.paidOnline': 'Already paid online. Take nothing.',
  'dl.failed': 'Could not deliver',
  'dl.failedTitle': 'Why could it not be delivered?',
  'dl.failedHint': 'The order goes back to Packed, and can be sent again or rejected.',
  'dl.reason': 'Reason (the customer sees this)',
  'dl.r.home': 'Nobody at home',
  'dl.r.address': 'Could not find the house',
  'dl.r.later': 'Customer asked to come later',
  'dl.failedGo': 'Mark as not delivered',
}, {
  'dl.slot': '{day} {from}–{to}',
  'dl.today': 'आज',
  'dl.tomorrow': 'कल',
  'dl.deliver': 'पहुँचा दिया: {amount} लें',
  'dl.deliverPaid': 'पहुँचा दिया (पैसे पहले ही मिले)',
  'dl.deliverTitle': 'ऑर्डर {no}: पहुँचा दिया?',
  'dl.payWith': 'ग्राहक ने कैसे पैसे दिए',
  'dl.cash': 'नकद',
  'dl.upi': 'UPI',
  'dl.qrHint': 'ग्राहक इसे स्कैन करके {amount} दे सकते हैं। देख लें कि उनके फ़ोन पर भुगतान पूरा दिख रहा है।',
  'dl.noUpi': 'दुकान की UPI ID नहीं डाली है। नकद लें।',
  'dl.confirm': '{amount} मिले, पहुँचा दिया',
  'dl.confirmPaid': 'हाँ, पहुँचा दिया',
  'dl.paidOnline': 'ऑनलाइन पैसे मिल चुके हैं। कुछ न लें।',
  'dl.failed': 'नहीं पहुँचा पाए',
  'dl.failedTitle': 'क्यों नहीं पहुँचा पाए?',
  'dl.failedHint': 'ऑर्डर वापस "पैक" में चला जाएगा। दोबारा भेज सकते हैं या मना कर सकते हैं।',
  'dl.reason': 'कारण (ग्राहक को दिखेगा)',
  'dl.r.home': 'घर पर कोई नहीं था',
  'dl.r.address': 'घर नहीं मिला',
  'dl.r.later': 'ग्राहक ने बाद में आने को कहा',
  'dl.failedGo': 'नहीं पहुँचा, लिखें',
});

export const rupees = (p: Paise) => formatINR(p, { hideZeroPaise: true });

/** "Today 6:00 pm–8:00 pm" */
export function slotLabel(t: TFn, start: string | null, end: string | null): string {
  if (!start || !end) return '';
  const today = istDayKey(new Date());
  const d = istDayKey(start);
  const day = d === today ? t('dl.today') : Date.parse(d) - Date.parse(today) === 86_400_000 ? t('dl.tomorrow') : d.slice(5);
  return t('dl.slot', { day, from: istTime(start), to: istTime(end) });
}

/** Handing over at the door: cash or UPI (with the shop's QR for the exact amount). Khata is never offered here. */
export function DeliverSheet({ orderNo, total, paidOnline, upi, busy, onClose, onDone }: {
  orderNo: string; total: Paise; paidOnline: boolean; upi: { id: string; name: string }; busy: boolean;
  onClose: () => void; onDone: (method: 'cash' | 'upi') => void;
}) {
  const { t } = useI18n();
  const [method, setMethod] = useState<'cash' | 'upi' | ''>(''); // no default: a wrong guess would put the money in the wrong place
  return (
    <Sheet open onClose={onClose} title={t('dl.deliverTitle', { no: orderNo })}>
      {paidOnline ? <p className="rounded-xl bg-green-50 p-3 text-lg font-bold text-green-900">{t('dl.paidOnline')}</p> : (
        <>
          <p className="tabular mb-3 text-center text-4xl font-bold">{rupees(total)}</p>
          <Chips label={t('dl.payWith')} value={method} onChange={setMethod} options={[{ value: 'cash', label: t('dl.cash') }, { value: 'upi', label: t('dl.upi') }]} />
          {method === 'upi' && (upi.id ? (
            <div className="mt-3 text-center">
              <div className="mx-auto w-52" aria-hidden="true" dangerouslySetInnerHTML={{ __html: qrSvg(upiLink({ upiId: upi.id, payeeName: upi.name, amount: total, billNo: orderNo })) }} />
              <p className="mt-2 text-sm text-gray-700">{t('dl.qrHint', { amount: rupees(total) })}</p>
            </div>
          ) : <p className="mt-3 font-semibold text-red-800">{t('dl.noUpi')}</p>)}
        </>
      )}
      <Button big className="mt-4 w-full" disabled={busy || (!paidOnline && !method)} onClick={() => onDone(method || 'upi')}>
        {paidOnline ? t('dl.confirmPaid') : t('dl.confirm', { amount: rupees(total) })}
      </Button>
    </Sheet>
  );
}

export function FailedSheet({ busy, onClose, onDone }: { busy: boolean; onClose: () => void; onDone: (reason: string) => void }) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  return (
    <Sheet open onClose={onClose} title={t('dl.failedTitle')}>
      <p className="mb-3 text-gray-700">{t('dl.failedHint')}</p>
      <div className="mb-3 flex flex-wrap gap-2">
        {(['dl.r.home', 'dl.r.address', 'dl.r.later'] as const).map((k) => (
          <button key={k} type="button" onClick={() => setReason(t(k))} className="min-h-12 rounded-xl bg-white px-3 font-semibold ring-2 ring-gray-300">{t(k)}</button>
        ))}
      </div>
      <Field label={t('dl.reason')} value={reason} maxLength={150} onChange={(e) => setReason(e.target.value)} />
      <Button big variant="danger" className="mt-3 w-full" disabled={busy || !reason.trim()} onClick={() => onDone(reason.trim())}>{t('dl.failedGo')}</Button>
    </Sheet>
  );
}
