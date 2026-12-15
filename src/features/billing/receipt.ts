import type { Lang, Shop } from '../../db/types';
import { translate } from '../../i18n/i18n';
import { formatDateTime } from '../../lib/dates';
import { formatINR, type Paise } from '../../lib/money';
import { qtyToInput } from '../../lib/qty';
import { jpegToPdf } from '../../lib/pdf';
import { savingsOf, type BillFull } from '../../services/billService';

const METHOD_LABEL = { cash: 'Cash', upi: 'UPI', khata: 'Khata' } as const;

/** The savings lines at the foot of a bill, in the app's language. */
export function savingsLines(b: BillFull, lang: Lang): string[] {
  const s = savingsOf(b);
  if (b.bill.status === 'cancelled') return [];
  if (s.saved) return [translate(lang, 'bill.regularTotal', { amt: formatINR(s.regularTotal) }), translate(lang, 'bill.youSaved', { amt: formatINR(s.saved) })];
  return s.memberWouldSave ? [translate(lang, 'bill.memberWouldSave', { amt: formatINR(s.memberWouldSave) })] : [];
}

/** " (Regular ₹10)" after a line a member got cheaper. */
export function regularNote(b: BillFull, it: BillFull['items'][number], lang: Lang): string {
  return b.bill.price_tier === 'member' && it.regular_price != null && it.regular_price > it.unit_price
    ? ` (${translate(lang, 'bill.regularWas', { amt: formatINR(it.regular_price, { hideZeroPaise: true }) })})` : '';
}

/** Plain text bill for WhatsApp (*bold* is WhatsApp formatting). */
export function receiptText(shop: Shop, b: BillFull, khataBalance?: Paise | null, lang: Lang = 'en'): string {
  const L: string[] = [];
  L.push(`*${shop.name}*`);
  if (shop.phone) L.push(`Ph: ${shop.phone}`);
  L.push(`Bill ${b.bill.bill_no} · ${formatDateTime(b.bill.created_at)}`);
  if (b.bill.status === 'cancelled') L.push(`*CANCELLED* (${b.bill.cancel_reason ?? ''})`);
  L.push('------------------------');
  for (const it of b.items) {
    L.push(`${it.name_snapshot}`);
    L.push(`  ${qtyToInput(it.qty)} ${it.unit} × ${formatINR(it.unit_price, { hideZeroPaise: true })} = ${formatINR(it.line_total)}${it.discount ? ` (−${formatINR(it.discount)})` : ''}${regularNote(b, it, lang)}`);
  }
  L.push('------------------------');
  if (b.bill.discount_total) L.push(`Discount: −${formatINR(b.bill.discount_total)}`);
  if (b.bill.round_off) L.push(`Round off: ${b.bill.round_off > 0 ? '+' : '−'}${formatINR(Math.abs(b.bill.round_off))}`);
  L.push(`*Total: ${formatINR(b.bill.grand_total)}*`);
  for (const s of savingsLines(b, lang)) L.push(s);
  if (shop.gst_enabled && b.bill.tax_total) L.push(`(incl. GST ${formatINR(b.bill.tax_total)})`);
  if (b.payments.length) L.push(`Paid: ${b.payments.map((p) => `${METHOD_LABEL[p.method]} ${formatINR(p.amount, { hideZeroPaise: true })}`).join(', ')}`);
  if (khataBalance !== undefined && khataBalance !== null && b.customer) L.push(`Khata balance: ${formatINR(khataBalance)}`);
  if (shop.bill_footer) L.push('', shop.bill_footer);
  return L.join('\n');
}

/** wa.me link. With a phone number it opens that chat, otherwise WhatsApp asks whom to send to. */
export function whatsappLink(text: string, phone?: string | null): string {
  const digits = (phone ?? '').replace(/\D/g, '').slice(-10);
  const to = digits.length === 10 ? `91${digits}` : '';
  return `https://wa.me/${to}?text=${encodeURIComponent(text)}`;
}

/** One line of a receipt: text left and right, centred, or a dashed rule. */
export type ReceiptRow = { left?: string; right?: string; center?: string; size: number; bold?: boolean; rule?: boolean };

/** The same lines as WhatsApp text. */
export function rowsToText(rows: readonly ReceiptRow[]): string {
  return rows.map((r) => {
    if (r.rule) return '------------------------';
    const s = r.center ?? (r.right ? `${r.left}: ${r.right}` : r.left ?? '');
    return r.bold ? `*${s}*` : s;
  }).join('\n');
}

