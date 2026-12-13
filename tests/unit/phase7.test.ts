import { describe, expect, it } from 'vitest';
import { fitWithin } from '../../src/lib/image';
import { parsePickupQr } from '../../src/lib/orders';

describe('pickup QR', () => {
  const id = '3f2b8c1e-7a4d-4e2b-9c1a-0b5e6d7f8a9b';
  it('reads the QR on the customer\'s order screen', () => {
    expect(parsePickupQr(`CKP:${id}:0427`)).toEqual({ orderId: id, code: '0427' });
    expect(parsePickupQr(`  CKP:${id.toUpperCase()}:0427 `)).toEqual({ orderId: id, code: '0427' });
  });
  it('refuses anything else', () => {
    for (const bad of ['', '8901234567890', `CKP:${id}:427`, `CKP:${id}:04270`, `CKP:not-an-id:0427`, `https://x/?CKP:${id}:0427`]) {
      expect(parsePickupQr(bad)).toBeNull();
    }
  });
});

describe('photo size', () => {
  it('fits inside the box, keeps the shape, never enlarges', () => {
    expect(fitWithin(4000, 3000, 400)).toEqual({ w: 400, h: 300 });
    expect(fitWithin(1080, 1920, 400)).toEqual({ w: 225, h: 400 });
    expect(fitWithin(200, 100, 400)).toEqual({ w: 200, h: 100 });
    expect(fitWithin(5000, 1, 400)).toEqual({ w: 400, h: 1 });
    expect(fitWithin(0, 10, 400)).toEqual({ w: 0, h: 0 });
  });
});
