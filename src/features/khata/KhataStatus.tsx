/** Khata bill, pay date, limit and "stopped" messages, shared by the bill screen, the customer page and settings. */
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { registerStrings, useI18n, type TFn } from '../../i18n/i18n';
import { formatDate, formatDateTime, istDate } from '../../lib/dates';
import { dueDay, lastBillDay, type KhataCheck, type KhataRules, type KhataState, type KhataStatus } from '../../lib/khata';
import { formatINR, paiseToInput, parseRupees } from '../../lib/money';
import { getKhataRules, khataOverrides, saveKhataRules } from '../../services/khataService';
import { Chips, MoneyInput } from '../../ui/inputs';
import { Button, Card, SectionTitle } from '../../ui/kit';
import { useToast } from '../../ui/toast';

registerStrings({
  'kh.block.none': 'Khata is only for members. Take cash or UPI, or make them a member.',
  'kh.block.grace': 'The membership fee is late. No new khata until it is paid. Take cash or UPI.',
  'kh.block.expired': 'The membership has ended. No new khata. Take cash or UPI.',
  'kh.block.cancelled': 'The membership was cancelled. No new khata. Take cash or UPI. Member prices still apply.',
  'kh.block.overdue': 'Khata bill of {amt} was due on {date}. Khata is stopped.',
  'kh.block.limit': 'Limit exceeded: this makes {after}, the limit is {limit}.',
  'kh.collect': 'Collect {amt} first',
  'kh.override': 'Give khata anyway',
  'kh.overrideConfirm': 'Give {name} {amt} on khata anyway? They will owe {after}. This is saved in the history.',
  'kh.used': 'Limit {limit} · {left} left',
  'kh.bill': 'Khata bill of {date}: {amt}',
  'kh.paid': 'Paid',
  'kh.payBy': 'Left to pay: {amt}, by {date}',
  'kh.late': 'Khata stopped. {amt} was due on {date}. It starts again when this is paid.',
  'kh.noNew.none': 'Not a member: no new khata. Payments can still be taken.',
  'kh.noNew.grace': 'Membership fee is late: no new khata until it is paid.',
  'kh.noNew.expired': 'Membership ended: no new khata. Payments can still be taken.',
  'kh.noNew.cancelled': 'Membership cancelled: no new khata. Payments can still be taken.',
  'kh.allowed': 'Allowed by you ({n})',
  'kh.allowedRow': '{bill}: {amt} on khata, owed {after}',
  'kh.why.limit': 'over the limit',
  'kh.why.overdue': 'bill not paid',
  'kh.set.title': 'Khata rules',
  'kh.set.hint': 'Khata is for members only. These apply to everyone.',
  'kh.set.limit': 'Credit limit (₹)',
  'kh.set.limitHint': 'For customers without a limit of their own.',
  'kh.set.bill': 'Khata bill is made on',
  'kh.set.monthEnd': 'Last day of the month',
  'kh.set.day': 'Day {n}',
  'kh.set.due': 'Pay by day',
  'kh.set.dueHint': 'The first one after the bill. Khata stops the next day if the bill is not paid.',
  'kh.set.example': 'The last bill was on {bill}, to be paid by {due}.',
  'kh.set.save': 'Update khata rules',
}, {
  'kh.block.none': 'खाता सिर्फ़ सदस्यों के लिए है। नकद या UPI लें, या सदस्य बनाएँ।',
  'kh.block.grace': 'सदस्यता फ़ीस बाकी है। फ़ीस मिलने तक नया उधार नहीं। नकद या UPI लें।',
  'kh.block.expired': 'सदस्यता खत्म हो गई है। नया उधार नहीं। नकद या UPI लें।',
  'kh.block.cancelled': 'सदस्यता रद्द हो चुकी है। नया उधार नहीं। नकद या UPI लें। सदस्य दाम अभी मिलेंगे।',
  'kh.block.overdue': 'खाते का बिल {amt} {date} तक देना था। खाता रुका हुआ है।',
  'kh.block.limit': 'सीमा पार: इससे बाकी {after} होगा, सीमा {limit} है।',
  'kh.collect': 'पहले {amt} लें',
  'kh.override': 'फिर भी उधार दें',
  'kh.overrideConfirm': '{name} को {amt} फिर भी उधार दें? उन पर {after} बाकी हो जाएगा। यह इतिहास में लिखा जाएगा।',
  'kh.used': 'सीमा {limit} · {left} बचा है',
  'kh.bill': '{date} का खाता बिल: {amt}',
  'kh.paid': 'चुका दिया',
  'kh.payBy': '{date} तक देना है: {amt}',
  'kh.late': 'खाता रुका है। {amt} {date} तक देना था। भुगतान होते ही फिर चालू होगा।',
  'kh.noNew.none': 'सदस्य नहीं हैं: नया उधार नहीं। भुगतान ले सकते हैं।',
  'kh.noNew.grace': 'सदस्यता फ़ीस बाकी है: फ़ीस मिलने तक नया उधार नहीं।',
  'kh.noNew.expired': 'सदस्यता खत्म: नया उधार नहीं। भुगतान ले सकते हैं।',
  'kh.noNew.cancelled': 'सदस्यता रद्द: नया उधार नहीं। भुगतान ले सकते हैं।',
  'kh.allowed': 'आपने इजाज़त दी ({n})',
  'kh.allowedRow': '{bill}: {amt} उधार, कुल बाकी {after}',
  'kh.why.limit': 'सीमा से ज़्यादा',
  'kh.why.overdue': 'बिल बाकी था',
  'kh.set.title': 'खाते के नियम',
  'kh.set.hint': 'खाता सिर्फ़ सदस्यों के लिए है। ये नियम सब पर लागू हैं।',
  'kh.set.limit': 'उधार की सीमा (₹)',
  'kh.set.limitHint': 'उन ग्राहकों के लिए जिनकी अपनी सीमा नहीं है।',
  'kh.set.bill': 'खाते का बिल कब बने',
  'kh.set.monthEnd': 'महीने का आख़िरी दिन',
  'kh.set.day': '{n} तारीख',
  'kh.set.due': 'किस तारीख तक देना है',
  'kh.set.dueHint': 'बिल के बाद की पहली ऐसी तारीख। बिल न चुकाने पर अगले दिन खाता रुक जाता है।',
  'kh.set.example': 'पिछला बिल {bill} का था, {due} तक देना था।',
  'kh.set.save': 'खाते के नियम बदलें',
});

