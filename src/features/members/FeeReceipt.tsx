/** The fee receipt: shown on screen, sent on WhatsApp, shared as PDF or printed. Same lines everywhere. */
import { createPortal } from 'react-dom';
import { useApp } from '../../app/AppContext';
import type { MembershipPayment, Shop } from '../../db/types';
import { useI18n, type TFn } from '../../i18n/i18n';
import { formatDate, formatDateTime } from '../../lib/dates';
import { formatINR, inclusiveTax, paiseToInput } from '../../lib/money';
import { getPaperWidth } from '../../services/device';
import { Button } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { printReceipt } from '../billing/PrintReceipt';
import { drawRows, rowsToText, shareCanvasPdf, whatsappLink, type ReceiptRow } from '../billing/receipt';
import './strings';

export function feeReceiptRows(t: TFn, shop: Shop, p: MembershipPayment, member: string): ReceiptRow[] {
  const gst = p.gst_bp ?? 0;
  const tax = gst > 0 ? inclusiveTax(p.amount, gst) : 0;
  const rows: ReceiptRow[] = [{ center: shop.name, size: 34, bold: true }];
  if (shop.address) rows.push({ center: shop.address, size: 22 });
  if (shop.phone) rows.push({ center: `Ph: ${shop.phone}`, size: 22 });
  if (gst > 0 && shop.gstin) rows.push({ center: `GSTIN: ${shop.gstin}`, size: 22 });
  rows.push({ rule: true, size: 10 }, { center: t('fee.r.title'), size: 28, bold: true });
  rows.push({ left: t('fee.r.no', { no: p.receipt_no }), size: 22 }, { left: formatDateTime(p.created_at), size: 22 });
  rows.push({ left: t('fee.r.member', { name: member }), size: 24, bold: true });
  if (p.note) rows.push({ left: t('fee.r.plan', { name: p.note }), size: 24 });
  rows.push({ left: t('fee.period', { from: formatDate(p.period_from), to: formatDate(p.period_to) }), size: 24 });
  rows.push({ rule: true, size: 10 });
  if (gst > 0) {
    rows.push({ left: t('fee.r.taxable'), right: formatINR(p.amount - tax), size: 24 });
    rows.push({ left: t('fee.r.gst', { pct: paiseToInput(gst) }), right: formatINR(tax), size: 24 });
  }
  rows.push({ left: t('fee.r.total'), right: formatINR(p.amount), size: 36, bold: true });
  rows.push({ left: t('fee.r.paid', { method: p.method === 'upi' ? 'UPI' : t('fee.r.cash') }), size: 24 });
  rows.push({ rule: true, size: 10 }, { center: t('fee.r.period', { date: formatDate(p.period_to) }), size: 26, bold: true }, { center: t('fee.r.note'), size: 20 });
  return rows;
}

export function FeeReceipt({ payment: p, name, phone }: { payment: MembershipPayment; name: string; phone: string }) {
  const { t } = useI18n();
  const { shop } = useApp();
  const toast = useToast();
  const rows = feeReceiptRows(t, shop, p, name);
  const w = getPaperWidth();
  const line = (r: ReceiptRow, i: number) => (r.rule
    ? <hr key={i} style={{ borderTop: '1px dashed #000', margin: '4px 0' }} />
    : (
      <div key={i} style={{ display: 'flex', justifyContent: r.center ? 'center' : 'space-between', gap: 8, fontWeight: r.bold ? 700 : 400, fontSize: r.size > 30 ? '1.35em' : '1em', textAlign: r.center ? 'center' : 'left' }}>
        {r.center ?? <><span>{r.left}</span><span>{r.right}</span></>}
      </div>
    ));
  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-xl bg-white p-4 ring-1 ring-gray-300" data-testid="fee-receipt">{rows.map(line)}</div>
      <div className="grid grid-cols-3 gap-2">
        <a href={whatsappLink(rowsToText(rows), phone)} target="_blank" rel="noreferrer"
          className="flex h-14 items-center justify-center rounded-xl bg-[#25D366] text-lg font-bold text-black">{t('done.whatsapp')}</a>
        <Button variant="secondary" className="h-14" icon="share"
          onClick={async () => { if ((await shareCanvasPdf(drawRows(rows), p.receipt_no)) === 'downloaded') toast(t('done.downloaded')); }}>{t('done.pdf')}</Button>
        <Button variant="secondary" className="h-14" icon="print" onClick={printReceipt}>{t('done.print')}</Button>
      </div>
      {createPortal(
        <div className="receipt-print" style={{ width: `${w - 6}mm`, fontSize: w === 58 ? 10 : 12, fontFamily: 'system-ui, sans-serif', color: '#000', lineHeight: 1.4 }}>
          <style>{`.receipt-print { display: none; }
            @media print { @page { size: ${w}mm 110mm; margin: 3mm; }
              body.print-receipt > #root { display: none !important; } body.print-receipt .receipt-print { display: block; } }`}</style>
          {rows.map(line)}
        </div>, document.body)}
    </div>
  );
}
