import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { db } from '../../db/db';
import type { Product } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { formatINR } from '../../lib/money';
import { memberPriceOf, priceWarnings } from '../../lib/pricing';
import { formatQty } from '../../lib/qty';
import { Scanner } from '../../scanner/Scanner';
import { useWedgeScanner } from '../../scanner/useWedgeScanner';
import { displayName, findByBarcode, searchProducts } from '../../services/productService';
import { useRules } from '../../services/membershipService';
import { Icon } from '../../ui/Icon';
import { Button, PageHeader, Sheet } from '../../ui/kit';
import { MenuLink } from '../settings/MorePage';
import { QuickAddSheet } from './QuickAddSheet';

export function stockBadge(p: Product): 'out' | 'low' | null {
  if (p.stock_qty <= 0) return 'out';
  if (p.stock_qty <= p.low_stock_level) return 'low';
  return null;
}

export function ItemsListPage() {
  const { t, lang } = useI18n();
  const [, navigate] = useLocation();
  const [q, setQ] = useState('');
  const [scanning, setScanning] = useState(false);
  const [unknown, setUnknown] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const rules = useRules();
  const products = useLiveQuery(async () => {
    if (q.trim()) return searchProducts(q, 200);
    const all = await db().products.toArray();
    return all.filter((p) => !p.deleted).sort((a, b) => displayName(a, lang).localeCompare(displayName(b, lang)));
  }, [q, lang]);

  const onCode = async (code: string) => {
    const p = await findByBarcode(code);
    setScanning(false);
    if (p) navigate(`/${p.id}`);
    else setUnknown(code);
  };
  useWedgeScanner((code) => void onCode(code), !unknown);

  return (
    <>
      <PageHeader title={t('items.title')} right={
        <>
          <Button variant="secondary" icon="truck" onClick={() => navigate('~/admin/stock')}>{t('stock.open')}</Button>
          <Button variant="secondary" icon="scan" onClick={() => setScanning((s) => !s)} aria-label={t('scan.open')} />
          <Button icon="plus" onClick={() => navigate('/new')}>{t('common.add')}</Button>
          <Button variant="ghost" icon="menu" aria-label={t('nav.more')} onClick={() => setMenu(true)} />
        </>
      } />
      {scanning && <Scanner onScan={(c) => void onCode(c)} onClose={() => setScanning(false)} />}
      <div className="sticky top-12 z-20 bg-surface px-3 py-2">
        <label className="flex h-14 items-center gap-2 rounded-xl border-2 border-gray-300 bg-white px-3 focus-within:border-brand">
          <Icon name="search" className="text-gray-500" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('items.searchHint')} type="search"
            className="h-full flex-1 bg-transparent text-lg outline-none" aria-label={t('common.search')} />
        </label>
        {products && <p className="mt-1 px-1 text-sm text-gray-600">{t('items.count', { n: products.length })}</p>}
      </div>
      <ul className="divide-y divide-gray-200 bg-white">
        {products?.map((p) => {
          const badge = stockBadge(p);
          const member = memberPriceOf(p, rules);
          return (
            <li key={p.id}>
              <Link href={`/${p.id}`} className="flex items-center gap-3 px-4 py-3 active:bg-gray-100">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-lg font-semibold">{displayName(p, lang)}</div>
                  <div className="truncate text-sm text-gray-600">{lang === 'hi' ? p.name_en : p.name_hi}</div>
                  {priceWarnings(p, rules).slice(0, 1).map((w) => <div key={w} className="text-sm font-semibold text-amber-800">{t(`items.warn.${w}`)}</div>)}
                </div>
                <div className="text-right">
                  <div className="tabular text-lg font-bold">{formatINR(p.selling_price, { hideZeroPaise: true })}<span className="text-sm font-normal text-gray-600">/{p.unit}</span></div>
                  {member < p.selling_price && <div className="tabular text-sm font-semibold text-brand">{t('items.memberShort', { amt: formatINR(member, { hideZeroPaise: true }) })}</div>}
                  <div className={`tabular text-sm ${badge === 'out' ? 'font-bold text-red-700' : badge === 'low' ? 'font-bold text-amber-700' : 'text-gray-600'}`}>
                    {badge === 'out' ? t('items.outOfStock') : `${t('items.stock')}: ${formatQty(p.stock_qty, p.unit)}`}
                  </div>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
      {products?.length === 0 && <p className="p-6 text-center text-gray-600">{t('items.none')}</p>}

      <QuickAddSheet barcode={unknown} onClose={() => setUnknown(null)} onSaved={(p) => { setUnknown(null); navigate(`/${p.id}`); }} />
      <Sheet open={menu} onClose={() => setMenu(false)} title={t('items.title')}>
        <div className="flex flex-col">
          <MenuLink href="/stocktake" icon="scan" label={t('items.stocktake')} />
          <MenuLink href="/import" icon="upload" label={t('items.import')} />
          <MenuLink href="/labels" icon="tag" label={t('items.labels')} />
        </div>
      </Sheet>
    </>
  );
}
