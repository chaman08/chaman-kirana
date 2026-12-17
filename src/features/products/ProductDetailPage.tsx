import { useLiveQuery } from 'dexie-react-hooks';
import { lazy, Suspense, useState } from 'react';
import { useLocation, useParams } from 'wouter';
import { db } from '../../db/db';
import { useI18n } from '../../i18n/i18n';
import { formatDate, formatDateTime } from '../../lib/dates';
import { formatINR } from '../../lib/money';
import { memberPriceOf, priceWarnings } from '../../lib/pricing';
import { formatQty, parseQty, qtyToInput } from '../../lib/qty';
import { addBarcode, barcodesOf, deleteProduct, displayName, giveInternalCode, removeBarcode } from '../../services/productService';
import { useRules } from '../../services/membershipService';
import { breakPack, movementsFor } from '../../services/stockService';
import { costHistory } from '../../services/purchaseService';
import { Scanner } from '../../scanner/Scanner';
import { Button, Card, IconButton, PageHeader, SectionTitle, Sheet } from '../../ui/kit';
import { QtyInput } from '../../ui/inputs';
import { useToast } from '../../ui/toast';
import { AdjustStockSheet } from './AdjustStockSheet';
import { stockBadge } from './ItemsListPage';
import { cloudSyncOn, isDemo } from '../../services/device';
import './setupStrings';

// Needs the cloud library: loaded only for shops with cloud backup on.
const ProductPhoto = lazy(() => import('./ProductPhoto'));

