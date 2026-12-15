import { useEffect, useState } from 'react';
import type { CartLine } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { lineTotals, qtyForAmount } from '../../lib/billing';
import { formatINR, paiseToInput, parseRupees, percentOf } from '../../lib/money';
import { formatQty, parseQty, qtyToInput } from '../../lib/qty';
import { Button, Sheet } from '../../ui/kit';
import { MoneyInput, QtyInput } from '../../ui/inputs';

const QUICK_WEIGHTS: Record<string, number[]> = {
  kg: [100, 250, 500, 1000, 2000, 5000],
  litre: [250, 500, 1000, 2000, 5000],
  g: [50000, 100000, 250000, 500000],
  ml: [100000, 250000, 500000, 1000000],
};

/** Edit one bill line: quantity (+/− or weight), price, discount. */
export function CartLineSheet({ line, gst, onSave, onRemove, onClose }: {
  line: CartLine | null; gst: boolean; onSave: (l: CartLine) => void; onRemove: (key: string) => void; onClose: () => void;
}) {
  const { t } = useI18n();
  const [qty, setQty] = useState('');
  const [price, setPrice] = useState('');
  const [discount, setDiscount] = useState('');
  const [amount, setAmount] = useState('');

  useEffect(() => {
    if (!line) return;
    setQty(qtyToInput(line.qty));
    setPrice(paiseToInput(line.unit_price));
    setDiscount(line.discount ? paiseToInput(line.discount) : '');
    setAmount('');
  }, [line]);

  if (!line) return null;
  const decimals = line.is_loose;
  const q = parseQty(qty);
  const p = parseRupees(price);
  const d = discount ? parseRupees(discount) : 0;
  const valid = q !== null && q > 0 && p !== null && d !== null;
  const preview = valid ? lineTotals({ unit_price: p, qty: q, discount: d, gst_rate: line.gst_rate }, gst) : null;
  const step = 1000;

  const save = () => { if (valid) onSave({ ...line, qty: q, unit_price: p, discount: d, price_edited: p === line.unit_price ? line.price_edited : true }); };

  return (
    <Sheet open={!!line} onClose={onClose} title={line.name}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="flex items-end gap-2">
          {!decimals && (
            <Button variant="secondary" className="h-14 w-16 text-2xl" aria-label="−1"
              onClick={() => setQty(qtyToInput(Math.max(step, (q ?? step) - step)))}>−</Button>
          )}
          <div className="flex-1">
            <QtyInput label={t('bill.line.qty')} value={qty} onChange={(v) => { setQty(v); setAmount(''); }} unit={line.unit} decimals={decimals} autoFocus={decimals}
              onFocus={(e) => e.currentTarget.select()} />
          </div>
          {!decimals && (
            <Button variant="secondary" className="h-14 w-16 text-2xl" aria-label="+1" onClick={() => setQty(qtyToInput((q ?? 0) + step))}>+</Button>
          )}
        </div>
        {decimals && QUICK_WEIGHTS[line.unit] && (
          <div className="flex flex-wrap gap-2">
            {QUICK_WEIGHTS[line.unit]!.map((w) => (
              <button key={w} type="button" onClick={() => { setQty(qtyToInput(w)); setAmount(''); }}
                className="h-11 rounded-xl bg-white px-3 font-semibold ring-2 ring-gray-300 active:bg-gray-100">
                {formatQty(w, line.unit)}
              </button>
            ))}
          </div>
        )}
        {decimals && p !== null && p > 0 && (
          <MoneyInput label={t('bill.line.amount')} hint={t('bill.line.amountHint')} value={amount}
            onChange={(v) => { setAmount(v); const a = parseRupees(v); if (a !== null && a > 0) setQty(qtyToInput(qtyForAmount(a, p))); }} />
        )}
        <div className="grid grid-cols-2 gap-3">
          <MoneyInput label={t('bill.line.price', { unit: line.unit })} value={price} onChange={setPrice} />
          <MoneyInput label={t('bill.line.discount')} value={discount} onChange={setDiscount} />
        </div>
        {p !== null && q !== null && (
          <div className="flex gap-2">
            {[5, 10].map((pct) => (
              <button key={pct} type="button" className="h-10 rounded-xl bg-white px-3 font-semibold ring-2 ring-gray-300"
                onClick={() => setDiscount(paiseToInput(percentOf(Math.round((p * q) / 1000), pct * 100)))}>−{pct}%</button>
            ))}
          </div>
        )}
        {preview && (
          <div className="flex items-center justify-between rounded-xl bg-brand-light px-4 py-3">
            <span className="text-lg">{t('bill.total')}</span>
            <span className="tabular text-2xl font-bold">{formatINR(preview.total)}</span>
          </div>
        )}
        <div className="flex gap-2">
          <Button variant="danger" className="flex-1" icon="trash" onClick={() => onRemove(line.key)}>{t('bill.line.remove')}</Button>
          <Button type="submit" className="flex-[2]" big disabled={!valid}>{t('common.done')}</Button>
        </div>
      </form>
    </Sheet>
  );
}
