import type { Paise } from './money';

/**
 * UPI deep link (NPCI "upi://pay"). Any UPI app (GPay, PhonePe, Paytm, BHIM) can read it as a QR.
 * We put the bill number in the note (tn). We do NOT use the merchant-only "tr" field,
 * because some apps refuse it for personal UPI IDs.
 */
export function upiLink(opts: { upiId: string; payeeName: string; amount: Paise; billNo: string }): string {
  const am = `${Math.floor(opts.amount / 100)}.${String(opts.amount % 100).padStart(2, '0')}`;
  const params = new URLSearchParams({
    pa: opts.upiId.trim(),
    pn: opts.payeeName.trim().slice(0, 50),
    am,
    cu: 'INR',
    tn: `Bill ${opts.billNo}`,
  });
  return `upi://pay?${params.toString().replace(/\+/g, '%20')}`;
}

export function isValidUpiId(id: string): boolean {
  return /^[\w.-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/.test(id.trim());
}
