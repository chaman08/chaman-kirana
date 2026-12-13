/** Phase 8: payment gateway adapters and the payments Edge Function logic, with a pretend gateway and database. */
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { cashfree, hmacSha256, razorpay, safeEqual, toBase64, toHex, type StartInfo } from '../../supabase/functions/payments/gateways';
import { handlePayments, RpcError, type Caller, type Deps } from '../../supabase/functions/payments/handler';

const SECRETS: Record<string, string> = {
  RAZORPAY_KEY_ID: 'rzp_test_abc', RAZORPAY_KEY_SECRET: 'rzp-secret', RAZORPAY_WEBHOOK_SECRET: 'rzp-hook',
  CASHFREE_APP_ID: 'cf-app', CASHFREE_SECRET_KEY: 'cf-secret', SUPABASE_URL: 'https://proj.supabase.co', SUPABASE_ANON_KEY: 'anon',
};
const envOf = (o: Record<string, string>) => ({ get: (k: string) => o[k] });
const env = envOf(SECRETS);

const info: StartInfo = {
  payment_id: '11111111-2222-3333-4444-555555555555', gateway: 'razorpay', amount: 4350, order_id: '99999999-2222-3333-4444-555555555555',
  order_no: 'S-261213-004', kind: 'self_checkout', name: 'Asha', phone: '9812345678', shop_name: 'Chaman Kirana Stores',
  gateway_order_id: null, checkout_ref: null,
};

describe('signatures', () => {
  it('HMAC-SHA256 matches Node crypto', async () => {
    const mac = await hmacSha256('key', 'hello');
    expect(toHex(mac)).toBe(createHmac('sha256', 'key').update('hello').digest('hex'));
    expect(toBase64(mac)).toBe(createHmac('sha256', 'key').update('hello').digest('base64'));
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'ab')).toBe(false);
  });

  it('Razorpay: hex HMAC of the raw body with the webhook secret', async () => {
    const body = '{"event":"order.paid"}';
    const sig = createHmac('sha256', 'rzp-hook').update(body).digest('hex');
    expect(await razorpay.verifyWebhook(body, new Headers({ 'x-razorpay-signature': sig }), env)).toBe(true);
    expect(await razorpay.verifyWebhook(body + ' ', new Headers({ 'x-razorpay-signature': sig }), env)).toBe(false);
    expect(await razorpay.verifyWebhook(body, new Headers(), env)).toBe(false);
    const signedWithKeySecret = createHmac('sha256', 'rzp-secret').update(body).digest('hex');
    expect(await razorpay.verifyWebhook(body, new Headers({ 'x-razorpay-signature': signedWithKeySecret }), env)).toBe(false);
  });

  it('Cashfree: base64 HMAC of timestamp + raw body with the secret key', async () => {
    const body = '{"type":"PAYMENT_SUCCESS_WEBHOOK"}';
    const ts = '1765600000000';
    const sig = createHmac('sha256', 'cf-secret').update(ts + body).digest('base64');
    expect(await cashfree.verifyWebhook(body, new Headers({ 'x-webhook-signature': sig, 'x-webhook-timestamp': ts }), env)).toBe(true);
    expect(await cashfree.verifyWebhook(body, new Headers({ 'x-webhook-signature': sig, 'x-webhook-timestamp': '1765600000001' }), env)).toBe(false);
    expect(await cashfree.verifyWebhook(body, new Headers({ 'x-webhook-signature': sig }), env)).toBe(false);
  });
});

