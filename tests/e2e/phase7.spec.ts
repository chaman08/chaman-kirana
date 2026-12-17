import { deflateSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { addPacked, checkout, customerPhone, ownerGo, ownerSetupWithCloud, resetCloud, setOrdersOn, syncNow } from './cloudHelpers';

/**
 * Phase 7: product photo from the owner's phone to the customer app, an online order in the phone's reports
 * ("where sales came from") and in the online report, and the printable posters.
 */
test.beforeEach(resetCloud);

// A small real PNG (2 × 2 orange pixels), as if picked from the phone's gallery. Built here so it is surely valid.
function png2x2(): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.from(type, 'ascii'); const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, c]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.from([0, 0xf9, 0x73, 0x16, 0xf9, 0x73, 0x16]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat([row, row]))), chunk('IEND', Buffer.alloc(0))]);
}
const PNG = png2x2();

test('photo, online sales in reports, online report, posters', async ({ page, browser }) => {
  test.setTimeout(240_000);
  await ownerSetupWithCloud(page, [{ en: 'Toor Dal 1kg', hi: 'तूर दाल', price: '150', stock: '30' }]);
  await setOrdersOn(page, true);

  // ---- Photo
  await ownerGo(page, '/admin/items');
  await page.getByRole('link', { name: /Toor Dal 1kg/ }).click();
  await expect(page.getByRole('heading', { name: 'Photo for the customer app' })).toBeVisible();
  await page.getByLabel('Take or choose photo').setInputFiles({ name: 'dal.png', mimeType: 'image/png', buffer: PNG });
  await page.getByRole('button', { name: 'Use photo' }).click();
  await expect(page.getByText('Photo saved. Customers see it after the next sync.')).toBeVisible();
  const ownerImg = page.getByTestId('ph-img');
  await expect(ownerImg).toBeVisible();
  await expect.poll(() => ownerImg.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBe(2);
  await syncNow(page);

  const shop = await customerPhone(browser);
  await shop.goto('/shop/catalogue');
  const thumb = shop.locator('img[src*="/storage/v1/object/public/product-images/"]').first();
  await expect(thumb).toBeVisible();
  await expect.poll(() => thumb.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBe(2);

  // ---- An online order, collected
  await addPacked(shop, 'daal', 'Toor Dal 1kg', 2);
  const code = await checkout(shop, { name: 'Asha Verma', phone: '9812345678' });
  await ownerGo(page, '/admin/orders');
  await page.getByRole('link', { name: /P-\d{6}-001/ }).click();
  await page.getByRole('button', { name: 'Accept' }).click();
  await page.getByRole('button', { name: 'Start packing' }).click();
  await page.getByRole('button', { name: 'Mark ready' }).click();
  await expect(page.getByRole('button', { name: 'Customer is here: collect' })).toBeVisible();
  await page.getByRole('button', { name: 'Customer is here: collect' }).click();
  await expect(page.getByRole('button', { name: "Scan the customer's pickup QR" })).toBeVisible();
  await page.getByLabel('Pickup code the customer tells you').fill(code);
  await page.getByRole('button', { name: /Collect ₹300 and make bill/ }).click();
  await expect(page.getByText(/Collected\. Bill CK-\d{6}-W001 made\./)).toBeVisible();

  // ---- Phone reports: online sales counted and shown apart from the counter
  await expect(async () => {
    await ownerGo(page, '/admin/reports');
    await expect(page.getByTestId('rep-source')).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 40_000 });
  await expect(page.getByTestId('rep-source')).toContainText('Online pickup orders');
  await expect(page.getByTestId('rep-source')).toContainText('₹300.00');

  // ---- Online report
  await page.getByRole('link', { name: /Online orders report/ }).click();
  await expect(page.getByTestId('onr-pickup')).toContainText('Collected or delivered1');
  await expect(page.getByTestId('onr-pickup')).toContainText('₹300.00');
  await expect(page.getByText('1 customers bought online')).toBeVisible();
  await expect(page.getByText('Toor Dal 1kg')).toBeVisible();
  await expect(page.getByText('Nothing left behind. 👍')).toBeVisible();

  // ---- Posters
  await ownerGo(page, '/admin/more/online');
  await expect(page.getByText('Print posters (A4)')).toBeVisible();
  // only the "order from home" poster while scan & pay is off
  await page.getByRole('button', { name: 'Print posters (A4)' }).click();
  await expect(page.getByRole('button', { name: 'Print 1 posters' })).toBeVisible();
  await expect(page.getByText(/Scan & pay is switched off/)).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('switch', { name: /Allow scan & pay in store/ }).click();
  await page.getByRole('button', { name: 'Save online shop settings' }).click();
  await expect(page.getByTestId('on.qrPoster')).toBeVisible();
  await page.getByRole('button', { name: 'Print posters (A4)' }).click();
  await expect(page.getByRole('heading', { name: 'Print posters' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Print 2 posters' })).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  const sheet = page.getByTestId('poster-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('.poster')).toHaveCount(2);
  await expect(sheet.locator('.poster[data-kind="order"]')).toContainText('घर बैठे ऑर्डर करें');
  await expect(sheet.locator('.poster[data-kind="order"]')).toContainText('http://localhost:4173/shop/');
  await expect(sheet.locator('.poster[data-kind="scan"]')).toContainText('/shop/?in_store=1&t=');
  await expect(sheet.locator('.poster svg')).toHaveCount(2);
  await page.emulateMedia({ media: 'screen' });
  // switching one off prints only the other
  await page.getByRole('switch', { name: /Scan & pay in store/ }).click();
  await expect(page.getByRole('button', { name: 'Print 1 posters' })).toBeVisible();
});
