/** Members: who asked to join in the app, fee reminders to send, and everyone with their status, savings and khata. */
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useApp } from '../../app/AppContext';
import { useI18n } from '../../i18n/i18n';
import { addDays, daysUntil, formatDate, istDate } from '../../lib/dates';
import type { MemberStatus } from '../../lib/membership';
import { formatINR } from '../../lib/money';
import { allBalances } from '../../services/customerService';
import { feeReminderText, getRules, listMembers, listPlans, markReminded, type MemberRow } from '../../services/membershipService';
import { Chips } from '../../ui/inputs';
import { Button, Card, PageHeader, SectionTitle } from '../../ui/kit';
import { whatsappLink } from '../billing/receipt';
import { CustomerPicker, MemberBadge } from '../khata/CustomerPicker';
import { useOwnerOrders, type JoinRequest } from '../orders/orderStore';
import { JoinSheet } from './JoinSheet';
import './strings';

type Filter = 'all' | Exclude<MemberStatus, 'none'>;

export default function MembersPage() {
  const { t, lang } = useI18n();
  const { shop } = useApp();
  const [, navigate] = useLocation();
  const { joins } = useOwnerOrders();
  const [filter, setFilter] = useState<Filter>('all');
  const [adding, setAdding] = useState(false);
  const [join, setJoin] = useState<JoinRequest | null>(null);
  const data = useLiveQuery(async () => ({
    rows: await listMembers(), bal: await allBalances(), grace: (await getRules()).grace_days, plans: new Map((await listPlans()).map((p) => [p.id, p])),
  }), []);
  const rows = data?.rows ?? [];
  const today = istDate();
  const count = (s: Filter) => (s === 'all' ? rows.length : rows.filter((r) => r.status === s).length);
  const shown = rows.filter((r) => filter === 'all' || r.status === filter);
  const remind = rows.filter((r) => r.remind).sort((a, b) => (a.membership.paid_until < b.membership.paid_until ? -1 : 1));

  const due = ({ membership: m }: MemberRow) => {
    const n = daysUntil(m.paid_until, today);
    return n > 0 ? t('mlist.dueIn', { n, date: formatDate(m.paid_until) }) : n === 0 ? t('mlist.dueToday') : t('mlist.late', { date: formatDate(m.paid_until) });
  };
  const message = ({ customer, membership: m }: MemberRow) => {
    const fee = data?.plans.get(m.plan_id ?? '')?.monthly_fee;
    return feeReminderText(lang, {
      shop: shop.name, name: customer.name, fee: fee ? formatINR(fee, { hideZeroPaise: true }) : '', date: formatDate(m.paid_until), late: m.paid_until < today,
      lastDay: formatDate(addDays(m.paid_until, data?.grace ?? 0)), upiId: shop.upi_id || undefined,
    });
  };

  return (
    <div className="px-3 pb-6">
      <PageHeader title={t('mem.members')} onBack={() => navigate('/')} right={<Button icon="plus" onClick={() => setAdding(true)}>{t('mem.add')}</Button>} />

      {!!joins?.length && (
        <>
          <SectionTitle>{t('join.title', { n: joins.length })}</SectionTitle>
          <Card className="divide-y divide-gray-100 py-1 ring-2 ring-brand">
            {joins.map((j) => (
              <div key={j.id} className="flex items-center justify-between gap-2 py-2">
                <span>
                  <span className="block text-lg font-semibold">{j.name}</span>
                  <span className="block text-sm text-gray-700">{t(j.kind === 'join' ? 'join.join' : 'join.link')} · <span className="tabular">{j.phone}</span></span>
                </span>
                <Button onClick={() => setJoin(j)}>{t('join.open')}</Button>
              </div>
            ))}
          </Card>
        </>
      )}

      {remind.length > 0 && (
        <>
          <SectionTitle>{t('mlist.remind', { n: remind.length })}</SectionTitle>
          <Card className="divide-y divide-gray-100 bg-amber-50 py-1" >
            {remind.map((r) => (
              <div key={r.customer.id} className="flex items-center justify-between gap-2 py-2" data-testid="fee-reminder">
                <span>
                  <span className="block text-lg font-semibold">{r.customer.name}</span>
                  <span className="block text-sm text-gray-800">{due(r)}</span>
                </span>
                {r.customer.phone ? (
                  <a href={whatsappLink(message(r), r.customer.phone)} target="_blank" rel="noreferrer" onClick={() => void markReminded(r.membership.id)}
                    aria-label={`${t('mlist.send')}: ${r.customer.name}`}
                    className="flex min-h-12 items-center rounded-xl bg-[#25D366] px-4 font-bold text-black">{t('mlist.send')}</a>
                ) : <span className="text-sm text-gray-700">{t('mlist.noPhone')}</span>}
              </div>
            ))}
          </Card>
        </>
      )}

      <div className="mt-4">
        <Chips value={filter} onChange={setFilter} options={(['all', 'active', 'grace', 'expired'] as const).map((f) => ({ value: f, label: `${t(`mlist.${f}`)} ${count(f)}` }))} />
      </div>
      {data && shown.length === 0 && <p className="p-6 text-center text-gray-600">{rows.length ? t('mlist.noneHere') : t('mlist.none')}</p>}
      <ul className="mt-3 divide-y divide-gray-200 rounded-2xl bg-white">
        {shown.map((r) => (
          <li key={r.customer.id}>
            <Link href={`~/admin/khata/${r.customer.id}`} className="block px-4 py-3 active:bg-gray-100">
              <span className="flex items-center justify-between gap-2">
                <span className="text-lg font-semibold">{r.customer.name}</span>
                <MemberBadge status={r.status} />
              </span>
              <span className="block text-sm text-gray-700">
                {r.status === 'expired' ? t('mem.ended', { date: formatDate(r.membership.paid_until) }) : t('mem.paidUntil', { date: formatDate(r.membership.paid_until) })}
                {r.membership.cancelled_at ? ` · ${t('mem.cancelledShort')}` : ''}
              </span>
              <span className="tabular block text-sm text-gray-700">
                {t('mlist.row', { saved: formatINR(r.savedMonth, { hideZeroPaise: true }), khata: formatINR(data!.bal.get(r.customer.id) ?? 0, { hideZeroPaise: true }) })}
              </span>
            </Link>
          </li>
        ))}
      </ul>

      <CustomerPicker open={adding} onClose={() => setAdding(false)} onPick={(c) => navigate(`~/admin/khata/${c.id}?fee=1`)} />
      <JoinSheet request={join} onClose={() => setJoin(null)} />
    </div>
  );
}
