import { expect, type Page } from '@playwright/test';

export async function openDemo(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try with demo data' }).click();
  await expect(page.getByText('DEMO', { exact: true })).toBeVisible();
}

/** Type like a USB/Bluetooth barcode scanner: very fast keys, then Enter. */
export async function wedgeScan(page: Page, code: string): Promise<void> {
  await page.keyboard.type(code, { delay: 5 });
  await page.keyboard.press('Enter');
}
