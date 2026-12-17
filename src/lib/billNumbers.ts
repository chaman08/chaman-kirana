/** Numbers, dates, GST numbers and amounts in words, as a reader gets them from a printed bill: with mistakes. */

/** Letters the reader mixes up with digits. Only used inside something that is clearly a number. */
const AS_DIGIT: Record<string, string> = { O: '0', o: '0', D: '0', Q: '0', l: '1', I: '1', i: '1', '!': '1', S: '5', s: '5', B: '8', Z: '2', z: '2' };

export interface Num {
  /** In hundredths: rupees → paise, pieces → hundredths of a piece. */
  v: number;
  /** A decimal point was seen. */
  point: boolean;
  /** Digits as read. */
  digits: string;
  /** Letters had to be read as digits. */
  mended: boolean;
}

/** "1,143.00" → 114300, "195.43)" → 19543, "s.00—" → 500. Null when it is not a number. */
export function parseNum(text: string): Num | null {
  if (/\d\W*\/-|\d\/$/.test(text)) return null; // "10/-" is a price inside a name
  let s = text.normalize('NFKC').replace(/^[^\p{L}\p{N}.-]+|[^\p{L}\p{N}]+$/gu, '').replace(/^[-.]+(?=\d)/, '');
  if (!/\d/.test(s) || s.length > 14) return null;
  const before = s;
  s = s.replace(/[A-Za-z!]/g, (c) => AS_DIGIT[c] ?? c);
  if (!/^[\d.,:'’]+$/.test(s)) return null;
  const letters = before.replace(/[^A-Za-z!]/g, '').length;
  if (letters * 2 > before.replace(/[^A-Za-z!\d]/g, '').length) return null;
  // the last separator with exactly two digits after it is the decimal point; every other one is a thousands comma
  const m = /^(.*?)[.,:](\d{2})$/.exec(s) ?? /^(.*?)\.(\d)$/.exec(s);
  const whole = (m ? m[1]! : s).replace(/\D/g, '');
  const part = m ? m[2]!.padEnd(2, '0') : '00';
  if (!whole && !m) return null;
  const v = Number(whole || '0') * 100 + Number(part);
  return Number.isSafeInteger(v) ? { v, point: !!m, digits: whole + (m ? m[2]! : ''), mended: letters > 0 } : null;
}

const GST36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
/** The 15th character of a GST number is worked out from the other 14. */
export function gstinOk(g: string): boolean {
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(g)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = GST36.indexOf(g[i]!) * (i % 2 ? 2 : 1);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return GST36[(36 - (sum % 36)) % 36] === g[14];
}
const TO_LETTER: Record<string, string> = { '0': 'O', '1': 'I', '2': 'Z', '5': 'S', '8': 'B', '6': 'G', '4': 'A' };
const TO_DIGIT: Record<string, string> = { O: '0', Q: '0', D: '0', I: '1', L: '1', Z: '2', S: '5', B: '8', G: '6', A: '4', T: '7' };

/** GST numbers in a piece of text, with letters and digits put right where only one of them is possible. */
export function findGstins(text: string): { gstin: string; ok: boolean; at: number }[] {
  const out: { gstin: string; ok: boolean; at: number }[] = [];
  const s = text.toUpperCase();
  for (let i = 0; i + 15 <= s.length; i++) {
    if (/[0-9A-Z]/.test(s[i - 1] ?? '')) continue;
    const raw = s.slice(i, i + 15);
    if (!/^[0-9A-Z]{15}$/.test(raw) || /[0-9A-Z]/.test(s[i + 15] ?? '')) continue;
    const g = [...raw].map((c, k) => {
      if (k < 2 || (k >= 7 && k < 11)) return TO_DIGIT[c] ?? c;
      if ((k >= 2 && k < 7) || k === 11) return TO_LETTER[c] ?? c;
      return k === 13 ? (c === '2' || c === '7' ? 'Z' : c) : c;
    }).join('');
    if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]{3}$/.test(g)) continue;
    // the two free places: try the look-alikes until the check digit fits
    const alt = (c: string) => [c, TO_DIGIT[c], TO_LETTER[c]].filter((x): x is string => !!x);
    const fit = gstinOk(g) ? g : gstinOk(g.replace(/^(\d\d[A-Z]*)I/, '$1J')) ? g.replace(/^(\d\d[A-Z]*)I/, '$1J') : alt(g[12]!).flatMap((a) => alt(g[14]!).map((b) => g.slice(0, 12) + a + g[13] + b)).find(gstinOk);
    out.push({ gstin: fit ?? g, ok: !!fit, at: i });
    i += 14;
  }
  return out;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** The first date in the text, as YYYY-MM-DD. Day comes first, as printed in India. */
export function findDate(text: string): string | null {
  const iso = /\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/.exec(text);
  const num = /(?<!\d)(\d{1,2})\s?[-/.]\s?(\d{1,2})\s?[-/.]\s?(20\d{2}|\d{2})(?!\d)/.exec(text);
  const word = /(?<!\d)(\d{1,2})\s?[-/. ]\s?([A-Za-z]{3,9})\s?[-/., ]\s?(20\d{2}|\d{2})(?!\d)/.exec(text);
  const run = /(?<!\d)(\d{2})(\d{2})(20\d{2})(?!\d)/.exec(text); // the slashes were lost
  const tries: [string, number, string][] = [];
  if (word) tries.push([word[1]!, MONTHS.indexOf(word[2]!.slice(0, 3).toLowerCase()) + 1, word[3]!]);
  if (iso) tries.push([iso[3]!, Number(iso[2]), iso[1]!]);
  if (num) tries.push([num[1]!, Number(num[2]), num[3]!]);
  if (run) tries.push([run[1]!, Number(run[2]), run[3]!]);
  for (const [d, m, y] of tries) {
    const day = Number(d), year = y.length === 2 ? 2000 + Number(y) : Number(y);
    if (m < 1 || m > 12 || day < 1 || year < 2015 || year > 2099) continue;
    if (day > new Date(Date.UTC(year, m, 0)).getUTCDate()) continue;
    return `${year}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  return null;
}

/** How many letters must change to turn one word into the other, but never more than `max` + 1. */
export function editDistance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return Math.min(row[b.length]!, max + 1);
}

const SMALL = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen',
  'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const WORDS = new Map<string, number>([...SMALL.map((w, i) => [w, i] as const), ...TENS.map((w, i) => [w, 20 + i * 10] as const),
  ['fourty', 40], ['hundred', 100], ['thousand', 1000], ['lakh', 100_000], ['lac', 100_000], ['lakhs', 100_000], ['crore', 10_000_000]]);

/** "INR Two Thousand One Hundred Only" → 210000 paise. Null if paise are mentioned or a word in between is no number. */
export function amountInWords(text: string): number | null {
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  let total = 0, part = 0, seen = 0;
  for (const w of words) {
    if (w === 'and' || w === 'rs' || w === 'inr' || w === 'rupees' || w === 'rupee') continue;
    if (w === 'only') break;
    if (w === 'paise' || w === 'paisa') return null;
    const hit = WORDS.get(w) ?? (w.length < 4 ? undefined : [...WORDS].find(([k]) => k.length > 3 && editDistance(w, k, 1) <= 1)?.[1]);
    if (hit === undefined) { if (seen) return null; continue; }
    if (hit >= 100 && !part && !(hit === 100 && total)) return null; // "… Thousand Six Hundred": the first word was not read
    seen++;
    if (hit === 100) part = (part || 1) * 100;
    else if (hit >= 1000) { total += (part || 1) * hit; part = 0; } else part += hit;
  }
  return seen ? (total + part) * 100 : null;
}
