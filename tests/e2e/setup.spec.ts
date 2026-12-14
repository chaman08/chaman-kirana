import { expect, test } from '@playwright/test';
import { resetCloud } from './cloudHelpers';

// Phone-only tests: start from an empty cloud, so the owner app opens without an owner sign-in.
test.beforeEach(resetCloud);

test('first run: set up shop, choose PIN, lock and unlock', async ({ page }) => {
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();
  await page.getByRole('button', { name: 'Set up my shop' }).click();
  await page.getByLabel('Shop phone number').fill('9876543210');
  await page.getByLabel(/UPI ID/).fill('chaman@ybl');
  await page.getByRole('button', { name: 'Next' }).click();

  const typePin = async (pin: string) => {
    for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
    await page.getByRole('button', { name: 'OK' }).click();
  };
  await typePin('2468');
  await expect(page.getByRole('heading', { name: 'Enter the same PIN again' })).toBeVisible();
  await typePin('2468');

  // Lands on the billing tab with the bottom navigation
  await expect(page).toHaveURL(/\/admin\/bill$/);
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();

  // Lock from More, wrong PIN is refused, right PIN opens
  await page.getByRole('link', { name: 'More' }).click();
  await page.getByRole('button', { name: 'Lock now' }).click();
  await expect(page.getByText('Enter PIN')).toBeVisible();
  await typePin('1111');
  await expect(page.getByRole('alert')).toHaveText('Wrong PIN');
  await typePin('2468');
  await expect(page.getByRole('heading', { name: 'More' })).toBeVisible();

  // Reopening the app asks for the PIN again
  await page.reload();
  await expect(page.getByText('Enter PIN')).toBeVisible();
});

test('demo mode: 40+ items, Hinglish search, Hindi toggle', async ({ page }) => {
  await page.goto('/admin');
  await page.getByRole('button', { name: 'Try with demo data' }).click();
  await expect(page.getByText('DEMO', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Items' }).click();
  await expect(page.getByText(/^4\d items$/)).toBeVisible();

  const search = page.getByRole('searchbox');
  await search.fill('chawal');
  await expect(page.getByText('Loose Rice (Sona Masoori)')).toBeVisible();
  await search.fill('aata');
  await expect(page.getByText('Wheat Atta 5 kg')).toBeVisible();
  await search.fill('चीनी');
  await expect(page.getByText('Sugar', { exact: true })).toBeVisible();

  await page.getByRole('link', { name: 'More' }).click();
  await page.getByRole('button', { name: 'हिं' }).click();
  await expect(page.getByRole('link', { name: 'खाता' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'और' })).toBeVisible();
});

test('works offline after first load', async ({ page, context }) => {
  await page.goto('/admin');
  await page.getByRole('button', { name: 'Try with demo data' }).click();
  await expect(page.getByText('DEMO', { exact: true })).toBeVisible();
  // wait for the service worker to take control
  await page.waitForFunction(() => navigator.serviceWorker?.controller !== null, null, { timeout: 15000 }).catch(async () => {
    await page.reload();
    await page.waitForFunction(() => navigator.serviceWorker?.controller !== null, null, { timeout: 15000 });
  });
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText('Offline')).toBeVisible();
  await page.getByRole('link', { name: 'Items' }).click();
  await expect(page.getByText(/^4\d items$/)).toBeVisible();
  await context.setOffline(false);
});
