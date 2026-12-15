/** My account: my details, notifications, Google, and my rights over my data (download, withdraw consent, delete). */
import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { useOnline } from '../../app/useOnline';
import { disablePush } from '../../lib/push';
import { Icon } from '../../ui/Icon';
import { PageHeader, Sheet } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { hasSession, rpcAuth } from '../auth';
import { AddressCard } from '../AddressCard';
import { DetailsForm } from '../DetailsForm';
import { errorText } from '../errors';
import { GoogleCard, NotifyCard } from '../extras';
import { useT } from '../i18n';
import { MemberAccountCard } from '../MemberParts';
import { cachedProfile, getProfile, type Profile } from '../profile';
import { useShop } from '../store';

/** Everything this app keeps on the phone except the shop's public catalogue and the language choice. */
export function forgetThisPhone() {
  try {
    const keep = new Set(['ckc.data.v1', 'ckc.shop', 'ckc.lang']);
    for (const k of Object.keys(localStorage)) if (k.startsWith('ckc.') && !keep.has(k)) localStorage.removeItem(k);
    for (const k of Object.keys(sessionStorage)) if (k.startsWith('ckc.')) sessionStorage.removeItem(k);
  } catch { /* private mode */ }
}

export default function AccountPage() {
  const { t, lang } = useT();
  const toast = useToast();
  const online = useOnline();
  const { shopId, info } = useShop();
  const [profile, setProfile] = useState<Profile | null>(cachedProfile());
  const [editing, setEditing] = useState(false);
  const [sheet, setSheet] = useState<'withdraw' | 'delete' | null>(null);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (shopId && online && hasSession()) void getProfile(shopId).then(setProfile).catch(() => undefined);
  }, [shopId, online]);
  if (!shopId) return null;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); } catch (e) { toast(errorText(t, e), 'error'); } finally { setBusy(false); }
  };

  const download = () => run(async () => {
    const data = await rpcAuth<unknown>('export_my_data', { p_shop: shopId });
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `my-data-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    toast(t('acct.downloaded'));
  });

  const withdraw = () => run(async () => {
    await rpcAuth('withdraw_consent', { p_shop: shopId });
    await disablePush(async () => undefined);
    setProfile(await getProfile(shopId));
    setSheet(null);
    toast(t('acct.withdrawn'));
  });

  const erase = () => run(async () => {
    await rpcAuth('delete_my_data', { p_shop: shopId });
    await disablePush(async () => undefined);
    forgetThisPhone();
    location.replace('/shop/?deleted=1'); // start again with a clean guest account
  });

  const when = profile?.consent?.accepted_at
    ? new Date(profile.consent.accepted_at).toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' })
    : '';
  const btn = 'flex min-h-12 w-full items-center gap-2 rounded-xl border-2 px-4 text-left font-semibold disabled:opacity-50';

  return (
    <div>
      <PageHeader title={t('acct.title')} onBack={() => history.back()} />
      <div className="space-y-3 px-3 pb-8">
        {!online && <p className="rounded-xl bg-gray-900 p-3 text-sm font-semibold text-white">{t('offline.banner')}</p>}

        {editing ? (
          <DetailsForm shopId={shopId} initial={profile} onSaved={(p) => { setProfile(p); setEditing(false); }} />
        ) : (
          <section className="rounded-2xl bg-white p-4 ring-1 ring-black/5">
            <h2 className="mb-1 text-lg font-bold">{t('acct.details')}</h2>
            {profile?.name ? (
              <>
                <p className="text-lg font-semibold">{profile.name}</p>
                <p className="tabular">+91 {profile.phone}</p>
                <p className="mt-1 text-sm text-gray-700">{when ? t('acct.consentOn', { when }) : t('acct.consentOff')}</p>
                <button type="button" disabled={!online} onClick={() => setEditing(true)}
                  className="mt-2 min-h-12 rounded-xl border-2 border-gray-300 bg-white px-4 font-semibold disabled:opacity-50">{t('acct.change')}</button>
              </>
            ) : <p className="text-gray-700">{t('acct.noDetails')}</p>}
          </section>
        )}

        {profile?.name && !editing && (info?.settings.delivery_enabled || profile.house) && <AddressCard shopId={shopId} profile={profile} onSaved={setProfile} />}
        <MemberAccountCard />
        {profile?.name && <NotifyCard shopId={shopId} />}
        <GoogleCard />

        {profile && (
          <section className="space-y-2 rounded-2xl bg-white p-4 ring-1 ring-black/5">
            <h2 className="text-lg font-bold">{t('acct.data')}</h2>
            <button type="button" disabled={busy || !online} onClick={() => void download()} className={`${btn} border-gray-300 bg-white`}>
              <Icon name="download" />{t('acct.download')}
            </button>
            {profile.consent && (
              <button type="button" disabled={busy || !online} onClick={() => setSheet('withdraw')} className={`${btn} border-gray-300 bg-white`}>
                <Icon name="pause" />{t('acct.withdraw')}
              </button>
            )}
            <button type="button" disabled={busy || !online} onClick={() => { setSure(false); setSheet('delete'); }} className={`${btn} border-red-700 bg-white text-red-800`}>
              <Icon name="trash" />{t('acct.delete')}
            </button>
          </section>
        )}

        <nav aria-label={t('acct.links')} className="flex flex-col">
          <Link href="/help" className="flex min-h-12 items-center gap-2 font-semibold text-brand-dark underline"><Icon name="phone" />{t('help.title')}</Link>
          <Link href="/legal" className="flex min-h-12 items-center gap-2 font-semibold text-brand-dark underline"><Icon name="book" />{t('legal.title')}</Link>
        </nav>
      </div>

      <Sheet open={sheet === 'withdraw'} onClose={() => setSheet(null)} title={t('acct.withdraw')}>
        <p className="mb-3">{t('acct.withdrawText')}</p>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => setSheet(null)} className="min-h-14 rounded-xl border-2 border-gray-300 bg-white font-semibold">{t('no')}</button>
          <button type="button" disabled={busy} onClick={() => void withdraw()} className="min-h-14 rounded-xl bg-brand font-semibold text-white">{t('yes')}</button>
        </div>
      </Sheet>
      <Sheet open={sheet === 'delete'} onClose={() => setSheet(null)} title={t('acct.delete')}>
        <p className="mb-3">{t('acct.deleteText')}</p>
        <label className="mb-3 flex min-h-12 items-center gap-3 font-semibold">
          <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} className="h-6 w-6 accent-[var(--color-brand)]" />
          {t('acct.deleteTick')}
        </label>
        <button type="button" disabled={!sure || busy} onClick={() => void erase()}
          className="min-h-14 w-full rounded-xl bg-red-700 text-lg font-bold text-white disabled:bg-gray-400">{t('acct.deleteBtn')}</button>
      </Sheet>
    </div>
  );
}
