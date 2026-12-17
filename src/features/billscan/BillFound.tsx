/** What the app understood from the pages: supplier, number, date, items and whether the sum is right. Only to look at: nothing is saved. */
import { useI18n } from '../../i18n/i18n';
import type { ParsedBill } from '../../lib/billParse';
import { formatDate } from '../../lib/dates';
import { formatINR } from '../../lib/money';
import { qtyToInput } from '../../lib/qty';
import { Card } from '../../ui/kit';
import { Icon } from '../../ui/Icon';
import './strings';

export function BillFound({ bill }: { bill: ParsedBill }) {
  const { t } = useI18n();
  const { lines, gap } = bill;
  const sum = lines.reduce((s, l) => s + (l.total ?? 0), 0);
  const doubt = lines.filter((l) => l.status === 'check').length;
  const money = (v: number | null) => (v === null ? '?' : formatINR(v));
  const row = (label: string, value: string | null) => (
    <div className="flex justify-between gap-3">
      <dt className="text-gray-700">{label}</dt>
      <dd className="min-w-0 text-right font-semibold break-words">{value ?? <span className="font-normal text-amber-800">{t('bs.f.none')}</span>}</dd>
    </div>
  );
  const note = (text: string) => <p key={text} className="rounded-lg bg-amber-50 p-2 text-amber-950">{text}</p>;
  return (
    <section aria-label={t('bs.f.title')} data-testid="bill-found">
      <Card className="flex flex-col gap-3">
        <h2 className="text-lg font-bold">{t('bs.f.title')}</h2>
        <dl className="flex flex-col gap-1">
          {row(t('bs.supplier'), bill.supplier)}
          {bill.gstin && row('GSTIN', bill.gstin)}
          {row(t('bs.f.no'), bill.invoiceNo)}
          {row(t('bs.f.date'), bill.date && formatDate(bill.date))}
          {row(t('bs.f.total'), bill.total === null ? null : formatINR(bill.total))}
        </dl>
        {bill.warnings.map((w) => note(t(`bs.f.${w}`)))}
        {lines.length > 0 && (
          <>
            <p className="font-semibold">{t('bs.f.count', { n: lines.length })}{doubt > 0 && <span className="text-amber-800"> · {t('bs.f.doubt', { n: doubt })}</span>}</p>
            <ul className="flex flex-col divide-y divide-black/10">
              {lines.map((l, i) => (
                <li key={i} className="flex gap-2 py-2">
                  <span className={l.status === 'ok' ? 'text-green-800' : 'text-amber-800'}><Icon name={l.status === 'ok' ? 'check' : 'alert'} size={20} /></span>
                  <div className="min-w-0 flex-1">
                    <p className="break-words">{l.text || t('bs.f.noName')}</p>
                    <p className="text-sm text-gray-700">
                      {l.qty === null ? '?' : qtyToInput(l.qty)} {l.unit ?? ''} · {t('bs.f.rate')} {money(l.rate)}{l.gst ? ` + ${l.gst}% GST` : ''}
                    </p>
                    {l.status === 'check' ? <p className="text-sm font-semibold text-amber-800">{t('bs.f.check')}</p>
                      : l.mended.length > 0 && <p className="text-sm text-gray-700">{t('bs.f.mended', { what: l.mended.map((f) => t(`bs.f.${f}`)).join(', ') })}</p>}
                  </div>
                  <p className="font-semibold whitespace-nowrap">{money(l.total)}</p>
                </li>
              ))}
            </ul>
            <dl className="flex flex-col gap-1 border-t border-black/10 pt-2">
              {bill.carried !== null && row(t('bs.f.carried'), formatINR(bill.carried))}
              {row(t('bs.f.sum'), formatINR(sum + (bill.carried ?? 0)))}
            </dl>
            {gap !== null && (Math.abs(gap) < 100
              ? <p className="font-semibold text-green-800">{t('bs.f.fits')}</p>
              : note(t('bs.f.gap', { n: formatINR(Math.abs(gap)) })))}
          </>
        )}
        <p className="text-sm text-gray-700">{t('bs.f.later')}</p>
      </Card>
    </section>
  );
}
