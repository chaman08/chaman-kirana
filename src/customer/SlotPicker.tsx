/**
 * Pickup time: the earliest free time is already chosen and shown as one line.
 * "Change time" opens a tidy picker: day → part of the day → a few free times.
 * Full times are not shown at all, so there is never a wall of buttons.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { daysFromToday, groupSlots, istTime, type Slot } from '../lib/orders';
import type { CT } from './i18n';

export function dayLabel(t: CT, lang: string, dayKey: string): string {
  const n = daysFromToday(dayKey);
  if (n === 0) return t('co.today');
  if (n === 1) return t('co.tomorrow');
  return new Date(dayKey + 'T12:00:00+05:30').toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' });
}

type Part = 'morning' | 'afternoon' | 'evening';
const PARTS: Part[] = ['morning', 'afternoon', 'evening'];
const PART_KEY = { morning: 'co.morning', afternoon: 'co.afternoon', evening: 'co.evening' } as const;

const hourFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' });
function partOf(iso: string): Part {
  const h = Number(hourFmt.format(new Date(iso)));
  return h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening';
}

/** "5:30 – 6:00 pm" (am/pm written once when both ends share it). */
export function timeRange(s: Slot, locale = 'en-IN'): string {
  const a = istTime(s.start, locale);
  const b = istTime(s.end, locale);
  const suffix = /\s?(am|pm)$/i;
  const sa = a.match(suffix)?.[0];
  return sa && sa === b.match(suffix)?.[0] ? `${a.replace(suffix, '')} – ${b}` : `${a} – ${b}`;
}

function Chip({ on, onClick, children, label }: { on: boolean; onClick: () => void; children: ReactNode; label?: string }) {
  return (
    <button type="button" role="radio" aria-checked={on} aria-label={label} onClick={onClick}
      className={`min-h-12 shrink-0 rounded-full border-2 px-4 font-semibold
        ${on ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-gray-800 active:bg-gray-100'}`}>
      {children}
    </button>
  );
}

export function SlotPicker({ slots, value, onChange, t, lang }: {
  slots: Slot[]; value: string | null; onChange: (start: string) => void; t: CT; lang: string;
}) {
  const days = useMemo(() => groupSlots(slots.filter((s) => s.remaining > 0)), [slots]);
  const chosen = days.flatMap((d) => d.slots).find((s) => s.start === value) ?? null;
  const chosenDay = chosen ? days.find((d) => d.slots.includes(chosen))!.day : null;
  const earliest = days[0]?.slots[0] ?? null;
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState<string | null>(null);
  const [part, setPart] = useState<Part | null>(null);

  if (!days.length) return <p className="font-semibold text-red-800">{t('co.noSlots')}</p>;

  const locale = lang === 'hi' ? 'hi-IN' : 'en-IN';
  const dayNow = days.find((d) => d.day === day) ?? days.find((d) => d.day === chosenDay) ?? days[0]!;
  const parts = PARTS.filter((p) => dayNow.slots.some((s) => partOf(s.start) === p));
  const partNow = part && parts.includes(part) ? part
    : chosen && dayNow.slots.includes(chosen) ? partOf(chosen.start) : parts[0]!;
  const times = dayNow.slots.filter((s) => partOf(s.start) === partNow);

  return (
    <div className="space-y-4">
      {/* The choice, in one line */}
      <div className="rounded-xl bg-brand-light px-4 py-3" aria-live="polite">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-semibold text-gray-700">{t('co.pickupAt')}</p>
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
            className="-my-2 -mr-2 min-h-12 shrink-0 rounded-xl px-3 font-semibold text-brand-dark underline">
            {open ? t('co.closeTimes') : t('co.changeTime')}
          </button>
        </div>
        {chosen ? (
          <p className="text-xl font-bold" data-testid="chosen-slot">
            {dayLabel(t, lang, chosenDay!)} · <span className="whitespace-nowrap">{timeRange(chosen, locale)}</span>
          </p>
        ) : <p className="text-lg font-semibold text-red-800">{t('co.pickTime')}</p>}
        {chosen && chosen === earliest && <p className="text-sm text-gray-700">{t('co.earliest')}</p>}
      </div>

      {open && (
        <div className="space-y-4">
          <div role="radiogroup" aria-label={t('co.day')} className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
            {days.map((d) => (
              <Chip key={d.day} on={d.day === dayNow.day} onClick={() => { setDay(d.day); setPart(null); }}>
                {dayLabel(t, lang, d.day)}
              </Chip>
            ))}
          </div>

          {parts.length > 1 && (
            <div role="radiogroup" aria-label={t('co.partOfDay')} className="grid grid-cols-3 gap-1 rounded-xl bg-gray-100 p-1">
              {PARTS.map((p) => {
                const n = dayNow.slots.filter((s) => partOf(s.start) === p).length;
                return (
                  <button key={p} type="button" role="radio" aria-checked={p === partNow} disabled={!n} onClick={() => setPart(p)}
                    className={`min-h-12 rounded-lg px-1 text-sm font-semibold disabled:text-gray-400
                      ${p === partNow ? 'bg-white text-brand-dark shadow-sm' : 'text-gray-700'}`}>
                    {t(PART_KEY[p])}
                    <span className="block text-xs font-normal">{n ? t('co.nFree', { n }) : t('co.none')}</span>
                  </button>
                );
              })}
            </div>
          )}

          <div role="radiogroup" aria-label={t('co.time')} className="grid grid-cols-3 gap-2">
            {times.map((s) => (
              <button key={s.start} type="button" role="radio" aria-checked={value === s.start}
                onClick={() => { onChange(s.start); setOpen(false); }}
                className={`min-h-12 rounded-xl border-2 px-1 text-base font-semibold
                  ${value === s.start ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white active:bg-gray-100'}`}>
                {istTime(s.start, locale)}
                {s.remaining <= 2 && <span className={`block text-xs font-normal ${value === s.start ? 'text-white' : 'text-amber-800'}`}>{t('co.fewLeft')}</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
