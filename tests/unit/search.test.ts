import { describe, expect, it } from 'vitest';
import { buildSearchKeys, phoneticKey, queryKeys, skeletonKey, transliterate } from '../../src/lib/search';

function matches(productNames: string[], query: string): boolean {
  const keys = buildSearchKeys(...productNames);
  return queryKeys(query).every(
    (q) => keys.some((k) => k.startsWith('p:' + q.phonetic)) || (q.skeleton.length >= 3 && keys.some((k) => k.startsWith('s:' + q.skeleton))),
  );
}

describe('hindi / hinglish search', () => {
  it('transliterates devanagari', () => {
    expect(transliterate('चावल')).toBe('chaavala');
    expect(transliterate('दाल')).toBe('daala');
    expect(transliterate('हल्दी')).toBe('haldii');
  });
  it('folds spellings to the same key', () => {
    expect(phoneticKey('atta')).toBe(phoneticKey('aata'));
    expect(phoneticKey('aata')).toBe(phoneticKey('आटा'));
    expect(phoneticKey('chawal')).toBe(phoneticKey('चावल'));
    expect(phoneticKey('chaval')).toBe(phoneticKey('chawal'));
    expect(phoneticKey('cheeni')).toBe(phoneticKey('चीनी'));
    expect(phoneticKey('doodh')).toBe(phoneticKey('दूध'));
    expect(phoneticKey('jeera')).toBe(phoneticKey('जीरा'));
    expect(phoneticKey('masoor')).toBe(phoneticKey('मसूर'));
    expect(skeletonKey('sarson')).toBe(skeletonKey('सरसों'));
  });
  it('finds products by english, hindi and hinglish', () => {
    expect(matches(['Loose Rice (Sona Masoori)', 'चावल'], 'chawal')).toBe(true);
    expect(matches(['Loose Rice (Sona Masoori)', 'चावल'], 'rice')).toBe(true);
    expect(matches(['Loose Rice (Sona Masoori)', 'चावल'], 'चावल')).toBe(true);
    expect(matches(['Wheat Atta 5 kg', 'गेहूं आटा'], 'aata')).toBe(true);
    expect(matches(['Wheat Atta 5 kg', 'गेहूं आटा'], 'flour')).toBe(true);
    expect(matches(['Sugar', 'चीनी'], 'chini')).toBe(true);
    expect(matches(['Toor Dal', 'तूर दाल'], 'tur daal')).toBe(true);
    expect(matches(['Mustard Oil 1 L', 'सरसों का तेल'], 'sarso')).toBe(true);
    expect(matches(['Mustard Oil 1 L', 'सरसों का तेल'], 'tel')).toBe(true);
    expect(matches(['Toor Dal', 'तूर दाल'], 'rice')).toBe(false);
  });
  it('supports prefix typing', () => {
    expect(matches(['Turmeric Powder', 'हल्दी पाउडर'], 'hal')).toBe(true);
    expect(matches(['Turmeric Powder', 'हल्दी पाउडर'], 'turm')).toBe(true);
  });
});
