import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { db } from '../../db/db';
import type { Product } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { formatINR } from '../../lib/money';
import { formatQty } from '../../lib/qty';
import { displayName, searchProducts } from '../../services/productService';
import { Icon } from '../../ui/Icon';
import { PageHeader } from '../../ui/kit';

export function stockBadge(p: Product): 'out' | 'low' | null {
  if (p.stock_qty <= 0) return 'out';
  if (p.stock_qty <= p.low_stock_level) return 'low';
  return null;
}

export function ItemsListPage() {
  const { t, lang } = useI18n();
  const [q, setQ] = useState('');
  const products = useLiveQuery(async () => {
    if (q.trim()) return searchProducts(q, 200);
    const all = await db().products.toArray();
    return all.filter((p) => !p.deleted).sort((a, b) => displayName(a, lang).localeCompare(displayName(b, lang)));
  }, [q, lang]);

  return (
    <>
      <PageHeader title={t('items.title')} right={products && <span className="px-2 text-gray-600">{t('items.count', { n: products.length })}</span>} />
      <div className="sticky top-12 z-20 bg-surface px-3 pb-2">
        <label className="flex h-14 items-center gap-2 rounded-xl border-2 border-gray-300 bg-white px-3 focus-within:border-brand">
          <Icon name="search" className="text-gray-500" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('items.searchHint')} type="search"
            className="h-full flex-1 bg-transparent text-lg outline-none" aria-label={t('common.search')} />
        </label>
      </div>
      <ul className="divide-y divide-gray-200 bg-white">
        {products?.map((p) => {
          const badge = stockBadge(p);
          return (
            <li key={p.id} className="flex items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-lg font-semibold">{displayName(p, lang)}</div>
                <div className="truncate text-sm text-gray-600">
                  {lang === 'hi' ? p.name_en : p.name_hi}
                </div>
              </div>
              <div className="text-right">
                <div className="tabular text-lg font-bold">{formatINR(p.selling_price, { hideZeroPaise: true })}<span className="text-sm font-normal text-gray-600">/{p.unit}</span></div>
                <div className={`tabular text-sm ${badge === 'out' ? 'font-bold text-red-700' : badge === 'low' ? 'font-bold text-amber-700' : 'text-gray-600'}`}>
                  {badge === 'out' ? t('items.outOfStock') : `${t('items.stock')}: ${formatQty(p.stock_qty, p.unit)}`}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {products?.length === 0 && <p className="p-6 text-center text-gray-600">{t('items.none')}</p>}
    </>
  );
}
