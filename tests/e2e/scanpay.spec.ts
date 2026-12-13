import { expect, test, type Page } from '@playwright/test';
import { customerPhone, ownerGo, ownerSetupWithCloud, resetCloud } from './cloudHelpers';

/**
 * Phase 4: scan & pay in the shop. The customer opens the poster QR link, scans (types) a barcode and
 * picks a loose amount, pays, says "I have paid" and shows the pass; the owner verifies at the counter.
 * Also: a reject with a reason, the daily cap per phone, and rotating the QR.
 */
test.beforeEach(resetCloud);

async function details(shop: Page, name: string, phone: string) {
  await shop.getByLabel('Your name').fill(name);
  await shop.getByLabel('Mobile number').fill(phone);
  await shop.getByLabel('I have read this and agree').check();
  await shop.getByRole('button', { name: 'Save and continue' }).click();
  await expect(shop.getByLabel('Your name')).toHaveCount(0);
}

async function claimPaid(shop: Page, ref: string): Promise<string> {
  await shop.getByRole('button', { name: 'I have paid' }).click();
  await shop.getByLabel(/UPI reference number/).fill(ref);
  await shop.getByRole('dialog').getByRole('button', { name: 'I have paid' }).click();
  const pass = shop.getByRole('dialog', { name: 'Show this screen at the counter' });
  await expect(pass).toBeVisible();
  await expect(pass.getByText('The shop is checking your payment…')).toBeVisible();
  return (await pass.getByLabel(/^Bill code/).textContent())!.trim();
}