describe('reading gateway messages', () => {
  it('Razorpay order.paid / payment.captured / payment.failed', () => {
    const pay = { id: 'pay_29QQoUBi66xm2f', order_id: 'order_9A33XWu170gUtm', amount: 4350, method: 'upi', status: 'captured' };
    expect(razorpay.parseWebhook({ event: 'order.paid', payload: { payment: { entity: pay }, order: { entity: { id: pay.order_id } } } }))
      .toEqual({ type: 'paid', gatewayOrderId: 'order_9A33XWu170gUtm', paymentId: 'pay_29QQoUBi66xm2f', amount: 4350, method: 'upi' });
    expect(razorpay.parseWebhook({ event: 'payment.captured', payload: { payment: { entity: pay } } })).toMatchObject({ type: 'paid' });
    expect(razorpay.parseWebhook({ event: 'payment.failed', payload: { payment: { entity: { ...pay, error_description: 'Bank declined' } } } }))
      .toEqual({ type: 'failed', gatewayOrderId: pay.order_id, reason: 'Bank declined' });
    expect(razorpay.parseWebhook({ event: 'payment.authorized', payload: { payment: { entity: pay } } })).toBeNull();
    expect(razorpay.parseWebhook({ event: 'order.paid', payload: { payment: { entity: { ...pay, amount: 43.5 } } } })).toBeNull();
    expect(razorpay.parseWebhook('nonsense')).toBeNull();
  });

  it('Cashfree success (rupees → paise), failure, and ignored events', () => {
    const data = { order: { order_id: info.payment_id }, payment: { cf_payment_id: 5114915478, payment_status: 'SUCCESS', payment_amount: 43.5, payment_group: 'upi' } };
    expect(cashfree.parseWebhook({ type: 'PAYMENT_SUCCESS_WEBHOOK', data }))
      .toEqual({ type: 'paid', gatewayOrderId: info.payment_id, paymentId: '5114915478', amount: 4350, method: 'upi' });
    expect(cashfree.parseWebhook({ type: 'PAYMENT_FAILED_WEBHOOK', data: { ...data, payment: { ...data.payment, payment_status: 'FAILED', payment_message: 'Insufficient balance' } } }))
      .toEqual({ type: 'failed', gatewayOrderId: info.payment_id, reason: 'Insufficient balance' });
    expect(cashfree.parseWebhook({ type: 'PAYMENT_USER_DROPPED_WEBHOOK', data })).toBeNull();
  });
});

describe('talking to the gateways', () => {
  function recorder(reply: unknown, status = 200) {
    const calls: { url: string; init?: RequestInit }[] = [];
    const f = async (url: string, init?: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify(reply), { status }); };
    return { calls, f };
  }

  it('Razorpay order: amount in paise, key in Basic auth, public values only to the phone', async () => {
    const r = recorder({ id: 'order_X1' });
    const created = await razorpay.createOrder(info, env, r.f);
    expect(created).toEqual({ gatewayOrderId: 'order_X1', checkoutRef: null });
    expect(r.calls[0]!.url).toBe('https://api.razorpay.com/v1/orders');
    expect((r.calls[0]!.init!.headers as Record<string, string>).Authorization).toBe('Basic ' + btoa('rzp_test_abc:rzp-secret'));
    expect(JSON.parse(String(r.calls[0]!.init!.body))).toMatchObject({ amount: 4350, currency: 'INR', receipt: info.payment_id });
    const toPhone = razorpay.checkout(info, created, env);
    expect(toPhone).toMatchObject({ gateway: 'razorpay', key: 'rzp_test_abc', order_id: 'order_X1', amount: 4350, prefill: { contact: '9812345678' } });
    expect(JSON.stringify(toPhone)).not.toMatch(/rzp-secret|rzp-hook/);
    await expect(razorpay.createOrder(info, env, recorder({ error: 'bad' }, 401).f)).rejects.toThrow(/Razorpay said 401/);
  });

  it('Razorpay check: only a captured payment counts', async () => {
    const authorized = recorder({ items: [{ id: 'pay_1', order_id: 'order_X1', amount: 4350, status: 'authorized' }] });
    expect(await razorpay.fetchPaid('order_X1', env, authorized.f)).toBeNull();
    const captured = recorder({ items: [{ id: 'pay_1', amount: 4350, status: 'failed' }, { id: 'pay_2', amount: 4350, status: 'captured', method: 'card' }] });
    expect(await razorpay.fetchPaid('order_X1', env, captured.f)).toEqual({ type: 'paid', gatewayOrderId: 'order_X1', paymentId: 'pay_2', amount: 4350, method: 'card' });
    expect(captured.calls[0]!.url).toBe('https://api.razorpay.com/v1/orders/order_X1/payments');
  });

  it('Cashfree order: sandbox unless production, rupees, webhook address, session to the phone', async () => {
    const r = recorder({ order_id: info.payment_id, payment_session_id: 'session_abc' });
    const created = await cashfree.createOrder(info, env, r.f);
    expect(created).toEqual({ gatewayOrderId: info.payment_id, checkoutRef: 'session_abc' });
    expect(r.calls[0]!.url).toBe('https://sandbox.cashfree.com/pg/orders');
    const sent = JSON.parse(String(r.calls[0]!.init!.body));
    expect(sent).toMatchObject({ order_id: info.payment_id, order_amount: 43.5, order_currency: 'INR',
      customer_details: { customer_phone: '9812345678' }, order_meta: { notify_url: 'https://proj.supabase.co/functions/v1/payments/webhook/cashfree' } });
    expect(cashfree.checkout(info, created, env)).toEqual({ gateway: 'cashfree', mode: 'sandbox', payment_session_id: 'session_abc' });

    const live = envOf({ ...SECRETS, CASHFREE_ENV: 'production', SUPABASE_URL: 'http://127.0.0.1:54321' });
    const r2 = recorder({ order_id: info.payment_id, payment_session_id: 's' });
    await cashfree.createOrder(info, live, r2.f);
    expect(r2.calls[0]!.url).toBe('https://api.cashfree.com/pg/orders');
    expect(JSON.parse(String(r2.calls[0]!.init!.body))).not.toHaveProperty('order_meta'); // gateways need https
    expect(cashfree.testMode(live)).toBe(false);
  });

  it('configured only when every secret is there', () => {
    expect(razorpay.configured(env)).toBe(true);
    expect(razorpay.configured(envOf({ RAZORPAY_KEY_ID: 'x', RAZORPAY_KEY_SECRET: 'y' }))).toBe(false);
    expect(cashfree.configured(envOf({}))).toBe(false);
    expect(razorpay.testMode(envOf({ ...SECRETS, RAZORPAY_KEY_ID: 'rzp_live_1' }))).toBe(false);
  });
});

