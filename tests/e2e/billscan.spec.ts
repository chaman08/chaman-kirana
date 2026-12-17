import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { jpegToPdf } from '../../src/lib/pdf';
import { resetCloud } from './cloudHelpers';
import { openDemo, wedgeScan } from './helpers';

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

/** How much is stored, in the tables that a purchase changes. */
const stored = (page: Page) => page.evaluate(() => new Promise<Record<string, number>>((ok) => {
  const r = indexedDB.open('chaman-kirana-demo');
  r.onsuccess = () => {
    const names = ['purchases', 'purchase_items', 'stock_movements', 'products', 'purchase_images', 'bill_pages'], out: Record<string, number> = {};
    const t = r.result.transaction(names);
    for (const n of names) { const q = t.objectStore(n).count(); q.onsuccess = () => { out[n] = q.result; }; }
    t.oncomplete = () => { r.result.close(); ok(out); };
  };
}));
const review = (page: Page) => page.getByTestId('bill-review');
const card = (page: Page, text: string) => review(page).getByRole('listitem').filter({ hasText: text });
const supplierBox = (page: Page) => page.getByRole('combobox', { name: /^Supplier/ });
const footer = (page: Page) => page.getByTestId('review-footer');
const confirmButton = (page: Page) => page.getByRole('button', { name: 'Save and add to stock' });
const sheet = (page: Page) => page.getByRole('dialog', { name: 'Which item is this?' });

