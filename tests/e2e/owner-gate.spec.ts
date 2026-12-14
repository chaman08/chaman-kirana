import { expect, test } from '@playwright/test';
import { customerPhone, ownerSetupWithCloud, resetCloud, typePin } from './cloudHelpers';

test.beforeEach(resetCloud);

test('the site address opens the customer shop, not the owner app', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/shop\/$/);
  await page.goto('/some-old-link');
  await expect(page).toHaveURL(/\/shop\/$/);
});

test('once the shop is in the cloud, other phones need the owner account to open the owner app', async ({ page, browser }) => {
  const email = await ownerSetupWithCloud(page, [{ en: 'Tata Salt 1kg', hi: 'टाटा नमक', price: '27', stock: '10' }]);

  // A customer opens /admin on their own phone: only a sign-in, no way to set up a shop or try the demo
  const other = await customerPhone(browser);
  await other.goto('/admin');
  await expect(other.getByRole('heading', { name: 'Owner sign-in' })).toBeVisible();
  await expect(other.getByRole('button', { name: 'Set up my shop' })).toHaveCount(0);
  await expect(other.getByRole('button', { name: 'Try with demo data' })).toHaveCount(0);
  await other.goto('/admin/reports');
  await expect(other.getByRole('heading', { name: 'Owner sign-in' })).toBeVisible();

  // …turning on demo mode by hand does not get round it
  await other.evaluate(() => localStorage.setItem('ck.demo', '1'));
  await other.reload();
  await expect(other.getByRole('heading', { name: 'Owner sign-in' })).toBeVisible();

  // Any other account is refused
  const res = await fetch('http://127.0.0.1:54329/auth/v1/signup', {
    method: 'POST', headers: { apikey: 'local-anon-key', 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'stranger@example.com', password: 'stranger-pass-1' }),
  });
  expect(res.ok).toBe(true);
  await other.getByLabel('Owner email').fill('stranger@example.com');
  await other.getByLabel('Password').fill('stranger-pass-1');
  await other.getByRole('button', { name: 'Sign in' }).click();
  await expect(other.getByRole('alert')).toHaveText('This account is not the owner of this shop.');
  await expect(other.getByRole('heading', { name: 'Owner sign-in' })).toBeVisible();

  // The owner signs in on a new phone: the shop comes from the cloud, and a PIN must be chosen
  const fresh = await customerPhone(browser);
  await fresh.goto('/admin');
  await fresh.getByLabel('Owner email').fill(email);
  await fresh.getByLabel('Password').fill('owner-pass-1');
  await fresh.getByRole('button', { name: 'Sign in' }).click();
  await expect(fresh.getByRole('heading', { name: 'Choose a 4–6 digit PIN' })).toBeVisible();
  await expect(fresh.getByRole('button', { name: 'Skip for now' })).toHaveCount(0);
  await typePin(fresh, '1357');
  await typePin(fresh, '1357');
  await expect(fresh).toHaveURL(/\/admin\/bill$/);
  await fresh.getByRole('link', { name: 'Items' }).click();
  await expect(fresh.getByText('Tata Salt 1kg')).toBeVisible();

  // Reopening on that phone needs only the PIN (works offline, no sign-in each time)
  await fresh.reload();
  await expect(fresh.getByText('Enter PIN')).toBeVisible();
});
