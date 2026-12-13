/**
 * Opening hours, stored like the cloud's shop_settings.opening_hours:
 *   { "0": [["08:00","13:00"],["16:00","21:00"]], "1": [...], ... }   "0" = Sunday … "6" = Saturday, India time.
 * A day with no intervals is closed. "24:00" means midnight at the end of the day.
 */
export type Interval = [string, string];
export type Hours = Record<string, Interval[]>;

export const DAYS = ['0', '1', '2', '3', '4', '5', '6'] as const;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const IST_OFFSET_MIN = 330;

export function toMinutes(t: string): number {
  if (t === '24:00') return 1440;
  const [h, m] = t.split(':').map(Number);
  return h! * 60 + m!;
}

export function fromMinutes(m: number): string {
  if (m >= 1440) return '24:00';
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Check hours before saving. Returns a problem in plain words, or null. */
export function validateHours(h: Hours): string | null {
  for (const d of DAYS) {
    const ivs = h[d] ?? [];
    if (ivs.length > 2) return 'At most two opening times per day';
    let lastEnd = -1;
    for (const [o, c] of ivs) {
      if (!TIME.test(o) || !(TIME.test(c) || c === '24:00')) return 'Times must look like 08:30';
      if (toMinutes(o) >= toMinutes(c)) return 'Closing time must be after opening time';
      if (toMinutes(o) < lastEnd) return 'Opening times on the same day overlap';
      lastEnd = toMinutes(c);
    }
  }
  return null;
}

export function defaultHours(open = '08:00', close = '21:00'): Hours {
  return Object.fromEntries(DAYS.map((d) => [d, [[open, close] as Interval]]));
}

/** India-time weekday ("0"–"6") and minutes since midnight for a moment. */
export function istClock(at: Date): { day: string; minutes: number } {
  const shifted = new Date(at.getTime() + IST_OFFSET_MIN * 60_000);
  return { day: String(shifted.getUTCDay()), minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes() };
}

export type OpenState =
  | { open: true; closesAt: string }
  | { open: false; opensAt: string; inDays: number } // inDays: 0 = later today, 1 = tomorrow, …
  | { open: false; opensAt: null; inDays: null };     // never open

export function openState(h: Hours, at: Date = new Date()): OpenState {
  const { day, minutes } = istClock(at);
  for (const [o, c] of h[day] ?? []) {
    if (minutes >= toMinutes(o) && minutes < toMinutes(c)) return { open: true, closesAt: c };
  }
  for (let i = 0; i < 8; i++) {
    const d = String((Number(day) + i) % 7);
    for (const [o] of h[d] ?? []) {
      if (i > 0 || toMinutes(o) > minutes) return { open: false, opensAt: o, inDays: i };
    }
  }
  return { open: false, opensAt: null, inDays: null };
}

/** "8:00 am" / "9:30 pm" */
export function formatTime(t: string): string {
  const m = toMinutes(t) % 1440;
  const h = Math.floor(m / 60);
  const mm = String(m % 60).padStart(2, '0');
  return `${h % 12 === 0 ? 12 : h % 12}:${mm} ${h < 12 ? 'am' : 'pm'}`;
}
