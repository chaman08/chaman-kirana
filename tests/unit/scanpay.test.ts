// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { countdown, tokenFromQr } from '../../src/customer/scanStore';

describe('scan & pay helpers', () => {
  it('reads the shop token from the poster QR link, and nothing else', () => {
    expect(tokenFromQr('https://chaman.example/shop/?in_store=1&t=a1b2c3d4e5')).toBe('a1b2c3d4e5');
    expect(tokenFromQr('https://chaman.example/shop?t=a1b2c3d4e5')).toBe('a1b2c3d4e5');
    expect(tokenFromQr('https://chaman.example/admin/?t=a1b2c3d4e5')).toBeNull();
    expect(tokenFromQr('https://chaman.example/shop/?t=<script>')).toBeNull();
    expect(tokenFromQr('8901234567890')).toBeNull();
  });
  it('counts down in minutes and seconds, never below zero', () => {
    expect(countdown(65_000)).toBe('1:05');
    expect(countdown(14 * 60_000 + 500)).toBe('14:01');
    expect(countdown(-5)).toBe('0:00');
  });
});
