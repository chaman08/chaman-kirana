import { expect, test, type Page } from '@playwright/test';
import { openDemo, wedgeScan } from './helpers';
import { resetCloud } from './cloudHelpers';

// Phone-only tests: start from an empty cloud, so the owner app opens without an owner sign-in.
test.beforeEach(resetCloud);

const ATTA = '8900000001125'; // demo Wheat Atta 5 kg, ₹270

async function startBilling(page: Page) {
  await openDemo(page);
  await expect(page.getByRole('heading', { name: 'Bill' })).toBeVisible();
  // No camera in the test browser: turn the camera panel off
  await page.getByRole('button', { name: 'Camera' }).click();
}

const total = (page: Page) => page.getByTestId('bill-total');

test('full billing flow: search, weigh, scan, discount, cash with change, share, stock reduced', async ({ page }) => {
  await startBilling(page);

  // Hinglish search → loose sugar → weight sheet opens → 500 g
  await page.getByRole('searchbox', { name: /Search item/ }).fill('chini');
  await page.getByRole('list', { name: 'Search' }).getByRole('button', { name: /Sugar/ }).click();
  await expect(page.getByRole('dialog', { name: 'Sugar' })).toBeVisible();
  await page.getByRole('button', { name: '0.5 kg' }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(total(page)).toHaveText('₹23.00');

  // USB/Bluetooth scanner, twice → stacks to 2 packets
  await wedgeScan(page, ATTA);
  await wedgeScan(page, ATTA);
  await expect(page.getByText('2 packet × ₹270')).toBeVisible();
  await expect(total(page)).toHaveText('₹563.00');

  // Edit a line: discount ₹10 on atta
  await page.getByRole('list', { name: 'Bill' }).getByRole('button', { name: /^Wheat Atta 5 kg/ }).click();
  await page.getByLabel('Discount (₹)').fill('10');
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(total(page)).toHaveText('₹553.00');

  // Pay cash with ₹600 → change ₹47
  await page.getByRole('button', { name: 'Pay' }).click();
  await expect(page.getByTestId('pay-total')).toHaveText('₹553.00');
  await page.getByLabel('Cash received').fill('600');
  await expect(page.getByTestId('change')).toHaveText('₹47.00');
  await page.getByRole('button', { name: 'Complete bill' }).click();

  const done = page.getByRole('dialog', { name: 'Bill saved' });
  await expect(done).toBeVisible();
  await expect(done.getByText(/Bill CK-\d{6}-0001/)).toBeVisible();
  await expect(done.getByText('Give back: ₹47.00')).toBeVisible();
  const wa = await done.getByRole('link', { name: 'WhatsApp' }).getAttribute('href');
  expect(wa).toMatch(/^https:\/\/wa\.me\/\?text=/);
  const text = decodeURIComponent(wa!.split('text=')[1]!);
  expect(text).toContain('*Total: ₹553.00*');
  expect(text).toContain('Wheat Atta 5 kg');
  await done.getByRole('button', { name: 'New bill' }).click();
  await expect(page.getByText('Scan an item or tap one below')).toBeVisible();

  // Stock went down: atta 15 → 13
  await page.getByRole('link', { name: 'Items' }).click();
  await page.getByRole('searchbox').fill('wheat atta');
  await expect(page.getByRole('link', { name: /Wheat Atta 5 kg/ })).toContainText('Stock: 13 packet');

  // The bill is in today's list
  await page.getByRole('link', { name: 'Bill', exact: true }).click();
  await page.getByRole('link', { name: 'Bills' }).click();
  await expect(page.getByText('Day total: ₹553.00 (1 bills)')).toBeVisible();
});

test('UPI: QR with exact amount and bill number, owner confirms receipt', async ({ page }) => {
  await startBilling(page);
  await wedgeScan(page, ATTA);
  await page.getByRole('button', { name: 'Pay' }).click();
  await page.getByRole('tab', { name: 'UPI' }).click();
  const qr = page.getByTestId('upi-qr');
  await expect(qr.locator('svg')).toBeVisible();
  const link = await qr.getAttribute('data-link');
  expect(link).toMatch(/^upi:\/\/pay\?pa=chamankirana%40upi&pn=Chaman%20Kirana%20Stores&am=270\.00&cu=INR&tn=Bill%20CK-\d{6}-0001$/);
  await expect(page.getByRole('note')).toContainText('cannot be checked automatically');
  await page.getByRole('button', { name: 'Payment received' }).click();
  await expect(page.getByRole('dialog', { name: 'Bill saved' })).toBeVisible();
});

test('khata and split payments, hold and resume, cancel with reason', async ({ page }) => {
  await startBilling(page);

  // Hold a bill for one customer, serve another
  await wedgeScan(page, ATTA);
  await page.getByRole('button', { name: 'Hold' }).click();
  await page.getByLabel(/Name for this bill/).fill('Sharma ji');
  await page.getByRole('dialog').getByRole('button', { name: 'Hold' }).click();
  await expect(page.getByRole('button', { name: 'On hold (1)' })).toBeVisible();

  // Khata bill for Priya Sharma, a member (member price)
  await page.getByRole('searchbox', { name: /Search item/ }).fill('namak');
  await page.getByRole('list', { name: 'Search' }).getByRole('button', { name: /Iodised Salt/ }).click();
  await page.getByRole('button', { name: 'Pay' }).click();
  await page.getByRole('tab', { name: 'Khata' }).click();
  await page.getByRole('button', { name: /Choose customer/ }).click();
  await page.getByRole('button', { name: /Priya Sharma/ }).click();
  await page.getByRole('button', { name: 'Complete bill' }).click();
  await expect(page.getByRole('dialog', { name: 'Bill saved' })).toBeVisible();
  await page.getByRole('button', { name: 'New bill' }).click();

  // Resume the held bill and split it: ₹100 cash + rest UPI
  await page.getByRole('button', { name: 'On hold (1)' }).click();
  await page.getByRole('button', { name: 'Resume' }).click();
  await expect(total(page)).toHaveText('₹270.00');
  await page.getByRole('button', { name: 'Pay' }).click();
  await page.getByRole('tab', { name: 'Split' }).click();
  await page.getByRole('textbox', { name: 'Cash', exact: true }).fill('100');
  await page.getByRole('textbox', { name: 'UPI', exact: true }).click(); // fills the remaining ₹170
  await expect(page.getByText('Left to assign: ₹0.00')).toBeVisible();
  await page.getByRole('button', { name: /Payment received · Complete bill/ }).click();
  await expect(page.getByRole('dialog', { name: 'Bill saved' })).toBeVisible();
  await page.getByRole('button', { name: 'New bill' }).click();

  // Cancel the khata bill with a reason
  await page.getByRole('link', { name: 'Bills' }).click();
  await expect(page.getByText('Day total: ₹292.00 (2 bills)')).toBeVisible();
  await page.getByRole('link', { name: /-0001/ }).click();
  await page.getByRole('button', { name: 'Cancel bill' }).click();
  await page.getByLabel('Why is this bill cancelled?').fill('Wrong item');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel bill' }).click();
  await expect(page.getByRole('status')).toContainText('Cancelled: Wrong item');
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByText('Day total: ₹270.00 (1 bills)')).toBeVisible();
});

