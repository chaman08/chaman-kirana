import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { parseBill, type PageWords } from '../../src/lib/billParse';
import { resetCloud } from '../e2e/cloudHelpers';
import { openDemo } from '../e2e/helpers';
import { readTruth, report, score } from './score';

const PDF = 'OCR SAMPLE .pdf', DIR = 'tests/fixtures/bills-private';

test('the sample bills', async ({ page }) => {
  test.skip(!existsSync(PDF) || !existsSync(`${DIR}/truth.txt`), 'the private sample bills are not on this computer');
  const truth = readTruth(readFileSync(`${DIR}/truth.txt`, 'utf8'));
  await resetCloud();
  await openDemo(page);
  await page.goto('/admin/stock/purchase/new');
  const t0 = Date.now();
  await page.getByTestId('bill-upload').setInputFiles(PDF);
  const read = page.getByRole('button', { name: 'Read the bill' });
  await expect(read).toBeVisible({ timeout: 300_000 });
  await expect(page.getByRole('button', { name: /^Open page/ })).toHaveCount(truth.length);
  const t1 = Date.now();
  await read.click();
  await expect(page.getByText(/\d+ words read/)).toHaveCount(truth.length, { timeout: 600_000 });
  const t2 = Date.now();
  const pages = await page.evaluate(() => new Promise<(PageWords & { n: number })[]>((ok) => {
    const r = indexedDB.open('chaman-kirana-demo');
    r.onsuccess = () => {
      const q = r.result.transaction('bill_pages').objectStore('bill_pages').getAll();
      q.onsuccess = () => ok((q.result as { page_no: number; words: PageWords['words']; w: number; h: number }[])
        .sort((a, b) => a.page_no - b.page_no).map((p, i) => ({ n: i + 1, words: p.words, w: p.w, h: p.h })));
    };
  }));
  writeFileSync(`${DIR}/words.json`, JSON.stringify(pages)); // for the quick check in tests/unit/billParse.test.ts
  const t3 = performance.now();
  const bills = truth.map((t) => parseBill([pages.find((p) => p.n === t.page)!], { shopName: 'Chaman Kirana Stores' }));
  const ms = performance.now() - t3;
  const text = [report(truth.map((t, i) => score(t, bills[i]!))), '',
    `opening the PDF ${((t1 - t0) / 1000).toFixed(0)} s, reading ${((t2 - t1) / 1000 / truth.length).toFixed(1)} s a page, sorting into items ${(ms / truth.length).toFixed(0)} ms a page (this computer, not a phone)`].join('\n');
  writeFileSync(`${DIR}/result.txt`, text);
  console.log(text);
});
