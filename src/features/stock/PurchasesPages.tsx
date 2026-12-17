import { useLiveQuery } from 'dexie-react-hooks';
import { Link, useLocation, useParams } from 'wouter';
import { db } from '../../db/db';
import { useI18n } from '../../i18n/i18n';
import { formatDate } from '../../lib/dates';
import { formatINR } from '../../lib/money';
import { qtyToInput } from '../../lib/qty';
import { listPurchases, purchaseItems } from '../../services/purchaseService';
import { DraftList } from '../billscan/BillStart';
import { Button, Card, PageHeader } from '../../ui/kit';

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
                <span className="tabular block text-lg font-bold">{formatINR(p.total)}</span>
                {p.due_amount > 0 && <span className="tabular block text-sm font-bold text-red-700">{t('purchase.due', { amt: formatINR(p.due_amount) })}</span>}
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
  const data = useLiveQuery(async () => {
    const p = await db().purchases.get(id);
    if (!p) return null;
    const sup = p.supplier_id ? await db().suppliers.get(p.supplier_id) : undefined;
    return { p, sup, items: await purchaseItems(id) };
  }, [id]);
  if (!data) return null;
  const { p, sup, items } = data;
  return (
    <>
      <PageHeader title={sup?.name ?? t('stock.purchases')} onBack={() => navigate('/purchases')} />
      <div className="px-3">
        <Card>
          <p className="text-gray-600">{formatDate(p.purchase_date)}{p.invoice_no ? ` · ${p.invoice_no}` : ''}</p>
          <ul className="mt-2 divide-y divide-gray-100">
            {items.map((i) => (
              <li key={i.id} className="flex justify-between py-2">
                <span>
                  <span className="block font-semibold">{i.name}</span>
                  <span className="tabular text-sm text-gray-600">{qtyToInput(i.qty)} {i.unit} × {formatINR(i.cost_price)}</span>
                </span>
                <span className="tabular font-bold">{formatINR(i.line_total)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 flex justify-between border-t pt-2 text-xl font-bold"><span>{t('purchase.total')}</span><span className="tabular">{formatINR(p.total)}</span></p>
          <p className="flex justify-between"><span>{t('purchase.paid')}</span><span className="tabular">{formatINR(p.paid_amount)}</span></p>
          {p.due_amount > 0 && <p className="font-bold text-red-700">{t('purchase.due', { amt: formatINR(p.due_amount) })}</p>}
        </Card>
      </div>
    </>
  );
}
