import { useLiveQuery } from 'dexie-react-hooks';
import { Fragment, useState } from 'react';
import { useI18n } from '../../i18n/i18n';
import { downloadText, toCsv } from '../../lib/csv';
import { formatDate, istDate, parseDate } from '../../lib/dates';
import { formatINR } from '../../lib/money';
import { formatQty, type Unit } from '../../lib/qty';
import {
  billsCsvRows, closingsCsvRows, dailySales, expensesCsvRows, itemSales, itemsCsvRows, periodRange, salesByCategory, salesSummary, type Period,
} from '../../services/reportService';
import { Button, Card, Field, PageHeader, SectionTitle } from '../../ui/kit';
import { Chips } from '../../ui/inputs';
import './memberStrings';
import { MenuLink } from '../settings/MorePage';
import { cloudSyncOn, isDemo } from '../../services/device';

type Choice = Period | 'custom';
const KEY = 'reports_period';

function Bar({ value, max, className = 'bg-brand' }: { value: number; max: number; className?: string }) {
  const pct = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return <span className="block h-2.5 w-full rounded-full bg-gray-100"><span className={`block h-full rounded-full ${className}`} style={{ width: `${pct}%` }} /></span>;
}

export function ReportsHome() {
  const { t, lang } = useI18n();
  const [choice, setChoice] = useState<Choice>(() => (sessionStorage.getItem(KEY) as Choice | null) ?? 'today');
  const today = istDate();
  const [fromText, setFromText] = useState(formatDate(periodRange('week', today)[0]));
  const [toText, setToText] = useState(formatDate(today));
  const [showAll, setShowAll] = useState(false);

  const custom: [string, string] | null = (() => {
    const f = parseDate(fromText);
    const to = parseDate(toText);
    return f && to && f <= to ? [f, to] : null;
  })();
  const [from, to] = choice === 'custom' ? custom ?? [today, today] : periodRange(choice, today);
  const multiDay = from !== to;

  const data = useLiveQuery(async () => {
    const [summary, items, cats, days] = await Promise.all([
      salesSummary(from, to), itemSales(from, to), salesByCategory(from, to), from !== to ? dailySales(from, to) : Promise.resolve([]),
    ]);
    return { summary, items, cats, days };
  }, [from, to]);

  const pick = (c: Choice) => { setChoice(c); sessionStorage.setItem(KEY, c); };
  const fileTag = from === to ? from : `${from}_to_${to}`;
  const exportCsv = async (name: string, rows: Promise<string[][]>) => downloadText(`${name}_${fileTag}.csv`, toCsv(await rows));

  const s = data?.summary;
  const items = data?.items ?? [];
  const shown = showAll ? items : items.slice(0, 5);
  const maxItem = items[0]?.amount ?? 0;
  const maxCat = data?.cats[0]?.amount ?? 0;
  const maxDay = Math.max(0, ...(data?.days ?? []).map((d) => d.sales));

  return (
    <>
      <PageHeader title={t('nav.reports')} />
      <div className="flex flex-col gap-3 px-3 pb-6">
        <Chips<Choice> label={t('rep.period')} value={choice} onChange={pick} options={[
          { value: 'today', label: t('rep.today') },
          { value: 'yesterday', label: t('rep.yesterday') },
          { value: 'week', label: t('rep.week') },
          { value: 'month', label: t('rep.month') },
          { value: 'custom', label: t('rep.custom') },
        ]} />
        {choice === 'custom' && (
          <div className="grid grid-cols-2 gap-2">
            <Field label={t('rep.from')} value={fromText} onChange={(e) => setFromText(e.target.value)} inputMode="numeric" error={parseDate(fromText) ? null : ' '} />
            <Field label={t('rep.to')} value={toText} onChange={(e) => setToText(e.target.value)} inputMode="numeric" error={parseDate(toText) ? null : ' '} />
          </div>
        )}
        <p className="text-sm font-semibold text-gray-600">{multiDay ? `${formatDate(from)} – ${formatDate(to)}` : formatDate(from)}</p>

        {s && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <Card>
                <div className="text-sm text-gray-600">{t('rep.sales')}</div>
                <div className="tabular text-2xl font-extrabold" data-testid="rep-sales">{formatINR(s.sales)}</div>
                <div className="text-sm text-gray-600">{t('rep.bills', { n: s.bills })}</div>
              </Card>
              <Card className={s.profit < 0 ? 'bg-red-50' : 'bg-brand-light'}>
                <div className="text-sm text-gray-600">{t('rep.profit')}</div>
                <div className={`tabular text-2xl font-extrabold ${s.profit < 0 ? 'text-red-700' : 'text-brand'}`} data-testid="rep-profit">{formatINR(s.profit)}</div>
                <div className="text-xs text-gray-600">{t('rep.profitHint')}</div>
              </Card>
            </div>

            <Card>
              <h2 className="mb-2 text-lg font-bold">{t('rep.split')}</h2>
              <dl className="grid grid-cols-[1fr_auto] gap-y-1 text-lg">
                <dt>{t('rep.cash')}</dt><dd className="tabular text-right font-semibold" data-testid="rep-cash">{formatINR(s.byMethod.cash)}</dd>
                <dt>{t('rep.upi')}</dt><dd className="tabular text-right font-semibold" data-testid="rep-upi">{formatINR(s.byMethod.upi)}</dd>
                <dt>{t('rep.khata')}</dt><dd className="tabular text-right font-semibold" data-testid="rep-khata">{formatINR(s.byMethod.khata)}</dd>
              </dl>
              <dl className="mt-2 grid grid-cols-[1fr_auto] gap-y-0.5 border-t border-gray-200 pt-2 text-sm text-gray-700">
                <dt>{t('rep.cost')}</dt><dd className="tabular text-right">{formatINR(s.cost)}</dd>
                {s.gst > 0 && <><dt>{t('rep.gst')}</dt><dd className="tabular text-right">{formatINR(s.gst)}</dd></>}
                {s.discount > 0 && <><dt>{t('rep.discount')}</dt><dd className="tabular text-right">{formatINR(s.discount)}</dd></>}
              </dl>
              {s.unconfirmedUpi > 0 && <p className="mt-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-900">{t('rep.unconfirmedUpi', { amt: formatINR(s.unconfirmedUpi) })}</p>}
              {s.cancelled > 0 && <p className="mt-1 text-sm text-gray-600">{t('rep.cancelled', { n: s.cancelled })}</p>}
            </Card>

            {(s.bySource.online_pickup.bills > 0 || s.bySource.online_delivery.bills > 0 || s.bySource.self_checkout.bills > 0) && (
              <Card>
                <h2 className="mb-2 text-lg font-bold">{t('rep.source')}</h2>
                <dl className="grid grid-cols-[1fr_auto] gap-y-1 text-lg" data-testid="rep-source">
                  {(['counter', 'online_pickup', 'online_delivery', 'self_checkout'] as const).filter((k) => k !== 'online_delivery' || s.bySource[k].bills > 0).map((k) => (
                    <Fragment key={k}>
                      <dt>{t(`rep.src.${k}`)} <span className="text-sm text-gray-600">· {t('rep.srcBills', { n: s.bySource[k].bills })}</span></dt>
                      <dd className="tabular text-right font-semibold">{formatINR(s.bySource[k].sales)}</dd>
                    </Fragment>
                  ))}
                </dl>
              </Card>
            )}

            {s.bills === 0 && <p className="py-2 text-center text-gray-600">{t('rep.noSales')}</p>}

            {multiDay && data.days.length > 1 && data.days.length <= 62 && s.bills > 0 && (
              <Card>
                <h2 className="mb-2 text-lg font-bold">{t('rep.daily')}</h2>
                <div className="flex h-28 items-end gap-0.5" role="img" aria-label={t('rep.daily')}>
                  {data.days.map((d) => (
                    <span key={d.day} title={`${formatDate(d.day)}: ${formatINR(d.sales)}`} className="flex-1 rounded-t bg-brand"
                      style={{ height: `${maxDay ? Math.max(2, Math.round((d.sales / maxDay) * 100)) : 0}%` }} />
                  ))}
                </div>
                <div className="mt-1 flex justify-between text-xs text-gray-600"><span>{formatDate(from).slice(0, 5)}</span><span>{formatDate(to).slice(0, 5)}</span></div>
              </Card>
            )}

            {items.length > 0 && (
              <Card>
                <h2 className="mb-2 text-lg font-bold">{showAll ? t('rep.allItems') : t('rep.top')}</h2>
                <ol className="flex flex-col gap-2" aria-label={t('rep.top')}>
                  {shown.map((r) => (
                    <li key={r.key}>
                      <div className="flex justify-between gap-2">
                        <span className="font-semibold">{r.name}</span>
                        <span className="tabular font-semibold">{formatINR(r.amount)}</span>
                      </div>
                      <Bar value={r.amount} max={maxItem} />
                      <div className="flex justify-between text-sm text-gray-600">
                        <span>{t('rep.qtySold', { qty: formatQty(r.qty, r.unit as Unit) })}</span>
                        <span>{t('rep.profit')} {formatINR(r.profit)}</span>
                      </div>
                    </li>
                  ))}
                </ol>
                {items.length > 5 && <Button variant="ghost" className="mt-1 w-full" onClick={() => setShowAll(!showAll)}>{showAll ? t('rep.top') : `${t('rep.allItems')} (${items.length})`}</Button>}
              </Card>
            )}

            {data.cats.length > 0 && (
              <Card>
                <h2 className="mb-2 text-lg font-bold">{t('rep.byCategory')}</h2>
                <ul className="flex flex-col gap-2">
                  {data.cats.map((c) => (
                    <li key={c.category_id ?? 'none'}>
                      <div className="flex justify-between gap-2"><span>{lang === 'hi' ? c.name_hi || c.name_en : c.name_en}</span><span className="tabular font-semibold">{formatINR(c.amount)}</span></div>
                      <Bar value={c.amount} max={maxCat} className="bg-amber-500" />
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </>
        )}

        <SectionTitle>{t('rep.more')}</SectionTitle>
        <Card className="py-1">
          <MenuLink href="/members" icon="user" label={t('mrep.title')} hint={t('mrep.hint')} />
          <MenuLink href="/closing" icon="cash" label={t('rep.closing')} hint={t('rep.closingHint')} />
          <MenuLink href="/expenses" icon="bill" label={t('rep.expenses')} hint={t('rep.expensesHint')} />
          <MenuLink href="/monthly" icon="chart" label={t('rep.monthly')} hint={t('rep.monthlyHint')} />
          <MenuLink href="/slow" icon="box" label={t('rep.slow')} hint={t('rep.slowHint')} />
          {cloudSyncOn() && !isDemo() && <MenuLink href="/online" icon="cart" label={t('rep.online')} hint={t('rep.onlineHint')} />}
        </Card>

        <SectionTitle>{t('rep.export')}</SectionTitle>
        <p className="-mt-1 text-sm text-gray-600">{t('rep.exportHint')}</p>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" icon="download" onClick={() => exportCsv('bills', billsCsvRows(from, to))}>{t('rep.exportBills')}</Button>
          <Button variant="secondary" icon="download" onClick={() => exportCsv('items-sold', itemsCsvRows(from, to))}>{t('rep.exportItems')}</Button>
          <Button variant="secondary" icon="download" onClick={() => exportCsv('expenses', expensesCsvRows(from, to))}>{t('rep.exportExpenses')}</Button>
          <Button variant="secondary" icon="download" onClick={() => exportCsv('cash-closing', closingsCsvRows(from, to))}>{t('rep.exportClosings')}</Button>
        </div>
      </div>
    </>
  );
}
