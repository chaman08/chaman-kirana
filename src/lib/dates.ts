/** Dates: stored as UTC ISO strings, shown as DD/MM/YYYY in Asia/Kolkata (UTC+05:30, no daylight saving). */
const IST_OFFSET_MS = 330 * 60 * 1000;

export function nowIso(): string {
  return new Date().toISOString();
}

/** Business date in India, "YYYY-MM-DD". */
export function istDate(at: string | number | Date = new Date()): string {
  const ms = new Date(at).getTime();
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** "YYYY-MM-DD" → [startIso, endIso) in UTC covering that whole Indian day. */
export function istDayRange(day: string): [string, string] {
  const start = new Date(`${day}T00:00:00.000Z`).getTime() - IST_OFFSET_MS;
  return [new Date(start).toISOString(), new Date(start + 86400000).toISOString()];
}

/** Add days to "YYYY-MM-DD". */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** "YYYY-MM-DD" or ISO timestamp → "DD/MM/YYYY" (Indian date of that moment). */
export function formatDate(value: string): string {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : istDate(value);
  const [y, m, d] = day.split('-');
  return `${d}/${m}/${y}`;
}

/** "DD/MM/YYYY" → "YYYY-MM-DD", or null. Also accepts YYYY-MM-DD. */
export function parseDate(value: string): string | null {
  const v = value.trim();
  let iso: string;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    iso = v;
  } else {
    const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v);
    if (!m) return null;
    iso = `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  }
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? null : iso;
}

const timeFmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });

export function formatTime(iso: string): string {
  return timeFmt.format(new Date(iso));
}

export function formatDateTime(iso: string): string {
  return `${formatDate(iso)} ${formatTime(iso)}`;
}

/** Whole days from today (IST) until the given day. Negative = in the past. */
export function daysUntil(day: string, today = istDate()): number {
  return Math.round((new Date(`${day}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) / 86400000);
}
