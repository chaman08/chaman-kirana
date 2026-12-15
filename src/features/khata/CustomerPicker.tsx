import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import type { Customer } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { formatINR } from '../../lib/money';
import { allBalances, createCustomer, listCustomers } from '../../services/customerService';
import type { MemberStatus } from '../../lib/membership';
import { allMemberStatuses } from '../../services/membershipService';
import { Icon } from '../../ui/Icon';
import { Button, Field, Sheet } from '../../ui/kit';

const BADGE: Record<MemberStatus, string> = {
  none: '', active: 'bg-green-100 text-green-900', grace: 'bg-amber-100 text-amber-900', expired: 'bg-gray-200 text-gray-800',
};
export function MemberBadge({ status }: { status: MemberStatus | undefined }) {
  const { t } = useI18n();
  if (!status || status === 'none') return null;
  return <span className={`inline-block shrink-0 rounded-full px-2 py-0.5 text-sm font-bold ${BADGE[status]}`}>{t(`member.${status}`)}</span>;
}

/** Pick a khata customer, or add one with just a name and phone. */
export function CustomerPicker({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (c: Customer) => void }) {
  const { t } = useI18n();
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const data = useLiveQuery(async () => ({ list: await listCustomers(), bal: await allBalances(), member: await allMemberStatuses() }), [open]);
  const ql = q.trim().toLowerCase();
  const list = (data?.list ?? []).filter((c) => !ql || c.name.toLowerCase().includes(ql) || c.phone.includes(ql));

  return (
    <Sheet open={open} onClose={onClose} title={t('pay.chooseCustomer')}>
      {adding ? (
        <form className="flex flex-col gap-3" onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          const c = await createCustomer({ name, phone });
          setAdding(false); setName(''); setPhone('');
          onPick(c);
        }}>
          <Field label={t('khata.name')} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          <Field label={t('khata.phone')} value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" />
          <Button big type="submit" disabled={!name.trim()}>{t('common.save')}</Button>
        </form>
      ) : (
        <div className="flex flex-col gap-2">
          <label className="flex h-12 items-center gap-2 rounded-xl border-2 border-gray-300 bg-white px-3">
            <Icon name="search" className="text-gray-500" />
            <input value={q} onChange={(e) => setQ(e.target.value)} className="flex-1 bg-transparent text-lg outline-none" type="search"
              placeholder={t('khata.searchHint')} aria-label={t('common.search')} />
          </label>
          <Button variant="secondary" icon="plus" onClick={() => { setAdding(true); setName(q); }}>{t('pay.newCustomer')}</Button>
          <ul className="divide-y divide-gray-200">
            {list.map((c) => {
              const bal = data?.bal.get(c.id) ?? 0;
              return (
                <li key={c.id}>
                  <button type="button" className="flex w-full items-center justify-between py-3 text-left active:bg-gray-100" onClick={() => onPick(c)}>
                    <span>
                      <span className="block text-lg font-semibold">{c.name} <MemberBadge status={data?.member.get(c.id)?.status} /></span>
                      <span className="block text-sm text-gray-600">{c.phone}</span>
                    </span>
                    {bal !== 0 && <span className="tabular font-bold text-red-700">{formatINR(bal)}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Sheet>
  );
}
