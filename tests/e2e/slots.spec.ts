import { expect, test } from '@playwright/test';
import { addPacked, customerPhone, openCheckout, ownerSetupWithCloud, placeOrder, resetCloud, setOrdersOn } from './cloudHelpers';

test.beforeEach(resetCloud);

test('pickup time: earliest is chosen; change it by day, part of the day and time, without a wall of buttons', async ({ page, browser }) => {
  test.setTimeout(180_000);
  await ownerSetupWithCloud(page, [{ en: 'Toor Dal 1kg', hi: 'तूर दाल', price: '150', stock: '30' }]);
  await setOrdersOn(page, true);

  const shop = await customerPhone(browser);
  await addPacked(shop, 'daal', 'Toor Dal 1kg');
  await openCheckout(shop, { name: 'Asha Verma', phone: '9812345678' });

  // One line with the earliest free time; the picker is closed
  await expect(shop.getByText('Earliest free time')).toBeVisible();
  await expect(shop.getByRole('radiogroup', { name: 'Time' })).toHaveCount(0);

  // Open it: day chips, then only one part of the day's times at a time
  await shop.getByRole('button', { name: 'Change time' }).click();
  const days = shop.getByRole('radiogroup', { name: 'Day' });
  await expect(days.getByRole('radio', { name: 'Tomorrow' })).toBeVisible();
  await days.getByRole('radio', { name: 'Tomorrow' }).click();
  const times = shop.getByRole('radiogroup', { name: 'Time' }).getByRole('radio');
  expect(await times.count()).toBeLessThanOrEqual(24);
  const pick = (await times.last().innerText()).split('\n')[0]!.trim();
  await times.last().click();

  // Chosen: the picker closes and the line shows the new time
  await expect(shop.getByRole('radiogroup', { name: 'Time' })).toHaveCount(0);
  await expect(shop.getByTestId('chosen-slot')).toContainText('Tomorrow');
  await expect(shop.getByTestId('chosen-slot')).toContainText(pick.replace(/\s?(am|pm)$/i, ''));
  await expect(shop.getByText('Earliest free time')).toHaveCount(0);

  await placeOrder(shop);
  await expect(shop.getByText(/Tomorrow/).first()).toBeVisible();
});