/** On the bill screen: why khata is refused, what to collect, and the owner's override. */
export function KhataBlocked({ check, state, amount, name, busy, onOverride }: {
  check: KhataCheck; state: KhataState; amount: number; name: string; busy: boolean; onOverride: () => void;
}) {
  const { t } = useI18n();
  const after = formatINR(state.balance + amount);
  return (
    <div role="alert" className="flex flex-col gap-2 rounded-xl border-2 border-red-700 bg-red-50 p-3 text-red-950" data-testid="khata-blocked">
      {check.collect > 0 && <p className="text-xl font-bold">{t('kh.collect', { amt: formatINR(check.collect) })}</p>}
      {check.reasons.map((r) => (
        <p key={r}>{t(`kh.block.${r}`, { amt: formatINR(state.overdue), date: state.overdueDue ? formatDate(state.overdueDue) : '', after, limit: formatINR(state.limit) })}</p>
      ))}
      {check.canOverride && (
        <Button variant="secondary" disabled={busy} onClick={() => { if (confirm(t('kh.overrideConfirm', { name, amt: formatINR(amount), after }))) onOverride(); }}>{t('kh.override')}</Button>
      )}
    </div>
  );
}

/** On the customer page, under the balance. */
export function KhataBillLines({ state, status, t }: { state: KhataState; status: KhataStatus; t: TFn }) {
  const { bill } = state;
  return (
    <div className="mt-2 flex flex-col gap-1" data-testid="khata-bill">
      <p className="text-sm text-gray-700">{t('kh.used', { limit: formatINR(state.limit), left: formatINR(state.left) })}</p>
      {bill.total > 0 && (
        <p>{t('kh.bill', { date: formatDate(bill.billDay), amt: formatINR(bill.total) })}. <b>{bill.unpaid > 0 ? (bill.due >= istDate() ? t('kh.payBy', { amt: formatINR(bill.unpaid), date: formatDate(bill.due) }) : '') : t('kh.paid')}</b></p>
      )}
      {state.overdue > 0 && <p className="rounded-xl bg-red-100 p-2 font-semibold text-red-900">{t('kh.late', { amt: formatINR(state.overdue), date: formatDate(state.overdueDue!) })}</p>}
      {status !== 'active' && <p className="rounded-xl bg-amber-100 p-2 text-amber-950">{t(`kh.noNew.${status}`)}</p>}
    </div>
  );
}

