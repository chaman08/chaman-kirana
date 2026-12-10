import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';

/** Text box for rupees. Keeps what the person typed as text; convert with parseRupees() when saving. */
export function MoneyInput({ label, value, onChange, error, hint, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> & {
  label: string; value: string; onChange: (v: string) => void; error?: string | null; hint?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-semibold text-gray-700">{label}</span>
      <span className={`flex h-14 items-center rounded-xl border-2 bg-white px-3 focus-within:border-brand ${error ? 'border-red-600' : 'border-gray-300'}`}>
        <span className="mr-1 text-lg text-gray-500" aria-hidden="true">₹</span>
        <input {...rest} value={value} inputMode="decimal" autoComplete="off"
          onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ''))}
          className="tabular h-full w-full bg-transparent text-xl font-semibold outline-none" />
      </span>
      {error ? <span className="mt-1 block text-sm text-red-700">{error}</span> : hint ? <span className="mt-1 block text-sm text-gray-600">{hint}</span> : null}
    </label>
  );
}

/** Text box for quantity. `decimals` allows 0.250 style input. */
export function QtyInput({ label, value, onChange, unit, decimals, error, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> & {
  label: string; value: string; onChange: (v: string) => void; unit?: string; decimals: boolean; error?: string | null;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-semibold text-gray-700">{label}</span>
      <span className={`flex h-14 items-center rounded-xl border-2 bg-white px-3 focus-within:border-brand ${error ? 'border-red-600' : 'border-gray-300'}`}>
        <input {...rest} value={value} inputMode={decimals ? 'decimal' : 'numeric'} autoComplete="off"
          onChange={(e) => onChange(e.target.value.replace(decimals ? /[^\d.]/g : /\D/g, ''))}
          className="tabular h-full w-full bg-transparent text-xl font-semibold outline-none" />
        {unit && <span className="ml-1 text-lg text-gray-500" aria-hidden="true">{unit}</span>}
      </span>
      {error && <span className="mt-1 block text-sm text-red-700">{error}</span>}
    </label>
  );
}

export function Chips<T extends string | number>({ options, value, onChange, label }: {
  options: { value: T; label: ReactNode }[]; value: T; onChange: (v: T) => void; label?: string;
}) {
  return (
    <div>
      {label && <span className="mb-1 block text-sm font-semibold text-gray-700">{label}</span>}
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button key={String(o.value)} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
            className={`h-11 min-w-12 rounded-xl px-3 text-base font-semibold ring-2 ${value === o.value ? 'bg-brand text-white ring-brand' : 'bg-white text-ink ring-gray-300'}`}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Select({ label, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-semibold text-gray-700">{label}</span>
      <select {...rest} className="h-14 w-full rounded-xl border-2 border-gray-300 bg-white px-3 text-lg outline-none focus:border-brand">
        {children}
      </select>
    </label>
  );
}
