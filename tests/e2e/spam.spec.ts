import { expect, test, type Page } from '@playwright/test';
import {
  resetCloud, addPacked, checkout, chooseRazorpay, customerPhone, openCheckout, ownerGo, ownerSetupWithCloud, setOrdersOn, timePasses, withFakeRazorpay,
} from './cloudHelpers';

/**
 * 0012/0013: a guest can't pile up open orders; the owner blocks a spammer from the order screen and unblocks them later;
 * a customer who missed two pickups must pay online before the shop sees the next order.
 */
test.beforeEach(resetCloud);

test('guest open-order limit, block from the order screen, blocked list and unblock', async ({ page, browser }) => {
  test.setTimeout(240_000);
  await ownerSetupWithCloud(page, [{ en: 'Toor Dal 1kg', hi: 'तूर दाल', price: '150', stock: '30' }]);
  await setOrdersOn(page, true);

  // ---- a guest places one order; a second is refused while it is open
  const shop = await customerPhone(browser);
  const who = { name: 'Spam Singh', phone: '9811122233' };
  await addPacked(shop, 'daal', 'Toor Dal 1kg');
  await checkout(shop, who);
  await addPacked(shop, 'daal', 'Toor Dal 1kg');
  await openCheckout(shop, who);
  await shop.getByRole('button', { name: /Place order/ }).click();
  await expect(shop.getByRole('alert')).toHaveText(/You already have an order waiting/);

  // ---- owner blocks them from the order: it is cancelled
  await ownerGo(page, '/admin/orders');
  await page.getByRole('link', { name: /P-\d{6}-001/ }).click();
  await page.getByRole('button', { name: 'Block this customer' }).click();
  await expect(page.getByText('Block Spam Singh (9811122233)?')).toBeVisible();
  await page.getByLabel('Why (only you see this)').fill('fake orders');
  await page.getByRole('button', { name: 'Block customer' }).click();
  await expect(page.getByText('Blocked. 1 open orders cancelled.')).toBeVisible();
  await expect(page.getByText('Rejected').first()).toBeVisible();

  // ---- the customer can't order any more
  await shop.getByRole('button', { name: /Place order/ }).click();
  await expect(shop.getByRole('alert')).toHaveText(/not taking online orders from you/);

  // ---- owner sees them in the blocked list and unblocks them
  await ownerGo(page, '/admin/more/online');
  await expect(page.getByRole('heading', { name: 'Spam protection' })).toBeVisible();
  await expect(page.getByLabel('Open orders a guest can have')).toHaveValue('1');
  await expect(page.getByText('9811122233 · Spam Singh')).toBeVisible();
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Unblock' }).click();
  await expect(page.getByText('Nobody is blocked.', { exact: false })).toBeVisible();

  await shop.getByRole('button', { name: /Place order/ }).click();
  await expect(shop.getByText('Order sent. The shop will accept it soon.')).toBeVisible();
});

/** Owner: accept, pack and mark ready order number n of today. */
async function makeReady(page: Page, n: number) {
  await ownerGo(page, '/admin/orders');
  await page.getByRole('link', { name: new RegExp(`P-\\d{6}-00${n}`) }).click();
  await page.getByRole('button', { name: 'Accept' }).click();
  await page.getByRole('button', { name: 'Start packing' }).click();
  await page.getByRole('button', { name: 'Mark ready' }).click();
  await expect(page.getByRole('button', { name: 'Customer is here: collect' })).toBeVisible();
}

test('two missed pickups: the next order is paid online first, and only then reaches the shop', async ({ page, browser }) => {
  test.setTimeout(300_000);
  await ownerSetupWithCloud(page, [{ en: 'Toor Dal 1kg', hi: 'तूर दाल', price: '150', stock: '30' }]);
  await setOrdersOn(page, true);
  await chooseRazorpay(page);

  const shop = await customerPhone(browser);
  await withFakeRazorpay(shop);
  const who = { name: 'Late Lal', phone: '9822233344' };

  // ---- two orders made ready, never collected
  for (const n of [1, 2]) {
    await addPacked(shop, 'daal', 'Toor Dal 1kg');
    await checkout(shop, who);
    const id = new URL(shop.url()).pathname.split('/').pop()!;
    await makeReady(page, n);
    await timePasses(id);
  }

  // ---- the third: told before placing, then the order waits for payment
  await addPacked(shop, 'daal', 'Toor Dal 1kg');
  await openCheckout(shop, who);
  await expect(shop.getByRole('note')).toHaveText(/Some earlier orders \(2\) were not collected, so this order must be paid online first/);
  await expect(shop.getByRole('radio', { name: 'By UPI from this phone' })).toHaveCount(0);
  await shop.getByRole('button', { name: 'Place order and pay · ₹150' }).click();
  await expect(shop.getByText('Pay to confirm', { exact: true })).toBeVisible();
  await expect(shop.getByTestId('prepay')).toContainText('Pay ₹150 to confirm');
  await expect(shop.getByLabel(/^Pickup code/)).toHaveCount(0);

  // the shop does not see it yet
  await ownerGo(page, '/admin/orders');
  await expect(page.getByText('No open orders right now.')).toBeVisible();

  // ---- paid: it becomes a normal new order, already paid
  await shop.getByTestId('pay-online').click();
  await expect(shop.getByText('Order sent. The shop will accept it soon.')).toBeVisible();
  await expect(shop.getByTestId('paid-online')).toContainText('Paid online · ₹150');
  await expect(shop.getByLabel(/^Pickup code/)).toBeVisible();

  await ownerGo(page, '/admin/orders');
  await expect(page.getByText('✓ Paid online ₹150')).toBeVisible();
  await page.getByRole('link', { name: /P-\d{6}-003/ }).click();
  await expect(page.getByText('⚠ Did not collect 2 earlier orders')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Accept' })).toBeVisible();
});