/** Every time the owner gave khata although it was blocked. */
export function KhataOverrides({ customerId }: { customerId: string }) {
  const { t } = useI18n();
  const rows = useLiveQuery(() => khataOverrides(customerId), [customerId]);
  if (!rows?.length) return null;
  return (
    <>
      <SectionTitle>{t('kh.allowed', { n: rows.length })}</SectionTitle>
      <Card className="divide-y divide-gray-100 py-1">
        {rows.map((r) => (
          <div key={r.id} className="py-2">
            <p className="font-semibold">{t('kh.allowedRow', { bill: r.after.bill_no, amt: formatINR(r.after.amount), after: formatINR(r.after.balance_after) })}</p>
            <p className="text-sm text-gray-600">{formatDateTime(r.created_at)} · {r.after.reasons.map((x) => t(`kh.why.${x}`)).join(', ')}</p>
          </div>
        ))}
      </Card>
    </>
  );
}

const DAYS = Array.from({ length: 28 }, (_, i) => i + 1);

function RulesForm({ rules }: { rules: KhataRules }) {
  const { t } = useI18n();
  const toast = useToast();
  const [limit, setLimit] = useState(paiseToInput(rules.credit_limit_default));
  const [bill, setBill] = useState(rules.khata_bill_day);
  const [due, setDue] = useState(rules.khata_due_day);
  const amount = limit.trim() === '0' ? 0 : parseRupees(limit);
  const next: KhataRules = { credit_limit_default: amount ?? 0, khata_bill_day: bill, khata_due_day: due };
  const last = lastBillDay(istDate(), next);
  const select = 'h-14 w-full rounded-xl border-2 border-gray-300 bg-white px-3 text-lg';
  return (
    <Card className="flex flex-col gap-4">
      <p className="text-sm text-gray-600">{t('kh.set.hint')}</p>
      <MoneyInput label={t('kh.set.limit')} hint={t('kh.set.limitHint')} value={limit} onChange={setLimit} />
      <div>
        <Chips label={t('kh.set.bill')} value={bill === 31 ? 31 : 0} onChange={(v) => setBill(v === 31 ? 31 : 25)}
          options={[{ value: 31, label: t('kh.set.monthEnd') }, { value: 0, label: t('kh.set.day', { n: bill === 31 ? '…' : bill }) }]} />
        {bill !== 31 && (
          <select aria-label={t('kh.set.bill')} value={bill} onChange={(e) => setBill(Number(e.target.value))} className={`mt-2 ${select}`}>
            {DAYS.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        )}
      </div>
      <label className="block">
        <span className="mb-1 block font-semibold">{t('kh.set.due')}</span>
        <select value={due} onChange={(e) => setDue(Number(e.target.value))} className={select}>{DAYS.map((d) => <option key={d} value={d}>{d}</option>)}</select>
        <span className="mt-1 block text-sm text-gray-600">{t('kh.set.dueHint')}</span>
      </label>
      <p className="rounded-xl bg-brand-light p-3 font-semibold">{t('kh.set.example', { bill: formatDate(last), due: formatDate(dueDay(last, next)) })}</p>
      <Button disabled={amount === null} onClick={async () => {
        try { await saveKhataRules(next); toast(t('common.saved')); } catch (e) { toast((e as Error).message, 'error'); }
      }}>{t('kh.set.save')}</Button>
    </Card>
  );
}

export function KhataSettings() {
  const { t } = useI18n();
  const rules = useLiveQuery(getKhataRules, []);
  return (
    <>
      <SectionTitle>{t('kh.set.title')}</SectionTitle>
      {rules && <RulesForm key={JSON.stringify(rules)} rules={rules} />}
    </>
  );
}
