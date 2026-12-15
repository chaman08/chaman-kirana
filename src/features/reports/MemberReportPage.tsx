/** Reports → Membership report. Members and khata as they stand today; fees, savings and sales for the chosen month. */
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useI18n } from '../../i18n/i18n';
import { formatDate, istDate } from '../../lib/dates';
import { formatINR, type Paise } from '../../lib/money';
import { memberReport, type MemberReport } from '../../services/memberReportService';
import { addMonths } from '../../services/reportService';
import { Chips } from '../../ui/inputs';
import { Card, PageHeader, SectionTitle } from '../../ui/kit';
import './memberStrings';

const short = (n: Paise) => formatINR(n, { hideZeroPaise: true });

function Target({ r }: { r: MemberReport }) {
  const { t } = useI18n();
  const g = r.target;
  const pct = Math.min(100, Math.floor((g.income / g.target) * 100)); // only the width of the bar
  return (
    <Card>
      <p className="font-semibold text-gray-700">{t('mrep.target', { amt: short(g.target) })}</p>
      <p className="text-2xl font-extrabold text-brand" data-testid="mrep-more">
        {g.more === null ? '' : g.more === 0 ? t('mrep.reached') : t('mrep.more', { n: g.more })}
      </p>
      <span className="my-2 block h-3 w-full rounded-full bg-gray-200" aria-hidden="true">
        <span className="block h-full rounded-full bg-brand" style={{ width: `${pct}%` }} />
      </span>
      <p data-testid="mrep-income">{t('mrep.bring', { n: g.members, amt: short(g.income) })}</p>
      {g.fee === null ? <p className="mt-1 font-semibold text-amber-900">{t('mrep.noPlan')}</p>
        : g.more !== 0 && <p className="text-sm text-gray-700">{t('mrep.newAt', { fee: short(g.fee) })}</p>}
      <p className="text-sm text-gray-700">{t('mrep.onlyFees')}{r.gst ? ` ${t('mrep.noGst')}` : ''}</p>
      <Link href="~/admin/more/pricing" className="mt-1 inline-flex min-h-12 items-center font-semibold text-brand underline">{t('mrep.change')}</Link>
    </Card>
  );
}

function Sales({ r }: { r: MemberReport }) {
  const { t } = useI18n();
  const s = r.sales;
  const num = 'tabular py-1 pl-2 text-right font-semibold';
  const row = (label: string, sales: Paise, margin: Paise, id: string, hint?: string) => (
    <tr data-testid={id} className="align-top">
      <th scope="row" className="py-1 text-left font-normal">{label}{hint && <span className="block text-sm text-gray-600">{hint}</span>}</th>
      <td className={num}>{formatINR(sales)}</td>
      <td className={`${num} ${margin < 0 ? 'text-red-700' : 'text-brand'}`}>{formatINR(margin)}</td>
    </tr>
  );
  return (
    <Card>
      <h2 className="mb-1 text-lg font-bold">{t('mrep.sales')}</h2>
      <table className="w-full">
        <thead><tr className="text-sm text-gray-600">
          <td />
          <th scope="col" className="text-right font-semibold">{t('mrep.salesCol')}</th>
          <th scope="col" className="text-right font-semibold">{t('mrep.marginCol')}</th>
        </tr></thead>
        <tbody>
          {row(t('mrep.members'), s.member.sales, s.member.margin, 'mrep-member', t('rep.bills', { n: s.member.bills }))}
          {row(t('mrep.others'), s.regular.sales, s.regular.margin, 'mrep-regular', t('rep.bills', { n: s.regular.bills }))}
        </tbody>
        <tbody className="border-t border-gray-200">
          {row(t('mrep.perish'), s.perishables.sales, s.perishables.margin, 'mrep-perish')}
        </tbody>
      </table>
      <p className="text-sm text-gray-600">{t('mrep.perishHint')} {t('mrep.marginHint')}{s.delivery > 0 ? ` ${t('mrep.delivery', { amt: short(s.delivery) })}` : ''}</p>
      {s.noCost > 0 && <p className="mt-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-900">{t('mrep.noCost', { n: s.noCost })}</p>}
    </Card>
  );
}

