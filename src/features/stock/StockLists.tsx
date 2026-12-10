import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useApp } from '../../app/AppContext';
import type { Product } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { formatDate } from '../../lib/dates';
import { formatQty } from '../../lib/qty';
import { expiringSoon, reorderList, reorderText } from '../../services/purchaseService';
import { displayName } from '../../services/productService';
import { Card, PageHeader, SectionTitle } from '../../ui/kit';
import { whatsappLink } from '../billing/receipt';
import { AdjustStockSheet } from '../products/AdjustStockSheet';

export function LowStockPage() {
  const { t, lang } = useI18n();
  const { shop } = useApp();
  const [, navigate] = useLocation();
  const groups = useLiveQuery(reorderList, []);
  return (
    <>
      <PageHeader title={`${t('stock.low')} / ${t('stock.reorder')}`} onBack={() => navigate('/')} />
      <div className="flex flex-col gap-3 px-3 pb-6">
        {groups?.length === 0 && <p className="p-6 text-center text-gray-600">{t('stock.noneLow')}</p>}
        {groups?.map((g) => (
          <Card key={g.supplier?.id ?? 'none'} className="flex flex-col gap-2">
            <h2 className="text-xl font-bold">{g.supplier?.name ?? t('stock.noSupplier')}</h2>
            <ul className="divide-y divide-gray-100">
              {g.items.map(({ product, qty }) => (
                <li key={product.id} className="flex items-center justify-between py-2">
                  <Link href={`~/admin/items/${product.id}`} className="min-w-0">
                    <span className="block truncate font-semibold">{displayName(product, lang)}</span>
                    <span className={`block text-sm ${product.stock_qty <= 0 ? 'font-bold text-red-700' : 'text-amber-800'}`}>
                      {t('items.stock')}: {formatQty(product.stock_qty, product.unit)}
                    </span>
                  </Link>
                  <span className="tabular font-bold">{t('stock.order', { qty: formatQty(qty, product.unit) })}</span>
                </li>
              ))}
            </ul>
            <a href={whatsappLink(reorderText(shop.name, g), g.supplier?.phone)} target="_blank" rel="noreferrer"
              className="flex h-12 items-center justify-center rounded-xl bg-[#25D366] font-bold text-black">
              {t('stock.sendOrder')}
            </a>
          </Card>
        ))}
      </div>
    </>
  );
}

export function ExpiryPage() {
  const { t, lang } = useI18n();
  const [, navigate] = useLocation();
  const items = useLiveQuery(() => expiringSoon(30), []);
  const [adjust, setAdjust] = useState<Product | null>(null);
  const expired = items?.filter((p) => p.days < 0) ?? [];
  const soon = items?.filter((p) => p.days >= 0) ?? [];
  const row = (p: Product & { days: number }) => (
    <li key={p.id} className="flex items-center justify-between gap-2 py-2">
      <div className="min-w-0">
        <div className="truncate font-semibold">{displayName(p, lang)}</div>
        <div className={`text-sm ${p.days < 0 ? 'font-bold text-red-700' : p.days <= 3 ? 'font-bold text-amber-800' : 'text-gray-600'}`}>
          {p.days < 0 ? t('stock.expired', { n: -p.days }) : p.days === 0 ? t('stock.expiresToday') : t('stock.expiresIn', { n: p.days })}
          {' · '}{formatDate(p.expiry_date!)} · {formatQty(p.stock_qty, p.unit)}
        </div>
      </div>
      <button type="button" className="h-11 shrink-0 rounded-xl px-3 font-semibold text-red-700 ring-2 ring-red-200" onClick={() => setAdjust(p)}>
        {t('stock.removeExpired')}
      </button>
    </li>
  );
  return (
    <>
      <PageHeader title={t('stock.expiry')} onBack={() => navigate('/')} />
      <div className="px-3 pb-6">
        {items?.length === 0 && <p className="p-6 text-center text-gray-600">{t('stock.noneExpiry')}</p>}
        {expired.length > 0 && <><SectionTitle>{t('items.reason.expiry')}</SectionTitle><Card className="py-1"><ul className="divide-y divide-gray-100">{expired.map(row)}</ul></Card></>}
        {soon.length > 0 && <><SectionTitle>{t('stock.expiry')}</SectionTitle><Card className="py-1"><ul className="divide-y divide-gray-100">{soon.map(row)}</ul></Card></>}
      </div>
      {adjust && <AdjustStockSheet product={adjust} open onClose={() => setAdjust(null)} />}
    </>
  );
}
