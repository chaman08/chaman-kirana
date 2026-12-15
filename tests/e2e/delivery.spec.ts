import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { addPacked, customerPhone, ownerGo, ownerSetupWithCloud, resetCloud, setOrdersOn, syncNow } from './cloudHelpers';

/** Membership phase 4: home delivery, from the owner's settings to a family helper taking the money at the door. */
test.beforeEach(resetCloud);
const shot = (p: Page, name: string) => (process.env.SHOTS ? p.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }) : undefined);

async function a11y(page: Page, what: string) {
  await page.waitForTimeout(400);
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${what}: ${v.id} ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}
async function details(shop: Page, name: string, phone: string) {
  await shop.getByLabel('Your name').fill(name);
  await shop.getByLabel('Mobile number').fill(phone);
  await shop.getByLabel('I have read this and agree').check();
  await shop.getByRole('button', { name: 'Save and continue' }).click();
}
async function address(shop: Page, house: string) {
  await shop.getByRole('radio', { name: /Deliver to my home/ }).click();
  await shop.getByLabel('House or flat number').fill(house);
  await shop.getByRole('button', { name: 'Save address' }).click();
  await expect(shop.getByTestId('address')).toContainText(house);
}
const times = (shop: Page) => shop.getByRole('radiogroup', { name: 'When should we bring it?' }).getByRole('radio');

