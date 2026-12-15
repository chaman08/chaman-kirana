import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { openDemo, wedgeScan } from './helpers';
import { resetCloud } from './cloudHelpers';

// Phone-only tests: start from an empty cloud, so the owner app opens without an owner sign-in.
test.beforeEach(resetCloud);
const shot = (p: Page, name: string) => (process.env.SHOTS ? p.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }) : undefined);
async function a11y(page: Page, what: string) {
  await page.waitForTimeout(400);
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${what}: ${v.id} ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
}

const ATTA = '8900000001125'; // ₹270, members ₹245
async function khataFor(page: Page, name: RegExp) {
  await page.getByRole('button', { name: 'Pay', exact: true }).click();
  await page.getByRole('tab', { name: 'Khata' }).click();
  await page.getByRole('button', { name: /Choose customer/ }).click();
  await page.getByRole('button', { name }).click();
}

test('khata: credit on a bill, old balance, repayment, reminder, limit with override', async ({ page }) => {
  await openDemo(page);
  await page.getByRole('button', { name: 'Camera' }).click();

  // ₹245 on khata to Priya Sharma (member, own limit ₹500)
  await wedgeScan(page, ATTA);
  await khataFor(page, /Priya Sharma/);
  await expect(page.getByTestId('pay-total')).toHaveText('₹245.00');
  await page.getByRole('button', { name: 'Complete bill' }).click();
  await page.getByRole('button', { name: 'New bill' }).click();

  await page.getByRole('link', { name: 'Khata' }).click();
  await expect(page.getByTestId('khata-outstanding')).toHaveText('To collect: ₹1,095.00 from 2 customers'); // with Kavita's old ₹850
  await page.getByRole('link', { name: /Priya Sharma/ }).click();
  await expect(page.getByTestId('khata-balance')).toHaveText('₹245.00');
  await expect(page.getByTestId('khata-bill')).toContainText('Limit ₹500.00 · ₹255.00 left');

  // Old balance from the paper khata
  await page.getByRole('button', { name: 'Old balance / correction' }).click();
  await page.getByRole('textbox', { name: 'Amount' }).fill('300');
  await page.getByLabel('Note').fill('Paper khata till Nov');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('khata-balance')).toHaveText('₹545.00');

  // WhatsApp reminder is pre-filled with the balance and goes to her number
  const href = await page.getByRole('link', { name: 'Remind on WhatsApp' }).getAttribute('href');
  expect(href).toMatch(/^https:\/\/wa\.me\/919822000004\?text=/);
  expect(decodeURIComponent(href!.split('text=')[1]!)).toContain('Your khata balance at Chaman Kirana Stores is ₹545.00');

  // She pays ₹200 by UPI
  await page.getByRole('button', { name: 'Payment received' }).click();
  await page.getByRole('textbox', { name: 'Amount received' }).fill('200');
  await page.getByRole('radio', { name: 'UPI' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('khata-balance')).toHaveText('₹345.00');
  await expect(page.getByText('Paid · UPI')).toBeVisible();

  // The next khata bill crosses the limit: 345 + 245 = 590 > 500
  await page.getByRole('link', { name: 'Bill', exact: true }).click();
  await wedgeScan(page, ATTA);
  await khataFor(page, /Priya Sharma/);
  const blocked = page.getByTestId('khata-blocked');
  await expect(blocked).toContainText('Collect ₹90.00 first');
  await expect(blocked).toContainText('Limit exceeded');
  await expect(page.getByRole('button', { name: 'Complete bill' })).toBeDisabled();
  await a11y(page, 'khata blocked');
  await shot(page, 'p3-limit');

  // ₹90 in cash and the rest on khata is fine
  await page.getByRole('tab', { name: 'Split' }).click();
  await page.getByRole('textbox', { name: 'Cash', exact: true }).fill('90');
  await page.getByRole('textbox', { name: 'Khata', exact: true }).click();
  await expect(page.getByText('Left to assign: ₹0.00')).toBeVisible();
  await expect(blocked).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Complete bill' })).toBeEnabled();

  // …or the owner says yes anyway: asked once more, and written down
  await page.getByRole('tab', { name: 'Khata' }).click();
  page.once('dialog', (d) => void d.dismiss());
  await page.getByRole('button', { name: 'Give khata anyway' }).click();
  await expect(page.getByRole('dialog', { name: 'Payment' })).toBeVisible();
  page.once('dialog', (d) => { expect(d.message()).toContain('They will owe ₹590.00'); void d.accept(); });
  await page.getByRole('button', { name: 'Give khata anyway' }).click();
  await page.getByRole('button', { name: 'New bill' }).click();
  await page.getByRole('link', { name: 'Khata' }).click();
  await page.getByRole('link', { name: /Priya Sharma/ }).click();
  await expect(page.getByText('Allowed by you (1)')).toBeVisible();
  await expect(page.getByText(/₹245\.00 on khata, owed ₹590\.00/)).toBeVisible();
});

