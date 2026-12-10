import { useState } from 'react';
import { useI18n } from '../i18n/i18n';
import { hashPin } from '../lib/pin';
import { setPinRecord } from '../services/device';
import { PinPad } from '../ui/PinPad';
import { Button } from '../ui/kit';

/** Choose a PIN and type it twice. Saves only a salted hash. */
export function PinSetup({ onDone, onSkip }: { onDone: () => void; onSkip?: () => void }) {
  const { t } = useI18n();
  const [first, setFirst] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (v: string) => {
    if (first === null) { setFirst(v); setValue(''); setError(''); return; }
    if (v !== first) { setFirst(null); setValue(''); setError(t('pin.mismatch')); return; }
    setBusy(true);
    setPinRecord(await hashPin(v));
    setBusy(false);
    onDone();
  };

  return (
    <div className="flex flex-col items-center gap-4">
      <h2 className="text-2xl font-bold">{first === null ? t('pin.set') : t('pin.confirm')}</h2>
      <p className="text-center text-gray-700">{t('pin.setHint')}</p>
      {error && <p className="font-semibold text-red-700" role="alert">{error}</p>}
      <PinPad value={value} onChange={setValue} onSubmit={submit} disabled={busy} okLabel={t('pin.ok')} />
      {onSkip && <Button variant="ghost" onClick={onSkip}>{t('pin.skip')}</Button>}
    </div>
  );
}
