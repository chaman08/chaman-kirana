import { useEffect, useState } from 'react';
import type { Product } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { parseRupees } from '../../lib/money';
import { lookupOpenFoodFacts, suggestionText } from '../../lib/openFoodFacts';
import { parseQty, type Unit } from '../../lib/qty';
import { createProduct } from '../../services/productService';
import { Button, Field, Sheet } from '../../ui/kit';
import { Chips, MoneyInput, QtyInput } from '../../ui/inputs';
import { useToast } from '../../ui/toast';

/** Unknown barcode → name, price, stock → saved in a few seconds. */
export function QuickAddSheet({ barcode, onClose, onSaved }: { barcode: string | null; onClose: () => void; onSaved: (p: Product) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [stock, setStock] = useState('');
  const [unit, setUnit] = useState<Unit>('pcs');
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setName(''); setPrice(''); setStock(''); setUnit('pcs'); setSuggestion(null);
    if (!barcode) return;
    let alive = true;
    setLooking(true);
    void lookupOpenFoodFacts(barcode).then((s) => {
      if (!alive) return;
      setLooking(false);
      if (s) setSuggestion(suggestionText(s));
    });
    return () => { alive = false; };
  }, [barcode]);

  const p = parseRupees(price);
  const q = stock ? parseQty(stock) : 0;
  const decimals = unit === 'kg' || unit === 'litre';
  const ok = !!name.trim() && p !== null && q !== null;

  const save = async () => {
    if (!ok || !barcode || p === null) return;
    setBusy(true);
    try {
      const prod = await createProduct({
        name_en: /[\u0900-\u097F]/.test(name) ? '' : name, name_hi: /[\u0900-\u097F]/.test(name) ? name : '',
        unit, is_loose: decimals, selling_price: p, mrp: p, opening_stock: q ?? 0, barcodes: [barcode],
      });
      onSaved(prod);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={!!barcode} onClose={onClose} title={t('items.quickAdd')}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <p className="text-gray-700">{t('scan.unknown', { code: barcode ?? '' })}. {t('items.quickAddHint')}</p>
        <Field label={t('items.nameEn')} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        {looking && <p className="text-sm text-gray-600">{t('items.lookingUp')}</p>}
        {suggestion && !name && (
          <button type="button" onClick={() => setName(suggestion)}
            className="rounded-xl bg-brand-light px-3 py-2 text-left font-semibold text-brand">
            {t('items.suggest')}: {suggestion}
          </button>
        )}
        <div className="grid grid-cols-2 gap-3">
          <MoneyInput label={t('items.sellingPrice')} value={price} onChange={setPrice} />
          <QtyInput label={t('items.openingStock')} value={stock} onChange={setStock} decimals={decimals} unit={unit} />
        </div>
        <Chips label={t('items.unit')} value={unit} onChange={setUnit}
          options={(['pcs', 'packet', 'kg', 'litre'] as Unit[]).map((u) => ({ value: u, label: u }))} />
        <Button big type="submit" disabled={!ok || busy}>{t('common.save')}</Button>
      </form>
    </Sheet>
  );
}
