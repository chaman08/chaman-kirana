/** Membership on the customer's page: status, take the fee, receipts, savings, connected app, cancel (no refund). */
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import type { Customer, MembershipPayment } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { addDays, formatDate, istDate } from '../../lib/dates';
import { formatINR } from '../../lib/money';
import { cloudSyncOn, isDemo } from '../../services/device';
import { cancelMembership, feeHistory, getRules, memberInfo, memberSavings, setMemberUntil, voidFee } from '../../services/membershipService';
import { Button, Card, Field, Sheet } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { FeeForm } from '../members/FeeForm';
import { FeeReceipt } from '../members/FeeReceipt';
import '../members/strings';
import { MemberBadge } from './CustomerPicker';

interface AppLink { id: string; name: string; phone: string; linked_at: string }

/** App accounts that get this customer's member prices. Needs internet; hidden when there are none. */
function ConnectedApps({ customerId }: { customerId: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [links, setLinks] = useState<AppLink[]>([]);
  const on = cloudSyncOn() && !isDemo();
  useEffect(() => {
    if (!on) return;
    let live = true;
    void import('../../sync/supabaseCloud').then((m) => m.supabaseCloud.rpc<AppLink[]>('owner_member_links', { p_customer: customerId }))
      .then((l) => { if (live) setLinks(l); }).catch(() => undefined);
    return () => { live = false; };
  }, [customerId, on]);
  if (!links.length) return null;
  const drop = async (l: AppLink) => {
    if (!confirm(t('mem.disconnectConfirm', { name: l.name }))) return;
    const { supabaseCloud, friendlyError } = await import('../../sync/supabaseCloud');
    try {
      await supabaseCloud.rpc('owner_unlink_account', { p_account: l.id });
      setLinks((ls) => ls.filter((x) => x.id !== l.id));
    } catch (e) { toast(friendlyError(e), 'error'); }
  };
  return (
    <div className="border-t border-gray-200 pt-2">
      <p className="font-semibold">{t('mem.phones')}</p>
      <p className="text-sm text-gray-600">{t('mem.phonesHint')}</p>
      {links.map((l) => (
        <div key={l.id} className="flex items-center justify-between gap-2">
          <span>{l.name} · <span className="tabular">{l.phone}</span></span>
          <Button variant="ghost" className="text-red-700" onClick={() => void drop(l)}>{t('mem.disconnect')}</Button>
        </div>
      ))}
    </div>
  );
}

export function MemberCard({ customer }: { customer: Customer }) {
  const customerId = customer.id;
  const { t } = useI18n();
  const toast = useToast();
  const data = useLiveQuery(async () => {
    const today = istDate();
    return {
      info: await memberInfo(customerId, today), fees: await feeHistory(customerId), grace: (await getRules()).grace_days,
      month: (await memberSavings(`${today.slice(0, 7)}-01`, customerId)).get(customerId) ?? 0,
      total: (await memberSavings('2000-01-01', customerId)).get(customerId) ?? 0,
    };
  }, [customerId]);
  const [sheet, setSheet] = useState<'fee' | 'date' | null>(() => (new URLSearchParams(location.search).get('fee') === '1' ? 'fee' : null));
  const [receipt, setReceipt] = useState<MembershipPayment | null>(null);
  const [until, setUntil] = useState('');
  if (!data) return null;
  const { info, fees } = data;
  const m = info.membership;
  const date = m ? formatDate(m.paid_until) : '';
  const isMember = info.status === 'active' || info.status === 'grace';
  const canCancel = !!m && !m.cancelled_at && isMember;

  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2" data-testid="member-status">
        <span className="text-lg font-semibold">{t('mem.title')}</span>
        {info.status === 'none' ? <span className="text-gray-600">{t('member.none')}</span> : <MemberBadge status={info.status} />}
      </div>
      {m && (
        <p className="text-gray-700">
          {info.status === 'expired' ? t('mem.ended', { date }) : m.cancelled_at ? t('mem.cancelled', { date })
            : info.status === 'grace' ? t('mem.graceUntil', { date, last: formatDate(addDays(m.paid_until, data.grace)) }) : t('mem.paidUntil', { date })}
        </p>
      )}
      {m && (
        <div className="grid grid-cols-2 gap-2 text-center">
          <div><div className="text-sm text-gray-600">{t('mem.savedMonth')}</div><div className="tabular text-lg font-bold text-green-800">{formatINR(data.month)}</div></div>
          <div><div className="text-sm text-gray-600">{t('mem.savedTotal')}</div><div className="tabular text-lg font-bold text-green-800">{formatINR(data.total)}</div></div>
        </div>
      )}
      <Button big onClick={() => setSheet('fee')}>{m ? t('mem.takeFee') : t('mem.make')}</Button>
      {m && (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" className="flex-1" onClick={() => { setUntil(m.paid_until); setSheet('date'); }}>{t('mem.change')}</Button>
          {canCancel && (
            <Button variant="ghost" className="text-red-700" onClick={() => {
              if (confirm(t('mem.cancelConfirm', { date }))) void cancelMembership(customerId);
            }}>{t('mem.cancel')}</Button>
          )}
        </div>
      )}
      {fees.length > 0 && (
        <div className="border-t border-gray-200 pt-2">
          <p className="font-semibold">{t('mem.history')}</p>
          <ul className="divide-y divide-gray-100">
            {fees.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2 py-1">
                <span className={p.voided ? 'text-gray-500 line-through' : ''}>
                  <span className="tabular font-semibold">{formatINR(p.amount)}</span> · {p.method.toUpperCase()} · {formatDate(p.paid_on)}
                  <span className="block text-sm text-gray-600">{p.receipt_no}</span>
                </span>
                {p.voided ? <span className="text-sm text-gray-600">{t('mem.undone')}</span> : (
                  <span className="flex">
                    <Button variant="ghost" onClick={() => setReceipt(p)}>{t('mem.receipt')}</Button>
                    {p.canVoid && <Button variant="ghost" className="text-red-700" onClick={async () => {
                      if (!confirm(t('mem.undoConfirm', { no: p.receipt_no }))) return;
                      try { await voidFee(p.id); } catch (e) { toast((e as Error).message, 'error'); }
                    }}>{t('mem.undo')}</Button>}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <ConnectedApps customerId={customerId} />

      <Sheet open={sheet === 'fee'} onClose={() => setSheet(null)} title={t('fee.title')}>
        <p className="mb-3 text-lg font-semibold">{t('fee.for', { name: customer.name })}</p>
        <FeeForm customerId={customerId} onPaid={(p) => { setSheet(null); setReceipt(p); toast(t('fee.done')); }} />
      </Sheet>
      <Sheet open={!!receipt} onClose={() => setReceipt(null)} title={t('mem.receipt')}>
        {receipt && <FeeReceipt payment={receipt} name={customer.name} phone={customer.phone} />}
      </Sheet>
      <Sheet open={sheet === 'date'} onClose={() => setSheet(null)} title={t('mem.change')}>
        <form className="flex flex-col gap-3" onSubmit={async (e) => {
          e.preventDefault();
          try { await setMemberUntil(customerId, until); toast(t('common.saved')); setSheet(null); } catch (err) { toast((err as Error).message, 'error'); }
        }}>
          <Field type="date" label={t('mem.until')} hint={t('mem.hint')} value={until} onChange={(e) => setUntil(e.target.value)} />
          <Button big type="submit" disabled={!until}>{t('common.save')}</Button>
        </form>
      </Sheet>
    </Card>
  );
}
