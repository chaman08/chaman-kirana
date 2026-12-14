import { expect, type Browser, type Page } from '@playwright/test';

/** Owner and customer steps shared by the online-shop tests (both apps against scripts/local-cloud.mjs). */

/** Start each test with an empty cloud (only the local test cloud has this). */
export async function resetCloud() {
  const res = await fetch('http://127.0.0.1:54329/__local/reset', { method: 'POST', headers: { apikey: 'local-anon-key' } });
  if (!res.ok) throw new Error(`cloud reset failed: ${res.status}`);
}

export async function typePin(page: Page, pin: string) {
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'OK' }).click();
}

/** Open an owner screen by address. A fresh page load locks the app, so unlock it with the PIN. */
export async function ownerGo(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByText('Enter PIN')).toBeVisible();
  await typePin(page, '2468');
}

export async function addItem(page: Page, o: { en: string; hi: string; kg?: boolean; price: string; mrp?: string; stock: string; barcode?: string }) {
  await page.getByRole('link', { name: 'Items' }).click();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByLabel('Name (English)').fill(o.en);
  await page.getByLabel('Name (Hindi)').fill(o.hi);
  if (o.kg) await page.getByRole('radio', { name: 'kg' }).click();
  await page.getByLabel(/Selling price/).fill(o.price);
  if (o.mrp) await page.getByLabel('MRP (₹)').fill(o.mrp);
  await page.getByLabel('Stock now').fill(o.stock);
  if (o.barcode) {
    await page.getByPlaceholder('Type barcode').fill(o.barcode);
    await page.getByPlaceholder('Type barcode').press('Enter');
  }
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: o.en })).toBeVisible();
}

/** New shop with a PIN, then cloud account + backup + link. Returns the owner's email (password: owner-pass-1). */
export async function ownerSetupWithCloud(page: Page, items: Parameters<typeof addItem>[1][]): Promise<string> {
  await page.goto('/admin');
  await page.getByRole('button', { name: 'Set up my shop' }).click();
  await page.getByLabel('Shop phone number').fill('9876543210');
  await page.getByLabel(/UPI ID/).fill('chaman@ybl');
  await page.getByRole('button', { name: 'Next' }).click();
  await typePin(page, '2468');
  await typePin(page, '2468');
  await expect(page).toHaveURL(/\/admin\/bill$/);
  for (const i of items) await addItem(page, i);

  await page.getByRole('link', { name: 'More' }).click();
  await page.getByRole('link', { name: /Backup & cloud/ }).click();
  await page.getByRole('button', { name: 'New here? Create an account' }).click();
  const email = `owner${Date.now()}@example.com`;
  await page.getByLabel('Email').fill(email);
  await page.getByLabel(/Password/).fill('owner-pass-1');
  await page.getByRole('button', { name: 'Create owner account' }).click();
  await expect(page.getByText('Step 1: download a backup file first')).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download backup file' }).last().click(); // the one in step 1
  await download;
  await page.getByRole('button', { name: 'Start cloud backup' }).click();
  await expect(page.getByText('Cloud backup is on').first()).toBeVisible();
  return email;
}

export async function setOrdersOn(page: Page, on: boolean) {
  await ownerGo(page, '/admin/more/online');
  const sw = page.getByRole('switch', { name: /Taking pickup orders now/ });
  await expect(sw).toBeVisible();
  if ((await sw.getAttribute('aria-checked')) !== String(on)) await sw.click();
  await expect(page.getByText(on ? 'Orders are ON' : 'Orders are OFF')).toBeVisible();
}

export async function syncNow(page: Page) {
  await ownerGo(page, '/admin/more/cloud');
  await page.getByRole('button', { name: 'Sync now' }).click();
  await expect(page.getByText(/^Synced: /)).toBeVisible();
}

/** A customer on their own phone (separate storage). */
export async function customerPhone(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ baseURL: 'http://localhost:4173', locale: 'en-IN', timezoneId: 'Asia/Kolkata', viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true });
  return ctx.newPage();
}

