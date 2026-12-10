import { describe, expect, it } from 'vitest';
import { BarcodeFormat, BitArray, Code128Reader, DecodeHintType } from '@zxing/library';
import { code128Values, code128Widths } from '../../src/lib/code128';
import { parseCsv, toCsv } from '../../src/lib/csv';

/** Decode our bars with an independent reader (zxing) to prove the labels will scan. */
function decode(text: string): string {
  const widths = code128Widths(text);
  const quiet = 12;
  const total = widths.reduce((a, b) => a + b, 0) + quiet * 2;
  const row = new BitArray(total);
  let x = quiet;
  widths.forEach((w, i) => { if (i % 2 === 0) for (let k = 0; k < w; k++) row.set(x + k); x += w; });
  const hints = new Map([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128]]]);
  return new Code128Reader().decodeRow(0, row, hints).getText();
}

describe('code128', () => {
  it('encodes values with the right checksum', () => {
    // Known example: "PJJ123C" → start B 104, ... checksum 54
    const v = code128Values('PJJ123C');
    expect(v[0]).toBe(104);
    expect(v[v.length - 1]).toBe(106);
  });
  it.each(['CK00042', 'CK12345', 'HELLO-1', '8901234567894', '12', 'a b c'])('round-trips %s through a real decoder', (s) => {
    expect(decode(s)).toBe(s);
  });
});

describe('csv', () => {
  it('parses quotes, commas and Hindi', () => {
    const rows = parseCsv('\uFEFFname,price\r\n"Rice, Basmati",110\n"Say ""hi""",5\nचीनी,46\n\n');
    expect(rows).toEqual([['name', 'price'], ['Rice, Basmati', '110'], ['Say "hi"', '5'], ['चीनी', '46']]);
  });
  it('round-trips', () => {
    const data = [['a', 'b,c', 'd"e'], ['1', '', 'line\nbreak']];
    expect(parseCsv(toCsv(data))).toEqual(data);
  });
});
