import { describe, expect, it } from 'vitest';
import { defaultHours, formatTime, openState, validateHours, type Hours } from '../../src/lib/hours';

// 2026-12-14 is a Monday. 10:00 IST = 04:30 UTC.
const ist = (day: number, hhmm: string) => new Date(`2026-12-${String(day).padStart(2, '0')}T${hhmm}:00+05:30`);

describe('opening hours', () => {
  const lunchBreak: Hours = { ...defaultHours(), 1: [['08:00', '13:00'], ['16:00', '21:00']], 0: [] };

  it('validates what the owner types', () => {
    expect(validateHours(defaultHours())).toBeNull();
    expect(validateHours(lunchBreak)).toBeNull();
    expect(validateHours({ 1: [['21:00', '08:00']] })).toMatch(/after/);
    expect(validateHours({ 1: [['8:00', '21:00']] })).toMatch(/08:30/);
    expect(validateHours({ 1: [['08:00', '13:00'], ['12:00', '21:00']] })).toMatch(/overlap/);
    expect(validateHours({ 1: [['00:00', '24:00']] })).toBeNull();
  });

  it('says open until when, or when it opens next (India time, whatever the phone clock zone)', () => {
    expect(openState(lunchBreak, ist(14, '10:00'))).toEqual({ open: true, closesAt: '13:00' });
    expect(openState(lunchBreak, ist(14, '14:00'))).toEqual({ open: false, opensAt: '16:00', inDays: 0 });
    expect(openState(lunchBreak, ist(14, '21:00'))).toEqual({ open: false, opensAt: '08:00', inDays: 1 });
    // Saturday night → Sunday closed → Monday
    expect(openState(lunchBreak, ist(19, '22:00'))).toEqual({ open: false, opensAt: '08:00', inDays: 2 });
    expect(openState({}, ist(14, '10:00'))).toEqual({ open: false, opensAt: null, inDays: null });
    expect(openState({ 1: [['00:00', '24:00']] }, ist(14, '23:59'))).toEqual({ open: true, closesAt: '24:00' });
  });

  it('formats times the Indian way', () => {
    expect(formatTime('08:00')).toBe('8:00 am');
    expect(formatTime('13:30')).toBe('1:30 pm');
    expect(formatTime('00:15')).toBe('12:15 am');
    expect(formatTime('24:00')).toBe('12:00 am');
  });
});