async function scanBill(page: Page, jpeg: Buffer): Promise<void> {
  await page.goto('/admin/stock/purchase/new');
  await page.getByTestId('bill-upload').setInputFiles({ name: 'bill.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  await page.getByRole('button', { name: 'Whole picture' }).click();
  await page.getByRole('button', { name: 'Use this page' }).click();
  await page.getByRole('button', { name: 'Read the bill' }).click();
  await expect(review(page)).toBeVisible({ timeout: 120_000 });
}

test('checking the bill: what was read, totals, a second bill mixed in; stock stays as it is', async ({ page }) => {
  test.setTimeout(180_000);
  await openDemo(page);
  const before = await stored(page);
  await scanBill(page, await gstBill(page, true));
  await expect(page.getByLabel('Bill number')).toHaveValue('GT-4811');
  await expect(page.getByLabel('Bill date')).toHaveValue('2026-08-21');
  await expect(page.getByLabel('Total on the bill')).toHaveValue('2314');
  await expect(review(page)).toContainText('22AAAAA0000A1ZC');
  await expect(review(page)).toContainText('4 items');
  await expect(footer(page)).toContainText('₹2,313.61');
  await expect(footer(page)).toContainText('₹0.39');
  await expect(confirmButton(page)).toBeDisabled();
  const salt = card(page, 'TATA SALT 1KG');
  await expect(salt).toContainText('24 ');
  await expect(salt).toContainText('Worked out from the sum: quantity'); // it was under the ink
  await expect(card(page, 'PARLE G BISCUIT')).toContainText('787.50');
  await salt.getByRole('button', { name: 'This line on the bill' }).click(); // enlarges
  await expect(salt.getByRole('group', { name: 'This line on the bill' })).toBeVisible();
  await check(page, 'checking the bill');

  // the next page belongs to another bill
  await page.getByTestId('bill-upload-more').setInputFiles({ name: 'other.jpg', mimeType: 'image/jpeg', buffer: (await billPicture(page)).jpeg });
  await page.getByRole('button', { name: 'Use this page' }).click();
  await expect(review(page)).toHaveCount(0); // not before every page has been read
  await page.getByRole('button', { name: 'Read the bill' }).click();
  await expect(review(page)).toContainText('different bill numbers', { timeout: 120_000 });
  expect(await stored(page)).toEqual({ ...before, bill_pages: 2 });
});

test('photo to stock: check, correct, close the app, go on, save; the next bill is recognised and a double one is stopped', async ({ page, context }) => {
  test.setTimeout(240_000);
  await openDemo(page);
  const jpeg = await gstBill(page), before = await stored(page);
  await scanBill(page, jpeg);
  await page.getByRole('button', { name: 'Add “Gupta Traders” as a new supplier' }).click();
  await expect(supplierBox(page).locator('option:checked')).toHaveText('Gupta Traders');

  // an item that is in the list under another name
  const salt = card(page, 'TATA SALT 1KG');
  await expect(salt).not.toContainText('Found by its name');
  await salt.getByRole('button', { name: 'Choose' }).click();
  await check(page, 'choosing an item');
  await sheet(page).getByRole('searchbox').fill('salt');
  await sheet(page).getByRole('list', { name: 'Search' }).getByRole('button', { name: /Iodised Salt 1 kg/ }).click();
  await expect(salt).toContainText('You chose this');
  await expect(salt).toContainText('₹23.10 each with GST');

  // the bill is in cases: 12 cases, and the app asks what is in one
  const parle = card(page, 'PARLE G BISCUIT');
  await parle.getByRole('button', { name: 'New item' }).click();
  await parle.getByRole('button', { name: 'Edit' }).click();
  await parle.getByLabel('Unit on the bill').selectOption('case');
  await expect(parle).toContainText('Enter how many.');
  await parle.getByLabel('How many pcs are in 1 case?').fill('10');
  await expect(parle).toContainText('= 120 pcs');
  await parle.getByLabel('MRP').fill('8');
  await parle.getByLabel('Name of the new item').fill('Parle-G Biscuit 80 g');
  await check(page, 'correcting a line');

  // the app is closed and opened again: nothing is lost
  await page.goto('/admin/stock/purchases');
  await page.getByRole('link', { name: /Gupta Traders/ }).first().click();
  await expect(parle).toContainText('= 120 pcs', { timeout: 20_000 });
  await expect(parle).toContainText('Parle-G Biscuit 80 g');
  await expect(salt).toContainText('You chose this');

  for (const name of ['GOOD DAY CASHEW', 'MAGGI NOODLES']) {
    const c = card(page, name);
    if (await c.getByRole('button', { name: 'New item' }).count()) await c.getByRole('button', { name: 'New item' }).click();
  }
  await expect(review(page)).toContainText('all checked');
  await page.getByRole('radio', { name: 'Paid a part' }).click();
  await page.getByLabel('Paid now').fill('1000');
  await expect(review(page)).toContainText('₹1,314.00');
  await check(page, 'ready to save');
  expect(await stored(page)).toEqual({ ...before, bill_pages: 1 }); // still nothing in stock

  await context.setOffline(true); // saving needs no internet
  await confirmButton(page).click();
  await expect(page.getByText('Purchase saved. Stock is updated.')).toBeVisible();
  await expect(page.getByText('GT-4811')).toBeVisible();
  await expect(page.getByText('Parle-G Biscuit 80 g')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Bill, page 1' })).toBeVisible();
  await check(page, 'saved purchase');
  await context.setOffline(false);
  const after = await stored(page);
  expect(after).toMatchObject({ purchases: before.purchases! + 1, purchase_items: before.purchase_items! + 4, stock_movements: before.stock_movements! + 4, purchase_images: 1, bill_pages: 0 });

  await page.goto('/admin/stock/suppliers');
  await page.getByRole('link', { name: /Gupta Traders/ }).click();
  await expect(page.getByTestId('supplier-owed')).toHaveText('₹1,314.00');

  // the same bill again, by mistake: everything is recognised, and the app says so
  await scanBill(page, jpeg);
  await expect(supplierBox(page).locator('option:checked')).toHaveText('Gupta Traders');
  await expect(review(page)).toContainText('all checked');
  await expect(salt).toContainText('You chose this before');
  await page.getByRole('radio', { name: 'Paid', exact: true }).click();
  await expect(review(page).getByRole('alert')).toContainText('You have already saved a bill like this.');
  await expect(confirmButton(page)).toBeDisabled();
  await check(page, 'double bill');
  expect(await stored(page)).toEqual({ ...after, bill_pages: 1 });
});

test('a wrong line can be left out, a missing one added, and a discount on the bill explained', async ({ page }) => {
  test.setTimeout(180_000);
  await openDemo(page);
  await scanBill(page, await gstBill(page));
  await page.getByRole('button', { name: 'Add “Gupta Traders” as a new supplier' }).click();
  for (const name of ['PARLE G BISCUIT', 'TATA SALT', 'GOOD DAY CASHEW']) await card(page, name).getByRole('button', { name: 'Leave out' }).click();
  await expect(review(page)).toContainText('Left out: 3');
  await page.getByText('Left out: 3').click();
  await page.getByRole('button', { name: 'Put back' }).nth(1).click();
  await expect(card(page, 'TATA SALT')).toBeVisible();
  await card(page, 'TATA SALT').getByRole('button', { name: 'Leave out' }).click();

  await page.getByRole('button', { name: 'Add a missing item' }).click();
  const add = page.getByRole('dialog', { name: 'Add a missing item' });
  await add.getByRole('searchbox').fill('salt');
  await add.getByRole('list', { name: 'Search' }).getByRole('button', { name: /Iodised Salt 1 kg/ }).click();
  const salt = card(page, 'Iodised Salt 1 kg');
  await salt.getByLabel('Quantity on the bill').fill('10');
  await salt.getByLabel('Rate on the bill').fill('20');
  await expect(salt).toContainText('₹200.00');
  const maggi = card(page, 'MAGGI NOODLES');
  if (await maggi.getByRole('button', { name: 'New item' }).count()) await maggi.getByRole('button', { name: 'New item' }).click();

  await page.getByLabel('Total on the bill').fill('800'); // 645.12 + 200 (or 210 with GST) is more
  await page.getByRole('radio', { name: 'Not paid yet' }).click();
  await expect(footer(page)).toContainText('The totals do not match yet');
  await page.getByRole('button', { name: 'It is a discount on the bill' }).click();
  await expect(confirmButton(page)).toBeEnabled();
  await confirmButton(page).click();
  await expect(page.getByText('Round-off, discount or charge')).toBeVisible();
  await expect(page.getByText('₹800.00').first()).toBeVisible();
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

/** A tall made-up photo of a pack. */
const packPhoto = async (page: Page): Promise<Buffer> => Buffer.from(await page.evaluate(async () => {
  const c = document.createElement('canvas');
  c.width = 1200; c.height = 1600;
  const x = c.getContext('2d')!;
  for (let i = 0; i < 400; i++) { x.fillStyle = `hsl(${(i * 47) % 360} 70% 50%)`; x.fillRect((i * 131) % 1200, (i * 97) % 1600, 160, 120); }
  const blob = await new Promise<Blob>((ok) => c.toBlob((b) => ok(b!), 'image/jpeg', 0.9));
  return [...new Uint8Array(await blob.arrayBuffer())];
}));
const photos = (page: Page) => page.evaluate(() => new Promise<{ type: string; size: number; side: number[]; off: boolean; attached: boolean }[]>((ok) => {
  const r = indexedDB.open('chaman-kirana-demo');
  r.onsuccess = () => {
    const q = r.result.transaction('product_photos').objectStore('product_photos').getAll();
    q.onsuccess = async () => {
      r.result.close();
      ok(await Promise.all((q.result as { blob: Blob; off: boolean; product_id: string | null }[]).map(async (p) => {
        const b = await createImageBitmap(p.blob);
        return { type: p.blob.type, size: p.blob.size, side: [b.width, b.height], off: p.off, attached: !!p.product_id };
      })));
    };
  };
}));

test('new items: barcode, looked-up name, photo, own code; one is really an old item; the rest later', async ({ page }) => {
  test.setTimeout(240_000);
  const EAN = '8901234567890', asked: string[] = [];
  await openDemo(page);
  const pack = await packPhoto(page);
  await page.route(/open(food|products|beauty)facts\.org/, async (route) => {
    const url = route.request().url();
    asked.push(url);
    const cors = { 'access-control-allow-origin': '*' };
    if (url.includes('images.')) return route.fulfill({ contentType: 'image/jpeg', headers: cors, body: pack });
    if (url.includes(EAN)) return route.fulfill({ json: { status: 1, product: { product_name: 'Glucose Biscuit', brands: 'Parle', quantity: '800 g', image_front_url: 'https://images.openfoodfacts.org/images/a.400.jpg' } }, headers: cors });
    return route.fulfill({ status: 404, json: { status: 0 }, headers: cors });
  });
  // an item of the shop with a barcode, under a name that the bill does not use
  await page.goto('/admin/items/new?barcode=4006381333931');
  await page.getByLabel('Name (English)').fill('Kaju Cookies Small');
  await page.getByLabel(/^Regular price/).fill('10');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Kaju Cookies Small' })).toBeVisible();

  await scanBill(page, await gstBill(page));
  await page.getByRole('button', { name: 'Add “Gupta Traders” as a new supplier' }).click();
  for (const name of ['PARLE G BISCUIT', 'TATA SALT 1KG', 'GOOD DAY CASHEW', 'MAGGI NOODLES']) {
    const c = card(page, name);
    if (await c.getByRole('button', { name: 'New item' }).count()) await c.getByRole('button', { name: 'New item' }).click();
    else { await c.getByRole('button', { name: /Change/ }).click(); await sheet(page).getByRole('button', { name: /new item/i }).click(); }
  }
  await page.getByRole('button', { name: 'Set up new items (4)' }).click();
  const setup = page.getByTestId('setup');
  const dialog = (n: number) => page.getByRole('dialog', { name: `New item ${n} of 4` });

  // 1: barcode, name and photo from the open database
  await expect(dialog(1)).toBeVisible();
  await expect(setup.getByLabel('Category').locator('option:checked')).toHaveText('Biscuits & Snacks');
  await check(page, 'new item');
  await setup.getByLabel('Type the barcode').fill('8901234567894');
  await setup.getByRole('button', { name: 'Use', exact: true }).click();
  await expect(page.getByText(/typing mistake/)).toBeVisible();
  await setup.getByLabel('Type the barcode').fill(EAN);
  await setup.getByRole('button', { name: 'Use', exact: true }).click();
  await expect(setup.getByTestId('setup-found')).toContainText('Data from Open Food Facts');
  await setup.getByRole('button', { name: 'Use this name' }).click();
  await expect(setup.getByLabel('Name', { exact: true })).toHaveValue('Parle Glucose Biscuit 800 g');
  await setup.getByRole('button', { name: 'Use this photo' }).click();
  await page.getByRole('button', { name: 'Use photo' }).click();
  await expect(setup.getByRole('img', { name: 'Photo of the item' })).toBeVisible();
  await expect(setup).toContainText('Photo: Open Food Facts');
  await check(page, 'new item with suggestion');
  await setup.getByLabel('MRP').fill('80');
  await setup.getByLabel('Selling price').fill('90');
  await setup.getByRole('button', { name: 'Done, next item' }).click();
  await expect(setup).toContainText('More than the MRP');
  await setup.getByLabel('Selling price').fill('78');
  await setup.getByRole('button', { name: 'Done, next item' }).click();

  // 2: own photo, moved and enlarged; our own code
  await expect(dialog(2)).toBeVisible();
  await setup.getByTestId('setup-photo').setInputFiles({ name: 'pack.jpg', mimeType: 'image/jpeg', buffer: pack });
  const crop = page.getByTestId('crop');
  await expect(crop.locator('img')).toBeVisible();
  await check(page, 'photo to a square');
  await crop.focus();
  await page.keyboard.press('ArrowDown');
  await page.getByRole('slider').fill('2');
  await page.getByRole('button', { name: 'Use photo' }).click();
  await setup.getByRole('switch', { name: /Make our own code/ }).click();
  await setup.getByRole('button', { name: 'Done, next item' }).click();

  // 3: its barcode belongs to something the shop already has
  await expect(dialog(3)).toBeVisible();
  await setup.getByLabel('Type the barcode').fill(EAN);
  await setup.getByRole('button', { name: 'Use', exact: true }).click();
  await expect(setup.getByRole('alert')).toContainText('another line of this bill: Parle Glucose Biscuit 800 g');
  await setup.getByLabel('Type the barcode').fill('4006381333931');
  await setup.getByRole('button', { name: 'Use', exact: true }).click();
  await setup.getByRole('button', { name: 'Yes, it is Kaju Cookies Small' }).click();

  // 4: later
  await expect(dialog(4)).toBeVisible();
  await setup.getByRole('button', { name: 'Finish later' }).click();
  await expect(card(page, 'GOOD DAY CASHEW')).toContainText('Kaju Cookies Small');
  await expect(card(page, 'PARLE G BISCUIT')).toContainText(`Details done · ${EAN}`);
  await expect(page.getByRole('button', { name: 'Set up new items (1)' })).toBeVisible();

  // closed and opened again: photos and barcode are still there
  await page.reload();
  await expect(card(page, 'PARLE G BISCUIT')).toContainText(`Details done · ${EAN}`, { timeout: 20_000 });
  await page.getByRole('radio', { name: 'Paid', exact: true }).click();
  await confirmButton(page).click();
  await expect(page.getByText('Purchase saved. Stock is updated.')).toBeVisible();
  expect((await photos(page)).sort((a, b) => Number(a.off) - Number(b.off))).toEqual([false, true].map((off) => ({ type: 'image/webp', size: expect.any(Number), side: [480, 480], off, attached: true })));
  for (const p of await photos(page)) expect(p.size).toBeLessThanOrEqual(60_000);
  // one barcode was asked once; the other one belonged to the shop already
  expect(asked.filter((u) => u.includes(EAN))).toHaveLength(1);

  // the one left for later
  await expect(page.getByText('New items that still need details: 1')).toBeVisible();
  await page.goto('/admin/stock');
  await page.getByRole('link', { name: /Needs details/ }).click();
  await check(page, 'needs details');
  await page.getByRole('button', { name: /Maggi Noodles/ }).click();
  await expect(setup).toBeVisible();
  await setup.getByLabel('Selling price').fill('13');
  await setup.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByText('Nothing to finish. All items have their details.')).toBeVisible();

  // stickers are waiting: one for each of the 24
  await page.goto('/admin/items/labels');
  await expect(page.getByRole('button', { name: 'Print 24 labels' })).toBeVisible();
  await page.getByLabel(/^Copies: Tata Salt/i).fill('5');
  await expect(page.getByRole('button', { name: 'Print 5 labels' })).toBeVisible();
  await check(page, 'labels');
  await page.getByRole('button', { name: 'Printed. Empty the list' }).click();
  await expect(page.getByRole('button', { name: 'Print 0 labels' })).toBeDisabled();
});

/** Handwriting: lines that look like writing, with no words in them. */
const scribble = async (page: Page) => Buffer.from(await page.evaluate(async () => {
  const c = document.createElement('canvas');
  c.width = 1200; c.height = 1600;
  const x = c.getContext('2d')!;
  x.fillStyle = '#fff'; x.fillRect(0, 0, 1200, 1600);
  x.strokeStyle = '#223'; x.lineWidth = 3;
  for (let row = 0; row < 9; row++) {
    x.beginPath();
    for (let i = 0; i < 900; i++) x.lineTo(130 + i + 22 * Math.sin(i / 9 + row), 240 + row * 130 + 26 * Math.sin(i / 13 + row * 2) * Math.cos(i / 31));
    x.stroke();
  }
  const blob = await new Promise<Blob>((ok) => c.toBlob((b) => ok(b!), 'image/jpeg', 0.9));
  return [...new Uint8Array(await blob.arrayBuffer())];
}));
const pinned = (page: Page) => page.getByTestId('pinned-bill');
const usual = (page: Page) => page.getByRole('region', { name: 'Often bought from Sharma Grain Traders' });
const qty = (page: Page) => page.getByRole('textbox', { name: 'Qty' });

test('a bill that cannot be read: type it with the photo at the top, close the app, go on, save', async ({ page, context }) => {
  test.setTimeout(240_000);
  await openDemo(page);
  const before = await stored(page);
  await page.goto('/admin/stock/purchase/new');
  await page.getByTestId('bill-upload').setInputFiles({ name: 'hand.jpg', mimeType: 'image/jpeg', buffer: await scribble(page) });
  await page.getByRole('button', { name: 'Whole picture' }).click();
  await page.getByRole('button', { name: 'Use this page' }).click();
  await expect(page.getByRole('button', { name: 'Type it yourself' })).toBeVisible(); // also without trying to read it

  // the reader does not work: it was never downloaded, and there is no internet
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Read the bill' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Couldn’t read this bill' })).toBeVisible({ timeout: 60_000 });
  await check(page, 'could not read');

  // the reader works, but there is nothing to read
  await context.setOffline(false);
  await page.getByRole('button', { name: 'Read the bill' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Couldn’t read this bill' })).toBeVisible({ timeout: 120_000 });
  await expect(pinned(page).getByRole('img', { name: 'Bill, page 1' })).toBeVisible();

  await wedgeScan(page, '8900000001125');
  await expect(qty(page)).toBeFocused();
  await qty(page).fill('10');
  await wedgeScan(page, '8901234567890'); // not in the list
  const add = page.getByRole('dialog', { name: 'Add new item' });
  await add.getByRole('textbox', { name: /Name/ }).first().fill('Local Papad');
  await expect(add.getByRole('textbox', { name: /stock/i })).toHaveCount(0); // it would count twice
  await add.getByRole('textbox', { name: /Regular price/ }).fill('40');
  await add.getByRole('button', { name: 'Save' }).click();
  await expect(qty(page)).toHaveCount(2);
  await expect(qty(page).first()).toBeFocused();
  await qty(page).first().fill('5');
  await page.getByRole('textbox', { name: /Cost ₹/ }).first().fill('30');
  // the photo stays in sight while typing further down
  await page.getByRole('button', { name: 'Save purchase' }).scrollIntoViewIfNeeded();
  await expect(pinned(page)).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Save purchase' })).toBeInViewport();
  await check(page, 'typing with the bill at the top');
  await expect(page.getByTestId('purchase-total')).toHaveText('₹2,600.00');

  // the phone closes the app
  await page.goto('/admin/bill');
  await page.goto('/admin/stock/purchases');
  await expect(page.getByRole('region', { name: 'Unfinished bills' })).toContainText('2 items typed');
  await page.getByRole('region', { name: 'Unfinished bills' }).getByRole('link').click();
  await expect(page.getByTestId('purchase-total')).toHaveText('₹2,600.00');
  await expect(pinned(page)).toBeVisible();
  expect(await stored(page)).toEqual({ ...before, products: before.products! + 1, bill_pages: 1 });
  await page.getByRole('button', { name: 'Photos of this bill' }).click();
  await expect(page.getByRole('button', { name: 'Read the bill' })).toHaveCount(0); // reading now would mix two ways
  await page.getByRole('button', { name: 'Go on typing' }).click();

  await page.getByRole('button', { name: 'Save purchase' }).click();
  await expect(page.getByText('Purchase saved, stock updated')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Unfinished bills' })).toHaveCount(0);
  expect(await stored(page)).toMatchObject({ purchases: before.purchases! + 1, purchase_items: before.purchase_items! + 2, purchase_images: 1, bill_pages: 0 });
  await page.getByRole('link', { name: /₹2,600.00/ }).click();
  await expect(page.getByRole('img', { name: 'Bill, page 1' })).toBeVisible();
});

test('repeat the last purchase, items this supplier usually brings, a photo added later, and cancelling', async ({ page }) => {
  await openDemo(page);
  await page.goto('/admin/stock/purchase/new');
  const supplier = page.getByRole('combobox', { name: /^Supplier/ });
  await supplier.selectOption({ label: 'Sharma Grain Traders' });
  await page.getByLabel('Supplier bill no.').fill('SGT-1');
  await wedgeScan(page, '8900000001125');
  await qty(page).fill('10');
  await page.getByRole('searchbox', { name: /Add item/ }).fill('toor');
  await page.getByRole('list', { name: 'Search' }).getByRole('button', { name: /Toor Dal/ }).click();
  await expect(qty(page)).toHaveCount(2);
  await qty(page).first().fill('25');
  await page.getByRole('textbox', { name: /Cost ₹/ }).first().fill('142');
  await page.getByRole('textbox', { name: 'Paid now' }).fill('0');
  await page.getByRole('button', { name: 'Save purchase' }).click();
  await expect(page.getByText('Purchase saved, stock updated')).toBeVisible();
  const before = await stored(page);

  // again, from the supplier
  await page.goto('/admin/stock/purchase/new');
  await supplier.selectOption({ label: 'Sharma Grain Traders' });
  await expect(usual(page)).toContainText('last time 25 kg × ₹142.00');
  await check(page, 'what this supplier usually brings');
  await usual(page).getByRole('button', { name: /Toor Dal/ }).click();
  await expect(qty(page)).toBeFocused();
  await expect(page.getByRole('textbox', { name: /Cost ₹/ })).toHaveValue('142');
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('button', { name: /^Repeat last purchase/ }).click();
  await expect(page.getByTestId('purchase-total')).toHaveText('₹6,000.00');
  await page.getByLabel('Supplier bill no.').fill('sgt 1');
  let asked = '';
  page.once('dialog', (d) => { asked = d.message(); void d.dismiss(); });
  await page.getByRole('button', { name: 'Save purchase' }).click();
  await expect.poll(() => asked).toContain('already saved a bill like this');
  expect((await stored(page)).purchases).toBe(before.purchases);
  await page.goto('/admin/stock/purchases');
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Throw away this unfinished bill' }).click();

  // a photo for a purchase that is already saved
  await page.getByRole('link', { name: /SGT-1/ }).click();
  await page.getByTestId('attach-photo').setInputFiles({ name: 'bill.jpg', mimeType: 'image/jpeg', buffer: (await billPicture(page)).jpeg });
  await expect(page.getByRole('img', { name: 'Bill, page 1' })).toBeVisible();

  await page.getByRole('button', { name: 'Cancel this purchase' }).click();
  const sure = page.getByRole('dialog', { name: 'Cancel this purchase?' });
  await expect(sure.getByRole('button', { name: 'Yes, cancel it' })).toBeDisabled();
  await sure.getByRole('radio', { name: 'Entered twice' }).click();
  await check(page, 'cancelling');
  await sure.getByRole('button', { name: 'Yes, cancel it' }).click();
  await expect(page.getByText('Reason: Entered twice')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel this purchase' })).toHaveCount(0);
  await check(page, 'cancelled purchase');
  expect(await stored(page)).toMatchObject({ purchases: before.purchases!, purchase_items: before.purchase_items!, stock_movements: before.stock_movements! + 2 });

  await page.goto('/admin/stock/purchases');
  await expect(page.getByRole('link', { name: /SGT-1/ })).toContainText('Cancelled');
  await page.goto('/admin/stock/suppliers');
  await page.getByRole('link', { name: /Sharma Grain Traders/ }).click();
  await expect(page.getByTestId('supplier-owed')).toHaveText('₹0.00');
  await page.goto('/admin/items');
  await page.getByRole('searchbox').fill('toor');
  await page.getByRole('link', { name: /Toor Dal/ }).click();
  await expect(page.getByText('18 kg', { exact: true })).toBeVisible(); // as before
});
