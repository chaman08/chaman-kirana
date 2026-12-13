import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { addPacked, checkout, customerPhone, ownerGo, ownerSetupWithCloud, resetCloud, setOrdersOn } from './cloudHelpers';

/**
 * Phase 6: shop details and privacy notice, a complaint answered by the owner, download my data,
 * delete my data (refused while an order is open), and the owner's record of it.
 */
test.beforeEach(resetCloud);

test('policies, complaint and reply, download and delete my data', async ({ page, browser }) => {
  test.setTimeout(300_000);
  await ownerSetupWithCloud(page, [{ en: 'Toor Dal 1kg', hi: 'तूर दाल', price: '150', stock: '30' }]);
  await setOrdersOn(page, true);

  const shop = await customerPhone(browser);
  await addPacked(shop, 'daal', 'Toor Dal 1kg');
  await checkout(shop, { name: 'Asha Verma', phone: '9812345678' });
  const orderNo = (await shop.getByRole('heading', { name: /^Order P-/ }).textContent())!.replace('Order ', '').trim();

  // ---- Policies, in both languages
  await shop.goto('/shop/');
  await shop.getByRole('link', { name: 'Shop details & policies' }).click();
  await expect(shop.getByRole('heading', { name: 'Privacy notice' })).toBeVisible();
  await expect(shop.getByRole('heading', { name: 'Grievance officer' })).toBeVisible();
  await expect(shop.getByText(/Data Protection Board of India/)).toBeVisible();
  await expect(shop.getByRole('heading', { name: 'Refunds and returns' })).toBeVisible();

  // ---- Complaint
  await shop.goto('/shop/help');
  await shop.getByRole('radio', { name: 'An order' }).click();
  await shop.getByLabel('Which order? (optional)').selectOption({ label: orderNo });
  await shop.getByLabel('Tell us what happened').fill('Please pack the dal in a paper bag');
  await shop.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(shop.getByText('Sent. The shop will reply here.')).toBeVisible();
  await expect(shop.getByText('Waiting for the shop')).toBeVisible();

  await ownerGo(page, '/admin/orders');
  const link = page.getByRole('link', { name: /Complaints & data requests/ });
  await expect(link).toContainText('1 new');
  await link.click();
  await expect(page.getByText('Please pack the dal in a paper bag')).toBeVisible();
  await expect(page.getByText('Asha Verma')).toBeVisible();
  await page.getByRole('button', { name: 'Answer' }).click();
  await page.getByLabel('Reply (the customer sees this)').fill('Sure, done!');
  await page.getByRole('button', { name: 'Save and tell the customer' }).click();
  await expect(page.getByText('↳ Sure, done!')).toBeVisible();

  await shop.reload();
  await expect(shop.getByText("Shop's reply: Sure, done!")).toBeVisible();
  await expect(shop.getByText('Resolved', { exact: true })).toBeVisible();

  // ---- Download my data
  await shop.goto('/shop/account');
  await expect(shop.getByText('Asha Verma')).toBeVisible();
  const dl = shop.waitForEvent('download');
  await shop.getByRole('button', { name: 'Download my data' }).click();
  const file = await (await dl).path();
  const data = JSON.parse(readFileSync(file, 'utf8')) as { account: { name: string; phone: string }; orders: { order_no: string }[]; complaints: unknown[] };
  expect(data.account).toMatchObject({ name: 'Asha Verma', phone: '9812345678' });
  expect(data.orders.map((o) => o.order_no)).toEqual([orderNo]);
  expect(data.complaints).toHaveLength(1);

  // ---- Delete: refused while the order is open
  await shop.getByRole('button', { name: 'Delete my data' }).click();
  const forGood = shop.getByRole('button', { name: 'Delete for good' });
  await expect(forGood).toBeDisabled();
  await shop.getByLabel('I understand').check();
  await forGood.click();
  await expect(shop.getByText('Please collect or cancel your open orders first.')).toBeVisible();

  await shop.goto('/shop/orders');
  await shop.getByRole('link', { name: new RegExp(orderNo) }).click();
  await shop.getByRole('button', { name: 'Cancel order' }).click();
  await shop.getByRole('button', { name: 'Yes' }).click();
  await expect(shop.getByText('This order was cancelled.')).toBeVisible();

  await shop.goto('/shop/account');
  await shop.getByRole('button', { name: 'Delete my data' }).click();
  await shop.getByLabel('I understand').check();
  await shop.getByRole('button', { name: 'Delete for good' }).click();
  await expect(shop.getByText('Your data has been deleted. Thank you for shopping with us.')).toBeVisible();
  // nothing of it is left on the phone or in the app
  await shop.goto('/shop/orders');
  await expect(shop.getByText('No orders yet.')).toBeVisible();
  await shop.goto('/shop/account');
  await expect(shop.getByText(/You have not given your name and phone yet/)).toBeVisible();
  const left = await shop.evaluate(() => Object.keys(localStorage).filter((k) => /orders|profile|cart|alerts/.test(k)).map((k) => localStorage.getItem(k)).join());
  expect(left).not.toContain('Asha');

  // ---- Owner: the complaint now shows "Deleted customer"; the log records both requests
  await ownerGo(page, '/admin/orders/complaints');
  await expect(page.getByText('Deleted customer')).toBeVisible();
  await expect(page.getByText("(deleted at the customer's request)")).toBeVisible();
  await expect(page.getByText('Asha Verma')).toHaveCount(0);
  await expect(page.getByText('Deleted their data', { exact: true })).toBeVisible();
  await expect(page.getByText('Downloaded their data', { exact: true })).toBeVisible();
});
