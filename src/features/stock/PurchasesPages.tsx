import { useLiveQuery } from 'dexie-react-hooks';
import { useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'wouter';
import { db } from '../../db/db';
import { useI18n } from '../../i18n/i18n';
import { formatDate } from '../../lib/dates';
import { formatINR } from '../../lib/money';
import { qtyToInput } from '../../lib/qty';
import { attachPicture } from '../../services/billPageService';
import { itemsAgain } from '../../services/manualPurchaseService';
import { listPurchases, purchaseItems } from '../../services/purchaseService';
import { DraftList } from '../billscan/BillStart';
import { SavedPictures } from '../billscan/SavedPictures';
import { Button, Card, PageHeader } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import '../products/setupStrings';
import { prefillPurchase } from './prefill';
import './purchaseStrings';
import { VoidSheet } from './VoidSheet';

export function PurchasesPage() {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const rows = useLiveQuery(() => listPurchases(), []);
  return (
    <>
      <PageHeader title={t('stock.purchases')} onBack={() => navigate('/')}
        right={<Button icon="plus" onClick={() => navigate('/purchase/new')}>{t('common.add')}</Button>} />
      <div className="mb-3 px-3"><DraftList /></div>
      <ul className="divide-y divide-gray-200 bg-white">
        {rows?.map((p) => (
          <li key={p.id}>
            <Link href={`/purchases/${p.id}`} className="flex items-center justify-between px-4 py-3 active:bg-gray-100">
              <span>
                <span className="block text-lg font-semibold">{p.supplier_name}</span>
                <span className="block text-sm text-gray-600">{formatDate(p.purchase_date)}{p.invoice_no ? ` · ${p.invoice_no}` : ''}</span>
              </span>
              <span className="text-right">
                <span className={`tabular block text-lg font-bold ${p.voided ? 'text-gray-600 line-through' : ''}`}>{formatINR(p.total)}</span>
                {p.voided && <span className="block text-sm font-bold text-gray-700">{t('pv.cancelled')}</span>}
                {!p.voided && p.due_amount > 0 && <span className="tabular block text-sm font-bold text-red-700">{t('purchase.due', { amt: formatINR(p.due_amount) })}</span>}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {rows?.length === 0 && <p className="p-6 text-center text-gray-600">{t('purchase.none')}</p>}
    </>
  );
}

export function PurchaseDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const toast = useToast();
  const [voiding, setVoiding] = useState(false);
  const [photoNo, setPhotoNo] = useState(0); // shows the pictures again after one was added
  const photo = useRef<HTMLInputElement>(null);
  const attach = async (files: File[]) => {
    for (const f of files) {
      try { await attachPicture(id, f); toast(t('pn.attached')); } catch { toast(t('pn.attachFailed'), 'error'); }
    }
    setPhotoNo((n) => n + 1);
  };
  const data = useLiveQuery(async () => {
    const p = await db().purchases.get(id);
    if (!p) return null;
    const sup = p.supplier_id ? await db().suppliers.get(p.supplier_id) : undefined;
    const items = await purchaseItems(id);
    const open = (await db().products.bulkGet([...new Set(items.map((i) => i.product_id))])).filter((x) => x && !x.deleted && x.needs_details).length;
    const cancelled = await db().purchase_voids.where('purchase_id').equals(id).first();
    return { p, sup, items, open, cancelled };
  }, [id]);
  if (!data) return null;
  const { p, sup, items, open, cancelled } = data;
  const again = async () => { prefillPurchase(await itemsAgain(id), p.supplier_id); navigate('/purchase/new'); };
  return (
    <>
      <PageHeader title={sup?.name ?? t('stock.purchases')} onBack={() => navigate('/purchases')} />
      <div className="px-3 pb-6">
        {cancelled && (
          <div role="status" className="mb-3 rounded-2xl bg-red-50 p-3 text-red-900 ring-1 ring-red-700/40">
            <p className="text-lg font-bold">{t('pv.cancelled')}</p>
            <p>{t('pv.on', { date: formatDate(cancelled.created_at) })}</p>
            {cancelled.reason && <p>{t('pv.why', { why: cancelled.reason })}</p>}
          </div>
        )}
        <Card>
          <p className="text-gray-600">{formatDate(p.purchase_date)}{p.invoice_no ? ` · ${p.invoice_no}` : ''}</p>
          {p.invoice_date && <p className="text-gray-600">{t('bs.pic.billDate')}: {formatDate(p.invoice_date)}</p>}
          <ul className="mt-2 divide-y divide-gray-100">
            {items.map((i) => (
              <li key={i.id} className="flex justify-between py-2">
                <span>
                  <span className="block font-semibold">{i.name}</span>
                  <span className="tabular text-sm text-gray-600">{qtyToInput(i.qty)} {i.unit} × {i.is_free ? t('bs.r.free') : formatINR(i.cost_price)}</span>
                  {(i.batch_no || i.expiry_date) && <span className="block text-sm text-gray-600">{[i.batch_no, i.expiry_date && formatDate(i.expiry_date)].filter(Boolean).join(' · ')}</span>}
                </span>
                <span className="tabular font-bold">{formatINR(i.line_total)}</span>
              </li>
            ))}
          </ul>
          {!!p.round_off && <p className="mt-2 flex justify-between border-t pt-2"><span>{t('bs.pic.roundOff')}</span><span className="tabular">{formatINR(p.round_off)}</span></p>}
          <p className="mt-2 flex justify-between border-t pt-2 text-xl font-bold"><span>{t('purchase.total')}</span><span className="tabular">{formatINR(p.total)}</span></p>
          <p className="flex justify-between"><span>{t('purchase.paid')}</span><span className="tabular">{formatINR(p.paid_amount)}</span></p>
          {!cancelled && p.due_amount > 0 && <p className="font-bold text-red-700">{t('purchase.due', { amt: formatINR(p.due_amount) })}</p>}
        </Card>
        {open > 0 && (
          <div className="mt-3 flex items-center gap-3 rounded-2xl bg-amber-50 p-3 text-amber-950 ring-1 ring-amber-700/40">
            <p className="flex-1 font-semibold">{t('su.inBill', { n: open })}</p>
            <Button variant="secondary" onClick={() => navigate('/needs')}>{t('su.finish')}</Button>
          </div>
        )}
        <SavedPictures key={photoNo} purchaseId={id} />
        <div className="mt-4 flex flex-col gap-2">
          <Button variant="secondary" icon="repeat" onClick={() => void again()}>{t('pn.repeatThis')}</Button>
          <p className="px-1 text-sm text-gray-700">{t('pn.repeatHint')}</p>
          <Button variant="secondary" icon="scan" onClick={() => photo.current?.click()}>{t('pn.attach')}</Button>
          <input ref={photo} type="file" accept="image/*" multiple className="hidden" data-testid="attach-photo"
            onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; void attach(files); }} />
          {!cancelled && <Button variant="ghost" className="mt-2 text-red-700" icon="x" onClick={() => setVoiding(true)}>{t('pv.button')}</Button>}
        </div>
      </div>
      {voiding && <VoidSheet purchaseId={id} onClose={() => setVoiding(false)} />}
    </>
  );
}
