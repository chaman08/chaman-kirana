import type { BarcodeFormat } from '../db/types';

/** GS1 check digit for EAN-8 / EAN-13 / UPC-A (digits without the check digit). */
export function gs1CheckDigit(body: string): number {
  let sum = 0;
  const rev = body.split('').reverse();
  rev.forEach((ch, i) => { sum += Number(ch) * (i % 2 === 0 ? 3 : 1); });
  return (10 - (sum % 10)) % 10;
}

export function isValidGs1(code: string): boolean {
  if (!/^\d+$/.test(code) || ![8, 12, 13].includes(code.length)) return false;
  return gs1CheckDigit(code.slice(0, -1)) === Number(code[code.length - 1]);
}

export function detectFormat(code: string): BarcodeFormat {
  if (/^CK\d{5,}$/.test(code)) return 'internal';
  if (isValidGs1(code)) return code.length === 13 ? 'ean13' : code.length === 8 ? 'ean8' : 'upca';
  return 'code128';
}

/** All spellings of the same code (UPC-A 12 digits is EAN-13 with a leading zero). */
export function barcodeVariants(raw: string): string[] {
  const code = raw.trim();
  const out = new Set([code]);
  if (/^\d{12}$/.test(code)) out.add('0' + code);
  if (/^0\d{12}$/.test(code)) out.add(code.slice(1));
  return [...out];
}

/** Internal code shown on our own labels: CK00042 */
export function formatInternalCode(n: number): string {
  return 'CK' + String(n).padStart(5, '0');
}
