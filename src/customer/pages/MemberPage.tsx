/** Membership: what it gives, asking to join (paid at the shop), and for members their card, savings and cancelling. */
import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { useOnline } from '../../app/useOnline';
import { qrSvg } from '../../lib/qr';
import { PageHeader, Sheet } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { hasSession, rpcAuth } from '../auth';
import { DetailsForm } from '../DetailsForm';
import { errorText } from '../errors';
import { useT } from '../i18n';
import { Benefits, dayText, ExampleLine, memberLine, Saved } from '../MemberParts';
import { isMember, type Membership } from '../membership';
import { cachedProfile, getProfile, NOTICE_VERSION, type Profile } from '../profile';
import { refreshMember, setMember, useShop } from '../store';
import { money } from '../ui';

export default function MemberPage() {
  const { t, lang } = useT();
  const toast = useToast();
  const online = useOnline();
  const { shopId, info, member: m } = useShop();
  const [profile, setProfile] = useState<Profile | null>(cachedProfile());
  const [planId, setPlanId] = useState<string | null>(null);
  const [asking, setAsking] = useState<'join' | 'link' | null>(null); // waiting for name and phone
  const [cancelling, setCancelling] = useState(false);
  const [busy, setBusy] = useState(false);
  const waiting = m?.request?.status === 'pending';

  useEffect(() => {
    if (!shopId || !online || !hasSession()) return;
    void getProfile(shopId).then(setProfile).catch(() => undefined);
    void refreshMember();
  }, [shopId, online]);
  // While a request is open, look every 20 seconds: the customer is often standing at the counter.
  useEffect(() => {
    if (!waiting || !online) return;
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void refreshMember(); }, 20_000);
    return () => clearInterval(timer);
  }, [waiting, online]);

  if (!shopId || !info) return null;
  const plans = info.plans ?? [];
  const plan = plans.find((p) => p.id === planId) ?? plans[0];
  const on = isMember(m);
  const known = !!m && m.status !== 'none';

  const call = async (fn: string, args: Record<string, unknown> = {}) => {
    setBusy(true);
    try { setMember(await rpcAuth<Membership | null>(fn, { p_shop: shopId, ...args })); return true; }
    catch (e) { toast(errorText(t, e), 'error'); return false; } finally { setBusy(false); }
  };
  const send = async (kind: 'join' | 'link') => {
    if (await call('request_membership', { p_kind: kind, p_plan: kind === 'join' ? plan?.id ?? null : null })) { setAsking(null); window.scrollTo(0, 0); }
  };
  const ask = (kind: 'join' | 'link') => { if (profile?.name && profile.consent?.version === NOTICE_VERSION) void send(kind); else setAsking(kind); };
  const second = 'min-h-12 w-full rounded-xl border-2 border-gray-300 bg-white px-4 font-semibold disabled:opacity-50';

  return (
    <div>
      <PageHeader title={t('mem.title')} onBack={() => history.back()} />
      <div className="space-y-3 px-3 pb-8">
        {!online && <p className="rounded-xl bg-gray-900 p-3 text-sm font-semibold text-white">{t('offline.banner')}</p>}

        {known && (
          <section className="space-y-3 rounded-2xl border-2 border-green-800 bg-white p-4" data-testid="member-status">
            <h2 className="text-xl font-bold text-green-900">{t(on ? 'mem.youAre' : 'mem.title')}</h2>
            <p className="text-lg">{memberLine(t, lang, m)}</p>
            <Saved m={m} />
            {on && m.member_code && (
              <div className="flex items-center gap-4">
                <div className="h-36 w-36 shrink-0" role="img" aria-label={t('mem.qrAlt')} dangerouslySetInnerHTML={{ __html: qrSvg(m.member_code) }} />
                <p>{t('mem.qr')}</p>
              </div>
            )}
            <p className="rounded-xl bg-surface p-3">{t(on ? 'mem.renew' : 'mem.again')}</p>
            {on && !m.cancelled && <button type="button" disabled={!online || busy} onClick={() => setCancelling(true)} className={`${second} text-red-800`}>{t('mem.cancel')}</button>}
          </section>
        )}

        {!known && waiting && (
          <section role="status" className="space-y-3 rounded-2xl border-2 border-green-800 bg-white p-4" data-testid="member-request">
            <h2 className="text-xl font-bold text-green-900">{t('mem.sentTitle')}</h2>
            <p className="text-lg">{t(m.request!.kind === 'join' ? 'mem.sentJoin' : 'mem.sentLink', { amount: money(m.request!.fee ?? 0) })}</p>
            <button type="button" disabled={!online || busy} onClick={() => void call('cancel_membership_request')} className={second}>{t('mem.takeBack')}</button>
          </section>
        )}

        {!known && !waiting && (
          <>
            {m?.request?.status === 'rejected' && (
              <p role="status" className="rounded-xl border-2 border-red-700 bg-red-50 p-3 font-semibold text-red-900">{t('mem.refused')} {m.request.reason}</p>
            )}
            <section className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-black/5">
              <h2 className="text-xl font-bold">{t('mem.become')}</h2>
              <Benefits />
              <ExampleLine />
              {plans.length > 1 ? (
                <div role="radiogroup" aria-label={t('mem.choose')} className="space-y-2">
                  {plans.map((p) => (
                    <button key={p.id} type="button" role="radio" aria-checked={p.id === plan?.id} onClick={() => setPlanId(p.id)}
                      className={`flex min-h-14 w-full items-center justify-between rounded-xl border-2 px-4 font-semibold ${p.id === plan?.id ? 'border-green-800 bg-green-50' : 'border-gray-300 bg-white'}`}>
                      <span>{p.name}</span><span className="tabular">{t('mem.fee', { amount: money(p.monthly_fee) })}</span>
                    </button>
                  ))}
                </div>
              ) : plan ? <p className="text-xl font-bold">{t('mem.fee', { amount: money(plan.monthly_fee) })}</p> : <p>{t('mem.noPlans')}</p>}
              <p className="text-sm text-gray-700">{t('mem.rules')} <Link href="/legal#terms" className="font-semibold text-brand-dark underline">{t('mem.rulesLink')}</Link></p>
            </section>
            {asking ? (
              <DetailsForm shopId={shopId} initial={profile} onSaved={(p) => { setProfile(p); void send(asking); }} />
            ) : (
              <>
                {plan && <button type="button" disabled={!online || busy} onClick={() => ask('join')} className="min-h-14 w-full rounded-xl bg-brand text-lg font-bold text-white disabled:bg-gray-400">{t('mem.ask')}</button>}
                <button type="button" disabled={!online || busy} onClick={() => ask('link')} className={second}>{t('mem.already')}</button>
              </>
            )}
          </>
        )}
      </div>

      <Sheet open={cancelling} onClose={() => setCancelling(false)} title={t('mem.cancel')}>
        <p className="mb-3 text-lg">{t('mem.cancelText', { date: dayText(lang, m?.paid_until ?? '') })}</p>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => setCancelling(false)} className="min-h-14 rounded-xl border-2 border-gray-300 bg-white font-semibold">{t('mem.keep')}</button>
          <button type="button" disabled={busy} onClick={async () => { if (await call('cancel_my_membership')) setCancelling(false); }}
            className="min-h-14 rounded-xl bg-red-700 font-semibold text-white">{t('mem.cancelYes')}</button>
        </div>
      </Sheet>
    </div>
  );
}
