import { expect, test, type Page } from '@playwright/test';
import { resetCloud } from './cloudHelpers';

/**
 * Phase 2, both apps together against the local cloud (scripts/local-cloud.mjs):
 * the owner sets up the shop, links the cloud and opens the online shop; a customer browses,
 * searches in Hinglish, fills a cart, sees a price change, and sees the offline banner.
 */

test.beforeEach(resetCloud);

async function typePin(page: Page, pin: string) {
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'OK' }).click();
}

async function addItem(page: Page, o: { en: string; hi: string; kg?: boolean; price: string; mrp?: string; stock: string }) {
  await page.getByRole('link', { name: 'Items' }).click();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByLabel('Name (English)').fill(o.en);
  await page.getByLabel('Name (Hindi)').fill(o.hi);
  if (o.kg) await page.getByRole('radio', { name: 'kg' }).click();
  await page.getByLabel(/Regular price/).fill(o.price);
  if (o.mrp) await page.getByLabel('MRP (₹)').fill(o.mrp);
  await page.getByLabel('Stock now').fill(o.stock);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: o.en })).toBeVisible();
}

/** Open an owner screen by address. A fresh page load locks the app, so unlock it with the PIN. */
async function ownerGo(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByText('Enter PIN')).toBeVisible();
  await typePin(page, '2468');
}

async function syncNow(page: Page) {
  await ownerGo(page, '/admin/more/cloud');
  await page.getByRole('button', { name: 'Sync now' }).click();
  await expect(page.getByText(/^Synced: /)).toBeVisible();
}

test('owner opens the online shop; customer browses, searches, fills the cart, sees changes and offline', async ({ page, context }) => {
  // ---- Owner: new shop with two items
  await page.goto('/admin');
  await page.getByRole('button', { name: 'Set up my shop' }).click();
  await page.getByLabel('Shop phone number').fill('9876543210');
  await page.getByLabel(/UPI ID/).fill('chaman@ybl');
  await page.getByRole('button', { name: 'Next' }).click();
  await typePin(page, '2468');
  await typePin(page, '2468');
  await expect(page).toHaveURL(/\/admin\/bill$/);

  await addItem(page, { en: 'Basmati Rice', hi: 'बासमती चावल', kg: true, price: '120', stock: '20' });
  await addItem(page, { en: 'Toor Dal 1kg', hi: 'तूर दाल', price: '150', mrp: '165', stock: '30' });

  // ---- Owner: cloud account, backup file first, then link
  await page.getByRole('link', { name: 'More' }).click();
  await page.getByRole('link', { name: /Backup & cloud/ }).click();
  await page.getByRole('button', { name: 'New here? Create an account' }).click();
  await page.getByLabel('Email').fill('owner@example.com');
  await page.getByLabel(/Password/).fill('owner-pass-1');
  await page.getByRole('button', { name: 'Create owner account' }).click();
  await expect(page.getByText('Step 1: download a backup file first')).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download backup file' }).last().click(); // the one in step 1
  await download;
  await page.getByRole('button', { name: 'Start cloud backup' }).click();
  await expect(page.getByText('Cloud backup is on').first()).toBeVisible();

  // ---- Owner: online shop settings, orders on
  await ownerGo(page, '/admin/more/online');
  await page.getByRole('switch', { name: /Taking pickup orders now/ }).click();
  await expect(page.getByText('Orders are ON')).toBeVisible();

  // ---- Customer
  const shop = await context.newPage();
  await shop.goto('/shop/');
  await expect(shop.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(shop.getByText('Open now').or(shop.getByText('Closed now'))).toBeVisible();
  await expect(shop.getByText('not taking pickup orders')).toHaveCount(0);
  await shop.getByRole('link', { name: /Order for pickup/ }).click();

  // Hinglish search, no stock numbers anywhere
  const search = shop.getByRole('searchbox');
  await search.fill('chawal');
  await expect(shop.getByText('Basmati Rice')).toBeVisible();
  await expect(shop.getByText('Toor Dal 1kg')).toHaveCount(0);
  await search.fill('daal');
  await expect(shop.getByText('Toor Dal 1kg')).toBeVisible();
  await expect(shop.getByText('In stock').first()).toBeVisible();
  await expect(shop.getByText('MRP')).toBeVisible(); // ₹165 struck through
  await expect(shop.locator('body')).not.toContainText(/\b30\b|\b29\b/); // stock count never shown

  // Packed item: one tap; loose item: choose 500 g on its page
  await shop.getByRole('button', { name: 'Add Toor Dal 1kg to cart' }).click();
  await expect(shop.getByRole('button', { name: 'One more Toor Dal 1kg' })).toBeVisible();
  await search.fill('basmati');
  await shop.getByRole('link', { name: 'Add Basmati Rice to cart' }).click();
  await shop.getByRole('button', { name: /^500 g/ }).click();
  await expect(shop.getByText('Added to cart')).toBeVisible();

  await shop.getByRole('link', { name: /Cart/ }).click();
  await expect(shop.getByRole('heading', { name: 'Your cart' })).toBeVisible();
  await expect(shop.getByText('₹210', { exact: true }).first()).toBeVisible(); // 150 + 120 × 0.5
  await expect(shop.getByText('Has loose items')).toBeVisible();

  // Cart is kept on the phone
  await shop.reload();
  await expect(shop.getByText('Toor Dal 1kg')).toBeVisible();

  // ---- Owner raises a price; the customer's cart says so when it opens
  await ownerGo(page, '/admin/items');
  await page.getByRole('searchbox').fill('toor');
  await page.getByRole('link', { name: /Toor Dal 1kg/ }).click();
  await page.getByRole('button', { name: /Edit/ }).first().click();
  await page.getByLabel(/Regular price/).fill('160');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'Toor Dal 1kg' })).toBeVisible(); // saved: leaving sooner would stop the save
  await syncNow(page);

  await shop.reload();
  await expect(shop.getByText('Toor Dal 1kg: price went up from ₹150 to ₹160')).toBeVisible();
  await expect(shop.getByText('₹220', { exact: true }).first()).toBeVisible();

  // ---- Offline: banner, checkout blocked
  await context.setOffline(true);
  await expect(shop.getByText('You are offline, showing the last saved prices.')).toBeVisible();
  await expect(shop.getByRole('button', { name: /Choose pickup time/ })).toBeDisabled();
  await context.setOffline(false);
  await expect(shop.getByRole('button', { name: /Choose pickup time/ })).toBeEnabled();

  // ---- Owner switches orders off: customer sees the banner
  await ownerGo(page, '/admin/more/online');
  await page.getByRole('switch', { name: /Taking pickup orders now/ }).click();
  await expect(page.getByText('Orders are OFF')).toBeVisible();
  await shop.goto('/shop/');
  await expect(shop.getByText('The shop is not taking pickup orders right now.')).toBeVisible();

  // Hindi
  await shop.getByRole('button', { name: 'Switch to Hindi' }).click();
  await expect(shop.getByText('पिकअप के लिए ऑर्डर करें')).toBeVisible();
});
