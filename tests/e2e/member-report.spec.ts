import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { resetCloud } from './cloudHelpers';
import { openDemo, wedgeScan } from './helpers';

/** Membership phase 6: the membership report and the target income. Demo: 3 active, 1 late, 1 ended member at ₹299. */
test.beforeEach(resetCloud);
const shot = (p: Page, name: string) => (process.env.SHOTS ? p.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }) : undefined);

async function a11y(page: Page, what: string) {
  await page.waitForTimeout(400);
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${what}: ${v.id} ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}

test('membership report: members, target, a member bill, khata, and changing the target', async ({ page }) => {
  await openDemo(page);
  await page.goto('/admin/reports');
  await page.getByRole('link', { name: /Membership report/ }).click();
  await expect(page.getByTestId('mrep-active')).toContainText('3');
  await expect(page.getByTestId('mrep-grace')).toContainText('1');
  await expect(page.getByTestId('mrep-expired')).toContainText('1');
  await expect(page.getByTestId('mrep-more')).toHaveText('164 more members needed'); // 4 pay ₹1,196; ₹48,804 ÷ ₹299
  await expect(page.getByTestId('mrep-income')).toContainText('4 paying members bring ₹1,196');
  await expect(page.getByTestId('mrep-overdue')).toContainText('₹850');
  await expect(page.getByRole('link', { name: /Kavita Patil/ })).toContainText('was due on');
  const before = await page.getByTestId('mrep-saved').innerText();
  await a11y(page, 'report');
  await shot(page, 'p6-report');

  // A bill at member prices: one atta
  await page.goto('/admin/bill');
  await page.getByRole('button', { name: 'Camera' }).click();
  await wedgeScan(page, 'CKMPRYA2345');
  await expect(page.getByTestId('bill-customer')).toContainText('Member prices');
  await wedgeScan(page, '8900000001125'); // sells ₹270, cost ₹245
  await page.getByRole('button', { name: 'Pay' }).click();
  await page.getByLabel('Cash received').fill('245');
  await page.getByRole('button', { name: 'Complete bill' }).click();
  await expect(page.getByRole('dialog', { name: 'Bill saved' })).toBeVisible();
  await page.goto('/admin/reports/members');
  await expect(page.getByTestId('mrep-member')).toContainText('₹245.00');
  expect(before).toBe('₹0');
  await expect(page.getByTestId('mrep-saved')).toHaveText('₹25');

  // Change the target
  await page.getByRole('link', { name: 'Change target or plans' }).click();
  await page.getByLabel(/Target from membership fees/).fill('1500');
  await a11y(page, 'prices and fees');
  await page.getByRole('button', { name: 'Save target' }).click();
  await expect(page.getByText('Saved', { exact: false }).first()).toBeVisible();
  await page.goto('/admin/reports/members');
  await expect(page.getByTestId('mrep-more')).toHaveText('2 more members needed');
});
