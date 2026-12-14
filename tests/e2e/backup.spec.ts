import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { openDemo } from './helpers';
import { resetCloud } from './cloudHelpers';

// Phone-only tests: start from an empty cloud, so the owner app opens without an owner sign-in.
test.beforeEach(resetCloud);

test('backup file: download everything, then restore it on the phone', async ({ page }) => {
  await openDemo(page);
  await page.getByRole('link', { name: 'More' }).click();
  await page.getByRole('link', { name: /Backup & cloud/ }).click();
  await expect(page.getByText('Cloud backup is not used in demo mode.')).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download backup file' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^chaman-kirana-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const path = await download.path();
  const file = JSON.parse(readFileSync(path, 'utf8')) as { format: string; counts: Record<string, number>; shop_name: string };
  expect(file.format).toBe('chaman-kirana-backup');
  expect(file.counts.products).toBeGreaterThanOrEqual(40);
  expect(file.counts.bills).toBeGreaterThan(0);

  // a wrong file is refused before anything is touched
  await page.locator('input[type=file]').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"a":1}') });
  await expect(page.getByRole('alert')).toHaveText('This is not a backup file');

  await page.locator('input[type=file]').setInputFiles(path);
  await expect(page.getByText('Replace everything on this phone?')).toBeVisible();
  await expect(page.getByText(new RegExp(`${file.shop_name}, saved on .*: ${file.counts.products} items, ${file.counts.bills} bills`))).toBeVisible();
  await page.getByRole('button', { name: 'Yes, replace everything' }).click();

  await page.waitForURL('**/admin/bill');
  await page.getByRole('link', { name: 'Items' }).click();
  await expect(page.getByText(new RegExp(`^${file.counts.products} items$`))).toBeVisible();
});
