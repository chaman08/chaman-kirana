/** `npm run eval:speed`: time, memory and kept picture size for the private sample bills, on this computer and with a sixth of one core. */
import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { resetCloud } from '../e2e/cloudHelpers';
import { openDemo } from '../e2e/helpers';

const PDF = 'OCR SAMPLE .pdf', DIR = 'tests/fixtures/bills-private';
const powershell = (...args: string[]) => execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', ...args], { encoding: 'utf8' }).trim();

async function renderers(browser: Browser): Promise<number[]> {
  const cdp = await browser.newBrowserCDPSession();
  const { processInfo } = (await cdp.send('SystemInfo.getProcessInfo')) as { processInfo: { type: string; id: number }[] };
  return processInfo.filter((p) => p.type === 'renderer').map((p) => p.id);
}
const peakMB = (pid: number) => Math.round(Number(powershell('-Command', `(Get-Process -Id ${pid}).PeakWorkingSet64`)) / 1_048_576);

const sizes = (page: Page) => page.evaluate(() => new Promise<{ kept: number[]; working: number[] }>((ok) => {
  const r = indexedDB.open('chaman-kirana-demo');
  r.onsuccess = () => {
    const t = r.result.transaction(['purchase_images', 'bill_pages']), a = t.objectStore('purchase_images').getAll(), b = t.objectStore('bill_pages').getAll();
    t.oncomplete = () => ok({ kept: a.result.map((x: { blob: Blob }) => x.blob.size), working: b.result.map((x: { original: Blob; clean: Blob }) => x.original.size + x.clean.size) });
  };
}));

for (const times of [0, 6]) {
  test(times ? `with 1/${times} of a core` : 'full speed', async ({ page, browser }) => {
    test.setTimeout(3_000_000);
    test.skip(!existsSync(PDF), 'the private sample bills are not on this computer');
    test.skip(!!times && process.platform !== 'win32', 'the slow run needs Windows');
    await resetCloud();
    await openDemo(page);
    await page.goto('/admin/stock/purchase/new');
    const [pid] = await renderers(browser);
    if (times) expect(powershell('-File', 'tests/eval/slow.ps1', '-ProcessId', String(pid), '-Times', String(times))).toContain('capped');
    const t0 = Date.now();
    await page.getByTestId('bill-upload').setInputFiles(PDF);
    const read = page.getByRole('button', { name: 'Read the bill' });
    await expect(read).toBeVisible({ timeout: 1_500_000 });
    const t1 = Date.now(), n = await page.getByRole('button', { name: /^Open page/ }).count();
    await read.click();
    await expect(page.getByText(/Reading page 1 of/)).toBeVisible({ timeout: 600_000 });
    const t2 = Date.now();
    await expect(page.getByText(/\d+ words read/)).toHaveCount(n, { timeout: 1_500_000 });
    const t3 = Date.now();
    await expect(page.getByTestId('bill-review')).toBeVisible({ timeout: 300_000 });
    const t4 = Date.now(), peak = peakMB(pid!);
    const { working } = await sizes(page);
    // saved by hand, to see how big the kept copies are
    await page.getByRole('button', { name: 'Type it yourself' }).click();
    await page.getByRole('searchbox', { name: /Add item/ }).fill('toor');
    await page.getByRole('list', { name: 'Search' }).getByRole('button', { name: /Toor Dal/ }).click({ timeout: 60_000 });
    await page.getByRole('textbox', { name: 'Qty' }).fill('1', { timeout: 60_000 });
    await page.getByRole('button', { name: 'Save purchase' }).click({ timeout: 60_000 });
    await expect(page.getByText('Purchase saved, stock updated')).toBeVisible({ timeout: 300_000 });
    const { kept } = await sizes(page);
    const s = (ms: number) => (ms / 1000 / n).toFixed(1), kb = (a: number[]) => Math.round(a.reduce((x, y) => x + y, 0) / a.length / 1000);
    const text = `${times ? `1/${times} of one core` : 'full speed'}: ${n} pages. A page: opening the PDF ${s(t1 - t0)} s, reading ${s(t3 - t2)} s. Starting the reader ${((t2 - t1) / 1000).toFixed(1)} s, sorting and showing all of them ${((t4 - t3) / 1000).toFixed(1)} s. `
      + `Most memory used by the app: ${peak} MB. While checking a page takes ${kb(working)} KB, the kept copy ${kb(kept)} KB (largest ${Math.round(Math.max(...kept) / 1000)} KB).`;
    writeFileSync(`${DIR}/speed-${times}.txt`, text);
    console.log(text);
  });
}

test('memory: one photo from a 12 megapixel camera, step by step', async ({ page, browser }) => {
  test.setTimeout(300_000);
  test.skip(process.platform !== 'win32', 'asks Windows for the memory');
  await resetCloud();
  await openDemo(page);
  await page.goto('/admin/stock/purchase/new');
  const [pid] = await renderers(browser), steps: string[] = [];
  const photo = Buffer.from(await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 3000; c.height = 4000;
    const x = c.getContext('2d')!;
    x.fillStyle = '#fff'; x.fillRect(0, 0, 3000, 4000);
    x.fillStyle = '#111'; x.font = '60px sans-serif';
    for (let i = 0; i < 30; i++) ['ITEM NAME 100G', '12', '20.00', '240.00'].forEach((t, k) => x.fillText(t, [200, 1500, 1900, 2400][k]!, 400 + i * 110));
    const b = await new Promise<Blob>((ok) => c.toBlob((v) => ok(v!), 'image/jpeg', 0.9));
    c.width = 0;
    return [...new Uint8Array(await b.arrayBuffer())];
  }));
  const note = (what: string) => steps.push(`${what} ${peakMB(pid!)} MB`);
  await page.goto('/admin/stock/purchase/new');
  note('before');
  await page.getByTestId('bill-upload').setInputFiles({ name: 'p.jpg', mimeType: 'image/jpeg', buffer: photo });
  await page.getByRole('button', { name: 'Whole picture' }).click();
  note('cropping');
  await page.getByRole('button', { name: 'Use this page' }).click();
  await expect(page.getByRole('button', { name: 'Read the bill' })).toBeVisible();
  note('cleaned');
  await page.getByRole('button', { name: 'Read the bill' }).click();
  await expect(page.getByText(/\d+ words read/)).toBeVisible({ timeout: 200_000 });
  note('read');
  await expect(page.getByTestId('bill-review')).toBeVisible();
  await page.waitForTimeout(2000);
  note('checking');
  const text = `Most memory used so far, one photo: ${steps.join(', ')}.`;
  writeFileSync(`${DIR}/memory.txt`, text);
  console.log(text);
});
