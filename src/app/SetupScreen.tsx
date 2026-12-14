import { useState } from 'react';
import { useI18n } from '../i18n/i18n';
import { setDemo } from '../services/device';
import { createShop } from '../services/shopService';
import { cloudConfigured } from '../sync/cloudCheck';
import { Button, Card, Field } from '../ui/kit';
import { PinSetup } from './PinSetup';
import { LanguageSwitch } from './LanguageSwitch';

/** First run: try the demo, or enter shop details and choose a PIN. */
export function SetupScreen({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const [step, setStep] = useState<'welcome' | 'shop' | 'pin'>('welcome');
  const [name, setName] = useState('Chaman Kirana Stores');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [upi, setUpi] = useState('');
  const [busy, setBusy] = useState(false);
  const phoneOk = /^[6-9]\d{9}$/.test(phone.replace(/\D/g, '').slice(-10));
  const upiOk = !upi || /^[\w.-]{2,}@[a-zA-Z]{2,}$/.test(upi.trim());

  const saveShop = async () => {
    setBusy(true);
    await createShop({ name, phone: phone.replace(/\D/g, '').slice(-10), address, upi_id: upi });
    setBusy(false);
    setStep('pin');
  };

  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col gap-5 p-5">
      <div className="flex justify-end"><LanguageSwitch /></div>
      {step === 'welcome' && (
        <>
          <div className="mt-6">
            <h1 className="text-3xl font-bold">{t('setup.welcome')}</h1>
            <p className="mt-2 text-lg text-gray-700">{t('setup.intro')}</p>
          </div>
          <Button big onClick={() => setStep('shop')}>{t('setup.start')}</Button>
          <Card>
            <Button big variant="accent" className="w-full" onClick={() => { setDemo(true); window.location.reload(); }}>
              {t('setup.tryDemo')}
            </Button>
            <p className="mt-2 text-center text-gray-700">{t('setup.tryDemoHint')}</p>
          </Card>
        </>
      )}
      {step === 'shop' && (
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (name.trim() && phoneOk && upiOk) void saveShop(); }}>
          <h1 className="text-2xl font-bold">{t('more.shop')}</h1>
          <Field label={t('setup.shopName')} value={name} onChange={(e) => setName(e.target.value)} required />
          <Field label={t('setup.phone')} value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel"
            placeholder="98765 43210" error={phone && !phoneOk ? '10-digit mobile number' : null} required />
          <Field label={`${t('setup.address')} (${t('common.optional')})`} value={address} onChange={(e) => setAddress(e.target.value)} />
          <Field label={`${t('setup.upi')} (${t('common.optional')})`} value={upi} onChange={(e) => setUpi(e.target.value.trim())}
            inputMode="email" autoCapitalize="none" hint={t('setup.upiHint')} error={!upiOk ? 'name@bank' : null} />
          <Button big type="submit" disabled={busy || !name.trim() || !phoneOk || !upiOk}>{t('setup.next')}</Button>
        </form>
      )}
      {/* With the cloud on, a PIN is required: the owner app must not open for whoever picks up the phone. */}
      {step === 'pin' && <PinSetup onDone={onDone} onSkip={cloudConfigured() ? undefined : onDone} />}
    </main>
  );
}
