import AxeBuilder from '@axe-core/playwright';
import { createHmac } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { addPacked, customerPhone, openCheckout, ownerGo, ownerSetupWithCloud, placeOrder, resetCloud, setOrdersOn } from './cloudHelpers';

/**
 * Phase 8: payment gateway (Razorpay, test keys) against the local cloud, which runs the real payments function code
 * with a pretend Razorpay. The customer's phone gets a stand-in for Razorpay's checkout window (it "pays" at the
 * pretend gateway). The server, never the phone, decides that money arrived: by asking the gateway, or by a webhook
 * whose signature it checks.
 */
test.beforeEach(resetCloud);

const CLOUD = 'http://127.0.0.1:54329';
const HEADERS = { apikey: 'local-anon-key', 'Content-Type': 'application/json' };

/** Razorpay's checkout window, pretend version. window.__payMode: 'pay' (default) or 'close' (customer closes it). */
const FAKE_CHECKOUT = `
window.Razorpay = function (opts) {
  window.__lastRzp = opts;
  this.on = function () {};
  this.open = async function () {
    if (window.__payMode === 'close') { opts.modal.ondismiss(); return; }
    const r = await fetch('${CLOUD}/__local/gateway/pay', { method: 'POST', headers: ${JSON.stringify(HEADERS)}, body: JSON.stringify({ order_id: opts.order_id }) }).then((x) => x.json());
    opts.handler({ razorpay_payment_id: r.payment_id, razorpay_order_id: opts.order_id, razorpay_signature: 'not-checked-by-the-app' });
  };
};`;

async function withFakeRazorpay(p: Page) {
  await p.route('https://checkout.razorpay.com/v1/checkout.js', (r) => r.fulfill({ contentType: 'text/javascript', body: FAKE_CHECKOUT }));
}

/** The money reaches the gateway later, and the gateway tells our server with a signed webhook. */
async function payAtGatewayAndNotify(gatewayOrderId: string) {
  const secret = 'local-webhook-secret';
  const paid = await (await fetch(`${CLOUD}/__local/gateway/pay`, { method: 'POST', headers: HEADERS, body: JSON.stringify({ order_id: gatewayOrderId }) })).json() as { entity: unknown };
  const body = JSON.stringify({ event: 'order.paid', payload: { payment: { entity: paid.entity } } });
  return fetch(`${CLOUD}/functions/v1/payments/webhook/razorpay`, {
    method: 'POST', body,
    headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': createHmac('sha256', secret).update(body).digest('hex') },
  });
}

/** Someone who does not know the webhook secret claims a payment that never happened. */
function forgeWebhook(gatewayOrderId: string) {
  const body = JSON.stringify({ event: 'order.paid', payload: { payment: { entity: { id: 'pay_FAKE', order_id: gatewayOrderId, amount: 30000, method: 'upi', status: 'captured' } } } });
  return fetch(`${CLOUD}/functions/v1/payments/webhook/razorpay`, {
    method: 'POST', body,
    headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': createHmac('sha256', 'guessed-secret').update(body).digest('hex') },
  });
}

async function chooseRazorpay(page: Page, extra?: () => Promise<void>) {
  await ownerGo(page, '/admin/more/online');
  await extra?.();
  await page.getByRole('radio', { name: 'Razorpay' }).click();
  await expect(page.getByTestId('gw-status')).toContainText('Keys found on the server ✓');
  await expect(page.getByTestId('gw-status')).toContainText('Test keys: no real money moves');
  await page.getByRole('button', { name: 'Save online shop settings' }).click();
  await expect(page.getByText('Saved.').first()).toBeVisible();
}

