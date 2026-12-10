import { expect, test } from '@playwright/test';
import { makeBarcodeVideo } from './fakeCamera';
import { openDemo } from './helpers';

// Chrome's fake camera plays a video of a printed CK00001 label (Code 128).
test.use({
  permissions: ['camera'],
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${makeBarcodeVideo('CK00001')}`],
  },
});

test('scanning a printed CK label with the camera opens the item', async ({ page }) => {
  await openDemo(page);
  await page.getByRole('link', { name: 'Items' }).click();
  await page.getByRole('button', { name: 'Scan' }).click();
  await expect(page.getByRole('heading', { name: 'Loose Rice (Sona Masoori)' })).toBeVisible({ timeout: 15000 });
});
