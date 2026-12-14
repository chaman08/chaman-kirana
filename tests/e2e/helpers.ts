import { expect, type Page } from '@playwright/test';

export async function openDemo(page: Page): Promise<void> {
  await page.goto('/admin');
  await page.getByRole('button', { name: 'Try with demo data' }).click();
  await expect(page.getByText('DEMO', { exact: true })).toBeVisible();
}

/**
 * Act like a USB/Bluetooth barcode scanner: a burst of key events a few ms apart, then Enter.
 * Sent inside the page so the timing matches real hardware (Playwright's own typing is slowed down by
 * its round trips under load, which is not what a scanner does).
 */
export async function wedgeScan(page: Page, code: string): Promise<void> {
  await page.evaluate((c) => {
    const target = document.activeElement ?? document.body;
    for (const key of [...c, 'Enter']) target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  }, code);
}
