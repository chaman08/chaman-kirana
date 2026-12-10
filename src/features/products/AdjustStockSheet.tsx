import { useState } from 'react';
import type { Product } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { parseQty, qtyToInput } from '../../lib/qty';
import { adjustStock, setCountedStock, type AdjustReason } from '../../services/stockService';
import { Button, Field, Sheet } from '../../ui/kit';
import { Chips, QtyInput } from '../../ui/inputs';
import { useToast } from '../../ui/toast';

const REASONS: AdjustReason[] = ['damage', 'expiry', 'theft', 'count_correction', 'return'];

/** Stock change with a reason. Every change is logged in stock history. */
export function AdjustStockSheet({ product, open, onClose }: { product: Product; open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [reason, setReason] = useState<AdjustReason>('damage');
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const decimals = product.is_loose;
  const q = parseQty(qty);

  const save = async () => {
    if (q === null) return;
    try {
      if (reason === 'count_correction') await setCountedStock(product.id, q, note);
      else await adjustStock(product.id, reason, reason === 'return' ? q : -q, note);
      toast(t('common.saved'));
      setQty(''); setNote('');
      onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title={t('items.adjust')}>
      <div className="flex flex-col gap-4">
        <Chips label={t('items.reason')} value={reason}
          onChange={(r) => { setReason(r); setQty(r === 'count_correction' ? qtyToInput(product.stock_qty) : ''); }}
          options={REASONS.map((r) => ({ value: r, label: t(`items.reason.${r}`) }))} />
        <QtyInput autoFocus decimals={decimals} unit={product.unit} value={qty} onChange={setQty}
          label={reason === 'count_correction' ? t('items.countedQty') : reason === 'return' ? t('items.qtyAdd') : t('items.qtyRemove')} />
        <Field label={`${t('items.note')} (${t('common.optional')})`} value={note} onChange={(e) => setNote(e.target.value)} />
        <Button big disabled={q === null || (q === 0 && reason !== 'count_correction')} onClick={() => void save()}>{t('common.save')}</Button>
      </div>
    </Sheet>
  );
}