test('delivery: settings, fee, full time hidden, helper delivers for cash; free for a member', async ({ page, browser }) => {
  test.setTimeout(300_000);
  await ownerSetupWithCloud(page, [{ en: 'Toor Dal 1kg', hi: 'तूर दाल', price: '150', stock: '30' }]);
  await ownerGo(page, '/admin/more/pricing');
  await page.getByRole('button', { name: 'Add a plan' }).click();
  await page.getByLabel('Plan name').fill('Monthly');
  await page.getByLabel('Fee per month (₹)').fill('499');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('₹499 / month')).toBeVisible();

  // ---- Owner: delivery on, 1 order in each time
  await setOrdersOn(page, true);
  await page.getByRole('switch', { name: /Home delivery/ }).click();
  await expect(page.getByLabel(/Charge for non-members/)).toHaveValue('20');
  await expect(page.getByLabel('Time 1 from')).toHaveValue('08:00');
  await page.getByLabel(/Most orders in one delivery time/).fill('1');
  await a11y(page, 'delivery settings');
  await shot(page, 'p4-settings');
  await page.getByRole('button', { name: 'Save delivery' }).click();
  await expect(page.getByText('Delivery saved. Customers see the change now.')).toBeVisible();

  // ---- Owner: a login for a family member
  await ownerGo(page, '/admin/more/helpers');
  const helperMail = `ravi${Date.now()}@example.com`;
  await page.getByLabel('Their name').fill('Ravi');
  await page.getByLabel('Their email').fill(helperMail);
  await page.getByLabel(/Password for them/).fill('ravi-pass-1');
  await page.getByRole('button', { name: 'Create login' }).click();
  await expect(page.getByText('Ravi can sign in now.')).toBeVisible();
  await a11y(page, 'helpers');
  await shot(page, 'p4-helpers');
  await syncNow(page);

  // ---- Customer who is not a member: ₹20 on top
  const shop = await customerPhone(browser);
  await shop.goto('/shop/');
  await expect(shop.getByTestId('member-card')).toContainText('Free home delivery');
  await expect(shop.getByRole('link', { name: /Order for delivery or pickup/ })).toBeVisible();
  await addPacked(shop, 'daal', 'Toor Dal 1kg');
  await shop.goto('/shop/cart');
  await shop.getByRole('button', { name: /Delivery or pickup/ }).click();
  await details(shop, 'Asha Verma', '9812345678');
  await expect(shop.getByRole('radio', { name: /I will collect it/ })).toHaveAttribute('aria-checked', 'true');
  await expect(shop.getByText('₹20 for this order. Free for members.')).toBeVisible();
  await address(shop, 'B-204');
  await expect(shop.getByTestId('delivery-total')).toContainText('Delivery charge');
  const before = await times(shop).count();
  expect(before).toBeGreaterThanOrEqual(3); // tomorrow's three, and today's that are still open
  await a11y(shop, 'checkout');
  await shot(shop, 'p4-checkout');
  await shop.getByRole('button', { name: 'Place order — ₹170' }).click();
  await expect(shop.getByText('Order sent. The shop will accept it soon.')).toBeVisible();
  await expect(shop.getByText(/^Delivery: /)).toBeVisible();
  await expect(shop.getByText('B-204')).toBeVisible();
  await expect(shop.getByText('Pickup code')).toHaveCount(0);
  await a11y(shop, 'order');
  await shot(shop, 'p4-order');

  // ---- Another customer: the full time is not offered. They join, the shop confirms, and delivery is free.
  const second = await customerPhone(browser);
  await addPacked(second, 'daal', 'Toor Dal 1kg');
  await second.goto('/shop/member');
  await second.getByRole('button', { name: 'Ask to join' }).click();
  await details(second, 'Meena Rao', '9822222222');
  await expect(second.getByTestId('member-request')).toBeVisible();
  await second.goto('/shop/checkout');
  await address(second, 'C-11');
  await expect(times(second)).toHaveCount(before - 1);
  await expect(second.getByRole('button', { name: 'Place order — ₹170' })).toBeEnabled();

  await ownerGo(page, '/admin/more/members');
  await page.getByRole('button', { name: 'Open' }).click();
  await page.getByRole('dialog').getByRole('radio', { name: 'UPI' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Received ₹499' }).click();
  await expect(page.getByText(/now gets member prices in the app/)).toBeVisible();
  await syncNow(page);
  await second.reload();
  await expect(second.getByText('Free, because you are a member')).toBeVisible();
  await second.getByRole('button', { name: /Place order/ }).click();
  await expect(second.getByText('Order sent. The shop will accept it soon.')).toBeVisible();
  await expect(second.getByText('Free delivery')).toBeVisible();

  // ---- Owner: filter by time, accept, pack, give to Ravi
  await ownerGo(page, '/admin/orders');
  const chips = page.getByRole('radiogroup', { name: 'Show' });
  await expect(chips.getByRole('radio', { name: 'All (2)' })).toBeVisible();
  await expect(chips.getByRole('radio', { name: 'Pickup (0)' })).toBeVisible();
  await expect(chips.getByRole('radio')).toHaveCount(4);
  await chips.getByRole('radio').nth(2).click();
  await expect(page.getByRole('link', { name: /D-\d{6}-/ })).toHaveCount(1);
  await a11y(page, 'orders');
  await shot(page, 'p4-orders');
  await page.getByRole('link', { name: /D-\d{6}-001/ }).click();
  await expect(page.getByText('B-204')).toBeVisible();
  await page.getByRole('button', { name: 'Accept' }).click();
  await page.getByRole('button', { name: 'Start packing' }).click();
  await page.getByRole('button', { name: 'Mark packed' }).click();
  await expect(page.getByRole('button', { name: 'Out for delivery' })).toBeVisible();
  await page.getByRole('radio', { name: 'Ravi' }).click();
  await expect(page.getByRole('radio', { name: 'Ravi' })).toHaveAttribute('aria-checked', 'true');
  await a11y(page, 'order to deliver');
  await shot(page, 'p4-owner-order');

  // ---- Ravi's phone: only his delivery, and no way into the owner app
  const ravi = await customerPhone(browser);
  await ravi.goto('/admin/helper');
  await a11y(ravi, 'helper sign-in');
  await ravi.getByLabel('Email').fill(helperMail);
  await ravi.getByLabel('Password').fill('ravi-pass-1');
  await ravi.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(ravi.getByTestId('delivery')).toHaveCount(1);
  await expect(ravi.getByTestId('delivery')).toContainText('B-204');
  await expect(ravi.getByTestId('delivery')).toContainText('Take ₹170');
  await ravi.getByRole('button', { name: 'I am taking this now' }).click();
  await expect(ravi.getByText('You have it: on the way')).toBeVisible();
  await shot(ravi, 'p4-helper');
  await a11y(ravi, 'helper list');
  await shop.reload();
  await expect(shop.getByText('Your order is on the way to you.')).toBeVisible();

  // nobody home once, then delivered for cash
  await ravi.getByRole('button', { name: 'Could not deliver' }).click();
  await ravi.getByRole('button', { name: 'Nobody at home' }).click();
  await ravi.getByRole('button', { name: 'Mark as not delivered' }).click();
  await ravi.getByRole('button', { name: 'I am taking this now' }).click();
  await ravi.getByRole('button', { name: 'Delivered: take ₹170' }).click();
  await expect(ravi.getByRole('button', { name: '₹170 received, delivered' })).toBeDisabled();
  await ravi.getByRole('dialog').getByRole('radio', { name: 'Cash' }).click();
  await ravi.getByRole('button', { name: '₹170 received, delivered' }).click();
  await expect(ravi.getByText('No deliveries for you right now.')).toBeVisible();
  await expect(ravi.getByTestId('helper-money')).toContainText('₹170');
  await ravi.goto('/admin');
  await expect(ravi).toHaveURL(/\/admin\/helper$/);

  await shop.reload();
  await expect(shop.getByText('Delivered. Thank you!')).toBeVisible();
  await expect(shop.getByText(/Could not deliver: Nobody at home/)).toBeVisible();

  // ---- Owner delivers the member's order by himself, and both bills are in the reports
  await ownerGo(page, '/admin/orders');
  await page.getByRole('link', { name: /D-\d{6}-002/ }).click();
  await page.getByRole('button', { name: 'Accept' }).click();
  await page.getByRole('button', { name: 'Start packing' }).click();
  await page.getByRole('button', { name: 'Mark packed' }).click();
  await page.getByRole('button', { name: 'Out for delivery' }).click();
  await page.getByRole('button', { name: /^Delivered: take/ }).click();
  await page.getByRole('dialog').getByRole('radio', { name: 'UPI' }).click();
  await page.getByRole('button', { name: /received, delivered/ }).click();
  await expect(page.getByText(/Delivered\. Bill CK-\d{6}-W002 made\./)).toBeVisible();
  await syncNow(page);
  await ownerGo(page, '/admin/reports');
  await expect(page.getByText('Home deliveries')).toBeVisible();
  await expect(page.getByText('Home delivery', { exact: true })).toHaveCount(0); // a charge is not a best seller
  await ownerGo(page, '/admin/more/helpers');
  await expect(page.getByText('Today: ₹170 cash to take from them, ₹0 by UPI')).toBeVisible();
});
