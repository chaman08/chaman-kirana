import Dexie from 'dexie';
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link } from 'wouter';
import { useApp } from '../../app/AppContext';
import { LanguageSwitch } from '../../app/LanguageSwitch';
import { PinSetup } from '../../app/PinSetup';
import { DEMO_DB_NAME, db } from '../../db/db';
import { useI18n } from '../../i18n/i18n';
import {
  beepEnabled, cloudSyncOn, getLockAfterMinutes, isDemo, setBeepEnabled, setDemo, setLockAfterMinutes, setPinRecord,
} from '../../services/device';
import { listMembers } from '../../services/membershipService';
import { useOwnerOrders } from '../orders/orderStore';
import { Icon, type IconName } from '../../ui/Icon';
import { Button, Card, PageHeader, SectionTitle, Sheet, Toggle } from '../../ui/kit';

export function MenuLink({ href, icon, label, hint }: { href: string; icon: IconName; label: string; hint?: string }) {
  return (
    <Link href={href} className="flex min-h-14 items-center gap-3 px-1 py-2 active:bg-gray-100">
      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-light text-brand"><Icon name={icon} /></span>
      <span className="flex-1">
        <span className="block text-lg font-semibold">{label}</span>
        {hint && <span className="block text-sm text-gray-600">{hint}</span>}
      </span>
      <Icon name="chevron" className="text-gray-400" />
    </Link>
  );
}

const LOCK_CHOICES = [0, 1, 5, 15, 60, -1];

export function MorePage() {
  const { t } = useI18n();
  const { lock, hasPin, refreshPin } = useApp();
  const [pinOpen, setPinOpen] = useState(false);
  const [lockAfter, setLockAfter] = useState(getLockAfterMinutes());
  const [beep, setBeep] = useState(beepEnabled());
  const demo = isDemo();
  const joins = useOwnerOrders().joins?.length ?? 0;
  const members = useLiveQuery(listMembers.bind(null, undefined), []);
  const remind = members?.filter((m) => m.remind).length ?? 0;
  const memberHint = [joins && t('more.membersJoin', { n: joins }), remind && t('more.membersRemind', { n: remind })].filter(Boolean).join(' · ') || t('more.membersHint');

  const switchDemo = async (on: boolean) => {
    db().close();
    setDemo(on);
    window.location.assign('/admin/bill');
  };
  const resetDemo = async () => {
    db().close();
    await Dexie.delete(DEMO_DB_NAME);
    window.location.assign('/admin/bill');
  };

  return (
    <div className="px-3">
      <PageHeader title={t('more.title')} />

      <Card className="flex items-center justify-between">
        <span className="text-lg font-semibold">{t('more.language')}</span>
        <LanguageSwitch />
      </Card>

      <SectionTitle>{t('more.shop')}</SectionTitle>
      <Card className="py-1">
        <MenuLink href="~/admin/stock" icon="truck" label={t('stock.title')} />
        <MenuLink href="/reader" icon="scan" label={t('more.reader')} hint={t('more.readerHint')} />
        <MenuLink href="/shop" icon="bill" label={t('more.shop')} hint={`UPI, GST, ${t('more.billFooter').toLowerCase()}`} />
        <MenuLink href="/members" icon="user" label={t('more.members')} hint={memberHint} />
        <MenuLink href="/pricing" icon="tag" label={t('more.pricing')} hint={t('more.pricingHint')} />
        <MenuLink href="/online" icon="globe" label={t('more.online')} hint={t('more.onlineHint')} />
        <MenuLink href="/helpers" icon="truck" label={t('more.helpers')} hint={t('more.helpersHint')} />
        <MenuLink href="/cloud" icon="cloud" label={t('more.cloud')} hint={!demo && cloudSyncOn() ? t('more.cloudOn') : t('more.cloudOff')} />
      </Card>

      <SectionTitle>{t('more.security')}</SectionTitle>
      <Card className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" icon="lock" onClick={() => setPinOpen(true)}>{hasPin ? t('more.changePin') : t('more.setPin')}</Button>
          {hasPin && <Button variant="secondary" onClick={lock}>{t('more.lockNow')}</Button>}
          {hasPin && <Button variant="ghost" className="text-red-700" onClick={() => { setPinRecord(null); refreshPin(); }}>{t('more.removePin')}</Button>}
        </div>
        {hasPin && (
          <div>
            <p className="mb-2 text-sm font-semibold text-gray-700">{t('more.lockAfter')}</p>
            <div className="flex flex-wrap gap-2">
              {LOCK_CHOICES.map((m) => (
                <button key={m} type="button" aria-pressed={lockAfter === m}
                  onClick={() => { setLockAfter(m); setLockAfterMinutes(m); }}
                  className={`h-11 rounded-xl px-3 font-semibold ring-2 ${lockAfter === m ? 'bg-brand text-white ring-brand' : 'bg-white ring-gray-300'}`}>
                  {m === 0 ? t('more.always') : m === -1 ? t('more.never') : t('more.minutes', { n: m })}
                </button>
              ))}
            </div>
          </div>
        )}
        <Toggle label={t('more.beep')} checked={beep} onChange={(v) => { setBeep(v); setBeepEnabled(v); }} />
      </Card>

      <SectionTitle>{t('more.demo')}</SectionTitle>
      <Card className="flex flex-col gap-3">
        <p className="text-gray-700">{demo ? t('more.demoOn') : t('more.demoOff')}</p>
        {demo ? (
          <>
            <Button onClick={() => void switchDemo(false)}>{t('more.exitDemo')}</Button>
            <Button variant="secondary" onClick={() => void resetDemo()}>{t('more.resetDemo')}</Button>
          </>
        ) : (
          <Button variant="accent" onClick={() => void switchDemo(true)}>{t('more.enterDemo')}</Button>
        )}
      </Card>

      <p className="my-6 text-center text-sm text-gray-600">{t('more.version', { v: __APP_VERSION__ })}</p>

      <Sheet open={pinOpen} onClose={() => setPinOpen(false)} title={hasPin ? t('more.changePin') : t('more.setPin')}>
        <PinSetup onDone={() => { setPinOpen(false); refreshPin(); }} />
      </Sheet>
    </div>
  );
}
