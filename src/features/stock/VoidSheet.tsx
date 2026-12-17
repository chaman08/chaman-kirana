/** "Cancel this purchase?": what will happen, what to know before, and why. */
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useI18n } from '../../i18n/i18n';
import { formatQty } from '../../lib/qty';
import { beforeVoid, VoidError, voidPurchase } from '../../services/purchaseService';
import { Chips } from '../../ui/inputs';
import { Button, Sheet } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import './purchaseStrings';

const REASONS = ['double', 'wrong', 'supplier', 'other'] as const;

export function VoidSheet({ purchaseId, onClose }: { purchaseId: string; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const known = useLiveQuery(() => beforeVoid(purchaseId), [purchaseId]);
  const [reason, setReason] = useState<(typeof REASONS)[number] | ''>('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      await voidPurchase(purchaseId, t(`pv.r.${reason}`));
      toast(t('pv.done'));
      onClose();
    } catch (e) {
      toast(e instanceof VoidError ? t(`pv.err.${e.code}`) : (e as Error).message, 'error');
      setBusy(false);
    }
  };
  if (!known) return null;
  return (
    <Sheet open onClose={onClose} title={t('pv.title')}>
      <div className="flex flex-col gap-3">
        <p>{t('pv.what')}</p>
        <p>{t('pv.return')}</p>
        {known.short.length > 0 && (
          <div className="rounded-xl bg-amber-50 p-3 text-amber-950 ring-1 ring-amber-700/40">
            <p className="font-semibold">{t('pv.short')}</p>
            <ul className="list-disc pl-5">{known.short.map((s) => <li key={s.name}>{s.name}: {formatQty(s.left, s.unit)}</li>)}</ul>
          </div>
        )}
        {known.dayClosed && <p className="rounded-xl bg-amber-50 p-3 text-amber-950 ring-1 ring-amber-700/40">{t('pv.closed')}</p>}
        <Chips label={t('pv.reason')} value={reason} onChange={setReason} options={REASONS.map((r) => ({ value: r, label: t(`pv.r.${r}`) }))} />
        <Button big variant="danger" disabled={!reason || busy} onClick={() => void go()}>{t('pv.yes')}</Button>
        <Button variant="secondary" onClick={onClose}>{t('pv.no')}</Button>
      </div>
    </Sheet>
  );
}
