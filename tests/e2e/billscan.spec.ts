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
async function billPicture(page: Page, sideways = false, upsideDown = false): Promise<{ jpeg: Buffer; w: number; h: number }> {
  const r = await page.evaluate(async ({ lines, sideways, upsideDown }) => {
    const [w, h] = sideways ? [1600, 1200] : [1200, 1600];
    const c = document.createElement('canvas');
    c.width = w!; c.height = h!;
    const x = c.getContext('2d')!;
    x.fillStyle = '#5b4030'; x.fillRect(0, 0, w!, h!);
    if (sideways) { x.translate(0, h!); x.rotate(-Math.PI / 2); }
    if (upsideDown) { x.translate(w!, h!); x.rotate(Math.PI); }
    x.fillStyle = '#f4f1ea'; x.fillRect(100, 100, 1000, 1400);
    x.fillStyle = '#222'; x.font = '34px sans-serif';
    for (let i = 0; i < 24; i++) x.fillText(lines[i % lines.length]!, 150, 200 + i * 52);
    const blob = await new Promise<Blob>((ok) => c.toBlob((b) => ok(b!), 'image/jpeg', 0.9));
    return { bytes: [...new Uint8Array(await blob.arrayBuffer())], w: w!, h: h! };
  }, { lines: LINES, sideways, upsideDown });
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

const pageText = async (page: Page, n: number) => {
  await pageButtons(page).nth(n).click();
  await page.getByText('What was read on this page').click();
  const text = await page.getByTestId('page-text').innerText();
  await page.getByRole('button', { name: 'Close' }).click();
  return text;
};
const times = (text: string, part: string) => text.split(part).length - 1;

test('reading: downloads the reader once, reads the words, turns an upside-down page, and works without internet', async ({ page, context }) => {
  test.setTimeout(180_000);
  const asked: string[] = [];
  context.on('request', (r) => { if (/^https?:/.test(r.url())) asked.push(r.url()); });
  await openDemo(page);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await page.goto('/admin/stock/purchase/new');
  const good = await billPicture(page), flipped = await billPicture(page, false, true);
  const add = async (jpeg: Buffer, count: number) => {
    await page.getByTestId(count === 1 ? 'bill-upload' : 'bill-upload-more').setInputFiles({ name: 'bill.jpg', mimeType: 'image/jpeg', buffer: jpeg });
    await page.getByRole('button', { name: 'Use this page' }).click();
    await expect(pageButtons(page)).toHaveCount(count);
  };
  await add(good.jpeg, 1);
  await add(flipped.jpeg, 2);
  await expect(page.getByText(/downloaded once \(4\.5 MB\)/)).toBeVisible();
  expect(asked.filter((u) => u.includes('/ocr/'))).toEqual([]); // nothing until the owner asks for it

  // no internet yet: says so, and the photos stay
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Read the bill' }).click();
  await expect(page.getByText(/reader could not be downloaded/)).toBeVisible();
  await context.setOffline(false);

  await page.getByRole('button', { name: 'Read the bill' }).click();
  await expect(page.getByRole('progressbar')).toBeVisible();
  await expect(page.getByText(/\d+ words read/)).toHaveCount(2, { timeout: 120_000 });
  await expect(page.getByText('Page 2 was upside down and has been turned.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Read the bill' })).toHaveCount(0);
  expect((await savedPages(page)).map((p) => p.turn)).toEqual([0, 2]);
  for (const n of [0, 1]) {
    const text = await pageText(page, n);
    // each is printed 4 times on the made-up bill
    for (const part of ['750.00', '528.00', '1278.00', 'PARLE']) expect(times(text, part), `page ${n + 1}: ${part}`).toBe(4);
    expect(text).toMatch(/PARLE G 800G 12 62\.50 750\.00/);
  }
  await check(page, 'read pages');
  expect(asked.filter((u) => !/^http:\/\/(localhost:4173|127\.0\.0\.1:54329)\//.test(u))).toEqual([]);

  // the next bill, without internet, after the app was closed
  await context.setOffline(true);
  await page.reload();
  await add(good.jpeg, 3);
  await expect(page.getByText(/downloaded once/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Read the bill' }).click();
  await expect(page.getByText(/\d+ words read/)).toHaveCount(3, { timeout: 120_000 });
});

/** A made-up GST bill with a proper table. `smudge`: an ink blot over one quantity. */
const gstBill = async (page: Page, smudge = false): Promise<Buffer> => Buffer.from(await page.evaluate(async (smudge) => {
  const c = document.createElement('canvas');
  c.width = 1700; c.height = 2200;
  const x = c.getContext('2d')!;
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.fillStyle = '#111';
  const put = (y: number, size: number, cells: [number, string, boolean?][]) => {
    x.font = `${size}px sans-serif`;
    for (const [at, text, right] of cells) { x.textAlign = right ? 'right' : 'left'; x.fillText(text, at, y); }
  };
  put(150, 56, [[550, 'Gupta Traders']]);
  put(230, 34, [[120, 'GSTIN 22AAAAA0000A1ZC'], [1050, 'Invoice No. GT-4811']]);
  put(290, 34, [[120, 'Buyer Chaman Kirana'], [1050, 'Date 21/08/2026']]);
  put(400, 32, [[120, 'Description'], [760, 'HSN'], [1030, 'Qty', true], [1270, 'Rate', true], [1390, 'GST', true], [1590, 'Amount', true]]);
  const items = [['PARLE G BISCUIT 800G', '19053100', '12', '62.50', '5%', '787.50'], ['TATA SALT 1KG', '25010020', '24', '22.00', '5%', '554.40'],
    ['GOOD DAY CASHEW 10/-', '19053100', '36', '8.64', '5%', '326.59'], ['MAGGI NOODLES 70G', '19023010', '48', '12.80', '5%', '645.12']];
  items.forEach((i, n) => put(480 + n * 60, 34, [[120, i[0]!], [760, i[1]!], [1030, i[2]!, true], [1050, 'Pcs'], [1270, i[3]!, true], [1390, i[4]!, true], [1590, i[5]!, true]]));
  if (smudge) { x.fillStyle = '#444'; x.fillRect(985, 508, 55, 44); x.fillStyle = '#111'; }
  put(800, 34, [[120, 'Round Off'], [1590, '0.39', true]]);
  put(870, 40, [[120, 'Grand Total'], [1590, '2314.00', true]]);
  const blob = await new Promise<Blob>((ok) => c.toBlob((b) => ok(b!), 'image/jpeg', 0.92));
  return [...new Uint8Array(await blob.arrayBuffer())];
}, smudge));

test('what was found: supplier, number, date, items and whether the sum is right; stock stays as it is', async ({ page }) => {
  test.setTimeout(180_000);
  await openDemo(page);
  await page.goto('/admin/stock/purchase/new');
  const stock = () => page.evaluate(() => new Promise<number>((ok) => {
    const r = indexedDB.open('chaman-kirana-demo');
    r.onsuccess = () => { const q = r.result.transaction('stock_movements').objectStore('stock_movements').count(); q.onsuccess = () => { r.result.close(); ok(q.result); }; };
  }));
  const before = await stock();
  await page.getByTestId('bill-upload').setInputFiles({ name: 'bill.jpg', mimeType: 'image/jpeg', buffer: await gstBill(page, true) });
  await page.getByRole('button', { name: 'Whole picture' }).click();
  await page.getByRole('button', { name: 'Use this page' }).click();
  await page.getByRole('button', { name: 'Read the bill' }).click();

  const found = page.getByTestId('bill-found');
  await expect(found).toBeVisible({ timeout: 120_000 });
  for (const text of ['Gupta Traders', '22AAAAA0000A1ZC', 'GT-4811', '4 items', 'The items add up to the total on the bill.', 'Stock does not change']) await expect(found).toContainText(text);
  await expect(found.getByRole('listitem')).toHaveCount(4);
  const salt = found.getByRole('listitem').nth(1);
  await expect(salt).toContainText('24 ');
  await expect(salt).toContainText('Worked out from the sum: quantity'); // it was under the ink
  await expect(found.getByRole('listitem').nth(0)).toContainText('787.50');
  await check(page, 'what was found');
  expect(await stock()).toBe(before);

  // the next page belongs to another bill
  await page.getByTestId('bill-upload-more').setInputFiles({ name: 'other.jpg', mimeType: 'image/jpeg', buffer: (await billPicture(page)).jpeg });
  await page.getByRole('button', { name: 'Use this page' }).click();
  await expect(found).toHaveCount(0); // not before every page has been read
  await page.getByRole('button', { name: 'Read the bill' }).click();
  await expect(found).toContainText('different bill numbers', { timeout: 120_000 });
});

test('which item is it: supplier added from the bill, items chosen once and recognised on the next bill', async ({ page }) => {
  test.setTimeout(180_000);
  await openDemo(page);
  const jpeg = await gstBill(page);
  const scan = async () => {
    await page.goto('/admin/stock/purchase/new');
    await page.getByTestId('bill-upload').setInputFiles({ name: 'bill.jpg', mimeType: 'image/jpeg', buffer: jpeg });
    await page.getByRole('button', { name: 'Whole picture' }).click();
    await page.getByRole('button', { name: 'Use this page' }).click();
    await page.getByRole('button', { name: 'Read the bill' }).click();
    await expect(page.getByTestId('bill-found')).toBeVisible({ timeout: 120_000 });
  };
  const line = (text: string) => page.getByTestId('bill-found').getByRole('listitem').filter({ hasText: text });
  const supplier = page.getByRole('combobox', { name: /^Supplier/ });
  await scan();
  await page.getByRole('button', { name: 'Add “Gupta Traders” as a new supplier' }).click();
  await expect(supplier.locator('option:checked')).toHaveText('Gupta Traders');

  const salt = line('TATA SALT 1KG');
  await expect(salt).not.toContainText('Found by its name'); // the shop has "Iodised Salt": the app asks
  await salt.getByRole('button').click();
  const sheet = page.getByRole('dialog', { name: 'Which item is this?' });
  await check(page, 'choosing an item');
  await sheet.getByRole('searchbox').fill('salt');
  await sheet.getByRole('list', { name: 'Search' }).getByRole('button', { name: /Iodised Salt 1 kg/ }).click();
  await expect(salt).toContainText('Iodised Salt 1 kg');
  await expect(salt).toContainText('You chose this');
  await line('GOOD DAY CASHEW').getByRole('button').click();
  await sheet.getByRole('button', { name: 'It is a new item' }).click();
  await expect(line('GOOD DAY CASHEW')).toContainText('Not in your list yet');
  await check(page, 'items matched');

  await page.reload(); // answers stay with the unfinished bill
  await expect(salt).toContainText('You chose this', { timeout: 20_000 });

  await scan(); // the next bill of the same supplier
  await expect(supplier.locator('option:checked')).toHaveText('Gupta Traders');
  await expect(salt).toContainText('You chose this before');
});

test('bill reader in settings: download, stop, language, remove; and stopping while a bill is read', async ({ page }) => {
  test.setTimeout(120_000);
  await openDemo(page);
  await page.goto('/admin/more');
  await page.getByRole('link', { name: /Bill reader/ }).click();
  const download = page.getByRole('button', { name: /^Download for use without internet \(4\.5 MB\)/ });
  await expect(download).toBeVisible();
  await check(page, 'bill reader');
  await download.click();
  await expect(page.getByText('Downloaded. Works without internet.')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'English + Hindi' }).click();
  await page.getByRole('button', { name: /^Download for use without internet \(1\.4 MB\)/ }).click();
  await expect(page.getByText('Downloaded. Works without internet.')).toBeVisible({ timeout: 60_000 });

  await page.goto('/admin/stock/purchase/new');
  const pic = await billPicture(page);
  await page.getByTestId('bill-upload').setInputFiles({ name: 'bill.jpg', mimeType: 'image/jpeg', buffer: pic.jpeg });
  await page.getByRole('button', { name: 'Use this page' }).click();
  await page.getByRole('button', { name: 'Read the bill' }).click();
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByRole('button', { name: 'Read the bill' })).toBeVisible();
  await expect.poll(() => page.workers().filter((w) => w.url().includes('/ocr/')).length).toBe(0); // the reader is really closed
  expect((await savedPages(page))[0]!.words).toBeNull();
  await page.getByRole('button', { name: 'Read the bill' }).click(); // Hindi + English
  await expect(page.getByText(/\d+ words read/)).toBeVisible({ timeout: 90_000 });
  expect(await pageText(page, 0)).toContain('750.00');

  await page.goto('/admin/more/reader');
  await page.getByRole('button', { name: 'Remove from this phone' }).click();
  await expect(page.getByRole('button', { name: /\(5\.8 MB\)/ })).toBeVisible();
});
