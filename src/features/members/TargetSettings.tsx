/** Prices & fees → Target income: what the owner wants to earn from membership fees a month. */
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useI18n } from '../../i18n/i18n';
import { paiseToInput, parseRupees, type Paise } from '../../lib/money';
import { getTargetIncome, saveTargetIncome } from '../../services/memberReportService';
import { MoneyInput } from '../../ui/inputs';
import { Button, Card, SectionTitle } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import '../reports/memberStrings';

function Form({ target }: { target: Paise }) {
  const { t } = useI18n();
  const toast = useToast();
  const [text, setText] = useState(paiseToInput(target));
  const amount = parseRupees(text);
  const ok = amount !== null && amount >= 100 && amount <= 1_000_000_000;
  return (
    <Card className="flex flex-col gap-3">
      <MoneyInput label={t('tgt.label')} hint={t('tgt.hint')} value={text} onChange={setText} error={ok ? null : t('tgt.bad')} />
      <Button disabled={!ok} onClick={async () => {
        try { await saveTargetIncome(amount!); toast(t('common.saved')); } catch (e) { toast((e as Error).message, 'error'); }
      }}>{t('tgt.save')}</Button>
    </Card>
  );
}

export function TargetSettings() {
  const { t } = useI18n();
  const target = useLiveQuery(getTargetIncome, []);
  return (
    <>
      <SectionTitle>{t('tgt.title')}</SectionTitle>
      {target !== undefined && <Form key={target} target={target} />}
    </>
  );
}
