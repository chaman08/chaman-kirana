/** Take one month's membership fee: choose the plan, see which month it pays for, cash or UPI. */
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link } from 'wouter';
import type { MembershipPayment } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { formatDate, istDate } from '../../lib/dates';
import { feePeriod } from '../../lib/membership';
import { formatINR } from '../../lib/money';
import { getRules, listPlans, memberInfo, recordFee } from '../../services/membershipService';
import { Chips } from '../../ui/inputs';
import { Button } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import './strings';

/** `customerId` may be created at the last moment (a new customer from a join request), so it is a function. */
export function FeeForm({ customerId, getCustomerId, planId, onPaid }: {
  customerId: string | null; getCustomerId?: () => Promise<string>; planId?: string | null; onPaid: (p: MembershipPayment) => void | Promise<void>;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [chosen, setChosen] = useState<string | null>(planId ?? null);
  const [method, setMethod] = useState<'cash' | 'upi'>('cash');
  const [busy, setBusy] = useState(false);
  const data = useLiveQuery(async () => ({
    plans: (await listPlans()).filter((p) => p.active), m: customerId ? (await memberInfo(customerId)).membership : null, grace: (await getRules()).grace_days,
  }), [customerId]);
  if (!data) return null;
  if (!data.plans.length) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-lg">{t('fee.noPlans')}</p>
        <Link href="~/admin/more/pricing" className="flex min-h-14 items-center justify-center rounded-xl bg-brand text-lg font-bold text-white">{t('fee.goPlans')}</Link>
      </div>
    );
  }
  const plan = data.plans.find((p) => p.id === chosen) ?? data.plans.find((p) => p.id === data.m?.plan_id) ?? data.plans[0]!;
  const period = feePeriod(data.m, istDate(), data.grace);
  return (
    <div className="flex flex-col gap-4">
      <Chips label={t('fee.plan')} value={plan.id} onChange={setChosen}
        options={data.plans.map((p) => ({ value: p.id, label: `${p.name} · ${formatINR(p.monthly_fee, { hideZeroPaise: true })}` }))} />
      <div className="rounded-xl bg-brand-light p-3">
        <div className="text-sm text-gray-700">{t('fee.periodLabel')}</div>
        <div className="tabular text-lg font-bold" data-testid="fee-period">{t('fee.period', { from: formatDate(period.from), to: formatDate(period.to) })}</div>
      </div>
      <Chips value={method} onChange={setMethod} options={[{ value: 'cash', label: t('pay.cash') }, { value: 'upi', label: 'UPI' }]} />
      <p className="text-sm text-gray-600">{t('fee.noReturn')}</p>
      <Button big disabled={busy} onClick={async () => {
        setBusy(true);
        try {
          const id = customerId ?? await getCustomerId!();
          await onPaid(await recordFee({ customerId: id, planId: plan.id, method }));
        } catch (e) { toast((e as Error).message, 'error'); } finally { setBusy(false); }
      }}>{t('fee.save', { amt: formatINR(plan.monthly_fee, { hideZeroPaise: true }) })}</Button>
    </div>
  );
}
