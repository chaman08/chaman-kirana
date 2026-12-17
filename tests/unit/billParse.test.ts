/** Bill scanning, phase 4: from words to a bill. All bills here are made up; the real ones are measured by `npm run eval:bills`. */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { BillWord } from '../../src/db/types';
import { amountInWords, findDate, findGstins, gstinOk, parseNum } from '../../src/lib/billNumbers';
import { parseBill, type PageWords } from '../../src/lib/billParse';
import { layoutOf } from '../../src/lib/billRows';
import { readTruth, score } from '../eval/score';

/** A page from rows of [x, text]; every word is 20 high and 10 wide per letter. `tilt`: how much it drops per pixel to the right. */
function page(rows: [number, string][][], tilt = 0): PageWords {
  const words: BillWord[] = rows.flatMap((cells, i) => cells.flatMap(([x, text]) => {
    let at = x;
    return text.split(' ').map((t) => {
      const x0 = at, y0 = 60 + i * 40 + x0 * tilt;
      at += t.length * 10 + 10;
      return { text: t, x0, y0, x1: x0 + t.length * 10, y1: y0 + 20, conf: 92 };
    });
  }));
  return { words, w: 1400, h: 1800 };
}
/** Right-aligned number columns, like on a real bill. */
const at = (right: number, text: string): [number, string] => [right - text.length * 10, text];
const HEAD: [number, string][][] = [
  [[400, 'GUPTA TRADERS']],
  [[50, 'GSTIN 22AAAAA0000A1ZC'], [900, 'Invoice No. GT/4811']],
  [[50, 'Buyer CHAMAN KIRANA'], [900, 'Date 21/08/2026']],
];
type R = [number, string][];
const item = (name: string, hsn: string, qty: string, rate: string, gst: string, amount: string): [number, string][] =>
  [[50, name], [520, hsn], at(780, qty), [800, 'Pcs'], at(1000, rate), at(1120, gst), at(1300, amount)];
const COLUMNS: [number, string][] = [[50, 'Item'], [520, 'HSN'], [740, 'Qty'], [960, 'Rate'], [1080, 'GST'], [1230, 'Amount']];
const read = (rows: [number, string][][], tilt = 0) => parseBill([page(rows, tilt)], { shopName: 'Chaman Kirana Stores' });

const GST_BILL: R[] = [...HEAD, COLUMNS,
  item('PARLE G 800G', '19053100', '12', '62.50', '5%', '787.50'),
  item('TATA SALT 1KG', '25010020', '24', '22.00', '5%', '554.40'),
  item('GOOD DAY 10/-', '19053100', '7', '8.64', '5%', '63.50'),
  [[50, 'Round Off'], at(1300, '-0.40')], [[50, 'Grand Total'], at(1300, '1405.00')]];

describe('numbers', () => {
  it('reads what the reader makes of a number', () => {
    const v = (s: string) => parseNum(s)?.v ?? null;
    expect(v('1,14,300.50')).toBe(11430050);
    expect(v('62.5O')).toBe(6250); // letter O
    expect(v('l2')).toBe(1200);
    expect(v('|750.00|')).toBe(75000);
    expect(v('12,50')).toBe(1250); // comma for a point
    for (const no of ['PARLE', '100g', '10/-', 'SO', '', '—']) expect(v(no), no).toBeNull();
  });
  it('dates, day first', () => {
    for (const d of ['21/08/2026', '21-8-26', '21-Aug-26', '21 Aug 2026', 'Dated: 21.08.2026', '2026-08-21', '21082026']) expect(findDate(d), d).toBe('2026-08-21');
    for (const d of ['45/13/2026', '26-27/SE003430', 'Phone 9876543210']) expect(findDate(d), d).toBeNull();
  });
  it('GST numbers, checked with their last character', () => {
    expect(gstinOk('22AAAAA0000A1ZC')).toBe(true);
    expect(gstinOk('22AAAAA0000A1Z7')).toBe(false);
    expect(findGstins('GSTIN: 22AAAAAO00OA1ZC')[0]).toMatchObject({ gstin: '22AAAAA0000A1ZC', ok: true }); // O for 0
    expect(findGstins('GSTIN 22AAAAA0000A1Z7')[0]?.ok).toBe(false);
  });
  it('amounts in words, or nothing when a word is missing', () => {
    expect(amountInWords('INR Two Thousand One Hundred Only')).toBe(210000);
    expect(amountInWords('Rupees Four Thosand Eight Hundred Ninety Eight Only')).toBe(489800);
    expect(amountInWords('o Thousand Six Hundred Ninety Nine Only')).toBeNull();
    expect(amountInWords('Fifty Five and Seventy Two paise')).toBeNull();
  });
});

describe('rows', () => {
  it('stay together on a page that is photographed at an angle', () => {
    for (const tilt of [0, 0.03, -0.03]) {
      const p = page(GST_BILL, tilt);
      expect(layoutOf(p.words, p.w, p.h).rows.map((r) => r.text), `tilt ${tilt}`).toContain('TATA SALT 1KG 25010020 24 Pcs 22.00 5% 554.40');
    }
  });
});

