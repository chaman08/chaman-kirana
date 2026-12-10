import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useI18n } from '../../i18n/i18n';
import { formatDate } from '../../lib/dates';
import { formatINR } from '../../lib/money';
import { formatQty } from '../../lib/qty';
import { deadStock, slowSellers, type SlowItem } from '../../services/reportService';
import { displayName } from '../../services/productService';
import { Card, PageHeader, SectionTitle } from '../../ui/kit';
import { Chips } from '../../ui/inputs';

function ItemRow({ x, showSold }: { x: SlowItem; showSold: boolean }) {
  const { t, lang } = useI18n();
  const p = x.product;
  return (
    <li>
      <Link href={`~/admin/items/${p.id}`} className="flex items-center justify-between gap-2 px-4 py-3 active:bg-gray-100">
        <span>
          <span className="block font-semibold">{displayName(p, lang)}</span>
          <span className="block text-sm text-gray-600">
            {t('rep.slow.stockValue', { qty: formatQty(p.stock_qty, p.unit), amt: formatINR(x.stockValue) })}
          </span>
          <span className="block text-sm text-gray-600">
            {x.lastSold ? t('rep.slow.lastSold', { date: formatDate(x.lastSold) }) : t('rep.slow.never')}
          </span>
        </span>
        {showSold && <span className="tabular shrink-0 text-right text-sm font-semibold">{t('rep.qtySold', { qty: formatQty(x.soldQty, p.unit) })}</span>}
      </Link>
    </li>
  );
}

export function SlowStockPage() {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const [days, setDays] = useState(30);
  const data = useLiveQuery(async () => ({ dead: await deadStock(days), slow: (await slowSellers(30)).slice(0, 15) }), [days]);
  return (
    <>
      <PageHeader title={t('rep.slow')} onBack={() => navigate('/')} />
      <div className="flex flex-col gap-3 px-3 pb-6">
        <Chips<number> label={t('rep.slow.days')} value={days} onChange={setDays}
          options={[30, 60, 90].map((n) => ({ value: n, label: t('rep.slow.daysN', { n }) }))} />
        {data && (
          <>
            <Card className={data.dead.items.length ? 'bg-amber-50' : ''}>
              <h2 className="text-lg font-bold">{t('rep.slow.dead')}</h2>
              <p data-testid="dead-summary">
                {data.dead.items.length
                  ? t('rep.slow.deadValue', { n: data.dead.items.length, amt: formatINR(data.dead.value) })
                  : t('rep.slow.deadNone')}
              </p>
            </Card>
            {data.dead.items.length > 0 && (
              <ul className="divide-y divide-gray-200 rounded-2xl bg-white" aria-label={t('rep.slow.dead')}>
                {data.dead.items.map((x) => <ItemRow key={x.product.id} x={x} showSold={false} />)}
              </ul>
            )}
            <SectionTitle>{t('rep.slow.slowest')}</SectionTitle>
            <ul className="divide-y divide-gray-200 rounded-2xl bg-white" aria-label={t('rep.slow.slowest')}>
              {data.slow.map((x) => <ItemRow key={x.product.id} x={x} showSold />)}
            </ul>
          </>
        )}
      </div>
    </>
  );
}
