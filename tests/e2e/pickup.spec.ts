import { expect, test } from '@playwright/test';
import { resetCloud, addPacked, checkout, customerPhone, openCheckout, placeOrder, ownerGo, ownerSetupWithCloud, setOrdersOn, syncNow } from './cloudHelpers';

/**
 * Phase 3: a pickup order from start to finish with both apps and the local cloud, then two customers
 * racing for the last packet.
 */
test.beforeEach(resetCloud);

test('pickup: order, accept, weigh (+10% needs the customer), pack, ready, collect with code, bill and stock', async ({ page, browser }) => {
  test.setTimeout(240_000);
  await ownerSetupWithCloud(page, [
    { en: 'Basmati Rice', hi: 'बासमती चावल', kg: true, price: '120', stock: '20' },
    { en: 'Toor Dal 1kg', hi: 'तूर दाल', price: '150', stock: '30' },
  ]);
  await setOrdersOn(page, true);

  // ---- Customer orders 2 × dal and 1 kg rice
  const shop = await customerPhone(browser);
  await addPacked(shop, 'daal', 'Toor Dal 1kg', 2);
  await shop.getByRole('searchbox').fill('chawal');
  await shop.getByRole('link', { name: 'Add Basmati Rice to cart' }).click();
  await shop.getByRole('button', { name: /^1 kg/ }).click();
  const code = await checkout(shop, { name: 'Asha Verma', phone: '9812345678' });
  expect(code).toMatch(/^\d{4}$/);
  await expect(shop.getByText('₹420', { exact: true })).toBeVisible();
  // Cart is empty now; the order shows on the home screen
  await shop.goto('/shop/');
  await expect(shop.getByText(/Your order P-\d{6}-001: Placed/)).toBeVisible();
  await shop.getByText(/Your order P-/).click();
  const orderUrl = shop.url();

  // ---- Owner: badge, accept
  await ownerGo(page, '/admin/bill');
  await expect(page.getByLabel('1 new')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('link', { name: /Orders/ }).click();
  await expect(page.getByText('New: accept or reject')).toBeVisible();
  await page.getByRole('link', { name: /P-\d{6}-001/ }).click();
  await expect(page.getByText('Asha Verma', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Accept' }).click();
  await expect(page.getByRole('button', { name: 'Start packing' })).toBeVisible();

  // Weighed 1.2 kg: ₹444, under +10%, no question to the customer
  await page.getByRole('button', { name: 'Change items / weigh' }).click();
  await page.getByLabel('Amount of Basmati Rice').fill('1.2');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('₹444', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start packing' })).toBeVisible();

  // 2 kg: ₹540, more than 10% over ₹420 → the customer must agree
  await page.getByRole('button', { name: 'Change items / weigh' }).click();
  await page.getByLabel('Amount of Basmati Rice').fill('2');
  await expect(page.getByText(/More than 10% above/)).toBeVisible();
  await page.getByLabel('Message to the customer (optional)').fill('Only 2 kg bags left');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Waiting for customer').first()).toBeVisible();

  // ---- Customer agrees
  await shop.goto(orderUrl);
  await expect(shop.getByText('The total went up')).toBeVisible();
  await expect(shop.getByText('Only 2 kg bags left')).toBeVisible();
  await shop.getByRole('button', { name: 'Yes, keep the order' }).click();
  await expect(shop.getByText('The shop accepted your order.')).toBeVisible();

  // ---- Owner packs, marks ready
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('link', { name: /P-\d{6}-001/ }).click();
  await page.getByRole('button', { name: 'Start packing' }).click();
  await page.getByRole('button', { name: 'Mark ready' }).click();
  await expect(page.getByRole('button', { name: 'Customer is here: collect' })).toBeVisible();

  // ---- Customer sees Ready and the code
  await shop.reload();
  await expect(shop.getByText('Ready! Come to the shop and show this code.')).toBeVisible();
  await expect(shop.getByLabel(/^Pickup code/)).toHaveText(code);

  // ---- Owner collects: wrong code refused, right code makes the bill
  await page.getByRole('button', { name: 'Customer is here: collect' }).click();
  const wrong = code === '0000' ? '1111' : '0000';
  await page.getByLabel('Pickup code the customer tells you').fill(wrong);
  await page.getByRole('button', { name: /Collect ₹540 and make bill/ }).click();
  await expect(page.getByText('Pickup code does not match')).toBeVisible();
  await page.getByLabel('Pickup code the customer tells you').fill(code);
  await page.getByRole('button', { name: /Collect ₹540 and make bill/ }).click();
  await expect(page.getByText(/Collected\. Bill CK-\d{6}-W001 made\./)).toBeVisible();

  // ---- Customer: collected, with the bill number
  await shop.reload();
  await expect(shop.getByText('Collected. Thank you!')).toBeVisible();
  await expect(shop.getByText(/Bill CK-\d{6}-W001/)).toBeVisible();

  // ---- The bill came down to the phone and the stock went down: 30 − 2 dal, 20 − 2 kg rice
  await syncNow(page);
  await ownerGo(page, '/admin/items');
  await page.getByRole('searchbox').fill('toor');
  await page.getByRole('link', { name: /Toor Dal 1kg/ }).click();
  await expect(page.getByText('28 pcs', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('searchbox').fill('basmati');
  await page.getByRole('link', { name: /Basmati Rice/ }).click();
  await expect(page.getByText('18 kg', { exact: true })).toBeVisible();
});

test('two customers race for the last packet: the second one is told before anything is saved', async ({ page, browser }) => {
  test.setTimeout(240_000);
  // 3 in stock, 1 always kept back by default → only 2 can be ordered online
  await ownerSetupWithCloud(page, [{ en: 'Ghee 500ml', hi: 'घी', price: '320', stock: '3' }]);
  await setOrdersOn(page, true);

  const a = await customerPhone(browser);
  const b = await customerPhone(browser);
  await addPacked(a, 'ghee', 'Ghee 500ml', 2);
  await addPacked(b, 'ghee', 'Ghee 500ml', 1);
  // Both reach the last screen while the packets are still free
  await openCheckout(a, { name: 'Bina Shah', phone: '9822222222' });
  await openCheckout(b, { name: 'Chetan Rao', phone: '9833333333' });
  await placeOrder(a);

  // b presses "Place order" a moment later: nothing is saved, b is sent back to the cart with the reason
  await b.getByRole('button', { name: /Place order/ }).click();
  await expect(b.getByText('Some prices or stock changed. Please check your cart.')).toBeVisible();
  await expect(b.getByText('Ghee 500ml is now out of stock. It will not be ordered.')).toBeVisible();
  await expect(b.getByRole('button', { name: /Choose pickup time/ })).toBeDisabled();

  // a cancels: the packets are free again for b
  await a.getByRole('button', { name: 'Cancel order' }).click();
  await a.getByRole('dialog').getByRole('button', { name: 'Yes' }).click();
  await expect(a.getByText('This order was cancelled.')).toBeVisible();
  await b.reload();
  await expect(b.getByText('Ghee 500ml is back in stock.')).toBeVisible();
  await openCheckout(b, { name: 'Chetan Rao', phone: '9833333333' });
  await placeOrder(b);
});
