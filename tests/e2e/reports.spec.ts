import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { openDemo, wedgeScan } from './helpers';
import { resetCloud } from './cloudHelpers';

// Phone-only tests: start from an empty cloud, so the owner app opens without an owner sign-in.
test.beforeEach(resetCloud);

const ATTA = '8900000001125'; // demo Wheat Atta 5 kg: sells ₹270, cost ₹245

const rupees = (s: string) => Math.round(Number(s.replace(/[₹,]/g, '')) * 100);
const inr = (paise: number) => '₹' + (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

test('reports: today sales and profit, expense, cash closing, CSV, dead stock', async ({ page }) => {
  await openDemo(page);
  await page.getByRole('button', { name: 'Camera' }).click();

  // One cash bill today
  await wedgeScan(page, ATTA);
  await page.getByRole('button', { name: 'Pay' }).click();
  await page.getByLabel('Cash received').fill('270');
  await page.getByRole('button', { name: 'Complete bill' }).click();
  await page.getByRole('dialog', { name: 'Bill saved' }).getByRole('button', { name: 'New bill' }).click();

  // Today's report
  await page.getByRole('link', { name: 'Reports' }).click();
  await expect(page.getByTestId('rep-sales')).toHaveText('₹270.00');
  await expect(page.getByTestId('rep-profit')).toHaveText('₹25.00');
  await expect(page.getByTestId('rep-cash')).toHaveText('₹270.00');
  await expect(page.getByTestId('rep-upi')).toHaveText('₹0.00');
  await expect(page.getByRole('list', { name: 'Best sellers' })).toContainText('Wheat Atta 5 kg');

  // Last 7 days include the demo history and a per-day chart
  await page.getByRole('radio', { name: '7 days' }).click();
  await expect(page.getByRole('img', { name: 'Sales per day' })).toBeVisible();
  expect(rupees(await page.getByTestId('rep-sales').innerText())).toBeGreaterThan(27000);
  await page.getByRole('radio', { name: 'Today' }).click();

  // Expense paid from the drawer
  await page.getByRole('link', { name: /^Expenses/ }).click();
  await page.getByRole('button', { name: 'Add' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add expense' });
  await sheet.getByRole('radio', { name: 'Other' }).click();
  await sheet.getByLabel('Amount').fill('50');
  await sheet.getByLabel(/^Note/).fill('Cleaning');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('list', { name: 'Expenses' })).toContainText('Other · Cleaning');
  await page.getByRole('button', { name: 'Back' }).click();

  // Daily cash closing: opening from yesterday + 270 − 50
  await page.getByRole('link', { name: /^Daily cash closing/ }).click();
  await expect(page.getByTestId('close-sales')).toHaveText('₹270.00');
  await expect(page.getByTestId('close-expenses')).toHaveText('₹50.00');
  const opening = rupees(await page.getByLabel(/^Cash in drawer at start of day/).inputValue());
  expect(opening).toBeGreaterThan(0); // carried from yesterday's demo closing
  const expected = opening + 27000 - 5000;
  await expect(page.getByTestId('close-expected')).toHaveText(inr(expected));
  await page.getByLabel('Cash you counted').fill(String((expected - 1000) / 100));
  await expect(page.getByTestId('close-diff')).toHaveText('Short by ₹10.00');
  await page.getByLabel(/^Note/).fill('Gave extra change');
  await page.getByRole('button', { name: 'Save closing' }).click();
  await expect(page.getByText(/Closing saved for/)).toBeVisible();
  await expect(page.getByText(/Closed: counted/)).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();

  // CSV of today's bills
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Bills' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^bills_\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = await readFile((await download.path())!, 'utf8');
  expect(csv).toContain('Bill no,Date,Time');
  expect(csv).toMatch(/CK-\d{6}-0001,.*270\.00,0\.00,0\.00,paid/);

  // Dead stock: demo items that never sold
  await page.getByRole('link', { name: /^Slow sellers/ }).click();
  await expect(page.getByTestId('dead-summary')).toContainText('of money stuck');
  await expect(page.getByRole('list', { name: 'Dead stock' })).toContainText('Instant Coffee 50 g');
  await page.getByRole('button', { name: 'Back' }).click();

  // Monthly profit shows this month after expenses
  await page.getByRole('link', { name: /^Monthly profit/ }).click();
  await expect(page.getByRole('heading', { level: 2 }).first()).toBeVisible();
  await expect(page.getByText('− Expenses').first()).toBeVisible();
});
