import { describe, expect, it } from 'vitest';
import { deliveryFee, slotProblem } from '../../src/lib/delivery';

describe('home delivery', () => {
  it('is free for members and costs the shop\'s charge for everyone else', () => {
    expect(deliveryFee(2000, true)).toBe(0);
    expect(deliveryFee(2000, false)).toBe(2000);
    expect(deliveryFee(undefined, false)).toBe(0);
  });
  it('checks delivery times before saving', () => {
    expect(slotProblem([['08:00', '10:00'], ['12:00', '14:00']])).toBeNull();
    expect(slotProblem([])).toBe('count');
    expect(slotProblem([['', '10:00']])).toBe('time');
    expect(slotProblem([['10:00', '08:00']])).toBe('order');
    expect(slotProblem([['08:00', '10:00'], ['08:00', '09:00']])).toBe('same');
  });
});
