/** More → Online shop → Home delivery: on/off, who can use it, the charge, the time slots and how many orders each one takes. */
import { useState } from 'react';
import { registerStrings, useI18n } from '../../i18n/i18n';
import { slotProblem, type SlotTime } from '../../lib/delivery';
import { paiseToInput, parseRupees } from '../../lib/money';
import { onlineApi, type OnlineSettings } from '../../sync/onlineApi';
import { friendlyError, supabaseCloud } from '../../sync/supabaseCloud';
import { Chips, MoneyInput } from '../../ui/inputs';
import { Button, Card, Field, SectionTitle, Toggle } from '../../ui/kit';
import { useToast } from '../../ui/toast';

registerStrings({
  'ds.title': 'Home delivery',
  'ds.on': 'Home delivery',
  'ds.onHint': 'Customers can choose Delivery at checkout. Online orders above must be on too.',
  'ds.who': 'Who can order delivery',
  'ds.all': 'Everyone',
  'ds.members': 'Only members',
  'ds.free': 'Always free for members, also in their grace days.',
  'ds.fee': 'Charge for non-members, per order',
  'ds.slots': 'Delivery times',
  'ds.from': 'Time {n} from',
  'ds.to': 'Time {n} to',
  'ds.remove': 'Remove time {n}',
  'ds.add': 'Add a time',
  'ds.max': 'Most orders in one delivery time',
  'ds.maxHint': 'When it is full, customers no longer see that time.',
  'ds.cutoff': 'Stop taking orders this long before',
  'ds.mins': '{n} min',
  'ds.hrs': '{n} h',
  'ds.ahead': 'Order for',
  'ds.ahead0': 'Today only',
  'ds.ahead1': 'Today, tomorrow',
  'ds.ahead2': '3 days',
  'ds.save': 'Save delivery',
  'ds.saved': 'Delivery saved. Customers see the change now.',
  'ds.bad': 'Please check this number.',
  'ds.p.count': 'Add at least 1 and at most 8 times.',
  'ds.p.time': 'Please fill in every time.',
  'ds.p.order': 'A delivery time must end after it starts.',
  'ds.p.same': 'Two delivery times start together.',
}, {
  'ds.title': 'घर तक डिलीवरी',
  'ds.on': 'घर तक डिलीवरी',
  'ds.onHint': 'ग्राहक चेकआउट पर डिलीवरी चुन सकेंगे। ऊपर ऑनलाइन ऑर्डर भी चालू होने चाहिए।',
  'ds.who': 'डिलीवरी कौन मँगा सकता है',
  'ds.all': 'सभी',
  'ds.members': 'सिर्फ़ सदस्य',
  'ds.free': 'सदस्यों के लिए हमेशा मुफ़्त, छूट के दिनों में भी।',
  'ds.fee': 'जो सदस्य नहीं, उनसे हर ऑर्डर पर',
  'ds.slots': 'डिलीवरी के समय',
  'ds.from': 'समय {n} से',
  'ds.to': 'समय {n} तक',
  'ds.remove': 'समय {n} हटाएँ',
  'ds.add': 'समय जोड़ें',
  'ds.max': 'एक समय में ज़्यादा से ज़्यादा ऑर्डर',
  'ds.maxHint': 'भर जाने पर ग्राहकों को वह समय नहीं दिखता।',
  'ds.cutoff': 'इतनी देर पहले ऑर्डर लेना बंद',
  'ds.mins': '{n} मिनट',
  'ds.hrs': '{n} घंटे',
  'ds.ahead': 'किस दिन के लिए ऑर्डर',
  'ds.ahead0': 'सिर्फ़ आज',
  'ds.ahead1': 'आज, कल',
  'ds.ahead2': '3 दिन',
  'ds.save': 'डिलीवरी सेव करें',
  'ds.saved': 'डिलीवरी सेव हुई। ग्राहकों को अभी दिखेगी।',
  'ds.bad': 'यह नंबर जाँचें।',
  'ds.p.count': 'कम से कम 1 और ज़्यादा से ज़्यादा 8 समय रखें।',
  'ds.p.time': 'हर समय भरें।',
  'ds.p.order': 'डिलीवरी का समय शुरू होने के बाद ख़त्म होना चाहिए।',
  'ds.p.same': 'दो समय एक साथ शुरू हो रहे हैं।',
});

const api = onlineApi(supabaseCloud);

