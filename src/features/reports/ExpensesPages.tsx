import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useLocation } from 'wouter';
import type { ExpenseCategory } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import type { StringKey } from '../../i18n/strings';
import { formatDate, istDate, parseDate } from '../../lib/dates';
import { formatINR, parseRupees } from '../../lib/money';
import { addExpense, addMonths, deleteExpense, EXPENSE_CATEGORIES, expensesBetween, monthRange, recentMonths } from '../../services/reportService';
import { Button, Card, Field, IconButton, PageHeader, Sheet, Toggle } from '../../ui/kit';
import { Chips, MoneyInput } from '../../ui/inputs';
import { useToast } from '../../ui/toast';

const catKey = (c: ExpenseCategory): StringKey => `rep.exp.${c}` as StringKey;

function monthLabel(month: string, lang: string): string {
  const d = new Date(`${month}-15T00:00:00Z`);
  return d.toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function MonthSwitcher({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  const { lang } = useI18n();
  const thisMonth = istDate().slice(0, 7);
  return (
    <div className="flex items-center justify-between rounded-xl bg-white px-1 ring-1 ring-gray-200">
      <IconButton icon="back" label="Previous month" onClick={() => onChange(addMonths(month, -1))} />
      <span className="text-lg font-bold" aria-live="polite">{monthLabel(month, lang)}</span>
      <IconButton icon="chevron" label="Next month" disabled={month >= thisMonth} className="disabled:opacity-30" onClick={() => onChange(addMonths(month, 1))} />
    </div>
  );
}

export function ExpensesPage() {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const toast = useToast();
  const [month, setMonth] = useState(istDate().slice(0, 7));
  const [adding, setAdding] = useState(false);
  const [cat, setCat] = useState<ExpenseCategory>('other');
  const [amount, setAmount] = useState('');
  const [dateText, setDateText] = useState(formatDate(istDate()));
  const [note, setNote] = useState('');
  const [fromCash, setFromCash] = useState(true);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const list = useLiveQuery(() => { const [a, b] = monthRange(month); return expensesBetween(a, b); }, [month]);
  const total = (list ?? []).reduce((s, e) => s + e.amount, 0);
  const amt = parseRupees(amount);
  const date = parseDate(dateText);

  const save = async () => {
    if (!amt || !date) return;
    await addExpense({ category: cat, amount: amt, expense_date: date, note, paid_from_cash: fromCash });
    toast(t('rep.exp.saved'));
    setAdding(false); setAmount(''); setNote('');
    setMonth(date.slice(0, 7));
  };

  return (
    <>
      <PageHeader title={t('rep.expenses')} onBack={() => navigate('/')}
        right={<Button icon="plus" onClick={() => { setDateText(formatDate(istDate())); setAdding(true); }}>{t('common.add')}</Button>} />
      <div className="flex flex-col gap-3 px-3 pb-6">
        <MonthSwitcher month={month} onChange={setMonth} />
        <p className="text-lg font-bold" data-testid="exp-total">{t('rep.exp.total', { amt: formatINR(total) })}</p>
        {list?.length === 0 && <p className="text-gray-600">{t('rep.exp.none')}</p>}
        <ul className="divide-y divide-gray-200 rounded-2xl bg-white" aria-label={t('rep.expenses')}>
          {list?.map((e) => (
            <li key={e.id} className="flex items-center gap-2 px-4 py-3">
              <span className="flex-1">
                <span className="block font-semibold">{t(catKey(e.category))}{e.note ? ` · ${e.note}` : ''}</span>
                <span className="block text-sm text-gray-600">{formatDate(e.expense_date)}{e.paid_from_cash ? ` · ${t('rep.cash')}` : ''}</span>
              </span>
              <span className="tabular text-lg font-bold">{formatINR(e.amount)}</span>
              <IconButton icon="trash" label={t('common.delete')} onClick={() => setConfirmId(e.id)} />
            </li>
          ))}
        </ul>
      </div>

      <Sheet open={adding} onClose={() => setAdding(false)} title={t('rep.exp.add')}>
        <div className="flex flex-col gap-3">
          <Chips<ExpenseCategory> label={t('rep.exp.type')} value={cat} onChange={setCat}
            options={EXPENSE_CATEGORIES.map((c) => ({ value: c, label: t(catKey(c)) }))} />
          <MoneyInput label={t('rep.exp.amount')} value={amount} onChange={setAmount} autoFocus />
          <Field label={t('rep.exp.date')} value={dateText} onChange={(e) => setDateText(e.target.value)} inputMode="numeric" error={date ? null : ' '} />
          <Field label={`${t('rep.exp.note')} (${t('common.optional')})`} value={note} onChange={(e) => setNote(e.target.value)} />
          <Toggle checked={fromCash} onChange={setFromCash} label={t('rep.exp.fromCash')} hint={t('rep.exp.fromCashHint')} />
          <Button big onClick={save} disabled={!amt || !date}>{t('common.save')}</Button>
        </div>
      </Sheet>

      <Sheet open={confirmId !== null} onClose={() => setConfirmId(null)} title={t('rep.exp.deleteQ')}>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={() => setConfirmId(null)}>{t('common.no')}</Button>
          <Button variant="danger" onClick={async () => { await deleteExpense(confirmId!); setConfirmId(null); toast(t('rep.exp.deleted')); }}>{t('common.delete')}</Button>
        </div>
      </Sheet>
    </>
  );
}

export function MonthlyPage() {
  const { t, lang } = useI18n();
  const [, navigate] = useLocation();
  const months = useLiveQuery(() => recentMonths(6), []);
  return (
    <>
      <PageHeader title={t('rep.monthly')} onBack={() => navigate('/')} />
      <div className="flex flex-col gap-3 px-3 pb-6">
        {months?.map((m) => (
          <Card key={m.month}>
            <h2 className="mb-1 text-lg font-bold">{monthLabel(m.month, lang)}</h2>
            <dl className="grid grid-cols-[1fr_auto] gap-y-1 text-base">
              <dt>{t('rep.sales')} <span className="text-sm text-gray-600">({t('rep.bills', { n: m.bills })})</span></dt>
              <dd className="tabular text-right">{formatINR(m.sales)}</dd>
              <dt>{t('rep.mon.gross')}</dt><dd className="tabular text-right">{formatINR(m.grossProfit)}</dd>
              <dt>{t('rep.mon.expenses')}</dt><dd className="tabular text-right">{formatINR(m.expenses)}</dd>
              {EXPENSE_CATEGORIES.filter((c) => m.expensesBy[c] > 0).map((c) => (
                <div key={c} className="contents text-sm text-gray-600">
                  <dt className="pl-4">{t(catKey(c))}</dt><dd className="tabular text-right">{formatINR(m.expensesBy[c])}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-2 flex items-baseline justify-between border-t-2 border-gray-200 pt-2">
              <span className="text-lg font-bold">{m.netProfit < 0 ? t('rep.mon.loss') : t('rep.mon.net')}</span>
              <span className={`tabular text-2xl font-extrabold ${m.netProfit < 0 ? 'text-red-700' : 'text-brand'}`} data-testid={`net-${m.month}`}>
                {formatINR(Math.abs(m.netProfit))}
              </span>
            </div>
          </Card>
        ))}
      </div>
    </>
  );
}