test('khata is for members only; a late bill stops it until it is paid', async ({ page }) => {
  await openDemo(page);
  await page.getByRole('button', { name: 'Camera' }).click();
  await wedgeScan(page, ATTA);
  await khataFor(page, /Sunita Devi/); // not a member
  const blocked = page.getByTestId('khata-blocked');
  await expect(blocked).toContainText('Khata is only for members');
  await expect(page.getByRole('button', { name: 'Give khata anyway' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Complete bill' })).toBeDisabled();
  await page.getByRole('button', { name: /^Customer Sunita Devi Owes/ }).click();
  await page.getByRole('button', { name: /Imran Khan/ }).click(); // fee late
  await expect(blocked).toContainText('membership fee is late');
  await page.getByRole('button', { name: /^Customer Imran Khan Owes/ }).click();
  await page.getByRole('button', { name: /Kavita Patil/ }).click(); // member with an old unpaid bill
  await expect(blocked).toContainText('Collect ₹850.00 first');
  await shot(page, 'p3-late');

  await page.goto('/admin/khata');
  await expect(page.getByTestId('khata-reminder')).toHaveCount(1);
  await expect(page.getByRole('link', { name: /Kavita Patil.*Khata stopped/ })).toBeVisible();
  await a11y(page, 'khata list');
  await shot(page, 'p3-list');
  await page.context().route(/wa\.me|whatsapp/, (r) => r.fulfill({ body: 'ok' }));
  const remind = page.getByRole('link', { name: 'Remind: Kavita Patil' });
  expect(decodeURIComponent((await remind.getAttribute('href'))!)).toContain('Khata starts again as soon as it is paid');
  await remind.click();
  await expect(page.getByTestId('khata-reminder')).toHaveCount(0);

  await page.getByRole('link', { name: /Kavita Patil/ }).click();
  await expect(page.getByTestId('khata-bill')).toContainText('Khata stopped. ₹850.00 was due on');
  await a11y(page, 'khata customer');
  await shot(page, 'p3-customer');
  await page.getByRole('button', { name: 'Payment received' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click(); // the whole balance is filled in
  await expect(page.getByText(/Khata stopped/)).toHaveCount(0);

  await page.goto('/admin/bill');
  await page.getByRole('button', { name: 'Pay', exact: true }).click(); // the open bill still has her name
  await page.getByRole('tab', { name: 'Khata' }).click();
  await expect(page.getByRole('button', { name: /^Customer Kavita Patil Owes ₹0/ })).toBeVisible();
  await expect(blocked).toHaveCount(0);
  await page.getByRole('button', { name: 'Complete bill' }).click();
  await expect(page.getByRole('dialog', { name: 'Bill saved' })).toBeVisible();
});

test('khata rules: limit, bill day and pay day', async ({ page }) => {
  await openDemo(page);
  await page.goto('/admin/more/pricing');
  await expect(page.getByLabel('Pay by day')).toHaveValue('10');
  await page.getByLabel('Credit limit (₹)').fill('3000');
  await page.getByLabel('Pay by day').selectOption('15');
  await page.getByRole('radio', { name: /^Day/ }).click();
  await page.getByRole('combobox', { name: 'Khata bill is made on' }).selectOption('28');
  await a11y(page, 'khata rules');
  await page.getByRole('button', { name: 'Update khata rules' }).click();
  await expect(page.getByText('Saved', { exact: false }).first()).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Pay by day')).toHaveValue('15');
  await expect(page.getByRole('combobox', { name: 'Khata bill is made on' })).toHaveValue('28');
  await shot(page, 'p3-rules');
  await page.goto('/admin/khata');
  await page.getByRole('link', { name: /Anita Rao/ }).click();
  await expect(page.getByTestId('khata-bill')).toContainText('Limit ₹3,000.00');
});
