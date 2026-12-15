import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link, useLocation, useParams } from 'wouter';
import { useApp } from '../../app/AppContext';
import { db } from '../../db/db';
import { useI18n } from '../../i18n/i18n';
import { khataInfo } from '../../services/khataService';
import { KhataBillLines, KhataOverrides } from './KhataStatus';
import { MemberCard } from './MemberCard';
import { formatDateTime } from '../../lib/dates';
import { formatINR, paiseToInput, parseRupees } from '../../lib/money';
import { addAdjustment, khataStatement, recordRepayment, reminderText, updateCustomer } from '../../services/customerService';
import { Button, Card, Field, PageHeader, SectionTitle, Sheet } from '../../ui/kit';
import { Chips, MoneyInput } from '../../ui/inputs';
import { useToast } from '../../ui/toast';
import { whatsappLink } from '../billing/receipt';

export function CustomerPage() {
  const { id } = useParams<{ id: string }>();
  const { t, lang } = useI18n();
  const { shop } = useApp();
  const [, navigate] = useLocation();
  const toast = useToast();
  const data = useLiveQuery(async () => ({ c: await db().customers.get(id), rows: await khataStatement(id), khata: await khataInfo(id) }), [id]);
  const [sheet, setSheet] = useState<'pay' | 'adjust' | 'edit' | null>(null);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<'cash' | 'upi'>('cash');
  const [sign, setSign] = useState<1 | -1>(1);
  const [note, setNote] = useState('');
  const [edit, setEdit] = useState({ name: '', phone: '', address: '', limit: '' });

  if (!data?.c) return null;
  const { c, rows } = data;
  const balance = rows.length ? rows[rows.length - 1]!.balance : 0;
  const amt = parseRupees(amount);
  const close = () => { setSheet(null); setAmount(''); setNote(''); };

  return (
    <>
      <PageHeader title={c.name} onBack={() => navigate('/')}
        right={<Button variant="secondary" onClick={() => {
          setEdit({ name: c.name, phone: c.phone, address: c.address, limit: c.credit_limit !== null ? paiseToInput(c.credit_limit) : '' });
          setSheet('edit');
        }}>{t('common.edit')}</Button>} />
      <div className="flex flex-col gap-3 px-3 pb-6">
        <Card className={balance > 0 ? 'bg-red-50' : ''}>
          <div className="text-sm text-gray-600">{balance >= 0 ? t('khata.owes') : t('khata.advance')}</div>
          <div className={`tabular text-4xl font-extrabold ${balance > 0 ? 'text-red-700' : 'text-green-800'}`} data-testid="khata-balance">
            {formatINR(Math.abs(balance))}
          </div>
          {data.khata && <KhataBillLines state={data.khata.state} status={data.khata.status} t={t} />}
        </Card>
        <div className="grid grid-cols-2 gap-2">
          <Button big icon="cash" onClick={() => { setAmount(balance > 0 ? paiseToInput(balance) : ''); setSheet('pay'); }}>{t('khata.received')}</Button>
          {c.phone ? (
            <a href={whatsappLink(reminderText(lang, shop.name, c.name, formatINR(balance), shop.upi_id || undefined), c.phone)} target="_blank" rel="noreferrer"
              className="flex min-h-16 items-center justify-center rounded-xl bg-[#25D366] px-2 text-center text-lg font-bold text-black">{t('khata.remind')}</a>
          ) : <span />}
        </div>
        <div className="flex gap-2">
          {c.phone && <a href={`tel:${c.phone}`} className="flex h-12 flex-1 items-center justify-center rounded-xl bg-white font-semibold ring-2 ring-gray-300">{t('khata.call')} {c.phone}</a>}
          <Button variant="secondary" className="flex-1" onClick={() => setSheet('adjust')}>{t('khata.oldBalance')}</Button>
        </div>

        <MemberCard customer={c} />

        <KhataOverrides customerId={c.id} />
        <SectionTitle>{t('khata.history')}</SectionTitle>
        <Card className="divide-y divide-gray-100 py-1">
          {[...rows].reverse().map((r) => (
            <div key={r.entry.id} className="flex items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <div className="font-semibold">
                  {t(`khata.type.${r.entry.type}`)}
                  {r.bill_no && <> · <Link href={`~/admin/bill/history/${r.entry.bill_id}`} className="text-brand underline">{r.bill_no}</Link></>}
                  {r.entry.method && ` · ${r.entry.method.toUpperCase()}`}
                </div>
                <div className="truncate text-sm text-gray-600">{formatDateTime(r.entry.created_at)}{r.entry.note && !r.bill_no ? ` · ${r.entry.note}` : ''}</div>
              </div>
              <div className="text-right">
                <div className={`tabular font-bold ${r.change > 0 ? 'text-red-700' : 'text-green-800'}`}>{r.change > 0 ? '+' : '−'}{formatINR(Math.abs(r.change))}</div>
                <div className="tabular text-sm text-gray-600">{formatINR(r.balance)}</div>
              </div>
            </div>
          ))}
        </Card>
      </div>

      <Sheet open={sheet === 'pay'} onClose={close} title={t('khata.received')}>
        <form className="flex flex-col gap-3" onSubmit={async (e) => {
          e.preventDefault();
          if (!amt) return;
          try { await recordRepayment(c.id, amt, method, note); toast(t('common.saved')); close(); } catch (err) { toast((err as Error).message, 'error'); }
        }}>
          <MoneyInput label={t('khata.receivedAmount')} value={amount} onChange={setAmount} autoFocus onFocus={(e) => e.currentTarget.select()} />
          <Chips value={method} onChange={setMethod} options={[{ value: 'cash', label: t('pay.cash') }, { value: 'upi', label: 'UPI' }]} />
          <Field label={`${t('items.note')} (${t('common.optional')})`} value={note} onChange={(e) => setNote(e.target.value)} />
          <Button big type="submit" disabled={!amt}>{t('common.save')}</Button>
        </form>
      </Sheet>

      <Sheet open={sheet === 'adjust'} onClose={close} title={t('khata.oldBalance')}>
        <form className="flex flex-col gap-3" onSubmit={async (e) => {
          e.preventDefault();
          if (!amt) return;
          try { await addAdjustment(c.id, sign * amt, note); toast(t('common.saved')); close(); } catch (err) { toast((err as Error).message, 'error'); }
        }}>
          <p className="text-gray-700">{t('khata.oldBalanceHint')}</p>
          <Chips value={sign} onChange={setSign} options={[{ value: 1, label: t('khata.increase') }, { value: -1, label: t('khata.decrease') }]} />
          <MoneyInput label={t('khata.amount')} value={amount} onChange={setAmount} autoFocus />
          <Field label={t('items.note')} value={note} onChange={(e) => setNote(e.target.value)} />
          <Button big type="submit" disabled={!amt || !note.trim()}>{t('common.save')}</Button>
        </form>
      </Sheet>

      <Sheet open={sheet === 'edit'} onClose={close} title={t('khata.edit')}>
        <form className="flex flex-col gap-3" onSubmit={async (e) => {
          e.preventDefault();
          const limit = edit.limit.trim() ? parseRupees(edit.limit) : null;
          await updateCustomer(c.id, { name: edit.name, phone: edit.phone, address: edit.address, credit_limit: limit });
          toast(t('common.saved')); close();
        }}>
          <Field label={t('khata.name')} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
          <Field label={t('khata.phone')} value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} inputMode="tel" />
          <Field label={t('khata.address')} value={edit.address} onChange={(e) => setEdit({ ...edit, address: e.target.value })} />
          <MoneyInput label={t('khata.limit')} hint={t('khata.limitHint')} value={edit.limit} onChange={(v) => setEdit({ ...edit, limit: v })} />
          <Button big type="submit" disabled={!edit.name.trim()}>{t('common.save')}</Button>
        </form>
      </Sheet>
    </>
  );
}
