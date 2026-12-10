import { useState } from 'react';
import { useLocation } from 'wouter';
import type { Product } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { paiseToInput, parseRupees } from '../../lib/money';
import { formatQty, parseQty, qtyToInput } from '../../lib/qty';
import { Scanner } from '../../scanner/Scanner';
import { scanFeedback } from '../../scanner/feedback';
import { useWedgeScanner } from '../../scanner/useWedgeScanner';
import { displayName, findByBarcode, updateProduct } from '../../services/productService';
import { setCountedStock } from '../../services/stockService';
import { Button, Card, PageHeader } from '../../ui/kit';
import { MoneyInput, QtyInput } from '../../ui/inputs';
import { useToast } from '../../ui/toast';
import { QuickAddSheet } from './QuickAddSheet';

/** Scan → check price → type counted quantity → save → scan the next one. */
export function StocktakePage() {
  const { t, lang } = useI18n();
  const [, navigate] = useLocation();
  const toast = useToast();
  const [current, setCurrent] = useState<Product | null>(null);
  const [price, setPrice] = useState('');
  const [count, setCount] = useState('');
  const [unknown, setUnknown] = useState<string | null>(null);
  const [done, setDone] = useState(0);

  const onCode = async (code: string) => {
    if (current || unknown) return;
    const p = await findByBarcode(code);
    if (!p) { setUnknown(code); return; }
    setCurrent(p);
    setPrice(paiseToInput(p.selling_price));
    setCount(qtyToInput(p.stock_qty));
  };
  useWedgeScanner((c) => { scanFeedback(); void onCode(c); }, !current && !unknown);

  const save = async () => {
    if (!current) return;
    const p = parseRupees(price);
    const q = parseQty(count);
    if (p === null || q === null) return;
    try {
      if (p !== current.selling_price) await updateProduct(current.id, { selling_price: p });
      await setCountedStock(current.id, q, 'Stock taking');
      setDone((n) => n + 1);
      toast(`${displayName(current, lang)}: ${formatQty(q, current.unit)}`);
      setCurrent(null);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  return (
    <>
      <PageHeader title={t('items.stocktake')} onBack={() => navigate('/')}
        right={<span className="px-2 font-semibold text-brand">{t('items.counted', { n: done })}</span>} />
      <Scanner onScan={(c) => void onCode(c)} paused={!!current || !!unknown} />
      <div className="p-3">
        {!current && <p className="text-gray-700">{t('items.stocktakeHint')}</p>}
        {current && (
          <Card className="flex flex-col gap-3">
            <h2 className="text-xl font-bold">{displayName(current, lang)}</h2>
            <div className="grid grid-cols-2 gap-3">
              <MoneyInput label={t('items.sellingPrice')} value={price} onChange={setPrice} />
              <QtyInput label={t('items.countedQty')} value={count} onChange={setCount} unit={current.unit} decimals={current.is_loose} autoFocus
                onKeyDown={(e) => { if (e.key === 'Enter') void save(); }} />
            </div>
            <div className="flex gap-2">
              <Button variant="secondary" className="flex-1" onClick={() => setCurrent(null)}>{t('common.cancel')}</Button>
              <Button className="flex-[2]" onClick={() => void save()}>{t('items.saveAndNext')}</Button>
            </div>
          </Card>
        )}
      </div>
      <QuickAddSheet barcode={unknown} onClose={() => setUnknown(null)}
        onSaved={(p) => { setUnknown(null); setDone((n) => n + 1); toast(t('items.saved') + ': ' + displayName(p, lang)); }} />
    </>
  );
}
