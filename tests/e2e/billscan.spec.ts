import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { jpegToPdf } from '../../src/lib/pdf';
import { resetCloud } from './cloudHelpers';
import { openDemo } from './helpers';

// Phone-only tests: start from an empty cloud, so the owner app opens without an owner sign-in.
test.beforeEach(resetCloud);
test.use({
  permissions: ['camera'],
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
});

const LINES = ['GUPTA TRADERS', 'Invoice No. 4811   Date 21/08/2026', 'Item   Qty   Rate   Amount', 'PARLE G 800G   12   62.50   750.00', 'TATA SALT 1KG   24   22.00   528.00', 'Total   1278.00'];

/** A made-up bill as a picture: on a dark table, optionally lying sideways. */
async function billPicture(page: Page, sideways = false): Promise<{ jpeg: Buffer; w: number; h: number }> {
  const r = await page.evaluate(async ({ lines, sideways }) => {
    const [w, h] = sideways ? [1600, 1200] : [1200, 1600];
    const c = document.createElement('canvas');
    c.width = w!; c.height = h!;
    const x = c.getContext('2d')!;
    x.fillStyle = '#5b4030'; x.fillRect(0, 0, w!, h!);
    if (sideways) { x.translate(0, h!); x.rotate(-Math.PI / 2); }
    x.fillStyle = '#f4f1ea'; x.fillRect(100, 100, 1000, 1400);
    x.fillStyle = '#222'; x.font = '34px sans-serif';
    for (let i = 0; i < 24; i++) x.fillText(lines[i % lines.length]!, 150, 200 + i * 52);
    const blob = await new Promise<Blob>((ok) => c.toBlob((b) => ok(b!), 'image/jpeg', 0.9));
    return { bytes: [...new Uint8Array(await blob.arrayBuffer())], w: w!, h: h! };
  }, { lines: LINES, sideways });
  return { jpeg: Buffer.from(r.bytes), w: r.w, h: r.h };
}

