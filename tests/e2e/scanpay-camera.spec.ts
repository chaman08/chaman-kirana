import { expect, test } from '@playwright/test';
import { customerPhone, ownerGo, ownerSetupWithCloud, resetCloud } from './cloudHelpers';
import { makeBarcodeVideo } from './fakeCamera';

// Chrome's fake camera plays a video of a printed CK00007 label (Code 128).
test.use({
  permissions: ['camera'],
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${makeBarcodeVideo('CK00007')}`],
  },
});
test.beforeEach(resetCloud);

test('scan & pay: the customer\'s phone camera reads a barcode and adds the item', async ({ page, browser }) => {
  test.setTimeout(180_000);
  await ownerSetupWithCloud(page, [{ en: 'Atta 1kg Packet', hi: 'आटा', price: '55', stock: '10', barcode: 'CK00007' }]);
  await ownerGo(page, '/admin/more/online');
  await page.getByRole('switch', { name: /Allow scan & pay in store/ }).click();
  await page.getByRole('button', { name: 'Save online shop settings' }).click();
  const poster = page.getByTestId('on.qrPoster');
  await expect(poster).toBeVisible();
  const url = new URL((await poster.getAttribute('href'))!);

  const shop = await customerPhone(browser);
  await shop.context().grantPermissions(['camera']);
  await shop.goto(url.pathname + url.search);
  await shop.goto('/shop/scan');
  await shop.getByRole('button', { name: 'Start camera' }).click();
  await expect(shop.getByText('Added: Atta 1kg Packet').first()).toBeVisible({ timeout: 15_000 });
  await expect(shop.getByRole('button', { name: /^Pay ₹/ })).toBeVisible();
});
