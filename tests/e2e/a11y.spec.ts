import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { addPacked, checkout, customerPhone, ownerGo, ownerSetupWithCloud, resetCloud, setOrdersOn } from './cloudHelpers';

/**
 * Accessibility: every main screen of both apps is checked with axe (WCAG 2.1 A and AA rules: contrast, labels,
 * names of buttons and links, headings, language, …). A screen fails on any serious or critical problem.
 */
test.beforeEach(resetCloud);

async function check(page: Page, what: string) {
  await page.waitForLoadState('networkidle').catch(() => undefined);
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  const report = bad.map((v) => `${what}: ${v.id} (${v.impact}) ${v.help}\n   ${v.nodes.slice(0, 4).map((n) => n.target.join(' ')).join('\n   ')}`).join('\n');
  expect(bad, report).toEqual([]);
}

test('customer and owner screens have no serious accessibility problems', async ({ page, browser }) => {
  test.setTimeout(300_000);
  await ownerSetupWithCloud(page, [
    { en: 'Toor Dal 1kg', hi: 'तूर दाल', price: '150', stock: '30' },
    { en: 'Basmati Rice', hi: 'बासमती चावल', kg: true, price: '120', stock: '20' },
    { en: 'Parle G Biscuit', hi: 'पारले जी', price: '10', stock: '0' },
  ]);
  await setOrdersOn(page, true);

  const shop = await customerPhone(browser);
  await shop.goto('/shop/');
  await expect(shop.getByRole('link', { name: /Order for pickup/ })).toBeVisible();
  await check(shop, 'customer home');
  await shop.goto('/shop/catalogue');
  await expect(shop.getByText('Toor Dal 1kg')).toBeVisible();
  await check(shop, 'catalogue');
  await shop.getByRole('searchbox').fill('parle');
  await shop.getByRole('link', { name: /Parle G Biscuit/ }).first().click();
  await expect(shop.getByRole('button', { name: 'Tell me when it is back' })).toBeVisible();
  await check(shop, 'product (out of stock)');
  await shop.goto('/shop/catalogue');
  await shop.getByRole('searchbox').fill('chawal');
  await shop.getByRole('link', { name: 'Add Basmati Rice to cart' }).click();
  await check(shop, 'product (loose)');
  await addPacked(shop, 'daal', 'Toor Dal 1kg');
  await shop.goto('/shop/cart');
  await expect(shop.getByRole('button', { name: /Choose pickup time/ })).toBeVisible();
  await check(shop, 'cart');
  await shop.getByRole('button', { name: /Choose pickup time/ }).click();
  await expect(shop.getByLabel('Your name')).toBeVisible();
  await check(shop, 'checkout details');
  await checkout(shop, { name: 'Asha Verma', phone: '9812345678' });
  await check(shop, 'order page');
  await shop.goto('/shop/orders');
  await check(shop, 'my orders');
  await shop.goto('/shop/account');
  await expect(shop.getByText('Asha Verma')).toBeVisible();
  await check(shop, 'account');
  await shop.goto('/shop/help');
  await check(shop, 'help');
  await shop.goto('/shop/legal');
  await check(shop, 'policies');
  await shop.goto('/shop/scan');
  await check(shop, 'scan & pay');
  await shop.goto('/shop/');
  await shop.getByRole('button', { name: 'Switch to Hindi' }).click();
  await expect(shop.getByRole('link', { name: /पिकअप/ }).first()).toBeVisible();
  await check(shop, 'customer home (Hindi)');

  for (const [path, what] of [
    ['/admin/bill', 'owner bill'], ['/admin/items', 'owner items'], ['/admin/reports', 'owner reports'],
    ['/admin/orders', 'owner orders'], ['/admin/more/members', 'owner members'], ['/admin/more/pricing', 'owner prices and fees'], ['/admin/more', 'owner more'], ['/admin/more/online', 'owner online shop'],
  ] as const) {
    await ownerGo(page, path);
    await page.waitForTimeout(500);
    await check(page, what);
  }
  await page.getByRole('link', { name: 'Orders' }).click();
  await page.getByRole('link', { name: /P-\d{6}-001/ }).click();
  await expect(page.getByRole('button', { name: 'Accept' })).toBeVisible();
  await check(page, 'owner order');
});
