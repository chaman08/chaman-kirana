/** Membership plans with their monthly fee, and GST on the fee (off unless the shop is registered). */
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useApp } from '../../app/AppContext';
import type { MembershipPlan } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { formatINR, paiseToInput, parseRupees } from '../../lib/money';
import { getFeeGst, listPlans, saveFeeGst, savePlan } from '../../services/membershipService';
import { MoneyInput } from '../../ui/inputs';
import { Button, Card, Field, SectionTitle, Sheet, Toggle } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import './strings';

function PlanForm({ plan, onDone }: { plan: MembershipPlan | null; onDone: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [name, setName] = useState(plan?.name ?? '');
  const [fee, setFee] = useState(plan ? paiseToInput(plan.monthly_fee) : '');
  const [active, setActive] = useState(plan?.active ?? true);
  const amount = parseRupees(fee);
  return (
    <form className="flex flex-col gap-3" onSubmit={async (e) => {
      e.preventDefault();
      if (!amount) return;
      try { await savePlan({ id: plan?.id, name, monthly_fee: amount, active }); toast(t('common.saved')); onDone(); } catch (err) { toast((err as Error).message, 'error'); }
    }}>
      <Field label={t('plan.name')} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
      <MoneyInput label={t('plan.fee')} value={fee} onChange={setFee} />
      <Toggle label={t('plan.active')} checked={active} onChange={setActive} />
      <Button big type="submit" disabled={!name.trim() || !amount}>{t('common.save')}</Button>
    </form>
  );
}

function GstForm({ bp }: { bp: number }) {
  const { t } = useI18n();
  const { shop, saveShop } = useGst();
  const toast = useToast();
  const [on, setOn] = useState(bp > 0);
  const [rate, setRate] = useState(bp > 0 ? paiseToInput(bp) : '18');
  const [gstin, setGstin] = useState(shop.gstin);
  const parsed = parseRupees(rate);
  const ok = !on || (parsed !== null && parsed > 0 && parsed <= 10000 && /^[0-9A-Z]{15}$/.test(gstin));
  const save = async (next: number) => {
    try { if (next > 0 && gstin !== shop.gstin) await saveShop(gstin); await saveFeeGst(next); toast(t('common.saved')); } catch (e) { toast((e as Error).message, 'error'); }
  };
  return (
    <Card>
      <Toggle label={t('gst.title')} hint={t('gst.hint')} checked={on} onChange={(v) => { setOn(v); if (!v && bp > 0) void save(0); }} />
      {on && (
        <div className="flex flex-col gap-3">
          <Field label={t('gst.number')} value={gstin} maxLength={15} autoCapitalize="characters" onChange={(e) => setGstin(e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, ''))} />
          <Field label={t('gst.rate')} value={rate} inputMode="decimal" onChange={(e) => setRate(e.target.value.replace(/[^\d.]/g, ''))} />
          <Button disabled={!ok} onClick={() => void save(parsed ?? 0)}>{t('common.save')}</Button>
        </div>
      )}
    </Card>
  );
}
function useGst() {
  const { shop, reloadShop } = useApp();
  return {
    shop,
    saveShop: async (gstin: string) => {
      const { updateShop } = await import('../../services/shopService');
      await updateShop({ gstin });
      await reloadShop();
    },
  };
}

export function PlanSettings() {
  const { t } = useI18n();
  const data = useLiveQuery(async () => ({ plans: await listPlans(), gst: await getFeeGst() }), []);
  const [edit, setEdit] = useState<MembershipPlan | 'new' | null>(null);
  if (!data) return null;
  return (
    <>
      <SectionTitle>{t('plan.title')}</SectionTitle>
      <Card className="flex flex-col gap-2">
        <p className="text-sm text-gray-600">{t('plan.hint')}</p>
        {data.plans.map((p) => (
          <button key={p.id} type="button" onClick={() => setEdit(p)} className="flex min-h-14 items-center justify-between rounded-xl px-3 text-left ring-2 ring-gray-300 active:bg-gray-100">
            <span className={`text-lg font-semibold ${p.active ? '' : 'text-gray-600'}`}>{p.name}{p.active ? '' : ` (${t('plan.off')})`}</span>
            <span className="tabular font-bold">{t('plan.perMonth', { amt: formatINR(p.monthly_fee, { hideZeroPaise: true }) })}</span>
          </button>
        ))}
        <Button variant="secondary" icon="plus" onClick={() => setEdit('new')}>{t('plan.add')}</Button>
      </Card>
      <div className="h-3" />
      <GstForm key={data.gst} bp={data.gst} />
      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit === 'new' ? t('plan.add') : t('plan.edit')}>
        {edit && <PlanForm plan={edit === 'new' ? null : edit} onDone={() => setEdit(null)} />}
      </Sheet>
    </>
  );
}
