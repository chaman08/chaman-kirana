import { expect, test } from '@playwright/test';
import { openDemo, wedgeScan } from './helpers';
import { resetCloud } from './cloudHelpers';

// Phone-only tests: start from an empty cloud, so the owner app opens without an owner sign-in.
test.beforeEach(resetCloud);

test('purchase with money owed, supplier payment, ledger, cost history', async ({ page }) => {
  await openDemo(page);
  await page.getByRole('link', { name: 'Items' }).click();
  await page.getByRole('button', { name: 'Stock' }).click();
  await page.getByRole('button', { name: 'New purchase' }).click();

  await page.getByRole('combobox', { name: /^Supplier/ }).selectOption({ label: 'Sharma Grain Traders' });
  await page.getByLabel('Supplier bill no.').fill('SGT-881');
  await page.getByRole('searchbox', { name: /Add item/ }).fill('toor');
  await page.getByRole('list', { name: 'Search' }).getByRole('button', { name: /Toor Dal/ }).click();
  await page.getByRole('textbox', { name: 'Qty' }).fill('25');
  await page.getByRole('textbox', { name: /Cost ₹/ }).fill('142');
  // Keyboard scanner adds wheat atta
  await wedgeScan(page, '8900000001125');
  await page.getByRole('textbox', { name: 'Qty' }).first().fill('10');
  await expect(page.getByTestId('purchase-total')).toHaveText('₹6,000.00'); // 25×142 + 10×245
  await page.getByRole('textbox', { name: 'Paid now' }).fill('4000');
  await expect(page.getByText('Still owed: ₹2,000.00')).toBeVisible();
  await page.getByRole('button', { name: 'Save purchase' }).click();
  await expect(page.getByText('Purchase saved, stock updated')).toBeVisible();
  await expect(page.getByRole('link', { name: /Sharma Grain Traders/ })).toContainText('Still owed: ₹2,000.00');

  // Supplier ledger: owe ₹2000, pay ₹500 by UPI
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('link', { name: /Suppliers/ }).click();
  await page.getByRole('link', { name: /Sharma Grain Traders/ }).click();
  await expect(page.getByTestId('supplier-owed')).toHaveText('₹2,000.00');
  await page.getByRole('button', { name: 'Pay supplier' }).click();
  await page.getByRole('textbox', { name: 'Amount paid' }).fill('500');
  await page.getByRole('radio', { name: 'UPI' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('supplier-owed')).toHaveText('₹1,500.00');

  // Stock and cost history on the item
  await page.goto('/admin/items');
  await page.getByRole('searchbox').fill('toor');
  await page.getByRole('link', { name: /Toor Dal/ }).click();
  await expect(page.getByText('43 kg', { exact: true })).toBeVisible(); // 18 + 25
  await expect(page.getByText('Cost price history')).toBeVisible();
  await expect(page.getByText(/Sharma Grain Traders · 25 kg/)).toBeVisible();
});

test('low stock reorder list grouped by supplier with WhatsApp order; expiry list', async ({ page }) => {
  await openDemo(page);
  await page.goto('/admin/stock/low');
  const gupta = page.locator('div', { has: page.getByRole('heading', { name: 'Gupta Distributors' }) }).last();
  await expect(gupta.getByText('Jeera 100 g')).toBeVisible();
  const href = await gupta.getByRole('link', { name: 'Send order on WhatsApp' }).getAttribute('href');
  expect(href).toMatch(/^https:\/\/wa\.me\/919811000002\?text=/);
  expect(decodeURIComponent(href!.split('text=')[1]!)).toContain('Jeera 100 g — 6 packet');

  await page.goto('/admin/stock/expiry');
  await expect(page.getByText('Toned Milk 500 ml')).toBeVisible();
  await expect(page.getByText(/Expires in 1 days/)).toBeVisible();
  await page.getByRole('button', { name: 'Remove from stock' }).first().click();
  await expect(page.getByRole('dialog', { name: 'Adjust stock' })).toBeVisible();
});