export function ProductDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { t, lang } = useI18n();
  const [, navigate] = useLocation();
  const toast = useToast();
  const product = useLiveQuery(() => db().products.get(id), [id]);
  const rules = useRules();
  const parent = useLiveQuery(async () => (product?.parent_product_id ? db().products.get(product.parent_product_id) : undefined), [product?.parent_product_id]);
  const barcodes = useLiveQuery(() => barcodesOf(id), [id]);
  const moves = useLiveQuery(() => movementsFor(id), [id]);
  const costs = useLiveQuery(() => costHistory(id), [id]);
  const [adjust, setAdjust] = useState(false);
  const [scan, setScan] = useState(false);
  const [typed, setTyped] = useState('');
  const [breakOpen, setBreakOpen] = useState(false);
  const [packs, setPacks] = useState('1');

  if (!product) return null;
  const badge = stockBadge(product);
  const packQty = parseQty(packs);

  const tryAdd = async (code: string) => {
    try { await addBarcode(product.id, code); setTyped(''); } catch (e) { toast((e as Error).message, 'error'); }
  };

  return (
    <div className="pb-6">
      <PageHeader title={displayName(product, lang)} onBack={() => navigate('/')}
        right={<Button variant="secondary" icon="tag" onClick={() => navigate(`/${product.id}/edit`)}>{t('common.edit')}</Button>} />
      <div className="flex flex-col gap-3 px-3">
        {product.needs_details && (
          <div className="flex items-center gap-3 rounded-2xl bg-amber-50 p-3 text-amber-950 ring-1 ring-amber-700/40">
            <p className="flex-1 font-semibold">{t('su.needsOne')}</p>
            <Button variant="secondary" onClick={() => navigate(`~/admin/stock/needs?item=${product.id}`)}>{t('su.finish')}</Button>
          </div>
        )}
        <Card>
          <p className="text-gray-600">{lang === 'hi' ? product.name_en : product.name_hi}</p>
          <div className="mt-2 grid grid-cols-2 gap-3 text-center">
            <div><div className="text-sm text-gray-600">{t('items.sellingPrice')}</div><div className="tabular text-xl font-bold">{formatINR(product.selling_price)}</div></div>
            <div data-testid="member-price">
              <div className="text-sm text-gray-600">{t('items.memberPrice')}</div>
              <div className="tabular text-xl font-bold text-brand">{formatINR(memberPriceOf(product, rules))}</div>
              <div className="text-xs text-gray-600">{product.member_price != null ? t('items.manualTag') : product.purchase_price > 0 ? t('items.autoTag') : ''}</div>
            </div>
            <div><div className="text-sm text-gray-600">{t('items.mrp')}</div><div className="tabular text-xl">{formatINR(product.mrp)}</div></div>
            <div><div className="text-sm text-gray-600">{t('items.purchasePrice')}</div><div className="tabular text-xl">{formatINR(product.purchase_price)}</div></div>
          </div>
          {product.purchase_price <= 0 && product.member_price == null && <p className="mt-2 font-semibold text-amber-800">{t('items.memberNoCost')}</p>}
          {priceWarnings(product, rules).map((w) => <p key={w} role="alert" className="mt-2 font-semibold text-amber-800">{t(`items.warn.${w}`)}</p>)}
        </Card>
        <Card className="flex items-center justify-between gap-3">
          <div>
            <div className="text-sm text-gray-600">{t('items.stock')}</div>
            <div className={`tabular text-3xl font-bold ${badge === 'out' ? 'text-red-700' : badge === 'low' ? 'text-amber-700' : ''}`}>
              {formatQty(product.stock_qty, product.unit)}
            </div>
            {product.expiry_date && <div className="text-sm text-gray-600">{t('items.expiry')}: {formatDate(product.expiry_date)}</div>}
          </div>
          <div className="flex flex-col gap-2">
            <Button variant="secondary" onClick={() => setAdjust(true)}>{t('items.adjust')}</Button>
            {parent && <Button variant="secondary" onClick={() => setBreakOpen(true)}>{t('items.breakPack')}</Button>}
          </div>
        </Card>

        {cloudSyncOn() && !isDemo() && product.is_public !== false && <Suspense fallback={null}><ProductPhoto product={product} /></Suspense>}
        <SectionTitle>{t('items.barcodes')}</SectionTitle>
        <Card className="flex flex-col gap-2">
          {barcodes?.map((b) => (
            <div key={b.id} className="flex items-center justify-between rounded-xl bg-gray-100 px-3 py-1">
              <span className="tabular text-lg">{b.barcode} <span className="text-sm text-gray-500">{b.format}</span></span>
              <IconButton icon="trash" label={t('common.delete')} onClick={() => void removeBarcode(b.id)} />
            </div>
          ))}
          <div className="flex gap-2">
            <input value={typed} onChange={(e) => setTyped(e.target.value.trim())} placeholder={t('scan.typeCode')} inputMode="numeric"
              className="h-12 min-w-0 flex-1 rounded-xl border-2 border-gray-300 px-3 text-lg" />
            <Button variant="secondary" icon="plus" disabled={!typed} onClick={() => void tryAdd(typed)} aria-label={t('items.addBarcode')} />
            <Button variant="secondary" icon="scan" onClick={() => setScan(true)} aria-label={t('items.scanBarcode')} />
          </div>
          {!product.internal_code && (
            <Button variant="ghost" onClick={() => void giveInternalCode(product.id)}>{t('items.noBarcode')}</Button>
          )}
        </Card>

        {!!costs?.length && (
          <>
            <SectionTitle>{t('purchase.costHistory')}</SectionTitle>
            <Card className="divide-y divide-gray-100 py-1">
              {costs.map((c, k) => (
                <div key={k} className="flex justify-between py-2">
                  <span>{formatDate(c.date)}{c.supplier ? ` · ${c.supplier}` : ''} · {qtyToInput(c.qty)} {product.unit}</span>
                  <span className="tabular font-bold">{formatINR(c.cost)}</span>
                </div>
              ))}
            </Card>
          </>
        )}
        <SectionTitle>{t('items.stockHistory')}</SectionTitle>
        <Card className="divide-y divide-gray-100 py-1">
          {moves?.map((m) => (
            <div key={m.id} className="flex items-center justify-between py-2">
              <div>
                <div className="font-semibold">{t(`items.reason.${m.reason}`)}</div>
                <div className="text-sm text-gray-600">{formatDateTime(m.created_at)}{m.note ? ` · ${m.note}` : ''}</div>
              </div>
              <div className={`tabular text-lg font-bold ${m.qty_change < 0 ? 'text-red-700' : 'text-green-800'}`}>
                {m.qty_change > 0 ? '+' : ''}{qtyToInput(m.qty_change)}
              </div>
            </div>
          ))}
        </Card>

        <Button variant="ghost" className="mt-4 text-red-700" icon="trash"
          onClick={async () => { if (confirm(t('items.deleteConfirm'))) { await deleteProduct(product.id); toast(t('items.deleted')); navigate('/'); } }}>
          {t('common.delete')}
        </Button>
      </div>

      <AdjustStockSheet product={product} open={adjust} onClose={() => setAdjust(false)} />
      <Sheet open={scan} onClose={() => setScan(false)} title={t('items.scanBarcode')}>
        <Scanner className="h-72 rounded-xl" onScan={(code) => { setScan(false); void tryAdd(code); }} />
      </Sheet>
      {parent && (
        <Sheet open={breakOpen} onClose={() => setBreakOpen(false)} title={t('items.breakPack')}>
          <div className="flex flex-col gap-4">
            <QtyInput label={t('items.packs')} value={packs} onChange={setPacks} decimals={false} unit={parent.unit} autoFocus />
            {packQty !== null && product.parent_conversion_qty && (
              <p className="text-lg">{t('items.breakPackHint', {
                n: qtyToInput(packQty), parent: displayName(parent, lang),
                qty: formatQty(Math.round((packQty * product.parent_conversion_qty) / 1000), product.unit),
              })}</p>
            )}
            <Button big disabled={!packQty} onClick={async () => {
              try { await breakPack(product.id, packQty!); setBreakOpen(false); toast(t('common.saved')); } catch (e) { toast((e as Error).message, 'error'); }
            }}>{t('items.breakPack')}</Button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