/** Draw the receipt on a canvas (80 mm wide at ~200 dpi). */
export function drawReceipt(shop: Shop, b: BillFull, lang: Lang = 'en'): HTMLCanvasElement {
  const rows: ReceiptRow[] = [];
  rows.push({ center: shop.name, size: 34, bold: true });
  if (shop.address) rows.push({ center: shop.address, size: 22 });
  if (shop.phone) rows.push({ center: `Ph: ${shop.phone}`, size: 22 });
  if (shop.gst_enabled && shop.gstin) rows.push({ center: `GSTIN: ${shop.gstin}`, size: 22 });
  rows.push({ rule: true, size: 10 });
  rows.push({ left: `Bill ${b.bill.bill_no}`, right: formatDateTime(b.bill.created_at), size: 22 });
  if (b.customer) rows.push({ left: `Customer: ${b.customer.name}`, size: 22 });
  if (b.bill.status === 'cancelled') rows.push({ center: `CANCELLED: ${b.bill.cancel_reason ?? ''}`, size: 26, bold: true });
  rows.push({ rule: true, size: 10 });
  for (const it of b.items) {
    rows.push({ left: it.name_snapshot, size: 26, bold: true });
    rows.push({ left: `  ${qtyToInput(it.qty)} ${it.unit} × ${formatINR(it.unit_price, { hideZeroPaise: true })}${it.discount ? `  −${formatINR(it.discount)}` : ''}${regularNote(b, it, lang)}`, right: formatINR(it.line_total), size: 24 });
  }
  rows.push({ rule: true, size: 10 });
  if (b.bill.discount_total) rows.push({ left: 'Discount', right: `−${formatINR(b.bill.discount_total)}`, size: 24 });
  if (b.bill.round_off) rows.push({ left: 'Round off', right: `${b.bill.round_off > 0 ? '+' : '−'}${formatINR(Math.abs(b.bill.round_off))}`, size: 24 });
  rows.push({ left: 'TOTAL', right: formatINR(b.bill.grand_total), size: 36, bold: true });
  for (const s of savingsLines(b, lang)) rows.push({ center: s, size: 24, bold: true });
  if (shop.gst_enabled && b.bill.tax_total) rows.push({ left: 'Incl. GST', right: formatINR(b.bill.tax_total), size: 22 });
  for (const p of b.payments) rows.push({ left: METHOD_LABEL[p.method], right: formatINR(p.amount), size: 24 });
  if (shop.bill_footer) { rows.push({ rule: true, size: 10 }); rows.push({ center: shop.bill_footer, size: 24 }); }

  return drawRows(rows);
}

export function drawRows(rows: readonly ReceiptRow[]): HTMLCanvasElement {
  const W = 640;
  const pad = 24;
  const font = (size: number, bold = false) => `${bold ? '700 ' : ''}${size}px system-ui, "Noto Sans", "Noto Sans Devanagari", sans-serif`;
  const lineH = (r: ReceiptRow) => (r.rule ? 18 : Math.round(r.size * 1.45));
  const H = rows.reduce((s, r) => s + lineH(r), pad * 2);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#fff';
  c.fillRect(0, 0, W, H);
  c.fillStyle = '#000';
  c.textBaseline = 'middle';
  let y = pad;
  for (const r of rows) {
    const h = lineH(r);
    const mid = y + h / 2;
    if (r.rule) {
      c.setLineDash([6, 6]);
      c.beginPath(); c.moveTo(pad, mid); c.lineTo(W - pad, mid); c.stroke();
      c.setLineDash([]);
    } else {
      c.font = font(r.size, r.bold);
      if (r.center) { c.textAlign = 'center'; c.fillText(r.center, W / 2, mid, W - pad * 2); }
      if (r.right) { c.textAlign = 'right'; c.fillText(r.right, W - pad, mid); }
      if (r.left) {
        c.textAlign = 'left';
        const maxW = W - pad * 2 - (r.right ? c.measureText(r.right).width + 16 : 0);
        c.fillText(r.left, pad, mid, maxW);
      }
    }
    y += h;
  }
  return canvas;
}

export function receiptPdf(shop: Shop, b: BillFull, lang: Lang = 'en'): Promise<Blob> {
  return canvasPdf(drawReceipt(shop, b, lang));
}

async function canvasPdf(canvas: HTMLCanvasElement): Promise<Blob> {
  const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((x) => (x ? res(x) : rej(new Error('Could not draw bill'))), 'image/jpeg', 0.9));
  const pdf = jpegToPdf(new Uint8Array(await blob.arrayBuffer()), canvas.width, canvas.height, 80);
  return new Blob([pdf as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
}

/** Share the PDF through the phone's share sheet (WhatsApp etc.). Falls back to download. */
export async function sharePdf(shop: Shop, b: BillFull, lang: Lang = 'en'): Promise<'shared' | 'downloaded'> {
  return shareCanvasPdf(drawReceipt(shop, b, lang), b.bill.bill_no, `Bill ${b.bill.bill_no}`);
}

export async function shareCanvasPdf(canvas: HTMLCanvasElement, name: string, title = name): Promise<'shared' | 'downloaded'> {
  const blob = await canvasPdf(canvas);
  const file = new File([blob], `${name}.pdf`, { type: 'application/pdf' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return 'shared';
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return 'shared';
    }
  }
  const { downloadBlob } = await import('../../lib/csv');
  downloadBlob(file.name, blob);
  return 'downloaded';
}
