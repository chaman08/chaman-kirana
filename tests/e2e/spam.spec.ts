import { expect, test } from '@playwright/test';
import { resetCloud, addPacked, checkout, customerPhone, openCheckout, ownerGo, ownerSetupWithCloud, setOrdersOn } from './cloudHelpers';

/** 0012: one customer can't pile up open orders; the owner blocks a spammer from the order screen and unblocks them later. */
test.beforeEach(resetCloud);

test('open-order limit, block from the order screen, blocked list and unblock', async ({ page, browser }) => {
  test.setTimeout(240_000);
  await ownerSetupWithCloud(page, [{ en: 'Toor Dal 1kg', hi: 'तूर दाल', price: '150', stock: '30' }]);
  await setOrdersOn(page, true);

  // ---- a customer places 2 orders; the 3rd is refused while those are open
  const shop = await customerPhone(browser);
  const who = { name: 'Spam Singh', phone: '9811122233' };
  for (let i = 0; i < 2; i++) {
    await addPacked(shop, 'daal', 'Toor Dal 1kg');
    await checkout(shop, who);
  }
  await addPacked(shop, 'daal', 'Toor Dal 1kg');
  await openCheckout(shop, who);
  await shop.getByRole('button', { name: /Place order/ }).click();
  await expect(shop.getByRole('alert')).toHaveText(/You already have open orders waiting/);

  // ---- owner blocks them from one order: both orders are cancelled
  await ownerGo(page, '/admin/orders');
  await page.getByRole('link', { name: /P-\d{6}-001/ }).click();
  await page.getByRole('button', { name: 'Block this customer' }).click();
  await expect(page.getByText('Block Spam Singh (9811122233)?')).toBeVisible();
  await page.getByLabel('Why (only you see this)').fill('fake orders');
  await page.getByRole('button', { name: 'Block customer' }).click();
  await expect(page.getByText('Blocked. 2 open orders cancelled.')).toBeVisible();
  await expect(page.getByText('Rejected').first()).toBeVisible();

  // ---- the customer can't order any more
  await shop.getByRole('button', { name: /Place order/ }).click();
  await expect(shop.getByRole('alert')).toHaveText(/not taking online orders from you/);

  // ---- owner sees them in the blocked list and unblocks them
  await ownerGo(page, '/admin/more/online');
  await expect(page.getByRole('heading', { name: 'Spam protection' })).toBeVisible();
  await expect(page.getByText('9811122233 · Spam Singh')).toBeVisible();
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Unblock' }).click();
  await expect(page.getByText('Nobody is blocked.', { exact: false })).toBeVisible();

  await shop.getByRole('button', { name: /Place order/ }).click();
  await expect(shop.getByText('Order sent. The shop will accept it soon.')).toBeVisible();
});
