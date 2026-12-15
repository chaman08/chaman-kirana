import { createPortal } from 'react-dom';
import type { Lang, Shop } from '../../db/types';
import { formatDateTime } from '../../lib/dates';
import { formatINR } from '../../lib/money';
import { qtyToInput } from '../../lib/qty';
import type { BillFull } from '../../services/billService';
import { getPaperWidth } from '../../services/device';
import { regularNote, savingsLines } from './receipt';

/**
 * Receipt laid out for a 58 mm or 80 mm thermal printer. Hidden on screen; printed with printReceipt().
 * Rendered outside the app root so the printout contains only the bill.
 */
export function PrintReceipt({ shop, full, lang }: { shop: Shop; full: BillFull; lang: Lang }) {
  const w = getPaperWidth();
  const fs = w === 58 ? 10 : 12;
  const est = 70 + full.items.length * 9 + full.payments.length * 5;
  const b = full.bill;
  const row = { display: 'flex', justifyContent: 'space-between', gap: '4px' } as const;
  return createPortal(
    <div className="receipt-print" style={{ width: `${w - 6}mm`, fontSize: `${fs}px`, fontFamily: 'system-ui, sans-serif', color: '#000', lineHeight: 1.3 }}>
      <style>{`
        .receipt-print { display: none; }
        @media print {
          @page { size: ${w}mm ${est}mm; margin: 3mm; }
          body.print-receipt > #root { display: none !important; }
          body.print-receipt .receipt-print { display: block; }
        }
      `}</style>
      <div style={{ textAlign: 'center', fontWeight: 700, fontSize: `${fs + 4}px` }}>{shop.name}</div>
      {shop.address && <div style={{ textAlign: 'center' }}>{shop.address}</div>}
      {shop.phone && <div style={{ textAlign: 'center' }}>Ph: {shop.phone}</div>}
      {shop.gst_enabled && shop.gstin && <div style={{ textAlign: 'center' }}>GSTIN: {shop.gstin}</div>}
      <hr style={{ borderTop: '1px dashed #000' }} />
      <div style={row}><span>{b.bill_no}</span><span>{formatDateTime(b.created_at)}</span></div>
      {full.customer && <div>{full.customer.name}</div>}
      {b.status === 'cancelled' && <div style={{ fontWeight: 700, textAlign: 'center' }}>CANCELLED</div>}
      <hr style={{ borderTop: '1px dashed #000' }} />
      {full.items.map((it) => (
        <div key={it.id}>
          <div style={{ fontWeight: 600 }}>{it.name_snapshot}</div>
          <div style={row}>
            <span>{qtyToInput(it.qty)} {it.unit} × {formatINR(it.unit_price, { hideZeroPaise: true })}{it.discount ? ` −${formatINR(it.discount)}` : ''}{regularNote(full, it, lang)}</span>
            <span>{formatINR(it.line_total, { withSymbol: false })}</span>
          </div>
        </div>
      ))}
      <hr style={{ borderTop: '1px dashed #000' }} />
      {!!b.discount_total && <div style={row}><span>Discount</span><span>−{formatINR(b.discount_total, { withSymbol: false })}</span></div>}
      {!!b.round_off && <div style={row}><span>Round off</span><span>{formatINR(b.round_off, { withSymbol: false })}</span></div>}
      <div style={{ ...row, fontWeight: 700, fontSize: `${fs + 4}px` }}><span>TOTAL</span><span>{formatINR(b.grand_total)}</span></div>
      {savingsLines(full, lang).map((s) => <div key={s} style={{ textAlign: 'center', fontWeight: 600 }}>{s}</div>)}
      {shop.gst_enabled && !!b.tax_total && <div style={row}><span>Incl. GST</span><span>{formatINR(b.tax_total, { withSymbol: false })}</span></div>}
      {full.payments.map((p) => (
        <div key={p.id} style={row}><span>{p.method.toUpperCase()}</span><span>{formatINR(p.amount, { withSymbol: false })}</span></div>
      ))}
      {shop.bill_footer && <><hr style={{ borderTop: '1px dashed #000' }} /><div style={{ textAlign: 'center' }}>{shop.bill_footer}</div></>}
    </div>,
    document.body,
  );
}

export function printReceipt(): void {
  document.body.classList.add('print-receipt');
  const done = () => { document.body.classList.remove('print-receipt'); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
  setTimeout(done, 1000);
}
