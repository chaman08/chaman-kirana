import { useEffect, useState } from 'react';
import { useI18n } from '../i18n/i18n';
import { verifyPin } from '../lib/pin';
import { getPinFails, getPinRecord, setPinFails } from '../services/device';
import { PinPad } from '../ui/PinPad';
import { Button, Sheet } from '../ui/kit';
import { Icon } from '../ui/Icon';

export function LockScreen({ shopName, onUnlock }: { shopName: string; onUnlock: () => void }) {
  const { t } = useI18n();
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [help, setHelp] = useState(false);
  const fails = getPinFails();
  const waitS = Math.max(0, Math.ceil((fails.until - now) / 1000));

  useEffect(() => {
    if (waitS <= 0) return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [waitS]);

  const submit = async (v: string) => {
    const rec = getPinRecord();
    if (!rec) { onUnlock(); return; }
    setBusy(true);
    const ok = await verifyPin(v, rec);
    setBusy(false);
    setValue('');
    if (ok) { setPinFails({ count: 0, until: 0 }); onUnlock(); return; }
    const count = fails.count + 1;
    // After 5 wrong tries: wait 30 s, then 60 s, 120 s ...
    const until = count >= 5 ? Date.now() + 30000 * 2 ** (count - 5) : 0;
    setPinFails({ count, until });
    setNow(Date.now());
    setError(t('pin.wrong'));
  };

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-surface p-6">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-brand text-white"><Icon name="lock" size={32} /></div>
      <h1 className="text-center text-2xl font-bold">{shopName}</h1>
      <p className="text-lg">{t('pin.enter')}</p>
      {waitS > 0 ? <p className="font-semibold text-red-700" role="alert">{t('pin.wait', { s: waitS })}</p>
        : error && <p className="font-semibold text-red-700" role="alert">{error}</p>}
      <PinPad value={value} onChange={(v) => { setValue(v); setError(''); }} onSubmit={submit} disabled={busy || waitS > 0} okLabel={t('pin.ok')} />
      <Button variant="ghost" onClick={() => setHelp(true)}>{t('pin.forgot')}</Button>
      <Sheet open={help} onClose={() => setHelp(false)} title={t('pin.forgot')}>
        <p className="text-base leading-relaxed">{t('pin.forgotHelp')}</p>
      </Sheet>
    </main>
  );
}
