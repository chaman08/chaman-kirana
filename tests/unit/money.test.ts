import { describe, expect, it } from 'vitest';
import { divRound, formatINR, inclusiveTax, paiseToInput, parseRupees, percentOf, priceTimesQty, roundToRupee } from '../../src/lib/money';
import { formatQty, parseQty, qtyToInput } from '../../src/lib/qty';

describe('money', () => {
  it('formats in Indian grouping', () => {
    expect(formatINR(12345650)).toBe('₹1,23,456.50');
    expect(formatINR(0)).toBe('₹0.00');
    expect(formatINR(5)).toBe('₹0.05');
    expect(formatINR(-1999)).toBe('-₹19.99');
    expect(formatINR(10000, { hideZeroPaise: true })).toBe('₹100');
    expect(formatINR(100000000, { withSymbol: false })).toBe('10,00,000.00');
  });
  it('parses typed amounts without floats', () => {
    expect(parseRupees('45')).toBe(4500);
    expect(parseRupees('45.5')).toBe(4550);
    expect(parseRupees('₹1,234.05')).toBe(123405);
    expect(parseRupees('.5')).toBe(50);
    expect(parseRupees('0.1')).toBe(10);
    expect(parseRupees('19.999')).toBe(2000);
    expect(parseRupees('19.994')).toBe(1999);
    expect(parseRupees('Rs. 10')).toBe(1000);
    expect(parseRupees('')).toBeNull();
    expect(parseRupees('abc')).toBeNull();
    expect(parseRupees('1.2.3')).toBeNull();
  });
  it('avoids the classic float bug', () => {
    // 0.1 + 0.2 in floats is 0.30000000000000004
    expect(parseRupees('0.1')! + parseRupees('0.2')!).toBe(30);
  });
  it('round-trips input strings', () => {
    expect(paiseToInput(4550)).toBe('45.50');
    expect(paiseToInput(4500)).toBe('45');
    expect(paiseToInput(5)).toBe('0.05');
  });
  it('rounds half away from zero', () => {
    expect(divRound(5, 10)).toBe(1);
    expect(divRound(4, 10)).toBe(0);
    expect(divRound(-5, 10)).toBe(-1);
    expect(divRound(15, 10)).toBe(2);
  });
  it('multiplies price by weighed quantity', () => {
    expect(priceTimesQty(6200, 250)).toBe(1550); // ₹62/kg × 0.250 kg = ₹15.50
    expect(priceTimesQty(4599, 333)).toBe(1531); // 15.31467 → 15.31
    expect(priceTimesQty(1000, 3000)).toBe(3000);
    expect(priceTimesQty(16000, 1)).toBe(16); // 1 gram of ₹160/kg dal
    expect(priceTimesQty(5, 100)).toBe(1); // 0.5 paise rounds up
  });
  it('computes percentages and inclusive GST', () => {
    expect(percentOf(10000, 500)).toBe(500);
    expect(inclusiveTax(11800, 1800)).toBe(1800);
    expect(inclusiveTax(10500, 500)).toBe(500);
    expect(inclusiveTax(10000, 0)).toBe(0);
  });
  it('rounds bills to the rupee', () => {
    expect(roundToRupee(12350)).toEqual({ total: 12400, roundOff: 50 });
    expect(roundToRupee(12349)).toEqual({ total: 12300, roundOff: -49 });
    expect(roundToRupee(12300)).toEqual({ total: 12300, roundOff: 0 });
  });
  it('rejects non-integer money', () => {
    expect(() => formatINR(10.5)).toThrow();
    expect(() => priceTimesQty(10.5, 1000)).toThrow();
  });
});

describe('quantity', () => {
  it('parses decimals into thousandths', () => {
    expect(parseQty('0.250')).toBe(250);
    expect(parseQty('0.25')).toBe(250);
    expect(parseQty('2')).toBe(2000);
    expect(parseQty('1.5')).toBe(1500);
    expect(parseQty('.5')).toBe(500);
    expect(parseQty('0.0001')).toBeNull();
    expect(parseQty('x')).toBeNull();
  });
  it('formats', () => {
    expect(qtyToInput(250)).toBe('0.25');
    expect(qtyToInput(2000)).toBe('2');
    expect(formatQty(1500, 'kg')).toBe('1.5 kg');
  });
});

describe('safety limits', () => {
  it('never overflows on huge typed values', () => {
    expect(priceTimesQty(14289000000, 25000000)).toBe(357225000000000); // exact via BigInt
    expect(parseRupees('1428900000001125')).toBeNull(); // scanner typed into a price box
    expect(parseRupees('99999999999')).toBeNull(); // above ₹100 crore
    expect(parseRupees('10000000')).toBe(1000000000); // ₹1 crore is fine
    expect(parseQty('8900000001125')).toBeNull();
  });
});
