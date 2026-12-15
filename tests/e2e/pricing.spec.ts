import { expect, test, type Page } from '@playwright/test';
import { resetCloud } from './cloudHelpers';
import { openDemo, wedgeScan } from './helpers';

test.beforeEach(resetCloud);

const ATTA = '8900000001125'; // demo Wheat Atta 5 kg: regular ₹270, cost ₹245
const total = (page: Page) => page.getByTestId('bill-total');

async function choose(page: Page, name: RegExp) {
  await page.getByTestId('bill-customer').click();
  await page.getByRole('dialog').getByRole('button', { name }).click();
}

test('member bill: prices follow the customer, savings are shown and shared', async ({ page }) => {
  await openDemo(page);
  await page.getByRole('button', { name: 'Camera' }).click();
  await expect(page.getByTestId('bill-customer')).toContainText('Walk-in customer');
  await wedgeScan(page, ATTA);
  await expect(total(page)).toHaveText('₹270.00');
  await expect(page.getByTestId('bill-savings')).toHaveText('As a member you would have saved ₹25.00');

  // the customer says they are a member after the first item
  await choose(page, /Priya Sharma/);
  await expect(page.getByTestId('bill-customer')).toContainText('Member prices');
  await expect(total(page)).toHaveText('₹245.00');
  await expect(page.getByTestId('bill-savings')).toHaveText('Regular ₹270.00 · You pay ₹245.00 · You saved ₹25.00');
  await wedgeScan(page, ATTA);
  await expect(total(page)).toHaveText('₹490.00');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/bill-member.png` });

  // back to walk-in: regular prices again
  await page.getByRole('button', { name: 'Back to walk-in customer' }).click();
  await expect(total(page)).toHaveText('₹540.00');
  await choose(page, /Priya Sharma/);
  await expect(total(page)).toHaveText('₹490.00');

  await page.getByRole('button', { name: 'Pay', exact: true }).click();
  await page.getByRole('button', { name: 'Complete bill' }).click();
  const done = page.getByRole('dialog', { name: 'Bill saved' });
  await expect(done.getByText('You saved ₹50.00')).toBeVisible();
  const wa = decodeURIComponent((await done.getByRole('link', { name: 'WhatsApp' }).getAttribute('href'))!);
  expect(wa).toContain('You saved ₹50.00');
  expect(wa).toContain('*Total: ₹490.00*');
});

test('pricing rules, item member price and making a member', async ({ page }) => {
  await openDemo(page);
  await page.goto('/admin/more/pricing');
  await expect(page.getByText('cost ₹27.20 → a member pays ₹27.50, or ₹29.00 if perishable')).toBeVisible();
  await page.getByLabel('Margin on perishables for members (%)').fill('10');
  await page.getByRole('radio', { name: '₹1', exact: true }).click();
  await expect(page.getByText('a member pays ₹28.00, or ₹30.00 if perishable')).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/pricing.png`, fullPage: true });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('link', { name: /Prices & membership rules/ })).toBeVisible(); // saved

  await page.goto('/admin/items');
  await page.getByRole('searchbox').fill('bread');
  await page.getByRole('link', { name: /White Bread/ }).click();
  await expect(page.getByTestId('member-price')).toContainText('₹42.00'); // 38 + 10% = 41.80 → 42
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/item.png`, fullPage: true });

  await page.goto('/admin/khata');
  await page.getByRole('link', { name: /Priya Sharma/ }).click();
  await expect(page.getByTestId('member-status')).toContainText('Member');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/member.png`, fullPage: true });
  page.on('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Cancel membership' }).click();
  await expect(page.getByText(/Cancelled\. Member prices stop after/)).toBeVisible();
  await page.getByRole('button', { name: 'Take fee' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Received ₹299' }).click();
  await expect(page.getByTestId('fee-receipt')).toContainText('TOTAL');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Cancel membership' })).toBeVisible();
});
