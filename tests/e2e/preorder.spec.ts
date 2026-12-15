import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { addPacked, customerPhone, openCheckout, ownerGo, ownerSetupWithCloud, placeOrder, resetCloud, setOrdersOn, syncNow } from './cloudHelpers';

/** Membership phase 5: an item bought only when ordered, the cutoff, and the list of what to buy. */
test.beforeEach(resetCloud);
const shot = (p: Page, name: string) => (process.env.SHOTS ? p.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }) : undefined);

async function a11y(page: Page, what: string) {
  await page.waitForTimeout(400);
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${what}: ${v.id} ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}
async function cutoff(page: Page, time: string) {
  await ownerGo(page, '/admin/more/online');
  await page.getByLabel(/Pre-orders for the next day close at/).fill(time);
  await page.getByRole('button', { name: 'Save online shop settings' }).click();
  await expect(page.getByText('Saved.').first()).toBeVisible();
}

test('pre-order: no stock needed, comes tomorrow, purchase list adds up, then the purchase is entered', async ({ page, browser }) => {
  test.setTimeout(240_000);
  await ownerSetupWithCloud(page, [
    { en: 'Milk 500ml', hi: 'दूध', price: '30', stock: '0' },
    { en: 'Toor Dal 1kg', hi: 'तूर दाल', price: '150', stock: '30' },
  ]);
  await ownerGo(page, '/admin/items');
  await page.getByRole('link', { name: /Milk/ }).click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('switch', { name: /Pre-order only/ }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'Milk 500ml' })).toBeVisible();
  await setOrdersOn(page, true);
  await cutoff(page, '23:59');
  await syncNow(page);

  // ---- First customer: milk and dal together, tomorrow
  const shop = await customerPhone(browser);
  await shop.goto('/shop/catalogue');
  await expect(shop.getByText('Pre-order', { exact: true })).toBeVisible();
  await shop.getByRole('link', { name: /Milk 500ml/ }).first().click();
  await expect(shop.getByTestId('preorder-note')).toContainText('Order before 11:59 pm to get it tomorrow.');
  await a11y(shop, 'item');
  await shot(shop, 'p5-item');
  await addPacked(shop, 'milk', 'Milk 500ml', 2);
  await addPacked(shop, 'daal', 'Toor Dal 1kg');
  await shop.goto('/shop/cart');
  await expect(shop.getByTestId('preorder-cart')).toContainText('This order comes tomorrow');
  await expect(shop.getByTestId('preorder-cart')).toContainText('Everything comes together');
  await a11y(shop, 'cart');
  await shot(shop, 'p5-cart');
  await openCheckout(shop, { name: 'Asha Verma', phone: '9812345678' });
  await expect(shop.getByTestId('chosen-slot')).toContainText('Tomorrow');
  await placeOrder(shop);
  await expect(shop.getByTestId('preorder-until')).toContainText('you can cancel until Today, 11:59 pm');
  await expect(shop.getByRole('button', { name: 'Cancel order' })).toBeVisible();
  await a11y(shop, 'order');
  await shot(shop, 'p5-order');

  // ---- Second customer: milk only
  const second = await customerPhone(browser);
  await addPacked(second, 'milk', 'Milk 500ml', 3);
  await second.goto('/shop/cart');
  await expect(second.getByTestId('preorder-cart')).not.toContainText('Everything comes together');
  await openCheckout(second, { name: 'Meena Rao', phone: '9822222222' });
  await placeOrder(second);

  // ---- Owner: 5 milk to buy, no dal on the list
  await ownerGo(page, '/admin/orders');
  await expect(page.getByRole('link', { name: /To buy for pre-orders/ })).toContainText('1 items tomorrow');
  await page.getByRole('link', { name: /To buy for pre-orders/ }).click();
  await page.getByRole('radio', { name: 'Tomorrow (2)' }).click();
  await expect(page.getByTestId('buy-list').getByRole('listitem')).toHaveCount(1);
  await expect(page.getByTestId('buy-list')).toContainText('5 pcs');
  await expect(page.getByTestId('buy-list')).toContainText('In 2 orders');
  await expect(page.getByText(/still coming in until/)).toBeVisible();
  await expect(page.getByText(/2 orders are not accepted yet/)).toBeVisible();
  expect(decodeURIComponent((await page.getByRole('link', { name: 'Send the list on WhatsApp' }).getAttribute('href'))!)).toContain('• Milk 500ml: 5 pcs');
  await a11y(page, 'purchase list');
  await shot(page, 'p5-buy');
  await page.getByRole('button', { name: 'Bought it: enter the purchase' }).click();
  await expect(page.getByText('Milk 500ml')).toBeVisible();
  await expect(page.locator('input[value="5"]')).toBeVisible();
  await shot(page, 'p5-purchase');

  // ---- After the cutoff: one day later
  await cutoff(page, '00:00');
  const late = await customerPhone(browser);
  await late.goto('/shop/catalogue');
  await late.getByRole('link', { name: /Milk 500ml/ }).first().click();
  await expect(late.getByTestId('preorder-note')).toContainText('Order now and it comes on');
  await addPacked(late, 'milk', 'Milk 500ml');
  await openCheckout(late, { name: 'Ravi Das', phone: '9833333333' });
  await expect(late.getByTestId('chosen-slot')).not.toContainText(/Today|Tomorrow/);
  await placeOrder(late);
});
