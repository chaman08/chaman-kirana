/** Bill scanning, phase 2: straightening and cleaning pictures, words from a PDF, pages of an unfinished bill. */
import { beforeEach, describe, expect, it } from 'vitest';
import { db, useTestDb } from '../../src/db/db';
import {
  blackWhite, cleanPage, evenLight, FULL, isSideways, outputSize, straighten, stretch, toGray, toSource, turnQuad, validQuad, type Gray, type Quad,
} from '../../src/lib/billImage';
import { wordsFromPdf } from '../../src/lib/pdfWords';
import { addPage, cleanUpPages, MAX_PAGES, pagesOf, removePage, replacePage, type NewPage } from '../../src/services/billPageService';
import { discardDraft, getDraft, listDrafts } from '../../src/services/draftService';
import { createShop } from '../../src/services/shopService';

const quad = (...n: number[]): Quad => [0, 1, 2, 3].map((i) => ({ x: n[i * 2]!, y: n[i * 2 + 1]! })) as Quad;
const make = (w: number, h: number, f: (x: number, y: number) => number): Gray =>
  ({ w, h, data: Uint8Array.from({ length: w * h }, (_, i) => f(i % w, Math.floor(i / w))) });
const near = (a: number, b: number, by: number) => expect(Math.abs(a - b), `${a} ≈ ${b}`).toBeLessThanOrEqual(by);

describe('corners', () => {
  it('turning four times changes nothing, and turned corners point at the same spot of the original', () => {
    const q = quad(0.1, 0.2, 0.9, 0.15, 0.95, 0.8, 0.05, 0.7);
    let r = q;
    for (let turn = 0; turn < 4; turn++) {
      const back = r.map((p) => toSource(p, turn));
      for (const p of q) expect(back.some((b) => Math.hypot(b.x - p.x, b.y - p.y) < 1e-9), `turn ${turn}`).toBe(true);
      expect(validQuad(r)).toBe(true);
      r = turnQuad(r);
    }
    r.forEach((p, i) => { near(p.x, q[i]!.x, 1e-9); near(p.y, q[i]!.y, 1e-9); });
  });

  it('refuses crossed corners and slivers', () => {
    expect(validQuad(FULL)).toBe(true);
    expect(validQuad(quad(0, 0, 1, 0, 0, 1, 1, 1))).toBe(false);
    expect(validQuad(quad(0, 0, 1, 0, 0.3, 0.3, 0, 1))).toBe(false); // dented
    expect(validQuad(quad(0, 0, 1, 0, 1, 0.01, 0, 0.01))).toBe(false);
  });

  it('keeps the size of the page but never above the limit, and never enlarges', () => {
    expect(outputSize(quad(0, 0, 4000, 0, 4000, 3000, 0, 3000), 2800)).toEqual({ w: 2800, h: 2100 });
    expect(outputSize(quad(0, 0, 400, 0, 400, 300, 0, 300), 2800)).toEqual({ w: 400, h: 300 });
  });
});

describe('cleaning', () => {
  it('straightens a page photographed at an angle: a mark in the middle of the page comes out in the middle', () => {
    // where a camera at an angle sees the page's corners and its centre (the crossing of the diagonals)
    const src = quad(60, 40, 240, 70, 280, 260, 20, 230);
    const [a, b, c, d] = src;
    const t = ((b.x - a.x) * (b.y - d.y) - (b.y - a.y) * (b.x - d.x)) / ((c.x - a.x) * (b.y - d.y) - (c.y - a.y) * (b.x - d.x));
    const m = { x: a.x + (c.x - a.x) * t, y: a.y + (c.y - a.y) * t };
    const g = make(300, 300, (x, y) => (Math.hypot(x - m.x, y - m.y) < 8 ? 0 : 255));
    const out = straighten(g, src, 200, 200);
    let sx = 0, sy = 0, n = 0;
    out.data.forEach((v, i) => { if (v < 128) { sx += i % 200; sy += Math.floor(i / 200); n++; } });
    expect(n).toBeGreaterThan(20);
    near(sx / n, 100, 2);
    near(sy / n, 100, 2);
  });

  it('turns the page: the top left of the result is the bottom left of the original after a quarter turn', () => {
    const rgba = new Uint8ClampedArray(400 * 200 * 4).fill(255);
    for (let y = 150; y < 200; y++) for (let x = 0; x < 50; x++) rgba.fill(0, (y * 400 + x) * 4, (y * 400 + x) * 4 + 3);
    const out = cleanPage(rgba, 400, 200, FULL, 1);
    expect([out.w, out.h]).toEqual([200, 400]);
    expect(out.data[20 * 200 + 20]).toBeLessThan(60);
    expect(out.data[20 * 200 + 180]).toBe(255);
    expect(out.data[380 * 200 + 20]).toBe(255);
  });

  it('takes a shadow off the paper without losing the ink', () => {
    const ink = (x: number, y: number) => x % 12 < 2 && y % 20 < 10;
    const g = make(800, 600, (x, y) => { const light = 230 - (x / 800) * 130; return ink(x, y) ? light * 0.4 : light; });
    const out = stretch(evenLight(g));
    let paperMin = 255, inkMax = 0;
    for (let y = 100; y < 500; y++) for (let x = 100; x < 700; x++) {
      const v = out.data[y * 800 + x]!;
      if (ink(x, y)) inkMax = Math.max(inkMax, v); else paperMin = Math.min(paperMin, v);
    }
    expect(paperMin).toBeGreaterThan(200);
    expect(inkMax).toBeLessThan(90);
    const bw = blackWhite(g);
    expect(new Set(bw.data)).toEqual(new Set([0, 255]));
    expect(bw.data[104 * 800 + 120]).toBe(0);
  });

  it('a blank or black picture does not crash it', () => {
    for (const v of [0, 128, 255]) expect(cleanPage(new Uint8ClampedArray(64 * 48 * 4).fill(v), 64, 48, FULL, 0).data).toHaveLength(64 * 48);
    expect(toGray(new Uint8Array([255, 255, 255, 255]), 1, 1).data[0]).toBe(255);
  });

  it('sees that the writing runs up the page, also with table lines in both directions', () => {
    // rows of short strokes like letters, with ruled lines
    const page = make(600, 800, (x, y) => (x % 150 === 0 || y % 200 === 0 ? 0 : y % 24 < 12 && (x * 7 + Math.floor(y / 24) * 13) % 11 < 4 && x % 97 < 70 ? 20 : 250));
    const turned = make(800, 600, (x, y) => page.data[(799 - x) * 600 + y]!);
    expect(isSideways(page)).toBe(false);
    expect(isSideways(turned)).toBe(true);
  });
});