test('quick-tap grid adds items; the open bill survives closing the app', async ({ page }) => {
  await startBilling(page);
  const quick = page.getByRole('region', { name: 'Most sold' });
  await expect(quick.getByRole('button')).toHaveCount(12);
  await quick.getByRole('button', { name: /Toned Milk|Glucose Biscuits|Bath Soap/ }).first().click();
  await expect(page.getByRole('list', { name: 'Bill' }).getByRole('listitem')).toHaveCount(1);
  await page.getByRole('list', { name: 'Bill' }).getByRole('button').first().click();
  await page.getByRole('button', { name: 'Remove item' }).click();
  await wedgeScan(page, ATTA);
  await expect(total(page)).toHaveText('₹270.00');
  await page.reload();
  await expect(total(page)).toHaveText('₹270.00');
});

test('remove an item the customer does not want, clear the whole bill, and undo a wrong tap', async ({ page }) => {
  await startBilling(page);
  const bill = page.getByRole('list', { name: 'Bill' });
  await page.getByRole('searchbox', { name: /Search item/ }).fill('sugar');
  await page.getByRole('list', { name: 'Search' }).getByRole('button', { name: /Sugar/ }).click();
  await page.getByRole('button', { name: '1 kg', exact: true }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  await wedgeScan(page, ATTA);
  await expect(bill.getByRole('listitem')).toHaveCount(2);
  await expect(total(page)).toHaveText('₹316.00');

  // one tap on the bin takes the item off; Undo puts it back
  await bill.getByRole('button', { name: /^Remove Wheat Atta/ }).click();
  await expect(bill.getByRole('listitem')).toHaveCount(1);
  await expect(total(page)).toHaveText('₹46.00');
  await expect(page.getByRole('status')).toContainText('Removed: Wheat Atta');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(bill.getByRole('listitem')).toHaveCount(2);
  await expect(total(page)).toHaveText('₹316.00');

  // removing for real: only the rest is billed
  await bill.getByRole('button', { name: /^Remove Sugar/ }).click();
  await expect(total(page)).toHaveText('₹270.00');

  // clear the whole bill (asks first), then undo
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Clear bill' }).click();
  await expect(bill.getByRole('listitem')).toHaveCount(0);
  await expect(page.getByText('Bill cleared')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(total(page)).toHaveText('₹270.00');
});
