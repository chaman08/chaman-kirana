import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { addPacked, customerPhone, openCheckout, ownerGo, ownerSetupWithCloud, placeOrder, resetCloud, setOrdersOn, syncNow } from './cloudHelpers';
import { openDemo, wedgeScan } from './helpers';

test.beforeEach(resetCloud);
const shot = (p: Page, name: string) => (process.env.SHOTS ? p.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }) : undefined);

async function a11y(page: Page, what: string) {
  await page.waitForTimeout(400);
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${what}: ${v.id} ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}

test('demo: members list, reminder, fee receipt, undo, and scanning a member\'s code', async ({ page }) => {
  await openDemo(page);
  await page.goto('/admin/more');
  await expect(page.getByRole('link', { name: /Members/ })).toContainText('2 fee reminders to send');
  await page.getByRole('link', { name: /Members/ }).click();
  await expect(page.getByTestId('fee-reminder')).toHaveCount(2);
  await a11y(page, 'members');
  await shot(page, 'p2-members');
  const wa = page.getByRole('link', { name: 'Remind: Anita Rao' });
  expect(decodeURIComponent((await wa.getAttribute('href'))!)).toContain("Please pay next month's fee ₹299");
  await page.context().route(/wa\.me|whatsapp/, (r) => r.fulfill({ body: 'ok' }));
  await wa.click();
  await expect(page.getByTestId('fee-reminder')).toHaveCount(1);
  await page.getByRole('radio', { name: /Ended/ }).click();
  await expect(page.getByRole('link', { name: /Geeta Joshi/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Priya Sharma/ })).toHaveCount(0);

  await page.getByRole('link', { name: /Geeta Joshi/ }).click();
  await page.getByRole('button', { name: 'Take fee' }).click();
  await shot(page, 'p2-fee');
  await page.getByRole('dialog').getByRole('button', { name: 'Received ₹299' }).click();
  await expect(page.getByTestId('fee-receipt')).toContainText('Geeta Joshi');
  await expect(page.getByTestId('fee-receipt')).not.toContainText('GST');
  await shot(page, 'p2-receipt');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('member-status')).toContainText('Member');
  await a11y(page, 'member card');
  page.on('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByText('Undone')).toBeVisible();
  await expect(page.getByText(/^Ended on/)).toBeVisible();

  await page.goto('/admin/bill');
  await page.getByRole('button', { name: 'Camera' }).click();
  await wedgeScan(page, 'CKMPRYA2345');
  await expect(page.getByTestId('bill-customer')).toContainText('Priya Sharma');
  await expect(page.getByTestId('bill-customer')).toContainText('Member prices');
});

test('a customer asks in the app, pays at the shop, and gets member prices online', async ({ page, browser }) => {
  test.setTimeout(180_000);
  await ownerSetupWithCloud(page, [{ en: 'Toor Dal 1kg', hi: 'तूर दाल', price: '150', stock: '30' }]);
  // member price typed by hand, and a plan
  await ownerGo(page, '/admin/items');
  await page.getByRole('link', { name: /Toor Dal/ }).click();
  await page.getByRole('link', { name: 'Edit' }).or(page.getByRole('button', { name: 'Edit' })).first().click();
  await page.getByLabel(/Member price/).fill('130');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'Toor Dal 1kg' })).toBeVisible(); // saved: leaving sooner would stop the save
  await ownerGo(page, '/admin/more/pricing');
  await page.getByRole('button', { name: 'Add a plan' }).click();
  await page.getByLabel('Plan name').fill('Monthly');
  await page.getByLabel('Fee per month (₹)').fill('499');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('₹499 / month')).toBeVisible();
  await a11y(page, 'plans');
  await setOrdersOn(page, true);
  await syncNow(page);

  const shop = await customerPhone(browser);
  await shop.goto('/shop/');
  const card = shop.getByTestId('member-card');
  await expect(card).toContainText('₹499 a month');
  await expect(card).toContainText('A member saves ₹20');
  await expect(card).not.toContainText('delivery');
  const [a, b] = [await card.boundingBox(), await shop.getByRole('link', { name: /Order for pickup/ }).boundingBox()];
  expect(a!.y).toBeLessThan(b!.y);
  await shot(shop, 'p2-home');
  await card.getByRole('link', { name: 'See how to join' }).click();
  await a11y(shop, 'membership page');
  await shot(shop, 'p2-join');
  await shop.getByRole('button', { name: 'Ask to join' }).click();
  await shop.getByLabel('Your name').fill('Asha Verma');
  await shop.getByLabel('Mobile number').fill('9812345678');
  await shop.getByLabel('I have read this and agree').check();
  await shop.getByRole('button', { name: 'Save and continue' }).click();
  await expect(shop.getByTestId('member-request')).toContainText('Pay ₹499 at the shop');
  await addPacked(shop, 'daal', 'Toor Dal 1kg');
  await shop.goto('/shop/cart');
  await expect(shop.getByText('As a member you would save ₹20 on this cart')).toBeVisible();

  await ownerGo(page, '/admin/more/members');
  await page.getByRole('button', { name: 'Open' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText(/typed in the app, not checked/)).toBeVisible();
  await expect(sheet.getByRole('radio', { name: 'New customer: Asha Verma' })).toHaveAttribute('aria-checked', 'true');
  await a11y(page, 'join request');
  await shot(page, 'p2-request');
  await sheet.getByRole('radio', { name: 'UPI' }).click();
  await sheet.getByRole('button', { name: 'Received ₹499' }).click();
  await expect(page.getByText(/now gets member prices in the app/)).toBeVisible();
  await expect(page.getByRole('link', { name: /Asha Verma/ })).toBeVisible();
  await syncNow(page);

  await shop.goto('/shop/member');
  await expect(shop.getByTestId('member-status')).toContainText('You are a member');
  await expect(shop.getByRole('img', { name: 'Your member QR code' })).toBeVisible();
  await a11y(shop, 'member status');
  await shot(shop, 'p2-member');
  await shop.goto('/shop/catalogue');
  await expect(shop.getByText('Member price').first()).toBeVisible();
  await expect(shop.locator('s', { hasText: '₹150' }).first()).toBeVisible();
  await shot(shop, 'p2-catalogue');
  await shop.goto('/shop/cart');
  await expect(shop.getByText('You save ₹20 as a member')).toBeVisible();
  await openCheckout(shop, { name: 'Asha Verma', phone: '9812345678' });
  await placeOrder(shop);
  await expect(shop.getByText('₹130').first()).toBeVisible();

  await shop.goto('/shop/account');
  await expect(shop.getByTestId('member-account')).toContainText('Paid until');
  await a11y(shop, 'account');
  await shop.goto('/shop/member');
  await shop.getByRole('button', { name: 'Cancel membership' }).click();
  await expect(shop.getByText(/The fee is not returned/).last()).toBeVisible();
  await shop.getByRole('button', { name: 'Cancel it' }).click();
  await expect(shop.getByTestId('member-status')).toContainText('Cancelled. You keep member prices until');

  await syncNow(page);
  await ownerGo(page, '/admin/more/members');
  await expect(page.getByRole('link', { name: /Asha Verma/ })).toContainText('Cancelled');
  await page.getByRole('link', { name: /Asha Verma/ }).click();
  await expect(page.getByTestId('khata-bill')).toContainText('Membership cancelled: no new khata');
});
