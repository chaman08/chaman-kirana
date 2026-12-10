import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link, Route, Switch, useLocation } from 'wouter';
import { useI18n } from '../../i18n/i18n';
import { formatINR } from '../../lib/money';
import { allBalances, createCustomer, listCustomers, totalOutstanding } from '../../services/customerService';
import { Icon } from '../../ui/Icon';
import { Button, Card, Field, PageHeader, Sheet } from '../../ui/kit';
import { CustomerPage } from './CustomerPage';

function KhataList() {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const data = useLiveQuery(async () => ({ list: await listCustomers(), bal: await allBalances(), sum: await totalOutstanding() }), []);
  const ql = q.trim().toLowerCase();
  const list = (data?.list ?? [])
    .filter((c) => !ql || c.name.toLowerCase().includes(ql) || c.phone.includes(ql))
    .sort((a, b) => (data!.bal.get(b.id) ?? 0) - (data!.bal.get(a.id) ?? 0) || a.name.localeCompare(b.name));

  return (
    <>
      <PageHeader title={t('khata.title')} right={<Button icon="plus" onClick={() => setAdding(true)}>{t('common.add')}</Button>} />
      <div className="px-3">
        {data && (
          <Card className="mb-2 bg-red-50">
            <p className="text-lg font-bold text-red-800" data-testid="khata-outstanding">
              {t('khata.outstanding', { amt: formatINR(data.sum.total), n: data.sum.customers })}
            </p>
          </Card>
        )}
        <label className="mb-2 flex h-14 items-center gap-2 rounded-xl border-2 border-gray-300 bg-white px-3 focus-within:border-brand">
          <Icon name="search" className="text-gray-500" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('khata.searchHint')} type="search"
            aria-label={t('khata.searchHint')} className="h-full flex-1 bg-transparent text-lg outline-none" />
        </label>
      </div>
      <ul className="divide-y divide-gray-200 bg-white">
        {list.map((c) => {
          const bal = data!.bal.get(c.id) ?? 0;
          const over = c.credit_limit !== null && bal > c.credit_limit;
          return (
            <li key={c.id}>
              <Link href={`/${c.id}`} className="flex items-center justify-between px-4 py-3 active:bg-gray-100">
                <span>
                  <span className="block text-lg font-semibold">{c.name}</span>
                  <span className="block text-sm text-gray-600">{c.phone}{over ? ` · ${t('khata.overLimit')}` : ''}</span>
                </span>
                <span className={`tabular text-xl font-bold ${bal > 0 ? 'text-red-700' : bal < 0 ? 'text-green-800' : 'text-gray-400'}`}>
                  {bal === 0 ? t('khata.settled') : formatINR(Math.abs(bal))}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      {data?.list.length === 0 && <p className="p-6 text-center text-gray-600">{t('khata.none')}</p>}
      <Sheet open={adding} onClose={() => setAdding(false)} title={t('khata.add')}>
        <form className="flex flex-col gap-3" onSubmit={async (e) => {
          e.preventDefault();
          const c = await createCustomer({ name, phone });
          setName(''); setPhone(''); setAdding(false);
          navigate(`/${c.id}`);
        }}>
          <Field label={t('khata.name')} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          <Field label={t('khata.phone')} value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" />
          <Button big type="submit" disabled={!name.trim()}>{t('common.save')}</Button>
        </form>
      </Sheet>
    </>
  );
}

export default function KhataPage() {
  return (
    <Switch>
      <Route path="/" component={KhataList} />
      <Route path="/:id" component={CustomerPage} />
    </Switch>
  );
}