/** No serious accessibility problems (same rules as a11y.spec.ts). */
async function a11y(p: Page) {
  const r = await new AxeBuilder({ page: p }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

async function details(shop: Page, name: string, phone: string) {
  await shop.getByLabel('Your name').fill(name);
  await shop.getByLabel('Mobile number').fill(phone);
  await shop.getByLabel('I have read this and agree').check();
  await shop.getByRole('button', { name: 'Save and continue' }).click();
  await expect(shop.getByLabel('Your name')).toHaveCount(0);
}

test('scan & pay paid online: confirmed by the gateway, bill made at once; money for a cancelled bill is refunded', async ({ page, browser }) => {
  test.setTimeout(240_000);
  await ownerSetupWithCloud(page, [{ en: 'Parle-G Biscuit', hi: 'पारले-जी बिस्कुट', price: '10', stock: '50', barcode: '8901719101038' }]);
  await chooseRazorpay(page, () => page.getByRole('switch', { name: /Allow scan & pay in store/ }).click());
  const posterUrl = new URL((await page.getByTestId('on.qrPoster').getAttribute('href'))!);
  const link = posterUrl.pathname + posterUrl.search;

  // ---- Customer A pays online
  const a = await customerPhone(browser);
  await withFakeRazorpay(a);
  await a.goto(link);
  await a.getByRole('link', { name: /Scan & pay in store/ }).click();
  await a.getByPlaceholder('Type the barcode number').fill('8901719101038');
  await a.getByRole('button', { name: 'Add', exact: true }).click();
  await a.getByRole('button', { name: 'Pay ₹10' }).click();
  await details(a, 'Asha Verma', '9812345678');
  await a.getByRole('button', { name: 'Pay ₹10' }).click();
  await expect(a.getByRole('heading', { name: 'Pay ₹10 by UPI' })).toBeVisible();
  // the old way stays as a second choice
  await expect(a.getByRole('heading', { name: "Or pay to the shop's UPI ID" })).toBeVisible();
  await a11y(a);
  await a.getByTestId('pay-online').click();
  await expect(a.getByText('Payment confirmed. Thank you!')).toBeVisible();
  await expect(a.getByTestId('paid-online')).toBeVisible();
  await expect(a.getByText(/CK-\d{6}-W001 · ₹10/)).toBeVisible();
  expect(await a.evaluate(() => (window as unknown as { __lastRzp: { key: string; amount: number; prefill: { contact: string } } }).__lastRzp))
    .toMatchObject({ key: 'rzp_test_local', amount: 1000, prefill: { contact: '9812345678' } });

  // ---- Customer B starts paying, closes the window, cancels the bill… then the money arrives anyway
  const b = await customerPhone(browser);
  await withFakeRazorpay(b);
  await b.goto(link);
  await b.getByRole('link', { name: /Scan & pay in store/ }).click();
  await b.getByPlaceholder('Type the barcode number').fill('8901719101038');
  await b.getByRole('button', { name: 'Add', exact: true }).click();
  await b.getByRole('button', { name: 'Pay ₹10' }).click();
  await details(b, 'Mohan Lal', '9811111111');
  await b.getByRole('button', { name: 'Pay ₹10' }).click();
  await b.evaluate(() => { (window as unknown as { __payMode: string }).__payMode = 'close'; });
  await b.getByTestId('pay-online').click();
  await expect(b.getByText('Payment was not finished. Try again, or pay by UPI below.')).toBeVisible();
  const gatewayOrderB = await b.evaluate(() => (window as unknown as { __lastRzp: { order_id: string } }).__lastRzp.order_id);
  await b.getByRole('button', { name: 'Cancel this bill' }).click();
  await b.getByRole('dialog').getByRole('button', { name: 'Yes' }).click();
  expect((await payAtGatewayAndNotify(gatewayOrderB)).status).toBe(200);

  // ---- Owner: A in the payments list; B's money must go back; mark it refunded
  await ownerGo(page, '/admin/orders');
  const paymentsLink = page.getByRole('link', { name: /Online payments/ });
  await expect(paymentsLink).toContainText('1 to refund');
  await paymentsLink.click();
  await expect(page.getByRole('heading', { name: 'Refund these' })).toBeVisible();
  await expect(page.getByText('Mohan Lal · 9811111111')).toBeVisible();
  await expect(page.getByText('Payment arrived when the order was cancelled')).toBeVisible();
  await expect(page.getByTestId('op-list')).toContainText('Asha Verma');
  await expect(page.getByTestId('op-list')).toContainText('Paid');
  await a11y(page);
  await page.getByRole('button', { name: 'I refunded it' }).click();
  await page.getByLabel(/Note \(optional\)/).fill('rfnd_123');
  await page.getByRole('dialog').getByRole('button', { name: 'I refunded it' }).click();
  await expect(page.getByText('Marked as refunded.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Refund these' })).toHaveCount(0);
  await expect(page.getByTestId('op-list')).toContainText('Refunded');
  await expect(page.getByTestId('op-list')).toContainText('rfnd_123');
});

test('pickup paid online: only a correctly signed webhook marks it paid; nothing to take at the counter', async ({ page, browser }) => {
  test.setTimeout(240_000);
  await ownerSetupWithCloud(page, [{ en: 'Toor Dal 1kg', hi: 'तूर दाल', price: '150', stock: '30' }]);
  await setOrdersOn(page, true);
  await chooseRazorpay(page);

  const shop = await customerPhone(browser);
  await withFakeRazorpay(shop);
  await addPacked(shop, 'daal', 'Toor Dal 1kg', 2);
  await openCheckout(shop, { name: 'Asha Verma', phone: '9812345678' });
  await shop.getByRole('radio', { name: 'By UPI from this phone' }).click();
  const code = await placeOrder(shop);
  const orderUrl = shop.url();
  // nothing to pay before the order is ready (the amount may change when weighing)
  await expect(shop.getByTestId('pay-online')).toHaveCount(0);

  await ownerGo(page, '/admin/orders');
  await page.getByRole('link', { name: /P-\d{6}-001/ }).click();
  await page.getByRole('button', { name: 'Accept' }).click();
  await page.getByRole('button', { name: 'Start packing' }).click();
  await page.getByRole('button', { name: 'Mark ready' }).click();
  await expect(page.getByRole('button', { name: 'Customer is here: collect' })).toBeVisible();

  // Customer opens the payment window but comes back without finishing
  await shop.goto(orderUrl);
  await shop.evaluate(() => { (window as unknown as { __payMode: string }).__payMode = 'close'; });
  await shop.getByTestId('pay-online').click();
  await expect(shop.getByText('Payment was not finished. Try again, or pay by UPI below.')).toBeVisible();
  const gatewayOrder = await shop.evaluate(() => (window as unknown as { __lastRzp: { order_id: string } }).__lastRzp.order_id);

  // A forged webhook (wrong secret) is refused and changes nothing
  expect((await forgeWebhook(gatewayOrder)).status).toBe(401);
  await shop.reload();
  // coming back, the phone asks the server, which asks the gateway: nothing paid there
  await expect(shop.getByText(/Payment not confirmed yet/)).toBeVisible();
  await expect(shop.getByTestId('paid-online')).toHaveCount(0);

  // The real, signed webhook arrives: paid
  expect((await payAtGatewayAndNotify(gatewayOrder)).status).toBe(200);
  await shop.reload();
  await expect(shop.getByTestId('paid-online')).toContainText('Paid online · ₹300');
  await expect(shop.getByTestId('paid-online')).toContainText(/Payment ref\. pay_local/);
  await expect(shop.getByTestId('pay-online')).toHaveCount(0);
  await expect(shop.getByLabel(/^Pickup code/)).toHaveText(code);

  // Owner: marked paid online everywhere; the counter only checks the code
  await ownerGo(page, '/admin/orders');
  await expect(page.getByText('✓ Paid online ₹300')).toBeVisible();
  await page.getByRole('link', { name: /P-\d{6}-001/ }).click();
  await expect(page.getByTestId('or.paidOnline')).toContainText('Confirmed by Razorpay');
  await page.getByRole('button', { name: 'Customer is here: collect' }).click();
  await expect(page.getByRole('radio', { name: 'Cash' })).toHaveCount(0);
  await page.getByLabel('Pickup code the customer tells you').fill(code);
  await page.getByRole('button', { name: 'Hand over: already paid ₹300' }).click();
  await expect(page.getByText(/Collected\. Bill CK-\d{6}-W001 made\./)).toBeVisible();
});
