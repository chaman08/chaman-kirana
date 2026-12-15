import { describe, expect, it } from 'vitest';
import { customerCanCancel, daysFromToday, groupSlots, istDayKey, needsConfirmation, ownerActions, stepIndex } from '../../src/lib/orders';

describe('order steps and actions', () => {
  it('finds the pickup step, including while waiting for the customer to confirm', () => {
    expect(stepIndex({ status: 'placed', resume_status: null })).toBe(0);
    expect(stepIndex({ status: 'ready', resume_status: null })).toBe(3);
    expect(stepIndex({ status: 'awaiting_confirmation', resume_status: 'accepted' })).toBe(1);
    expect(stepIndex({ status: 'awaiting_confirmation', resume_status: null })).toBe(2);
    expect(stepIndex({ status: 'rejected', resume_status: null })).toBe(-1);
  });
  it('customers can cancel only before packing', () => {
    expect(customerCanCancel('placed')).toBe(true);
    expect(customerCanCancel('accepted')).toBe(true);
    expect(customerCanCancel('packing')).toBe(false);
    expect(customerCanCancel('ready')).toBe(false);
  });
  it('owner actions follow the server rules', () => {
    expect(ownerActions({ kind: 'pickup', status: 'placed' })).toEqual(['accept', 'reject', 'edit']);
    expect(ownerActions({ kind: 'pickup', status: 'ready' })).toEqual(['collect', 'reject']);
    expect(ownerActions({ kind: 'pickup', status: 'collected' })).toEqual([]);
    expect(ownerActions({ kind: 'self_checkout', status: 'awaiting_payment' })).toEqual([]);
  });
  it('a home delivery has its own steps and is never "collected" at the counter', () => {
    const d = { kind: 'pickup', fulfilment: 'delivery' } as const;
    expect(stepIndex({ ...d, status: 'packing', resume_status: null })).toBe(1);
    expect(stepIndex({ ...d, status: 'ready', resume_status: null })).toBe(2);
    expect(stepIndex({ ...d, status: 'out_for_delivery', resume_status: null })).toBe(3);
    expect(stepIndex({ ...d, status: 'collected', resume_status: null })).toBe(4);
    expect(ownerActions({ ...d, status: 'ready' })).toEqual(['send', 'deliver', 'reject']);
    expect(ownerActions({ ...d, status: 'out_for_delivery' })).toEqual(['deliver', 'failed', 'reject']);
  });
  it('more than 10% higher needs the customer to agree; exactly 10% does not', () => {
    expect(needsConfirmation(11000, 10000)).toBe(false);
    expect(needsConfirmation(11001, 10000)).toBe(true);
    expect(needsConfirmation(9000, 10000)).toBe(false);
  });
});

describe('pickup slots in Indian time', () => {
  it('groups by the Indian day even near midnight UTC', () => {
    const slots = [
      { start: '2026-12-13T18:00:00Z', end: '2026-12-13T18:30:00Z', remaining: 2 }, // 11:30 pm IST, 13th
      { start: '2026-12-13T18:30:00Z', end: '2026-12-13T19:00:00Z', remaining: 0 }, // 12:00 am IST, 14th
      { start: '2026-12-13T04:00:00Z', end: '2026-12-13T04:30:00Z', remaining: 1 }, // 9:30 am IST, 13th
    ];
    const g = groupSlots(slots);
    expect(g.map((d) => d.day)).toEqual(['2026-12-13', '2026-12-14']);
    expect(g[0]!.slots.map((s) => s.start)).toEqual(['2026-12-13T04:00:00Z', '2026-12-13T18:00:00Z']);
    expect(g[1]!.slots[0]!.remaining).toBe(0);
  });
  it('today / tomorrow', () => {
    const now = new Date('2026-12-13T20:00:00Z'); // 1:30 am IST on the 14th
    expect(istDayKey(now)).toBe('2026-12-14');
    expect(daysFromToday('2026-12-14', now)).toBe(0);
    expect(daysFromToday('2026-12-15', now)).toBe(1);
  });
});