describe('a bill', () => {
  it('header, items, total', () => {
    for (const tilt of [0, 0.02]) {
      const b = read(GST_BILL, tilt);
      expect(b).toMatchObject({ supplier: 'GUPTA TRADERS', gstin: '22AAAAA0000A1ZC', invoiceNo: 'GT/4811', date: '2026-08-21', total: 140500, gap: -40, warnings: [] });
      expect(b.lines).toHaveLength(3);
      expect(b.lines[0]).toMatchObject({ text: 'PARLE G 800G', hsn: '19053100', qty: 12000, unit: 'pcs', rate: 6250, gst: 5, amount: 78750, total: 78750, status: 'ok', mended: [] });
    }
  });
  it('without headings or HSN codes the size still belongs to the name', () => {
    const bare = (name: string, q: string, r: string, a: string): R => [[50, name], at(780, q), [800, 'Pcs'], at(1000, r), at(1300, a)];
    const b = read([HEAD[0]!, bare('PARLE G 800G', '12', '65.00', '780.00'), bare('TATA SALT 1KG', '24', '22.00', '528.00'), bare('GOOD DAY 10/-', '7', '9.00', '63.00')]);
    expect(b.lines.map((l) => [l.text, l.qty, l.unit])).toEqual([['PARLE G 800G', 12000, 'pcs'], ['TATA SALT 1KG', 24000, 'pcs'], ['GOOD DAY 10/-', 7000, 'pcs']]);
  });
  it('puts back lost decimal points', () => {
    const b = read([...HEAD, COLUMNS,
      item('PARLE G 800G', '19053100', '12', '6250', '5%', '787.50'),
      item('TATA SALT 1KG', '25010020', '24', '22.00', '5%', '55440'),
      item('GOOD DAY 10/-', '19053100', '7', '8.64', '5%', '63.50'), [[50, 'Grand Total'], at(1300, '1405.00')]]);
    expect(b.lines.map((l) => [l.rate, l.amount, l.status])).toEqual([[6250, 78750, 'ok'], [2200, 55440, 'ok'], [864, 6350, 'ok']]);
  });
  it('works out a quantity under a pen tick, and says so', () => {
    const rows = structuredClone(GST_BILL);
    rows[4] = rows[4]!.filter(([, t]) => t !== '12');
    expect(read(rows).lines[0]).toMatchObject({ qty: 12000, status: 'ok', mended: ['qty'] });
  });
  it('never calls a line right when its sum is wrong', () => {
    const rows = structuredClone(GST_BILL);
    rows[5] = item('TATA SALT 1KG', '25010020', '24', '22.00', '5%', '917.30');
    const b = read(rows);
    expect(b.lines.map((l) => l.status)).toEqual(['ok', 'check', 'ok']);
    expect(b.lines[1]).toMatchObject({ qty: 24000, amount: 91730 }); // left as it was read
    expect(Math.abs(b.gap!)).toBeGreaterThan(100);
  });
  it('a corrected amount counts only if the whole bill then adds up', () => {
    const wrong = item('TATA SALT 1KG', '25010020', '24', '22.00', '5%', '564.40'); // 5 read as 6
    const rows = structuredClone(GST_BILL);
    rows[5] = wrong;
    expect(read(rows).lines[1]).toMatchObject({ amount: 55440, status: 'ok', mended: ['amount'] });
    rows.splice(-2); // no total to compare with
    expect(read(rows).lines[1]!.status).toBe('check');
  });
  it('GST added below the items (Tally): the cost of a line has the GST in it', () => {
    const b = read([...HEAD, COLUMNS,
      item('ATTA 1KG', '11010000', '30', '38.10', '5 %', '1143.00'), item('POHA 1KG', '19041020', '15', '57.14', '5 %', '857.10'),
      [at(1300, '2000.10')], [[600, 'CGST'], at(1300, '50.00')], [[600, 'SGST'], at(1300, '50.00')], [[50, 'Total'], at(1300, '2100.00')]]);
    expect(b.lines.map((l) => [l.amount, l.total, l.gst, l.status])).toEqual([[114300, 120015, 5, 'ok'], [85710, 89996, 5, 'ok']]);
    expect(b).toMatchObject({ total: 210000, tax: 10000 });
  });
  it('a rate per case with the quantity in pieces', () => {
    const row = (name: string, q: string, pk: string, rate: string, gross: string, net: string): [number, string][] =>
      [[50, name], [520, '21069099'], at(760, q), at(860, pk), at(1000, rate), at(1080, '5.00'), at(1200, gross), at(1320, net)];
    const b = read([...HEAD, [[50, 'Item'], [520, 'HSN'], [730, 'Qty'], [830, 'Cnv'], [960, 'Rate'], [1040, 'GST'], [1140, 'Gross'], [1260, 'Total']],
      row('SEV 35GM', '24', '264', '2149.71', '195.43', '205.21'), row('BHUJIA 10.00', '12', '252', '2052.00', '97.71', '102.60'),
      row('MIXTURE 48GM', '12', '240', '1954.29', '97.71', '102.60'), [[50, 'GRAND TOTAL'], at(1320, '410.00')]]);
    expect(b.lines.map((l) => [l.qty, l.rate, l.amount, l.status])).toEqual([[24000, 214971, 20521, 'ok'], [12000, 205200, 10260, 'ok'], [12000, 195429, 10260, 'ok']]);
  });
  it('a simple memo without GST, with the price stuck to the unit', () => {
    const row = (name: string, q: string, rate: string, amount: string): [number, string][] => [[50, name], at(800, q), [820, 'Pcs'], [900, `${rate}/Pcs`], at(1300, amount)];
    const b = read([HEAD[0]!, [[50, 'Invoice No. 77'], [900, 'Dated 5-Aug-2026']], [[50, 'Description'], [740, 'Quantity'], [900, 'Rate'], [1230, 'Amount']],
      row('Soap 10/-', '12', '8.83', '105.96'), row('Shampoo 2/-', '80', '1.56', '124.80'), row('Oil 100ml', '6', '23.80', '142.80'),
      [at(1300, '373.56')], [[600, 'Round Off'], at(1300, '0.44')], [[50, 'Total'], at(1300, '374.00')]]);
    expect(b).toMatchObject({ invoiceNo: '77', date: '2026-08-05', gstin: null, total: 37400, gap: 44 });
    expect(b.lines.map((l) => [l.text, l.qty, l.rate, l.mrp, l.gst, l.status])).toEqual([
      ['Soap 10/-', 12000, 883, 1000, null, 'ok'], ['Shampoo 2/-', 80000, 156, 200, null, 'ok'], ['Oil 100ml', 6000, 2380, null, null, 'ok']]);
  });
  it('finds the quantities when only the heading of the rate was read, and leaves "10/-" in the name', () => {
    const row = (name: string, q: string, rate: string, amount: string): [number, string][] => [[50, name], [430, '10/-'], at(800, q), [820, 'Pcs'], [900, rate], at(1300, amount)];
    const b = read([HEAD[0]!, [[50, 'Description'], [900, 'Rate'], [1230, 'Amount']],
      row('Soap Cool', '12', '8.83', '105.96'), row('Shampoo', '80', '1.56', '124.80'), row('Hair Oil', '6', '23.80', '142.80'), [[50, 'Total'], at(1300, '373.56')]]);
    expect(b.lines.map((l) => [l.text, l.qty, l.mrp, l.status])).toEqual([['Soap Cool 10/-', 12000, 1000, 'ok'], ['Shampoo 10/-', 80000, 1000, 'ok'], ['Hair Oil 10/-', 6000, 1000, 'ok']]);
  });
  it('two pages are one bill; a different bill number or a missing page is said', () => {
    const one = GST_BILL.slice(0, -2), two = [...HEAD, COLUMNS, item('MARIE 10/-', '19053100', '10', '8.00', '5%', '84.00'), item('RUSK 10/-', '19054000', '10', '9.00', '5%', '94.50'), [[50, 'Grand Total'], at(1300, '1583.90')]] as [number, string][][];
    expect(parseBill([page(one), page(two)])).toMatchObject({ total: 158390, gap: 0, warnings: [], lines: { length: 5 } });
    const other = structuredClone(two);
    other[1]![1]![1] = 'Invoice No. GT/4999';
    expect(parseBill([page(one), page(other)]).warnings).toEqual(['pages-differ']);
    const late = structuredClone(two);
    late.splice(4, 0, [[50, 'Total from Page 01'], at(1300, '1405.40')]);
    expect(parseBill([page(late)])).toMatchObject({ warnings: ['page-missing'], carried: 140540, gap: 0 });
  });
  it('rubbish, an empty page or a photo of something else gives no items and does not crash', () => {
    expect(parseBill([]).warnings).toEqual(['no-lines']);
    expect(parseBill([{ words: [], w: 100, h: 100 }]).lines).toEqual([]);
    expect(read([[[50, 'hello there']], [[50, 'lorem ipsum 12']]])).toMatchObject({ lines: [], total: null, gap: null });
  });
});

// Only on the owner's computer: the 12 real pages are private and not in the repository.
const REAL = 'tests/fixtures/bills-private/';
describe.skipIf(!existsSync(`${REAL}words.json`))('the 12 sample pages', () => {
  it('stay at least as good as measured in phase 4, with nothing wrong marked as right', () => {
    const pages = JSON.parse(readFileSync(`${REAL}words.json`, 'utf8')) as (PageWords & { n: number })[];
    const all = readTruth(readFileSync(`${REAL}truth.txt`, 'utf8')).map((t) => score(t, parseBill([pages.find((p) => p.n === t.page)!], { shopName: 'Chaman Kirana Stores' })));
    const sum = (f: (s: (typeof all)[number]) => number) => all.reduce((n, s) => n + f(s), 0);
    expect(sum((s) => s.hits.found)).toBe(108);
    expect(sum((s) => s.hits.cost)).toBeGreaterThanOrEqual(100);
    expect(sum((s) => s.provedWrong)).toBe(0);
  });
});
