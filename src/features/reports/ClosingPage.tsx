import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { useI18n } from '../../i18n/i18n';
import { formatDate, istDate, parseDate } from '../../lib/dates';
import { formatINR, paiseToInput, parseRupees } from '../../lib/money';
import { cashFlowFor, expectedCash, recentClosings, saveClosing } from '../../services/reportService';
import { Button, Card, Field, PageHeader, SectionTitle } from '../../ui/kit';
import { MoneyInput } from '../../ui/inputs';
import { useToast } from '../../ui/toast';

function Diff({ amount }: { amount: number }) {
  const { t } = useI18n();
  if (amount === 0) return <span className="text-green-800">{t('rep.close.match')}</span>;
  return amount < 0
    ? <span className="text-red-700">{t('rep.close.short', { amt: formatINR(-amount) })}</span>
    : <span className="text-amber-700">{t('rep.close.extra', { amt: formatINR(amount) })}</span>;
}

export function ClosingPage() {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const toast = useToast();
  const [dayText, setDayText] = useState(formatDate(istDate()));
  const day = parseDate(dayText);
  const [opening, setOpening] = useState<string | null>(null); // null = use the suggested amount
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');

  const flow = useLiveQuery(async () => (day ? cashFlowFor(day) : null), [day]);
  const history = useLiveQuery(() => recentClosings(30), []);

  // A different day starts fresh
  useEffect(() => { setOpening(null); setCounted(''); setNote(''); }, [day]);
  useEffect(() => { if (flow?.saved) setNote((n) => n || flow.saved!.note); }, [flow?.saved]);

  const openingPaise = opening === null ? flow?.opening_cash ?? 0 : parseRupees(opening) ?? 0;
  const expected = flow ? expectedCash({ ...flow, opening_cash: openingPaise }) : 0;
  const countedPaise = parseRupees(counted);
  const diff = countedPaise === null ? null : countedPaise - expected;

  const save = async () => {
    if (!day || countedPaise === null) return;
    await saveClosing(day, countedPaise, { opening: openingPaise, note });
    toast(t('rep.close.saved', { date: formatDate(day) }));
    setCounted('');
  };

  const row = (label: string, amount: number, testid?: string) => (
    <>
      <dt>{label}</dt>
      <dd className="tabular text-right font-semibold" data-testid={testid}>{formatINR(amount)}</dd>
    </>
  );

  return (
    <>
      <PageHeader title={t('rep.closing')} onBack={() => navigate('/')} />
      <div className="flex flex-col gap-3 px-3 pb-6">
        <Field label={t('rep.close.date')} value={dayText} onChange={(e) => setDayText(e.target.value)} inputMode="numeric" error={day ? null : ' '} />
        {flow && (
          <>
            {flow.saved && (
              <p className="rounded-xl bg-brand-light p-3 font-semibold text-brand">
                {t('rep.close.done', { amt: formatINR(flow.saved.counted_cash) })} · <Diff amount={flow.saved.difference} />
              </p>
            )}
            <MoneyInput label={t('rep.close.opening')} hint={t('rep.close.openingHint')}
              value={opening ?? paiseToInput(flow.opening_cash)} onChange={setOpening} onFocus={(e) => e.currentTarget.select()} />
            <Card>
              <dl className="grid grid-cols-[1fr_auto] gap-y-1.5 text-lg">
                {row(t('rep.close.cashSales'), flow.cash_sales, 'close-sales')}
                {row(t('rep.close.khata'), flow.cash_khata_repayments, 'close-khata')}
                {flow.cash_fees !== 0 && row(t('rep.close.fees'), flow.cash_fees, 'close-fees')}
                {row(t('rep.close.expenses'), flow.cash_expenses, 'close-expenses')}
                {row(t('rep.close.suppliers'), flow.cash_supplier_payments, 'close-suppliers')}
              </dl>
              <div className="mt-2 flex items-baseline justify-between border-t-2 border-gray-200 pt-2">
                <span className="text-lg font-bold">{t('rep.close.expected')}</span>
                <span className="tabular text-2xl font-extrabold" data-testid="close-expected">{formatINR(expected)}</span>
              </div>
            </Card>
            <MoneyInput label={t('rep.close.counted')} value={counted} onChange={setCounted} />
            {diff !== null && (
              <p className="text-center text-xl font-bold" data-testid="close-diff" role="status"><Diff amount={diff} /></p>
            )}
            <Field label={t('rep.close.note')} value={note} onChange={(e) => setNote(e.target.value)} />
            <Button big onClick={save} disabled={countedPaise === null}>{flow.saved ? t('rep.close.redo') : t('rep.close.save')}</Button>
          </>
        )}

        <SectionTitle>{t('rep.close.history')}</SectionTitle>
        {history?.length === 0 && <p className="text-gray-600">{t('rep.close.none')}</p>}
        <ul className="divide-y divide-gray-200 rounded-2xl bg-white">
          {history?.map((c) => (
            <li key={c.id}>
              <button type="button" className="flex w-full items-center justify-between px-4 py-3 text-left active:bg-gray-100" onClick={() => setDayText(formatDate(c.closing_date))}>
                <span>
                  <span className="block font-semibold">{formatDate(c.closing_date)}</span>
                  <span className="block text-sm text-gray-600">{formatINR(c.counted_cash)}{c.note ? ` · ${c.note}` : ''}</span>
                </span>
                <span className="text-sm font-semibold"><Diff amount={c.difference} /></span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
