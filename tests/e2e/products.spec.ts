import { expect, test } from '@playwright/test';
import { openDemo, wedgeScan } from './helpers';
import { resetCloud } from './cloudHelpers';

// Phone-only tests: start from an empty cloud, so the owner app opens without an owner sign-in.
test.beforeEach(resetCloud);

test('keyboard barcode scanner opens a known item, unknown opens quick add', async ({ page }) => {
  await openDemo(page);
  await page.getByRole('link', { name: 'Items' }).click();
  await expect(page.getByText(/^4\d items$/)).toBeVisible();
  // Wheat Atta is demo item #3 → its made-up EAN-13 barcode
  await wedgeScan(page, '8900000001125');
  await expect(page.getByRole('heading', { name: 'Wheat Atta 5 kg' })).toBeVisible();

  await page.getByRole('button', { name: 'Back' }).click();
  await wedgeScan(page, '8901111222233');
  await expect(page.getByRole('dialog', { name: 'Add new item' })).toBeVisible();
  await page.getByLabel('Name (English)').fill('Hair Oil 100 ml');
  await page.getByLabel('Selling price (₹)').fill('55');
  await page.getByLabel('Stock now').fill('6');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'Hair Oil 100 ml' })).toBeVisible();
  await expect(page.getByText('6 pcs', { exact: true })).toBeVisible();
  await expect(page.getByText('8901111222233')).toBeVisible();
});

test('add an item by hand, adjust stock with a reason, see history', async ({ page }) => {
  await openDemo(page);
  await page.getByRole('link', { name: 'Items' }).click();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByLabel('Name (English)').fill('Kala Chana');
  await page.getByLabel('Name (Hindi)').fill('काला चना');
  await page.getByRole('radio', { name: 'kg' }).click();
  await page.getByLabel(/Selling price/).fill('90');
  await page.getByLabel('Purchase price (₹)').fill('76');
  await page.getByLabel('Stock now').fill('12.5');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'Kala Chana' })).toBeVisible();
  await expect(page.getByText('12.5 kg', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Adjust stock' }).click();
  await page.getByRole('radio', { name: 'Damaged' }).click();
  await page.getByLabel('Quantity to remove').fill('0.5');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('12 kg', { exact: true })).toBeVisible();
  await expect(page.getByText('Damaged')).toBeVisible();
  await expect(page.getByText('-0.5')).toBeVisible();

  // Hinglish search finds it
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('searchbox').fill('kaala chana');
  await expect(page.getByRole('link', { name: /Kala Chana/ })).toBeVisible();
});

test('import items from CSV', async ({ page }) => {
  await openDemo(page);
  await page.goto('/admin/items/import');
  const csv = 'name_en,name_hi,barcode,unit,selling_price,stock\nRock Salt,सेंधा नमक,,packet,45,10\nBad Row,,,box,x,1\n';
  await page.locator('input[type=file]').setInputFiles({ name: 'items.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(page.getByText('1 ready, 1 with problems, 0 already exist (skipped)')).toBeVisible();
  await expect(page.getByText(/Row 3: selling price missing or wrong, unit must be/)).toBeVisible();
  await page.getByRole('button', { name: 'Import 1 items' }).click();
  await page.getByRole('searchbox').fill('sendha');
  await expect(page.getByRole('link', { name: /Rock Salt/ })).toBeVisible();
});

test('label sheet renders barcodes for own-code items', async ({ page }) => {
  await openDemo(page);
  await page.goto('/admin/items/labels');
  const firstPlus = page.getByRole('button', { name: '+' }).first();
  await firstPlus.click();
  await firstPlus.click();
  await expect(page.getByRole('button', { name: 'Print 2 labels' })).toBeEnabled();
  await expect(page.locator('.label-sheet svg')).toHaveCount(2);
});
