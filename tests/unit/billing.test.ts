import { describe, expect, it } from 'vitest';
import type { CartLine } from '../../src/db/types';
import { billTotals, cashChange, lineTotals, qtyForAmount, validatePayments } from '../../src/lib/billing';

const line = (p: Partial<CartLine>): CartLine => ({
  key: Math.random().toString(), product_id: 'x', name: 'x', unit: 'pcs', qty: 1000, unit_price: 1000, discount: 0,
  cost_price: 0, gst_rate: 0, is_loose: false, ...p,
});

describe('bill math', () => {
  it('adds lines, weighed items and discounts', () => {
    const t = billTotals([
      line({ unit_price: 6200, qty: 250, unit: 'kg' }), // ₹15.50
      line({ unit_price: 2800, qty: 2000 }), // ₹56
      line({ unit_price: 4600, qty: 1500, discount: 400 }), // ₹69 − ₹4 = ₹65
    ], { gst: false, roundOff: false });
    expect(t.subtotal).toBe(1550 + 5600 + 6900);
    expect(t.discount_total).toBe(400);
    expect(t.grand_total).toBe(1550 + 5600 + 6500);
    expect(t.round_off).toBe(0);
  });

  it('rounds the bill to the rupee and shows round-off', () => {
    const t = billTotals([line({ unit_price: 6200, qty: 250 })], { gst: false, roundOff: true }); // ₹15.50
    expect(t.grand_total).toBe(1600);
    expect(t.round_off).toBe(50);
    const t2 = billTotals([line({ unit_price: 4599, qty: 1000 })], { gst: false, roundOff: true });
    expect(t2.grand_total).toBe(4600);
    expect(t2.round_off).toBe(1);
  });

  it('a discount can never make a line negative', () => {
    expect(lineTotals({ unit_price: 1000, qty: 1000, discount: 5000, gst_rate: 0 }, false).total).toBe(0);
  });

  it('extracts GST from inclusive prices, grouped by rate', () => {
    const t = billTotals([
      line({ unit_price: 11800, gst_rate: 1800 }),
      line({ unit_price: 10500, gst_rate: 500 }),
      line({ unit_price: 5000, gst_rate: 0 }),
    ], { gst: true, roundOff: false });
    expect(t.tax_total).toBe(1800 + 500);
    expect(t.grand_total).toBe(11800 + 10500 + 5000); // GST-inclusive: total unchanged
    expect(t.taxByRate).toEqual([
      { rate: 0, taxable: 5000, tax: 0 },
      { rate: 500, taxable: 10000, tax: 500 },
      { rate: 1800, taxable: 10000, tax: 1800 },
    ]);
    expect(billTotals([line({ unit_price: 11800, gst_rate: 1800 })], { gst: false, roundOff: false }).tax_total).toBe(0);
  });

  it('validates split payments', () => {
    expect(validatePayments([{ method: 'cash', amount: 5000 }, { method: 'upi', amount: 7300 }], 12300)).toBeNull();
    expect(validatePayments([{ method: 'cash', amount: 5000 }], 12300)).toMatch(/add up/);
    expect(validatePayments([{ method: 'cash', amount: 0 }, { method: 'upi', amount: 12300 }], 12300)).toMatch(/more than zero/);
    expect(validatePayments([], 100)).toBe('No payment');
  });

  it('cash change and amount-to-quantity', () => {
    expect(cashChange(50000, 12300)).toBe(37700);
    expect(cashChange(10000, 12300)).toBe(0);
    expect(qtyForAmount(2000, 4600)).toBe(435); // ₹20 of sugar at ₹46/kg = 0.435 kg
  });
});

import { jpegToPdf } from '../../src/lib/pdf';
describe('pdf writer', () => {
  it('writes a valid PDF structure with correct xref offsets', () => {
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]);
    const pdf = jpegToPdf(fakeJpeg, 640, 900, 80);
    const text = new TextDecoder('latin1').decode(pdf);
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    const startxref = Number(/startxref\n(\d+)/.exec(text)![1]);
    expect(text.slice(startxref, startxref + 4)).toBe('xref');
    const offs = [...text.matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
    offs.forEach((o, i) => expect(text.slice(o, o + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
    expect(text).toContain('/MediaBox [0 0 226.77 318.9]');
    expect(pdf.slice(10, 14)).toEqual(new Uint8Array([0xe2, 0xe3, 0xcf, 0xd3]));
  });
});