describe('words from a PDF', () => {
  const flip = (x: number, y: number): [number, number] => [x * 2, (800 - y) * 2]; // PDF counts from the bottom, pictures from the top
  it('splits a piece of text into words in the right places', () => {
    const w = wordsFromPdf([{ str: 'Colgate Paste  100g', transform: [10, 0, 0, 10, 50, 700], width: 190, height: 10 }, { str: '   ', transform: [1, 0, 0, 1, 0, 0], width: 5, height: 1 }], flip);
    expect(w.map((x) => x.text)).toEqual(['Colgate', 'Paste', '100g']);
    expect(w[0]).toMatchObject({ x0: 100, x1: 240, y1: 200, conf: 100 });
    expect(w[0]!.y0).toBeLessThan(w[0]!.y1);
    expect(w[2]).toMatchObject({ x0: 400, x1: 480 });
  });
  it('handles Hindi, and text written up the page', () => {
    expect(wordsFromPdf([{ str: 'टाटा नमक', transform: [10, 0, 0, 10, 0, 0], width: 80, height: 10 }], flip).map((x) => x.text)).toEqual(['टाटा', 'नमक']);
    const [up] = wordsFromPdf([{ str: 'UP', transform: [0, 10, -10, 0, 100, 100], width: 20, height: 10 }], flip);
    expect(up!.x1 - up!.x0).toBeCloseTo(16);
    expect(up!.y1 - up!.y0).toBeCloseTo(40);
  });
});

describe('pages of an unfinished bill', () => {
  let n = 0;
  beforeEach(async () => { await useTestDb(`test-billpages-${n++}`); await createShop({ name: 'Chaman', phone: '9876543210' }); });
  const page = (kind: NewPage['kind'] = 'photo'): NewPage => {
    const b = new Blob(['x'], { type: 'image/jpeg' });
    return { kind, original: b, clean: b, w: 10, h: 10, quad: FULL, turn: 0, words: null };
  };

  it('the first page starts the draft; the count follows; pictures are never queued for the cloud', async () => {
    expect(await listDrafts()).toEqual([]);
    const a = await addPage(null, page());
    const b = await addPage(a.draft_id, page());
    const c = await addPage(a.draft_id, page('pdf_text'));
    expect((await pagesOf(a.draft_id)).map((p) => p.page_no)).toEqual([1, 2, 3]);
    await removePage(b.id);
    await replacePage(c.id, { ...page(), turn: 2 });
    expect((await pagesOf(a.draft_id)).map((p) => [p.id, p.turn])).toEqual([[a.id, 0], [c.id, 2]]);
    expect((await getDraft(a.draft_id))!.state).toEqual({ pages: 2 });
    expect((await db().sync_queue.toArray()).map((q) => q.table_name)).not.toContain('bill_pages');
  });

  it('stops at the limit', async () => {
    const { draft_id } = await addPage(null, page());
    for (let i = 1; i < MAX_PAGES; i++) await addPage(draft_id, page());
    await expect(addPage(draft_id, page())).rejects.toThrow('too-many-pages');
  });

  it('frees the pictures of bills that were thrown away, and keeps the others', async () => {
    const keep = await addPage(null, page());
    const bin = await addPage(null, page());
    await discardDraft(bin.draft_id);
    await db().bill_pages.add({ ...keep, id: 'x', draft_id: 'not-here' });
    await cleanUpPages();
    expect((await db().bill_pages.toArray()).map((p) => p.id)).toEqual([keep.id]);
  });
});
