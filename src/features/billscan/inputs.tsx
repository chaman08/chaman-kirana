/** Boxes that save while you type. What is being typed stays as typed; everything else shows what is saved. */
import { useState } from 'react';
import { paiseToInput, parseRupees } from '../../lib/money';
import { parseQty, qtyToInput } from '../../lib/qty';
import { MoneyInput, QtyInput } from '../../ui/inputs';
import { Field } from '../../ui/kit';

interface Props<T> { label: string; value: T; onSave: (v: T) => void; error?: string | null; placeholder?: string }

function useTyping<T>(value: T, show: (v: T) => string, parse: (s: string) => T | undefined, onSave: (v: T) => void) {
  const [text, setText] = useState<string | null>(null);
  return {
    value: text ?? show(value),
    onChange: (s: string) => { setText(s); const v = parse(s); if (v !== undefined) onSave(v); },
    onBlur: () => setText(null),
  };
}

export function MoneyBox({ value, onSave, ...rest }: Props<number | null>) {
  const b = useTyping(value, (v) => (v === null ? '' : paiseToInput(v)), (s) => (s ? parseRupees(s) ?? undefined : null), onSave);
  return <MoneyInput {...rest} {...b} />;
}

export function QtyBox({ value, onSave, ...rest }: Props<number | null> & { unit?: string }) {
  const b = useTyping(value, (v) => (v === null ? '' : qtyToInput(v)), (s) => (s ? parseQty(s) ?? undefined : null), onSave);
  return <QtyInput {...rest} {...b} decimals />;
}

export function TextBox({ value, onSave, ...rest }: Props<string>) {
  const { onChange, ...b } = useTyping(value, (v) => v, (s) => s, onSave);
  return <Field {...rest} {...b} onChange={(e) => onChange(e.target.value)} />;
}

export function DateBox({ label, value, onSave, max }: { label: string; value: string | null; onSave: (v: string | null) => void; max?: string }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-semibold text-gray-700">{label}</span>
      <input type="date" value={value ?? ''} max={max} onChange={(e) => onSave(e.target.value || null)} className="h-14 w-full rounded-xl border-2 border-gray-300 bg-white px-3 text-lg" />
    </label>
  );
}
