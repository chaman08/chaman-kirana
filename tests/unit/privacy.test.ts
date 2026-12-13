import { describe, expect, it } from 'vitest';
import { defaultRefund, facts, privacySections, termsSections } from '../../src/customer/legalText';
import type { ShopPublic } from '../../src/customer/store';

const info = (s: Partial<ShopPublic['settings']> = {}): ShopPublic => ({
  shop: { id: 's', name: 'Chaman Kirana Stores', address: 'Main Road, Sector 4', phone: '9876543210', gst_enabled: false, round_off_enabled: true },
  settings: { legal_name: '', email: '', grievance_name: '', grievance_contact: '', refund_policy_en: '', refund_policy_hi: '', landmark: 'near the temple', ...s } as ShopPublic['settings'],
  open_now: true, announcements: [], categories: [], server_time: '',
});

describe('privacy notice and terms', () => {
  it('English and Hindi cover the same topics', () => {
    const ids = (l: 'en' | 'hi') => privacySections(facts(info(), l), l).map((x) => x.id);
    expect(ids('hi')).toEqual(ids('en'));
    expect(ids('en')).toEqual(expect.arrayContaining(['who', 'what', 'why', 'others', 'keep', 'rights', 'grievance', 'children']));
    expect(termsSections(facts(info(), 'hi'), 'hi').map((x) => x.id)).toEqual(termsSections(facts(info(), 'en'), 'en').map((x) => x.id));
  });

  it('fills in the shop and falls back to the owner as grievance officer', () => {
    const f = facts(info(), 'en');
    expect(f).toMatchObject({ legal: 'Chaman Kirana Stores', officer: 'the shop owner', officerContact: '9876543210', address: 'Main Road, Sector 4, near the temple' });
    const text = JSON.stringify(privacySections(f, 'en'));
    expect(text).toContain('Chaman Kirana Stores');
    expect(text).toContain('Data Protection Board of India');
    expect(text).not.toContain('undefined');
  });

  it('uses the owner\'s own officer and refund policy when set, in the customer\'s language', () => {
    const i = info({ grievance_name: 'Chaman Lal', grievance_contact: 'help@ck.in', legal_name: 'Chaman Lal & Sons', refund_policy_en: 'No returns on milk.', refund_policy_hi: 'दूध वापस नहीं।' });
    expect(facts(i, 'en')).toMatchObject({ officer: 'Chaman Lal', officerContact: 'help@ck.in', legal: 'Chaman Lal & Sons', refund: 'No returns on milk.' });
    expect(facts(i, 'hi').refund).toBe('दूध वापस नहीं।');
    expect(facts(info({ refund_policy_en: 'Only English' }), 'hi').refund).toBe('Only English');
    expect(defaultRefund('hi')).toHaveLength(defaultRefund('en').length);
  });
});
