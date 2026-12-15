/**
 * A request from the customer app. The owner says who this is (the number was only typed), takes the fee if there is
 * no running membership, and the app account is connected. If connecting fails after the fee was saved, opening the
 * request again finds the membership and only connects: the fee is never taken twice.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import type { Customer } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { formatDate } from '../../lib/dates';
import { createCustomer, listCustomers } from '../../services/customerService';
import { memberInfo } from '../../services/membershipService';
import { Chips } from '../../ui/inputs';
import { Button, Field, Sheet } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { CustomerPicker } from '../khata/CustomerPicker';
import { setOwnerOrders, ownerOrdersState, type JoinRequest } from '../orders/orderStore';
import { FeeForm } from './FeeForm';
import './strings';

const NEW = 'new';
const cloud = () => import('../../sync/supabaseCloud');
const drop = (id: string) => setOwnerOrders({ joins: (ownerOrdersState().joins ?? []).filter((x) => x.id !== id) });

export function JoinSheet({ request, onClose }: { request: JoinRequest | null; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Sheet open={!!request} onClose={onClose} title={request?.name ?? ''}>
      {request && <Body key={request.id} j={request} title={t(request.kind === 'join' ? 'join.join' : 'join.link')} onClose={onClose} />}
    </Sheet>
  );
}

function Body({ j, title, onClose }: { j: JoinRequest; title: string; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [chosen, setChosen] = useState<string | null>(null);
  const [extra, setExtra] = useState<Customer | null>(null);
  const [picking, setPicking] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const same = useLiveQuery(async () => (await listCustomers()).filter((c) => c.phone === j.phone), [j.phone]);
  const list = [...(same ?? []), ...(extra && !same?.some((c) => c.id === extra.id) ? [extra] : [])];
  const who = chosen ?? list[0]?.id ?? NEW;
  const info = useLiveQuery(async () => (who === NEW ? null : memberInfo(who)), [who]);
  const customer = list.find((c) => c.id === who);
  const running = !!info && info.customerId === who && (info.status === 'active' || info.status === 'grace');
  if (!same) return null;

  const connect = async (customerId: string, feeSaved: boolean) => {
    const { supabaseCloud, friendlyError } = await cloud();
    setBusy(true);
    try {
      await supabaseCloud.rpc('owner_decide_join', { p_request: j.id, p_action: 'approve', p_customer: customerId });
      drop(j.id);
      toast(t('join.done', { name: j.name }));
      onClose();
      void import('../../sync/engine').then((m) => m.syncNow(supabaseCloud)).catch(() => undefined); // so the customer sees it soon
    } catch (e) {
      setChosen(customerId);
      toast(feeSaved ? t('join.linkFailed', { msg: friendlyError(e) }) : friendlyError(e), 'error');
    } finally { setBusy(false); }
  };
  const reject = async () => {
    const { supabaseCloud, friendlyError } = await cloud();
    setBusy(true);
    try {
      await supabaseCloud.rpc('owner_decide_join', { p_request: j.id, p_action: 'reject', p_reason: reason });
      drop(j.id);
      onClose();
    } catch (e) { toast(friendlyError(e), 'error'); } finally { setBusy(false); }
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="text-lg">{title} · <a href={`tel:${j.phone}`} className="tabular font-semibold text-brand underline">{j.phone}</a></p>
      <p className="rounded-xl bg-amber-50 p-3 text-amber-950">{t('join.check')}</p>
      {rejecting ? (
        <>
          <Field label={t('join.reason')} value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
          <Button big variant="danger" disabled={busy} onClick={() => void reject()}>{t('join.reject')}</Button>
        </>
      ) : (
        <>
          <div>
            <Chips label={t('join.who')} value={who} onChange={setChosen}
              options={[...list.map((c) => ({ value: c.id, label: c.name })), { value: NEW, label: t('join.new', { name: j.name }) }]} />
            <button type="button" onClick={() => setPicking(true)} className="mt-1 min-h-11 font-semibold text-brand underline">{t('join.other')}</button>
          </div>
          {running ? (
            <>
              <p className="text-lg">{t('join.already', { name: customer?.name ?? '', date: formatDate(info.membership!.paid_until) })}</p>
              <Button big disabled={busy} onClick={() => void connect(who, false)}>{t('join.connect')}</Button>
            </>
          ) : who === NEW || info ? (
            <FeeForm key={who} customerId={who === NEW ? null : who} planId={j.plan_id}
              getCustomerId={async () => { const c = await createCustomer({ name: j.name, phone: j.phone }); setExtra(c); setChosen(c.id); return c.id; }}
              onPaid={(p) => connect(p.customer_id, true)} />
          ) : null}
          <Button variant="ghost" className="text-red-700" onClick={() => setRejecting(true)}>{t('join.reject')}</Button>
        </>
      )}
      <CustomerPicker open={picking} onClose={() => setPicking(false)} onPick={(c) => { setExtra(c); setChosen(c.id); setPicking(false); }} />
    </div>
  );
}
