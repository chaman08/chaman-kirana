import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link, useLocation, useParams } from 'wouter';
import { db } from '../../db/db';
import type { SupplierPayment } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { formatDate } from '../../lib/dates';
import { formatINR, parseRupees } from '../../lib/money';
import { allSupplierDues, paySupplier, supplierLedger } from '../../services/purchaseService';
import { createSupplier, listSuppliers } from '../../services/supplierService';
import { Button, Card, Field, PageHeader, Sheet } from '../../ui/kit';
import { Chips, MoneyInput } from '../../ui/inputs';
import { useToast } from '../../ui/toast';
import './purchaseStrings';

export function SuppliersPage() {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const data = useLiveQuery(async () => ({ list: await listSuppliers(), dues: await allSupplierDues() }), []);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  return (
    <>
      <PageHeader title={t('stock.suppliers')} onBack={() => navigate('/')}
        right={<Button icon="plus" onClick={() => setAdding(true)}>{t('common.add')}</Button>} />
      <ul className="divide-y divide-gray-200 bg-white">
        {data?.list.map((s) => {
          const owe = data.dues.get(s.id) ?? 0;
          return (
            <li key={s.id}>
              <Link href={`/suppliers/${s.id}`} className="flex items-center justify-between px-4 py-3 active:bg-gray-100">
                <span>
                  <span className="block text-lg font-semibold">{s.name}</span>
                  <span className="block text-sm text-gray-600">{s.phone}</span>
                </span>
                {owe > 0 && <span className="tabular font-bold text-red-700">{t('stock.owe', { amt: formatINR(owe) })}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
      {data?.list.length === 0 && <p className="p-6 text-center text-gray-600">{t('supplier.none')}</p>}
      <Sheet open={adding} onClose={() => setAdding(false)} title={t('stock.suppliers')}>
        <form className="flex flex-col gap-3" onSubmit={async (e) => {
          e.preventDefault();
          await createSupplier({ name, phone }); setName(''); setPhone(''); setAdding(false);
        }}>
          <Field label={t('supplier.name')} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          <Field label={t('supplier.phone')} value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" />
          <Button big type="submit" disabled={!name.trim()}>{t('common.save')}</Button>
        </form>
      </Sheet>
    </>
  );
}

export function SupplierLedgerPage() {
  const { id } = useParams<{ id: string }>();
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const toast = useToast();
  const data = useLiveQuery(async () => ({ sup: await db().suppliers.get(id), ledger: await supplierLedger(id) }), [id]);
  const [payOpen, setPayOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<SupplierPayment['method']>('cash');
  const [note, setNote] = useState('');
  if (!data?.sup) return null;
  const { sup, ledger } = data;
  const amt = parseRupees(amount);
  return (
    <>
      <PageHeader title={sup.name} onBack={() => navigate('/suppliers')} />
      <div className="flex flex-col gap-3 px-3 pb-6">
        <Card className="flex items-center justify-between">
          <div>
            <div className="text-sm text-gray-600">{t('supplier.balance')}</div>
            <div className={`tabular text-3xl font-bold ${ledger.owed > 0 ? 'text-red-700' : ''}`} data-testid="supplier-owed">{formatINR(ledger.owed)}</div>
          </div>
          <Button icon="cash" onClick={() => setPayOpen(true)}>{t('supplier.pay')}</Button>
        </Card>
        {sup.phone && <a className="text-brand underline" href={`tel:${sup.phone}`}>{sup.phone}</a>}
        <Card className="divide-y divide-gray-100 py-1">
          {[...ledger.rows].reverse().map((r) => (
            <div key={r.id} className="flex items-center justify-between py-2">
              <div>
                <div className="font-semibold">{t(r.kind === 'purchase' ? 'stock.purchases' : r.kind === 'void' ? 'pv.cancelled' : 'supplier.pay')}: {r.description}</div>
                <div className="text-sm text-gray-600">{formatDate(r.date)}</div>
              </div>
              <div className="text-right">
                <div className={`tabular font-bold ${r.change > 0 ? 'text-red-700' : 'text-green-800'}`}>{r.change > 0 ? '+' : ''}{formatINR(r.change)}</div>
                <div className="tabular text-sm text-gray-600">{formatINR(r.balance)}</div>
              </div>
            </div>
          ))}
        </Card>
      </div>
      <Sheet open={payOpen} onClose={() => setPayOpen(false)} title={t('supplier.pay')}>
        <form className="flex flex-col gap-3" onSubmit={async (e) => {
          e.preventDefault();
          if (!amt) return;
          try { await paySupplier(sup.id, amt, method, note); toast(t('supplier.paid')); setPayOpen(false); setAmount(''); setNote(''); }
          catch (err) { toast((err as Error).message, 'error'); }
        }}>
          <MoneyInput label={t('supplier.payAmount')} value={amount} onChange={setAmount} autoFocus />
          <Chips label={t('supplier.method')} value={method} onChange={setMethod}
            options={[{ value: 'cash', label: t('pay.cash') }, { value: 'upi', label: 'UPI' }, { value: 'bank', label: t('supplier.bank') }]} />
          <Field label={`${t('items.note')} (${t('common.optional')})`} value={note} onChange={(e) => setNote(e.target.value)} />
          <Button big type="submit" disabled={!amt}>{t('common.save')}</Button>
        </form>
      </Sheet>
    </>
  );
}
