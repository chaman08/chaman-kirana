import { useEffect } from 'react';
import { Icon } from './Icon';

/** Big phone-style number pad for PIN entry. Also works with a physical keyboard. */
export function PinPad({ value, onChange, onSubmit, maxLength = 6, minLength = 4, disabled = false, okLabel = 'OK' }: {
  value: string; onChange: (v: string) => void; onSubmit: (v: string) => void;
  maxLength?: number; minLength?: number; disabled?: boolean; okLabel?: string;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (disabled) return;
      if (/^\d$/.test(e.key) && value.length < maxLength) onChange(value + e.key);
      else if (e.key === 'Backspace') onChange(value.slice(0, -1));
      else if (e.key === 'Enter' && value.length >= minLength) onSubmit(value);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [value, onChange, onSubmit, maxLength, minLength, disabled]);

  const press = (d: string) => { if (!disabled && value.length < maxLength) onChange(value + d); };
  const key = 'h-16 rounded-2xl bg-white text-3xl font-bold shadow-sm ring-1 ring-black/10 active:bg-gray-200 disabled:opacity-40';
  return (
    <div className="mx-auto w-full max-w-xs">
      <div className="mb-6 flex justify-center gap-3" aria-label={`${value.length} digits entered`}>
        {Array.from({ length: Math.max(minLength, value.length) }, (_, i) => (
          <span key={i} className={`h-4 w-4 rounded-full ${i < value.length ? 'bg-brand' : 'border-2 border-gray-400'}`} />
        ))}
      </div>
      <div className="grid grid-cols-3 gap-3">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
          <button key={d} type="button" className={key} disabled={disabled} onClick={() => press(d)}>{d}</button>
        ))}
        <button type="button" className={key} disabled={disabled} aria-label="Delete" onClick={() => onChange(value.slice(0, -1))}>
          <Icon name="back" className="mx-auto" />
        </button>
        <button type="button" className={key} disabled={disabled} onClick={() => press('0')}>0</button>
        <button type="button" disabled={disabled || value.length < minLength} onClick={() => onSubmit(value)}
          className="h-16 rounded-2xl bg-brand text-xl font-bold text-white active:bg-brand-dark disabled:bg-gray-300">{okLabel}</button>
      </div>
    </div>
  );
}
