import { describe, expect, it } from 'vitest';
import { defaultHours } from '../../src/lib/hours';
import { preorderCutoff, preorderDay } from '../../src/lib/preorder';
import { firstList, type BuyList } from '../../src/features/orders/PurchaseListPage';

const at = (s: string) => new Date(`${s}+05:30`);
const hours = defaultHours(); // open every day

describe('pre-orders', () => {
  it('come the next day until the cutoff, and the day after from that minute on', () => {
    expect(preorderDay('20:00', hours, at('2026-12-15T19:59:59'))).toBe('2026-12-16');
    expect(preorderDay('20:00', hours, at('2026-12-15T20:00:00'))).toBe('2026-12-17');
    expect(preorderDay('20:00', hours, at('2026-12-15T00:30:00'))).toBe('2026-12-16');
    expect(preorderDay('20:00', hours, at('2026-12-31T21:00:00'))).toBe('2027-01-02');
    expect(preorderCutoff('2026-12-16', '20:00')).toEqual(at('2026-12-15T20:00:00'));
  });
  it('skip closed days, and stop when the shop never opens', () => {
    expect(preorderDay('20:00', { ...hours, 3: [] }, at('2026-12-15T10:00:00'))).toBe('2026-12-17'); // 16 Dec 2026 is a Wednesday
    expect(preorderDay('20:00', {}, at('2026-12-15T10:00:00'))).toBeNull();
  });
  it('the purchase list opens on today in the morning if there is something to buy, otherwise on tomorrow', () => {
    const lists = [{ day: '2026-12-15', items: [{}] }, { day: '2026-12-16', items: [] }] as unknown as BuyList[];
    expect(firstList(lists, at('2026-12-15T06:00:00'))).toBe('2026-12-15');
    expect(firstList(lists, at('2026-12-15T20:30:00'))).toBe('2026-12-16');
    expect(firstList([], at('2026-12-15T06:00:00'))).toBe('2026-12-16');
  });
});
