import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link, useLocation, useParams } from 'wouter';
import { useI18n } from '../../i18n/i18n';
import { addDays, formatDate, formatDateTime, formatTime, istDate } from '../../lib/dates';
import { formatINR } from '../../lib/money';
import { qtyToInput } from '../../lib/qty';
import { billsOn, cancelBill, findBill, getBillFull } from '../../services/billService';
import { getPaperWidth, setPaperWidth } from '../../services/device';
import { Button, Card, Field, IconButton, PageHeader, Sheet } from '../../ui/kit';
import { Chips } from '../../ui/inputs';
import { useToast } from '../../ui/toast';
import { SavingsNote } from './BillPage';
import { ShareActions } from './ShareActions';

export function BillHistoryPage() {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const toast = useToast();
  const [day, setDay] = useState(istDate());
  const [find, setFind] = useState('');
  const bills = useLiveQuery(() => billsOn(day), [day]);
  const live = (bills ?? []).filter((b) => b.status !== 'cancelled');
  const sum = live.reduce((s, b) => s + b.grand_total, 0);

  return (
    <>
      <PageHeader title={t('history.title')} onBack={() => navigate('/')} />
      <div className="flex flex-col gap-2 px-3">
        <form className="flex gap-2" onSubmit={async (e) => {
          e.preventDefault();
          const b = await findBill(find);
          if (b) navigate(`/history/${b.id}`); else toast(t('history.none'), 'error');
        }}>
          <input value={find} onChange={(e) => setFind(e.target.value)} placeholder={t('history.find')} autoCapitalize="characters"
            className="h-12 min-w-0 flex-1 rounded-xl border-2 border-gray-300 bg-white px-3 text-lg" aria-label={t('history.find')} />
          <Button type="submit" variant="secondary" icon="search" aria-label={t('common.search')} />
        </form>
        <div className="flex items-center gap-2">
          <IconButton icon="back" label="−1" onClick={() => setDay(addDays(day, -1))} />
          <input type="date" value={day} max={istDate()} onChange={(e) => e.target.value && setDay(e.target.value)}
            className="h-12 flex-1 rounded-xl border-2 border-gray-300 bg-white px-3 text-lg" aria-label={formatDate(day)} />
          <IconButton icon="chevron" label="+1" disabled={day >= istDate()} onClick={() => setDay(addDays(day, 1))} />
        </div>
        <p className="font-semibold">{t('history.dayTotal', { amt: formatINR(sum), n: live.length })}</p>
      </div>
      <ul className="mt-2 divide-y divide-gray-200 bg-white">
        {bills?.map((b) => (
          <li key={b.id}>
            <Link href={`/history/${b.id}`} className="flex items-center justify-between px-4 py-3 active:bg-gray-100">
              <span>
                <span className="block text-lg font-semibold">{b.bill_no}</span>
                <span className="block text-sm text-gray-600">{formatTime(b.created_at)}</span>
              </span>
              <span className={`tabular text-xl font-bold ${b.status === 'cancelled' ? 'text-gray-400 line-through' : ''}`}>
                {formatINR(b.grand_total)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {bills?.length === 0 && <p className="p-6 text-center text-gray-600">{t('history.none')}</p>}
    </>
  );
}

export function BillDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const toast = useToast();
  const full = useLiveQuery(() => getBillFull(id), [id]);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [paper, setPaper] = useState(getPaperWidth());
  if (!full) return null;
  const b = full.bill;

  return (
    <>
      <PageHeader title={b.bill_no} onBack={() => navigate('/history')} />
      <div className="flex flex-col gap-3 px-3 pb-6">
        {b.status === 'cancelled' && (
          <p className="rounded-xl bg-red-100 p-3 font-semibold text-red-800" role="status">
            {t('history.cancelled')}: {b.cancel_reason} ({b.cancelled_at ? formatDateTime(b.cancelled_at) : ''})
          </p>
        )}
        <Card>
          <p className="text-gray-600">{formatDateTime(b.created_at)}{full.customer ? ` · ${full.customer.name}` : ''} · {b.public_code}</p>
          <ul className="mt-2 divide-y divide-gray-100">
            {full.items.map((it) => (
              <li key={it.id} className="flex justify-between py-2">
                <span>
                  <span className="block font-semibold">{it.name_snapshot}</span>
                  <span className="tabular text-sm text-gray-600">{qtyToInput(it.qty)} {it.unit} × {formatINR(it.unit_price, { hideZeroPaise: true })}{it.discount ? ` −${formatINR(it.discount)}` : ''}</span>
                </span>
                <span className="tabular font-bold">{formatINR(it.line_total)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-2 border-t border-gray-200 pt-2">
            {!!b.discount_total && <p className="flex justify-between"><span>{t('bill.discount')}</span><span className="tabular">−{formatINR(b.discount_total)}</span></p>}
            {!!b.round_off && <p className="flex justify-between"><span>{t('bill.roundOff')}</span><span className="tabular">{formatINR(b.round_off)}</span></p>}
            {!!b.tax_total && <p className="flex justify-between"><span>{t('bill.gstIncl')}</span><span className="tabular">{formatINR(b.tax_total)}</span></p>}
            <p className="flex justify-between text-2xl font-extrabold"><span>{t('bill.total')}</span><span className="tabular">{formatINR(b.grand_total)}</span></p>
            <SavingsNote full={full} />
            {full.payments.map((p) => (
              <p key={p.id} className="flex justify-between text-gray-700"><span>{t(`pay.${p.method}`)}</span><span className="tabular">{formatINR(p.amount)}</span></p>
            ))}
          </div>
        </Card>
        <ShareActions full={full} />
        <Chips label={t('history.paperWidth')} value={paper} onChange={(w) => { setPaper(w); setPaperWidth(w); }}
          options={[{ value: 58 as const, label: '58 mm' }, { value: 80 as const, label: '80 mm' }]} />
        {b.status !== 'cancelled' && (
          <Button variant="ghost" className="text-red-700" icon="x" onClick={() => setCancelOpen(true)}>{t('history.cancel')}</Button>
        )}
      </div>
      <Sheet open={cancelOpen} onClose={() => setCancelOpen(false)} title={t('history.cancel')}>
        <form className="flex flex-col gap-3" onSubmit={async (e) => {
          e.preventDefault();
          try { await cancelBill(b.id, reason); toast(t('history.cancelDone')); setCancelOpen(false); } catch (err) { toast((err as Error).message, 'error'); }
        }}>
          <p className="text-gray-700">{t('history.cancelHint')}</p>
          <Field label={t('history.cancelReason')} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
          <Button big variant="danger" type="submit" disabled={!reason.trim()}>{t('history.cancel')}</Button>
        </form>
      </Sheet>
    </>
  );
}