test('scan & pay: scan, pay, show the pass, owner verifies; reject; daily cap; old QR', async ({ page, browser }) => {
  test.setTimeout(240_000);
  page.on('dialog', (d) => void d.accept()); // "rotate QR?" confirmation
  await ownerSetupWithCloud(page, [
    { en: 'Parle-G Biscuit', hi: 'पारले-जी बिस्कुट', price: '10', stock: '50', barcode: '8901719101038' },
    { en: 'Sugar', hi: 'चीनी', kg: true, price: '46', stock: '25' },
  ]);

  // ---- Owner: switch on scan & pay with a ₹60 daily cap per phone
  await ownerGo(page, '/admin/more/online');
  await page.getByRole('switch', { name: /Allow scan & pay in store/ }).click();
  await page.getByLabel('Most one phone number can pay this way per day').fill('60');
  await page.getByRole('button', { name: 'Save online shop settings' }).click();
  const poster = page.getByTestId('on.qrPoster');
  await expect(poster).toBeVisible();
  const posterUrl = new URL((await poster.getAttribute('href'))!);
  const link = posterUrl.pathname + posterUrl.search;

  // ---- Customer A opens the poster link: scan & pay comes first
  const a = await customerPhone(browser);
  await a.goto(link);
  await expect(a.getByText('Welcome! You are in the shop.')).toBeVisible();
  await a.getByRole('link', { name: /Scan & pay in store/ }).click();
  await expect(a.getByRole('button', { name: 'Start camera' })).toBeVisible();

  // Unknown barcode is refused; known one is added twice; sugar has no barcode: search, 500 g
  await a.getByPlaceholder('Type the barcode number').fill('1234567890128');
  await a.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(a.getByText('This item is not on the app list. Please pay for it at the counter.')).toBeVisible();
  for (let i = 0; i < 2; i++) {
    await a.getByPlaceholder('Type the barcode number').fill('8901719101038');
    await a.getByRole('button', { name: 'Add', exact: true }).click();
  }
  await a.getByPlaceholder('No barcode? Search the item').fill('cheeni');
  await a.getByRole('button', { name: 'Add Sugar to cart' }).click();
  await a.getByRole('dialog').getByRole('button', { name: /^500 g/ }).click();
  await expect(a.getByText('2 items')).toBeVisible();

  // Pay ₹43 (2 × ₹10 + ₹23): details the first time, then the bill
  await a.getByRole('button', { name: 'Pay ₹43' }).click();
  await details(a, 'Asha Verma', '9812345678');
  await a.getByRole('button', { name: 'Pay ₹43' }).click();
  await expect(a.getByRole('heading', { name: 'Pay ₹43 by UPI' })).toBeVisible();
  await expect(a.getByRole('link', { name: 'Open UPI app and pay' })).toHaveAttribute('href', /^upi:\/\/pay\?pa=chaman%40ybl.*am=43\.00/);
  const code = await claimPaid(a, '412345678901');
  expect(code).toMatch(/^[A-Z2-9]{6}$/);

  // ---- Owner: alert badge, Scan & pay screen, find by code, verify
  await ownerGo(page, '/admin/bill');
  await expect(page.getByLabel('1 new')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('link', { name: /Orders/ }).click();
  await page.getByRole('link', { name: /Scan & pay at the counter/ }).click();
  await page.getByLabel("Bill code on the customer's screen").fill(code.slice(0, 3));
  await expect(page.getByText('Asha Verma')).toBeVisible();
  await expect(page.getByText(/UPI ref 412345678901/)).toBeVisible();
  await page.getByRole('button', { name: 'Money received: verify' }).click();
  await page.getByRole('button', { name: 'Yes, ₹43 arrived' }).click();
  await expect(page.getByText(/Verified\. Bill CK-\d{6}-W001 made\./)).toBeVisible();

  // ---- Customer A: confirmed
  await expect(a.getByText('Payment confirmed. Thank you!')).toBeVisible({ timeout: 15_000 });

  // ---- Daily cap: ₹43 today already, another ₹20 goes over ₹60
  await a.getByRole('link', { name: 'Scan more items' }).click();
  for (let i = 0; i < 2; i++) {
    await a.getByPlaceholder('Type the barcode number').fill('8901719101038');
    await a.getByRole('button', { name: 'Add', exact: true }).click();
  }
  await a.getByRole('button', { name: 'Pay ₹20' }).click();
  await expect(a.getByText('Scan & pay limit for today reached. Please pay at the counter.')).toBeVisible();

  // ---- Customer B: owner rejects with a reason
  const b = await customerPhone(browser);
  await b.goto(link);
  await b.goto('/shop/scan');
  await b.getByPlaceholder('Type the barcode number').fill('8901719101038');
  await b.getByRole('button', { name: 'Add', exact: true }).click();
  await b.getByRole('button', { name: 'Pay ₹10' }).click();
  await details(b, 'Bina Shah', '9822222222');
  await b.getByRole('button', { name: 'Pay ₹10' }).click();
  const codeB = await claimPaid(b, '');
  await page.getByLabel("Bill code on the customer's screen").fill(codeB);
  await page.getByRole('button', { name: 'Reject' }).click();
  await page.getByRole('button', { name: 'Payment not received' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Reject' }).click();
  await expect(b.getByText('The shop could not confirm this payment. Please talk to the counter.')).toBeVisible({ timeout: 15_000 });
  await expect(b.getByText('Payment not received')).toBeVisible();

  // ---- Log shows both
  await page.getByLabel("Bill code on the customer's screen").fill('');
  await page.getByRole('link', { name: 'Scan & pay log (7 days)' }).click();
  await expect(page.getByText('Verified', { exact: false }).first()).toBeVisible();
  await expect(page.getByText(codeB)).toBeVisible();
  await expect(page.getByText(/Rejected/).first()).toBeVisible();

  // ---- Owner rotates the QR: the customer's saved QR stops working
  await ownerGo(page, '/admin/more/online');
  await page.getByRole('button', { name: 'Rotate shop QR' }).click();
  await expect(page.getByText('QR rotated. Print new posters.')).toBeVisible();
  await b.goto('/shop/scan');
  await expect(b.getByText('This QR code is old. Please scan the QR code on the poster inside the shop again.')).toBeVisible();
});