/** Search and add a packed item n times from the catalogue. */
export async function addPacked(shop: Page, search: string, name: string, times = 1) {
  await shop.goto('/shop/catalogue');
  await shop.getByRole('searchbox').fill(search);
  await shop.getByRole('button', { name: `Add ${name} to cart` }).click();
  for (let i = 1; i < times; i++) await shop.getByRole('button', { name: `One more ${name}` }).click();
}

/** From the cart to the pickup-time screen, filling in name, phone and consent the first time. */
export async function openCheckout(shop: Page, who: { name: string; phone: string }): Promise<void> {
  await shop.goto('/shop/cart');
  await shop.getByRole('button', { name: /Choose pickup time/ }).click();
  const nameBox = shop.getByLabel('Your name');
  const slots = shop.getByRole('heading', { name: 'When will you come?' });
  await expect(nameBox.or(slots)).toBeVisible();
  if (await nameBox.isVisible()) {
    await nameBox.fill(who.name);
    await shop.getByLabel('Mobile number').fill(who.phone);
    await shop.getByLabel('I have read this and agree').check();
    await shop.getByRole('button', { name: 'Save and continue' }).click();
  }
  await expect(shop.getByRole('heading', { name: 'When will you come?' })).toBeVisible();
}

/** Press "Place order" (first free slot is already chosen). Returns the pickup code. */
export async function placeOrder(shop: Page): Promise<string> {
  await shop.getByRole('button', { name: /Place order/ }).click();
  await expect(shop.getByText('Order sent. The shop will accept it soon.')).toBeVisible();
  return (await shop.getByLabel(/^Pickup code/).textContent())!.trim();
}

export async function checkout(shop: Page, who: { name: string; phone: string }): Promise<string> {
  await openCheckout(shop, who);
  return placeOrder(shop);
}

// ---------- online payments (pretend Razorpay in the local cloud) ----------

export const CLOUD = 'http://127.0.0.1:54329';
export const HEADERS = { apikey: 'local-anon-key', 'Content-Type': 'application/json' };

/** Razorpay's checkout window, pretend version. window.__payMode: 'pay' (default) or 'close' (customer closes it). */
const FAKE_CHECKOUT = `
window.Razorpay = function (opts) {
  window.__lastRzp = opts;
  this.on = function () {};
  this.open = async function () {
    if (window.__payMode === 'close') { opts.modal.ondismiss(); return; }
    const r = await fetch('${CLOUD}/__local/gateway/pay', { method: 'POST', headers: ${JSON.stringify(HEADERS)}, body: JSON.stringify({ order_id: opts.order_id }) }).then((x) => x.json());
    opts.handler({ razorpay_payment_id: r.payment_id, razorpay_order_id: opts.order_id, razorpay_signature: 'not-checked-by-the-app' });
  };
};`;

export async function withFakeRazorpay(p: Page) {
  await p.route('https://checkout.razorpay.com/v1/checkout.js', (r) => r.fulfill({ contentType: 'text/javascript', body: FAKE_CHECKOUT }));
}

export async function chooseRazorpay(page: Page, extra?: () => Promise<void>) {
  await ownerGo(page, '/admin/more/online');
  await extra?.();
  await page.getByRole('radio', { name: 'Razorpay' }).click();
  await expect(page.getByTestId('gw-status')).toContainText('Keys found on the server ✓');
  await expect(page.getByTestId('gw-status')).toContainText('Test keys: no real money moves');
  await page.getByRole('button', { name: 'Save online shop settings' }).click();
  await expect(page.getByText('Saved.').first()).toBeVisible();
}

/** Tests only: this order's pickup time and grace period pass now, and expired orders are closed (local cloud). */
export async function timePasses(orderId: string) {
  await fetch(`${CLOUD}/__local/expire`, { method: 'POST', headers: HEADERS, body: JSON.stringify({ order_id: orderId }) });
}
