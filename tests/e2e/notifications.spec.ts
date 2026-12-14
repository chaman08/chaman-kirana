import { expect, test } from '@playwright/test';
import { addPacked, checkout, customerPhone, ownerGo, ownerSetupWithCloud, resetCloud, setOrdersOn, syncNow } from './cloudHelpers';

/**
 * Phase 5: order again, my usual items, send to family, WhatsApp the customer, back-in-stock alerts and the
 * iPhone "add to home screen" hint. (Push delivery itself needs a real push service, so it is tested in SQL
 * and unit tests: supabase/tests/notifications.test.ts, tests/unit/notifications.test.ts.)
 */
test.beforeEach(resetCloud);

test('usual items, order again, share with family, WhatsApp, back in stock', async ({ page, browser }) => {
  test.setTimeout(300_000);
  await ownerSetupWithCloud(page, [
    { en: 'Toor Dal 1kg', hi: 'तूर दाल', price: '150', stock: '30' },
    { en: 'Parle G Biscuit', hi: 'पारले जी', price: '10', stock: '0' },
  ]);
  await setOrdersOn(page, true);
  // two open orders from one guest below: allow it (Spam protection, 0013; usual is 1)
  await ownerGo(page, '/admin/more/online');
  await page.getByLabel('Open orders a guest can have').fill('2');
  await page.getByRole('button', { name: 'Save limits' }).click();
  await expect(page.getByText('Limits saved')).toBeVisible();
  const who = { name: 'Asha Verma', phone: '9812345678' };

  // ---- Two orders of dal: it becomes a "usual item"
  const shop = await customerPhone(browser);
  await addPacked(shop, 'daal', 'Toor Dal 1kg', 2);
  await checkout(shop, who);
  const firstOrder = shop.url();

  // send to family: a WhatsApp link with the order number and pickup time (or the phone's own share sheet)
  const share = shop.getByTestId('share.family');
  await expect(share).toHaveAttribute('href', /^https:\/\/wa\.me\/\?text=.*P-\d{6}-001.*Pickup/);

  await addPacked(shop, 'daal', 'Toor Dal 1kg');
  await checkout(shop, who);
  await shop.goto('/shop/catalogue');
  const usual = shop.getByTestId('usual');
  await expect(usual.getByRole('heading', { name: 'My usual items' })).toBeVisible();
  await expect(usual.getByText('Toor Dal 1kg')).toBeVisible();
  // searching hides it
  await shop.getByRole('searchbox').fill('parle');
  await expect(usual).toBeHidden();

  // ---- Owner: WhatsApp the customer about the order
  await ownerGo(page, '/admin/orders');
  await page.getByRole('link', { name: /P-\d{6}-001/ }).click();
  await page.getByRole('button', { name: 'Accept' }).click();
  await expect(page.getByTestId('or.wa')).toHaveAttribute('href', /^https:\/\/wa\.me\/919812345678\?text=Namaste%20Asha%20Verma.*accepted/);

  // ---- Customer cancels the second order, then orders the same again in one tap
  await shop.goto('/shop/orders');
  await shop.getByRole('link', { name: /P-\d{6}-002/ }).click();
  await shop.getByRole('button', { name: 'Cancel order' }).click();
  await shop.getByRole('button', { name: 'Yes' }).click();
  await expect(shop.getByText('This order was cancelled.')).toBeVisible();
  await shop.getByTestId('reorder').click();
  await expect(shop).toHaveURL(/\/shop\/cart$/);
  await expect(shop.getByText('1 items added to your cart')).toBeVisible();
  await expect(shop.getByText('Toor Dal 1kg')).toBeVisible();

  // ---- Back in stock: the biscuit is out; the customer asks to be told
  await shop.goto('/shop/catalogue');
  await shop.getByRole('searchbox').fill('parle');
  await shop.getByRole('link', { name: /Parle G Biscuit/ }).first().click();
  await shop.getByRole('button', { name: 'Tell me when it is back' }).click();
  await expect(shop.getByText('We will tell you when it is back.')).toBeVisible();
  await shop.goto('/shop/');
  await expect(shop.getByTestId('alert.back')).toBeHidden();

  // owner counts 12 packets in the shop and syncs
  await ownerGo(page, '/admin/items');
  await page.getByRole('link', { name: /Parle G Biscuit/ }).click();
  await page.getByRole('button', { name: 'Adjust stock' }).click();
  await page.getByRole('radio', { name: 'Count correction' }).click();
  await page.getByLabel('Counted quantity (actual stock)').fill('12');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toBeHidden(); // saved on the phone before we move on
  await syncNow(page);
  await expect(page.getByText('Waiting to upload')).toBeHidden();

  // the sync may still be on its way: open the home screen again until the cloud has the new stock
  const back = shop.getByTestId('alert.back');
  await expect(async () => {
    await shop.goto('/shop/');
    await expect(back).toBeVisible({ timeout: 4_000 });
  }).toPass({ timeout: 45_000 });
  await expect(back.getByRole('link', { name: 'Parle G Biscuit' })).toBeVisible();
  await back.getByRole('button', { name: 'OK' }).click();
  await expect(back).toBeHidden();
  await shop.reload();
  await expect(shop.getByTestId('alert.back')).toBeHidden();
  expect(firstOrder).toMatch(/\/shop\/orders\//);
});

test('iPhone: from the second visit, the home screen explains "Add to Home Screen"', async ({ page, browser }) => {
  test.setTimeout(180_000);
  await ownerSetupWithCloud(page, [{ en: 'Toor Dal 1kg', hi: 'तूर दाल', price: '150', stock: '30' }]);
  await setOrdersOn(page, true);

  const ctx = await browser.newContext({
    baseURL: 'http://localhost:4173', locale: 'en-IN', timezoneId: 'Asia/Kolkata', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  });
  const first = await ctx.newPage();
  await first.goto('/shop/');
  await expect(first.getByRole('link', { name: /Order for pickup/ })).toBeVisible();
  await expect(first.getByTestId('install.nudge')).toBeHidden();
  await first.close();

  const second = await ctx.newPage(); // a new tab = a new visit
  await second.goto('/shop/');
  const nudge = second.getByTestId('install.nudge');
  await expect(nudge).toBeVisible();
  await expect(nudge).toContainText('Add to Home Screen');
  await nudge.getByRole('button', { name: 'Not now' }).click();
  await expect(nudge).toBeHidden();
  await second.reload();
  await expect(second.getByRole('link', { name: /Order for pickup/ })).toBeVisible();
  await expect(second.getByTestId('install.nudge')).toBeHidden();
  // the Android-only button never shows on iPhone
  await expect(second.getByRole('button', { name: 'Add to home screen' })).toHaveCount(0);
});
