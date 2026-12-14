import { expect, test } from '@playwright/test';
import { makeBarcodeVideo } from './fakeCamera';
import { openDemo } from './helpers';
import { resetCloud } from './cloudHelpers';

// Phone-only tests: start from an empty cloud, so the owner app opens without an owner sign-in.
test.beforeEach(resetCloud);

// Chrome's fake camera plays a video of a printed CK00001 label (Code 128).
test.use({
  permissions: ['camera'],
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${makeBarcodeVideo('CK00001')}`],
  },
});

test('scanning a printed CK label with the camera opens the item', async ({ page }) => {
  // The Bill screen's own camera may read the label first and open the item's amount sheet: close it if so.
  await page.addLocatorHandler(page.getByRole('dialog', { name: 'Loose Rice (Sona Masoori)' }), async () => { await page.keyboard.press('Escape'); });
  await openDemo(page);
  await page.getByRole('link', { name: 'Items' }).click();
  await page.getByRole('button', { name: 'Scan' }).click();
  await expect(page.getByRole('heading', { name: 'Loose Rice (Sona Masoori)' })).toBeVisible({ timeout: 15000 });
});