export function DeliverySettings({ s, onSaved }: { s: OnlineSettings; onSaved: (s: OnlineSettings) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [on, setOn] = useState(s.delivery_enabled);
  const [only, setOnly] = useState(s.delivery_members_only);
  const [fee, setFee] = useState(paiseToInput(s.delivery_fee ?? 0));
  const [slots, setSlots] = useState<SlotTime[]>(s.delivery_slots ?? []);
  const [max, setMax] = useState(String(s.delivery_max_orders));
  const [cutoff, setCutoff] = useState(s.delivery_cutoff_minutes);
  const [ahead, setAhead] = useState(s.delivery_days_ahead);
  const [busy, setBusy] = useState(false);
  if (s.delivery_enabled === undefined) return null; // the cloud does not have update 0017 yet

  const feeP = parseRupees(fee || '0');
  const feeBad = feeP === null || feeP < 0 || feeP > 100_000;
  const maxN = Number.parseInt(max, 10);
  const maxBad = !(maxN >= 1 && maxN <= 200);
  const problem = slotProblem(slots);
  const setTime = (i: number, k: 0 | 1, v: string) => setSlots(slots.map((x, j) => (j === i ? (k ? [x[0], v] : [v, x[1]]) : x)));
  const box = 'h-12 w-32 rounded-xl border-2 border-gray-300 bg-white px-2 text-lg';

  const save = async () => {
    setBusy(true);
    try {
      const sorted = [...slots].sort((a, b) => a[0].localeCompare(b[0]));
      const next = await api.saveSettings({ delivery_enabled: on, delivery_members_only: only, delivery_fee: feeP!, delivery_slots: sorted,
        delivery_max_orders: maxN, delivery_cutoff_minutes: cutoff, delivery_days_ahead: ahead });
      setSlots(sorted); onSaved(next); toast(t('ds.saved'));
    } catch (e) { toast(friendlyError(e), 'error'); } finally { setBusy(false); }
  };

  return (
    <>
      <SectionTitle>{t('ds.title')}</SectionTitle>
      <Card className="flex flex-col gap-3">
        <Toggle label={t('ds.on')} hint={t('ds.onHint')} checked={on} onChange={setOn} />
        {on && (
          <>
            <Chips label={t('ds.who')} value={only ? 'members' : 'all'} onChange={(v) => setOnly(v === 'members')}
              options={[{ value: 'all', label: t('ds.all') }, { value: 'members', label: t('ds.members') }]} />
            {!only && <MoneyInput label={t('ds.fee')} value={fee} onChange={setFee} error={feeBad ? t('ds.bad') : null} />}
            <p className="text-sm font-semibold text-green-800">{t('ds.free')}</p>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-semibold text-gray-700">{t('ds.slots')}</legend>
              {slots.map((x, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input type="time" aria-label={t('ds.from', { n: i + 1 })} value={x[0]} onChange={(e) => setTime(i, 0, e.target.value)} className={box} />
                  <span aria-hidden="true">–</span>
                  <input type="time" aria-label={t('ds.to', { n: i + 1 })} value={x[1]} onChange={(e) => setTime(i, 1, e.target.value)} className={box} />
                  {slots.length > 1 && <button type="button" aria-label={t('ds.remove', { n: i + 1 })} onClick={() => setSlots(slots.filter((_, j) => j !== i))} className="min-h-12 min-w-12 rounded-xl text-xl font-bold text-red-800">×</button>}
                </div>
              ))}
              {slots.length < 8 && <Button variant="ghost" className="self-start" icon="plus" onClick={() => setSlots([...slots, ['', '']])}>{t('ds.add')}</Button>}
              {problem && <p role="alert" className="font-semibold text-red-700">{t(`ds.p.${problem}`)}</p>}
            </fieldset>
            <Field label={t('ds.max')} hint={t('ds.maxHint')} inputMode="numeric" value={max} error={maxBad ? t('ds.bad') : null} onChange={(e) => setMax(e.target.value.replace(/\D/g, '').slice(0, 3))} />
            <Chips label={t('ds.cutoff')} value={cutoff} onChange={setCutoff} options={[30, 60, 120, 180].map((n) => ({ value: n, label: n % 60 ? t('ds.mins', { n }) : t('ds.hrs', { n: n / 60 }) }))} />
            <Chips label={t('ds.ahead')} value={ahead} onChange={setAhead} options={[0, 1, 2].map((n) => ({ value: n, label: t(`ds.ahead${n}`) }))} />
          </>
        )}
        <Button variant="secondary" disabled={busy || (on && (feeBad || maxBad || !!problem))} onClick={() => void save()}>{t('ds.save')}</Button>
      </Card>
    </>
  );
}
