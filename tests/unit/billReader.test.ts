/** Bill scanning, phase 3: judging how well a page was read, lines of text, the reader's files, keeping the text 30 days. */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, useTestDb } from '../../src/db/db';
import type { BillWord } from '../../src/db/types';
import { downloadMB, filesFor, READER_DIR, READER_FILES } from '../../src/features/billscan/readerFiles';
import { FULL } from '../../src/lib/billImage';
import { HARD_TO_READ, MAYBE_UPSIDE_DOWN, readShare, textLines } from '../../src/lib/billWords';
import { addPage, cleanUpPages, pagesOf, saveReading, type NewPage } from '../../src/services/billPageService';
import { createShop } from '../../src/services/shopService';

const word = (text: string, x0: number, y0: number, conf = 95, h = 20): BillWord => ({ text, x0, y0, x1: x0 + text.length * 10, y1: y0 + h, conf });

describe('how well a page was read', () => {
  const page = (sure: number, unsure: number) => [...Array(sure).fill(word('PARLE', 0, 0)), ...Array(unsure).fill(word('3T8vd', 0, 0, 30))] as BillWord[];
  it('tells a good page, a poor page and an upside-down page apart', () => {
    expect(readShare(page(90, 10))).toBeGreaterThan(HARD_TO_READ);
    expect(readShare(page(54, 46))).toBeLessThan(HARD_TO_READ);
    expect(readShare(page(54, 46))).toBeGreaterThan(MAYBE_UPSIDE_DOWN);
    expect(readShare(page(30, 70))).toBeLessThan(MAYBE_UPSIDE_DOWN);
  });
  it('does not trust a handful of words, specks or single characters', () => {
    expect(readShare([])).toBe(0);
    expect(readShare(page(3, 0))).toBe(0);
    expect(readShare([...page(8, 2), ...Array(50).fill(word('|', 0, 0, 5)), ...Array(50).fill(word('———', 0, 0, 5))])).toBe(0.8);
  });
});

describe('lines of text', () => {
  const text = (w: BillWord[]) => textLines(w).map((l) => l.map((x) => x.text).join(' '));
  it('puts words on the same height together, whatever order they came in, and drops ruled lines', () => {
    expect(text([word('750.00', 500, 103), word('TATA', 0, 130), word('|', 300, 100), word('PARLE', 0, 100), word('528.00', 500, 128), word('12', 400, 97)]))
      .toEqual(['PARLE 12 750.00', 'TATA 528.00']);
  });
  it('a tall heading next to small print does not swallow the lines beside it', () => {
    expect(text([word('GUPTA', 0, 100, 95, 60), word('Date', 400, 100), word('Bill', 400, 140)])).toHaveLength(3);
  });
});

describe('the reader’s files', () => {
  it('are in the packages, with the sizes shown to the owner', () => {
    for (const [name, f] of Object.entries(READER_FILES)) expect(readFileSync(`node_modules/${f.from}`).length, name).toBe(f.size);
    expect(downloadMB(filesFor('simd-lstm', 'eng'))).toBe('4.5');
    expect(downloadMB(filesFor('simd-lstm', 'eng+hin'))).toBe('5.8');
  });
  it('get a new address when the version changes, because phones keep them for good', () => {
    const v = (p: string) => (JSON.parse(readFileSync(`node_modules/${p}/package.json`, 'utf8')) as { version: string }).version;
    expect(READER_DIR).toBe(`/ocr/${v('tesseract.js')}/`);
    expect(v('tesseract.js-core')).toMatch(/^7\.0\./);
  });
});

describe('saving what was read', () => {
  let n = 0;
  beforeEach(async () => { await useTestDb(`test-billreader-${n++}`); await createShop({ name: 'Chaman', phone: '9876543210' }); });
  const page = (kind: NewPage['kind'] = 'photo', words: BillWord[] | null = null): NewPage => {
    const b = new Blob(['x'], { type: 'image/jpeg' });
    return { kind, original: b, clean: b, w: 10, h: 20, quad: FULL, turn: 1, words };
  };
  it('keeps the words, and the page turned round if it was upside down', async () => {
    const p = await addPage(null, page());
    await saveReading(p.id, { words: [word('A', 0, 0)], upright: { turn: 3, w: 11 } });
    expect((await pagesOf(p.draft_id))[0]).toMatchObject({ turn: 3, w: 11, h: 20, words: [{ text: 'A' }] });
    await saveReading('gone', { words: [] }); // deleted while it was being read
    expect(await db().bill_pages.count()).toBe(1);
  });
  it('forgets the text after 30 days but keeps the picture, so it can be read again', async () => {
    const old = await addPage(null, page('pdf_text', [word('A', 0, 0)]));
    const fresh = await addPage(old.draft_id, page('photo', [word('B', 0, 0)]));
    await db().bill_pages.update(old.id, { created_at: new Date(Date.now() - 31 * 86_400_000).toISOString() });
    await cleanUpPages();
    expect(await db().bill_pages.get(old.id)).toMatchObject({ kind: 'pdf_scan', words: null });
    expect((await db().bill_pages.get(fresh.id))!.words).toHaveLength(1);
  });
});