describe('the payments function', () => {
  function fakeDeps(over: Partial<Record<string, (as: Caller, args: Record<string, unknown>) => unknown>> = {}, secrets = SECRETS) {
    const calls: { as: Caller; fn: string; args: Record<string, unknown> }[] = [];
    const gatewayCalls: string[] = [];
    const deps: Deps = {
      env: envOf(secrets),
      gatewayFetch: async (url) => {
        gatewayCalls.push(url);
        if (url.endsWith('/orders')) return new Response(JSON.stringify({ id: 'order_NEW' }));
        return new Response(JSON.stringify({ items: [{ id: 'pay_9', amount: 4350, status: 'captured', method: 'upi' }] }));
      },
      async rpc<T>(as: Caller, fn: string, args: Record<string, unknown>) {
        calls.push({ as, fn, args });
        const h = over[fn];
        if (h) return h(as, args) as T;
        if (fn === 'payment_start') return info as T;
        if (fn === 'payment_attach') return { gateway_order_id: args.p_gateway_order, checkout_ref: null } as T;
        if (fn === 'payment_lookup') return { payment_id: info.payment_id, order_id: info.order_id, gateway: 'razorpay', status: 'created', gateway_order_id: 'order_NEW', amount: 4350 } as T;
        return { result: 'paid' } as T;
      },
    };
    return { deps, calls, gatewayCalls };
  }
  const post = (path: string, body: unknown, headers: Record<string, string> = { authorization: 'Bearer user-token' }) =>
    new Request(`https://proj.supabase.co/functions/v1/payments/${path}`, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });

  it('start: checks the order as the customer, creates it at the gateway, records it as the server', async () => {
    const { deps, calls, gatewayCalls } = fakeDeps();
    const res = await handlePayments(post('start', { order_id: info.order_id }), deps);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ payment_id: info.payment_id, gateway: 'razorpay', order_id: 'order_NEW', key: 'rzp_test_abc', test: true });
    expect(calls.map((c) => [c.fn, c.as === 'service' ? 'service' : (c.as as { token: string }).token])).toEqual([['payment_start', 'user-token'], ['payment_attach', 'service']]);
    expect(gatewayCalls).toEqual(['https://api.razorpay.com/v1/orders']);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('start: reuses an attempt that already has a gateway order; refuses without sign-in or keys', async () => {
    const reuse = fakeDeps({ payment_start: () => ({ ...info, gateway_order_id: 'order_OLD' }) });
    expect(await (await handlePayments(post('start', { order_id: info.order_id }), reuse.deps)).json()).toMatchObject({ order_id: 'order_OLD' });
    expect(reuse.gatewayCalls).toEqual([]);

    expect((await handlePayments(post('start', { order_id: info.order_id }, {}), fakeDeps().deps)).status).toBe(401);
    expect((await handlePayments(post('start', { order_id: info.order_id }, { authorization: 'Bearer anon' }), fakeDeps().deps)).status).toBe(401);
    expect((await handlePayments(post('start', { order_id: 'x' }), fakeDeps().deps)).status).toBe(400);
    const noKeys = fakeDeps({}, { SUPABASE_URL: 'https://x' });
    const res = await handlePayments(post('start', { order_id: info.order_id }), noKeys.deps);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: 'gateway_unconfigured' });
  });

  it('start: database refusals come back with their code', async () => {
    const { deps } = fakeDeps({ payment_start: () => { throw new RpcError('not_found', 'Order not found', 404); } });
    const res = await handlePayments(post('start', { order_id: info.order_id }), deps);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ code: 'not_found', message: 'Order not found' });
  });

  it('check: asks the gateway and confirms as the server', async () => {
    let looked = 0;
    const { deps, calls } = fakeDeps({
      payment_lookup: () => ({ payment_id: info.payment_id, order_id: info.order_id, gateway: 'razorpay', status: looked++ ? 'paid' : 'created', gateway_order_id: 'order_NEW', amount: 4350 }),
    });
    const res = await handlePayments(post('check', { payment_id: info.payment_id }), deps);
    expect(await res.json()).toEqual({ status: 'paid', order_id: info.order_id });
    const confirm = calls.find((c) => c.fn === 'payment_confirm')!;
    expect(confirm.as).toBe('service');
    expect(confirm.args).toEqual({ p_gateway: 'razorpay', p_gateway_order: 'order_NEW', p_gateway_payment: 'pay_9', p_amount: 4350, p_method: 'upi' });
  });

  it('webhook: wrong signature is refused before anything is read; right one confirms', async () => {
    const body = JSON.stringify({ event: 'order.paid', payload: { payment: { entity: { id: 'pay_W', order_id: 'order_NEW', amount: 4350, method: 'upi' } } } });
    const bad = fakeDeps();
    expect((await handlePayments(post('webhook/razorpay', body, { 'x-razorpay-signature': 'f00' }), bad.deps)).status).toBe(401);
    expect(bad.calls).toEqual([]);

    const good = fakeDeps();
    const sig = createHmac('sha256', 'rzp-hook').update(body).digest('hex');
    const res = await handlePayments(post('webhook/razorpay', body, { 'x-razorpay-signature': sig }), good.deps);
    expect(res.status).toBe(200);
    expect(good.calls).toEqual([{ as: 'service', fn: 'payment_confirm',
      args: { p_gateway: 'razorpay', p_gateway_order: 'order_NEW', p_gateway_payment: 'pay_W', p_amount: 4350, p_method: 'upi' } }]);

    const other = JSON.stringify({ event: 'refund.created', payload: {} });
    const ignored = fakeDeps();
    const r2 = await handlePayments(post('webhook/razorpay', other, { 'x-razorpay-signature': createHmac('sha256', 'rzp-hook').update(other).digest('hex') }), ignored.deps);
    expect(await r2.json()).toEqual({ ok: true, ignored: true });
    expect(ignored.calls).toEqual([]);
  });

  it('health says which gateways are ready, never the keys', async () => {
    const res = await handlePayments(new Request('https://proj.supabase.co/functions/v1/payments/health'), fakeDeps().deps);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ razorpay: { ready: true, test: true }, cashfree: { ready: true, test: true } });
    expect(text).not.toMatch(/secret|rzp_test_abc|cf-app/);
  });
});