function Khata({ r }: { r: MemberReport }) {
  const { t } = useI18n();
  const k = r.khata;
  return (
    <>
      <Card>
        <dl className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-1">
          <dt className="text-lg font-semibold">{t('mrep.owed')}</dt><dd className="tabular text-right text-lg font-extrabold" data-testid="mrep-owed">{formatINR(k.owed)}</dd>
          <dt>{t('mrep.limits', { n: k.members })}</dt><dd className="tabular text-right font-semibold" data-testid="mrep-limits">{formatINR(k.limits)}</dd>
          <dt>{t('mrep.left')}</dt><dd className="tabular text-right font-semibold">{formatINR(k.left)}</dd>
          {k.owedByOthers > 0 && <><dt>{t('mrep.others.owed')}</dt><dd className="tabular text-right font-semibold">{formatINR(k.owedByOthers)}</dd></>}
        </dl>
        {k.overLimit > 0 && <p className="mt-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-900">{t('mrep.over', { n: k.overLimit })}</p>}
      </Card>
      <Card className={k.overdue.rows.length ? 'bg-red-50' : ''}>
        <h3 className="text-lg font-bold" data-testid="mrep-overdue">{k.overdue.rows.length ? t('mrep.overdue', { amt: formatINR(k.overdue.total) }) : t('mrep.overdueNone')}</h3>
        {k.overdue.rows.length > 0 && (
          <ul className="divide-y divide-red-200">
            {k.overdue.rows.map(({ customer, state }) => (
              <li key={customer.id}>
                <Link href={`~/admin/khata/${customer.id}`} className="flex min-h-14 items-center justify-between gap-2 py-2">
                  <span>
                    <span className="block font-semibold">{customer.name}</span>
                    <span className="block text-sm text-gray-800">{t('mrep.since', { date: formatDate(state.overdueDue!) })}</span>
                  </span>
                  <span className="tabular font-bold text-red-800">{formatINR(state.overdue)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

export function MemberReportPage() {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const [back, setBack] = useState(0);
  const r = useLiveQuery(() => memberReport(addMonths(istDate().slice(0, 7), -back)), [back]);
  const tile = 'rounded-2xl bg-white p-3 text-center';
  return (
    <>
      <PageHeader title={t('mrep.title')} onBack={() => navigate('/')} />
      {r && (
        <div className="flex flex-col gap-3 px-3 pb-6">
          <SectionTitle>{t('mrep.now')}</SectionTitle>
          <dl className="grid grid-cols-3 gap-2">
            {(['active', 'grace', 'expired'] as const).map((s) => (
              <div key={s} className={`${tile} flex flex-col-reverse`} data-testid={`mrep-${s}`}>
                <dt className="text-sm text-gray-700">{t(`mrep.${s}`)}</dt>
                <dd className="tabular text-2xl font-extrabold">{r.counts[s]}</dd>
              </div>
            ))}
          </dl>
          {r.counts.leaving > 0 && <p className="text-sm text-gray-700">{t('mrep.leaving', { n: r.counts.leaving })}</p>}
          <Target r={r} />

          <Chips<number> label={t('mrep.month')} value={back} onChange={setBack} options={[{ value: 0, label: t('mrep.thisMonth') }, { value: 1, label: t('mrep.lastMonth') }]} />
          <div className="grid grid-cols-2 gap-2">
            <Card>
              <p className="text-sm text-gray-600">{t('mrep.fees')}</p>
              <p className="tabular text-2xl font-extrabold" data-testid="mrep-fees">{short(r.fees.total)}</p>
              <p className="text-sm text-gray-600">{t('rep.cash')} {short(r.fees.cash)} · {t('rep.upi')} {short(r.fees.upi)}</p>
            </Card>
            <Card className="bg-brand-light">
              <p className="text-sm text-gray-700">{t('mrep.saved')}</p>
              <p className="tabular text-2xl font-extrabold text-brand" data-testid="mrep-saved">{short(r.saved)}</p>
              <p className="text-sm text-gray-700">{t('mrep.savedHint')}</p>
            </Card>
          </div>
          <Sales r={r} />

          <SectionTitle>{t('mrep.khata')}</SectionTitle>
          <Khata r={r} />
        </div>
      )}
    </>
  );
}
