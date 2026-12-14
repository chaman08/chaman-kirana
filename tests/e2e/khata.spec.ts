import { expect, test } from '@playwright/test';
import { openDemo, wedgeScan } from './helpers';
import { resetCloud } from './cloudHelpers';

// Phone-only tests: start from an empty cloud, so the owner app opens without an owner sign-in.
test.beforeEach(resetCloud);

test('khata: credit on a bill, old balance, repayment, reminder, credit limit', async ({ page }) => {
  await openDemo(page);
  await page.getByRole('button', { name: 'Camera' }).click();

  // Sell ₹270 on khata to Sunita Devi (limit ₹1,000)
  await wedgeScan(page, '8900000001125');
  await page.getByRole('button', { name: 'Pay' }).click();
  await page.getByRole('tab', { name: 'Khata' }).click();
  await page.getByRole('button', { name: /Choose customer/ }).click();
  await page.getByRole('button', { name: /Sunita Devi/ }).click();
  await page.getByRole('button', { name: 'Complete bill' }).click();
  await page.getByRole('button', { name: 'New bill' }).click();

  await page.getByRole('link', { name: 'Khata' }).click();
  await expect(page.getByTestId('khata-outstanding')).toHaveText('To collect: ₹270.00 from 1 customers');
  await page.getByRole('link', { name: /Sunita Devi/ }).click();
  await expect(page.getByTestId('khata-balance')).toHaveText('₹270.00');

  // Old balance from the paper khata
  await page.getByRole('button', { name: 'Old balance / correction' }).click();
  await page.getByRole('textbox', { name: 'Amount' }).fill('800');
  await page.getByLabel('Note').fill('Paper khata till Nov');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('khata-balance')).toHaveText('₹1,070.00');

  // WhatsApp reminder is pre-filled with the balance and goes to her number
  const href = await page.getByRole('link', { name: 'Remind on WhatsApp' }).getAttribute('href');
  expect(href).toMatch(/^https:\/\/wa\.me\/919822000002\?text=/);
  expect(decodeURIComponent(href!.split('text=')[1]!)).toContain('Your khata balance at Chaman Kirana Stores is ₹1,070.00');

  // She pays ₹500 by UPI
  await page.getByRole('button', { name: 'Payment received' }).click();
  await page.getByRole('textbox', { name: 'Amount received' }).fill('500');
  await page.getByRole('radio', { name: 'UPI' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('khata-balance')).toHaveText('₹570.00');
  await expect(page.getByText('Paid · UPI')).toBeVisible();

  // Next khata bill would cross her ₹1,000 limit → the app asks first
  await page.getByRole('link', { name: 'Bill', exact: true }).click();
  await wedgeScan(page, '8900000001125');
  await wedgeScan(page, '8900000001125'); // ₹540 → 570 + 540 = 1,110 > 1,000
  await page.getByRole('button', { name: 'Pay' }).click();
  await page.getByRole('tab', { name: 'Khata' }).click();
  await page.getByRole('button', { name: /Choose customer/ }).click();
  await page.getByRole('button', { name: /Sunita Devi/ }).click();
  page.once('dialog', (d) => { expect(d.message()).toContain('above the limit'); void d.dismiss(); });
  await page.getByRole('button', { name: 'Complete bill' }).click();
  await expect(page.getByRole('dialog', { name: 'Payment' })).toBeVisible(); // refused, still on payment
});
