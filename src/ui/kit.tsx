import { useEffect, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'accent';
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-brand text-white active:bg-brand-dark disabled:bg-gray-400',
  accent: 'bg-accent text-black active:brightness-90 disabled:bg-gray-300',
  secondary: 'bg-white text-ink border-2 border-gray-300 active:bg-gray-100 disabled:text-gray-400',
  danger: 'bg-red-700 text-white active:bg-red-800 disabled:bg-gray-400',
  ghost: 'bg-transparent text-ink active:bg-gray-200',
};

export function Button({
  variant = 'primary', icon, children, className = '', big = false, ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; icon?: IconName; big?: boolean }) {
  return (
    <button
      type="button"
      {...rest}
      className={`inline-flex items-center justify-center gap-2 rounded-xl font-semibold select-none
        ${big ? 'min-h-16 px-5 text-xl' : 'min-h-12 px-4 text-base'} ${VARIANTS[variant]} ${className}`}
    >
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

export function IconButton({ icon, label, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string }) {
  return (
    <button type="button" aria-label={label} title={label} {...rest}
      className={`inline-flex h-12 w-12 items-center justify-center rounded-xl active:bg-black/10 ${className}`}>
      <Icon name={icon} />
    </button>
  );
}

export function Field({ label, hint, error, className = '', ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string | null }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-sm font-semibold text-gray-700">{label}</span>
      <input
        {...rest}
        className={`h-14 w-full rounded-xl border-2 bg-white px-4 text-lg text-ink outline-none focus:border-brand
          ${error ? 'border-red-600' : 'border-gray-300'}`}
      />
      {error ? <span className="mt-1 block text-sm text-red-700">{error}</span>
        : hint ? <span className="mt-1 block text-sm text-gray-600">{hint}</span> : null}
    </label>
  );
}

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-4 py-3 text-left">
      <span>
        <span className="block text-base font-semibold">{label}</span>
        {hint && <span className="block text-sm text-gray-600">{hint}</span>}
      </span>
      <span className={`relative h-8 w-14 shrink-0 rounded-full transition-colors ${checked ? 'bg-brand' : 'bg-gray-300'}`}>
        <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${checked ? 'left-7' : 'left-1'}`} />
      </span>
    </button>
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl bg-white p-4 shadow-sm ring-1 ring-black/5 ${className}`}>{children}</div>;
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <h2 className="mb-2 mt-5 px-1 text-sm font-bold uppercase tracking-wide text-gray-600">{children}</h2>;
}

/** Bottom sheet / dialog. Closes on Back-button-like Escape and backdrop tap. */
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title}
        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-surface p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-xl font-bold">{title}</h2>
          <IconButton icon="x" label="Close" onClick={onClose} />
        </div>
        {children}
      </div>
    </div>
  );
}

export function PageHeader({ title, onBack, right }: { title: string; onBack?: () => void; right?: ReactNode }) {
  return (
    <div className="flex items-center gap-1 px-2 py-2">
      {onBack && <IconButton icon="back" label="Back" onClick={onBack} />}
      <h1 className="flex-1 truncate px-2 text-2xl font-bold">{title}</h1>
      {right}
    </div>
  );
}