/** The smallest PDF with real text in it. */
function textPdf(lines: string[]): Buffer {
  const text = `BT /F1 12 Tf 60 780 Td 18 TL ${lines.map((l) => `(${l}) Tj T*`).join(' ')} ET`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${text.length} >>\nstream\n${text}\nendstream`];
  let out = '%PDF-1.4\n';
  const at = objs.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${at.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const savedPages = (page: Page) => page.evaluate(() => new Promise<{ kind: string; w: number; h: number; turn: number; words: string[] | null }[]>((ok) => {
  const r = indexedDB.open('chaman-kirana-demo');
  r.onsuccess = () => {
    const q = r.result.transaction('bill_pages').objectStore('bill_pages').getAll();
    q.onsuccess = () => {
      r.result.close();
      ok((q.result as { kind: string; w: number; h: number; turn: number; page_no: number; words: { text: string }[] | null }[])
        .sort((a, b) => a.page_no - b.page_no).map((p) => ({ kind: p.kind, w: p.w, h: p.h, turn: p.turn, words: p.words?.map((w) => w.text) ?? null })));
    };
  };
}));
const pageButtons = (page: Page) => page.getByRole('button', { name: /^Open page/ });

async function check(page: Page, what: string) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${what}: ${v.id} ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
}

test('photo of a bill: camera, corners, next page, interrupted and finished later, thrown away', async ({ page }) => {
  await openDemo(page);
  await page.goto('/admin/stock/purchase/new');
  await page.getByRole('button', { name: 'Add from bill photo' }).click();
  await expect(page.getByRole('dialog', { name: 'Camera for the bill' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Take the photo' })).toBeEnabled();
  await check(page, 'camera');
  await page.getByRole('button', { name: 'Take the photo' }).click();

  await expect(page.getByRole('heading', { name: 'Fit the corners' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Use this page' })).toBeEnabled();
  await page.getByRole('button', { name: 'Take again' }).click();
  await page.getByRole('button', { name: 'Take the photo' }).click();

  // corners that cross are refused; "Whole picture" puts them back
  const corner = page.getByRole('button', { name: 'Top left corner' });
  const area = (await page.getByTestId('crop-canvas').boundingBox())!;
  const drag = async (x: number, y: number) => {
    const b = (await corner.boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(area.x + area.width * x, area.y + area.height * y, { steps: 4 });
    await page.mouse.up();
  };
  await drag(0.9, 0.95);
  await expect(page.getByRole('alert')).toContainText('corners cross');
  await expect(page.getByRole('button', { name: 'Use this page' })).toBeDisabled();
  await page.getByRole('button', { name: 'Whole picture' }).click();
  await drag(0.1, 0.1);
  await check(page, 'corners');
  await page.getByRole('button', { name: 'Use this page' }).click();
  await expect(pageButtons(page)).toHaveCount(1);
  await check(page, 'pages');

  await page.getByRole('combobox', { name: 'Supplier' }).selectOption({ label: 'Gupta Distributors' });
  await page.getByRole('button', { name: 'Photo of next page' }).click();
  await page.getByRole('button', { name: 'Take the photo' }).click();
  await page.getByRole('button', { name: 'Use this page' }).click();
  await expect(pageButtons(page)).toHaveCount(2);

  // a customer walks in and the phone closes the app: nothing is lost
  await page.goto('/admin/bill');
  await page.reload();
  await page.goto('/admin/stock/purchase/new');
  const drafts = page.getByRole('region', { name: 'Unfinished bills' });
  await expect(drafts).toContainText('2 pages');
  await drafts.getByRole('link', { name: /Gupta Distributors/ }).click();
  await expect(pageButtons(page)).toHaveCount(2);
  await expect(page.getByRole('combobox', { name: 'Supplier' })).toHaveValue(/.+/);

  page.on('dialog', (d) => void d.accept());
  await pageButtons(page).nth(1).click();
  await page.getByRole('button', { name: 'Delete page' }).click();
  await expect(pageButtons(page)).toHaveCount(1);
  await page.getByRole('button', { name: 'Save and finish later' }).click();
  await expect(page.getByRole('region', { name: 'Unfinished bills' })).toContainText('1 page');
  await page.getByRole('button', { name: 'Throw away this unfinished bill' }).click();
  await expect(page.getByRole('region', { name: 'Unfinished bills' })).toHaveCount(0);
  await expect.poll(async () => (await savedPages(page)).length).toBe(0); // its photos no longer take up space
});

test('uploads: a sideways picture is turned, a PDF with text is read without a picture, a scanned PDF becomes a picture', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (r) => { if (/^https?:/.test(r.url())) asked.push(r.url()); });
  await openDemo(page);
  await page.goto('/admin/stock/purchase/new');
  await expect(page.getByRole('button', { name: 'Upload bill' })).toBeVisible();
  const side = await billPicture(page, true);
  const up = await billPicture(page);
  await page.getByTestId('bill-upload').setInputFiles({ name: 'bill.jpg', mimeType: 'image/jpeg', buffer: side.jpeg });
  await expect(page.getByText(/Turned for you/)).toBeVisible();
  await page.getByRole('button', { name: 'Use this page' }).click();
  await expect(pageButtons(page)).toHaveCount(1);
  expect((await savedPages(page))[0]).toMatchObject({ kind: 'photo', w: 1200, h: 1600, turn: 1 });
  expect(asked.filter((u) => /pdfjs/.test(u))).toEqual([]); // the PDF reader is not downloaded until it is needed

  await page.getByTestId('bill-upload-more').setInputFiles([
    { name: 'whatsapp.pdf', mimeType: 'application/pdf', buffer: textPdf(LINES) },
    { name: 'scan.pdf', mimeType: 'application/pdf', buffer: Buffer.from(jpegToPdf(up.jpeg, up.w, up.h, 210)) },
  ]);
  await expect(pageButtons(page)).toHaveCount(3, { timeout: 30_000 });
  const [, text, scan] = await savedPages(page);
  expect(text).toMatchObject({ kind: 'pdf_text', h: 2800 });
  expect(text!.words).toEqual(LINES.join(' ').split(/\s+/));
  expect(scan).toMatchObject({ kind: 'pdf_scan', turn: 0, words: null });
  await expect(page.getByText('Text from PDF')).toBeVisible();

  // "Adjust corners" starts from where the page was cut before
  await pageButtons(page).first().click();
  await page.getByRole('button', { name: 'Adjust corners' }).click();
  await page.getByRole('button', { name: 'Turn', exact: true }).click();
  await page.getByRole('button', { name: 'Use this page' }).click();
  await expect.poll(async () => (await savedPages(page))[0]?.turn).toBe(2);

  // nothing was sent anywhere except our own site and the (local) cloud
  expect(asked.filter((u) => !/^http:\/\/(localhost:4173|127\.0\.0\.1:54329)\//.test(u))).toEqual([]);
});

test('files that cannot be opened say so, and the next file still works', async ({ page }) => {
  await openDemo(page);
  await page.goto('/admin/stock/purchase/new');
  const ok = await billPicture(page);
  await page.getByTestId('bill-upload').setInputFiles([
    { name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('this is not a pdf') },
    { name: 'good.pdf', mimeType: 'application/pdf', buffer: textPdf(LINES) }, // starts the unfinished bill; the rest must still follow
    { name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('this is not a picture') },
    { name: 'bill.jpg', mimeType: 'image/jpeg', buffer: ok.jpeg },
  ]);
  await expect(page.getByText(/This file cannot be opened as a picture/)).toBeVisible();
  await page.getByRole('button', { name: 'Use this page' }).click();
  await expect(pageButtons(page)).toHaveCount(2);
  await page.reload(); // the phone reloads the app: still the same bill
  await expect(pageButtons(page)).toHaveCount(2);
});

test('works without internet: photos always, PDFs after the first one', async ({ page, context }) => {
  await openDemo(page);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload(); // now under the service worker
  await page.goto('/admin/stock/purchase/new');
  const pic = await billPicture(page);
  const pdf = { name: 'a.pdf', mimeType: 'application/pdf', buffer: textPdf(LINES) };

  await context.setOffline(true);
  await page.getByTestId('bill-upload').setInputFiles({ name: 'bill.jpg', mimeType: 'image/jpeg', buffer: pic.jpeg });
  await page.getByRole('button', { name: 'Use this page' }).click();
  await expect(pageButtons(page)).toHaveCount(1);
  await page.getByTestId('bill-upload-more').setInputFiles(pdf);
  await expect(page.getByText(/needs internet the first time/)).toBeVisible();

  await context.setOffline(false);
  await page.reload();
  await page.getByTestId('bill-upload-more').setInputFiles(pdf);
  await expect(pageButtons(page)).toHaveCount(2, { timeout: 30_000 });
  await context.setOffline(true);
  await page.reload();
  await page.getByTestId('bill-upload-more').setInputFiles(pdf);
  await expect(pageButtons(page)).toHaveCount(3, { timeout: 30_000 });
});
