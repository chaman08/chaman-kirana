/**
 * Search keys for English, Hindi (Devanagari) and Hinglish spellings.
 *
 * Every word is turned into a "sound key" so that चावल, chawal and chaval all become the same key,
 * and atta, aata and आटा all become the same key.
 *  - 'p:<key>'  phonetic key (vowel lengths and aspirations folded)
 *  - 's:<skel>' consonant skeleton (helps with Hindi mid-word vowel dropping: सरसों → sarason vs sarson)
 */

const VOWELS: Record<string, string> = {
  'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ii', 'उ': 'u', 'ऊ': 'uu', 'ऋ': 'ri',
  'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऑ': 'o', 'ऍ': 'e',
};
const MATRAS: Record<string, string> = {
  'ा': 'aa', 'ि': 'i', 'ी': 'ii', 'ु': 'u', 'ू': 'uu', 'ृ': 'ri',
  'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e',
};
const CONSONANTS: Record<string, string> = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n',
  'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n',
  'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm',
  'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h',
  'क़': 'q', 'ख़': 'kh', 'ग़': 'g', 'ज़': 'z', 'ड़': 'r', 'ढ़': 'rh', 'फ़': 'f', 'य़': 'y',
};
const NUKTA_MAP: Record<string, string> = { 'ड': 'r', 'ढ': 'rh', 'ज': 'z', 'फ': 'f', 'क': 'q', 'ग': 'g', 'ख': 'kh' };
const HALANT = '्';
const NUKTA = '़';
const MARKS: Record<string, string> = { 'ं': 'n', 'ँ': 'n', 'ः': 'h' };

/** Rough Devanagari → Latin transliteration. Non-Devanagari characters pass through. */
export function transliterate(text: string): string {
  let out = '';
  let pendingA = false;
  let lastCons = '';
  for (const ch of text.normalize('NFC')) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === NUKTA) {
      const m = NUKTA_MAP[lastCons];
      if (m) {
        const prev = CONSONANTS[lastCons] ?? '';
        out = out.slice(0, out.length - prev.length) + m;
      }
      continue;
    }
    if (ch in MATRAS) { out += MATRAS[ch]; pendingA = false; continue; }
    if (ch === HALANT) { pendingA = false; continue; }
    if (pendingA) { out += 'a'; pendingA = false; }
    if (ch in CONSONANTS) { out += CONSONANTS[ch]; pendingA = true; lastCons = ch; continue; }
    lastCons = '';
    if (ch in VOWELS) { out += VOWELS[ch]; continue; }
    if (ch in MARKS) { out += MARKS[ch]; continue; }
    if (code >= 0x0966 && code <= 0x096f) { out += String(code - 0x0966); continue; }
    out += ch;
  }
  if (pendingA) out += 'a';
  return out;
}

/** Fold a Latin word into a sound key. */
export function phoneticKey(word: string): string {
  let s = transliterate(word).toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!s) return '';
  if (/^\d+$/.test(s)) return s;
  const rules: [RegExp, string][] = [
    [/ph/g, 'f'], [/chh/g, 'c'], [/ch/g, 'c'], [/sh/g, 's'],
    [/kh/g, 'k'], [/gh/g, 'g'], [/jh/g, 'j'], [/th/g, 't'], [/dh/g, 'd'], [/bh/g, 'b'], [/rh/g, 'r'],
    [/ck/g, 'k'], [/q/g, 'k'], [/z/g, 'j'], [/w/g, 'v'], [/x/g, 'ks'], [/y/g, 'i'],
    [/ee/g, 'i'], [/ii/g, 'i'], [/oo/g, 'u'], [/uu/g, 'u'], [/ou/g, 'u'],
  ];
  for (const [re, rep] of rules) s = s.replace(re, rep);
  s = s.replace(/(.)\1+/g, '$1'); // collapse doubles: atta → ata
  if (s.length > 2 && s.endsWith('a')) s = s.slice(0, -1); // final schwa: chawala → chawal, ata → at
  if (s.length > 3 && s.endsWith('h')) s = s.slice(0, -1);
  return s;
}

/** Consonant skeleton: first letter + consonants. sarson / sarason → srsn */
export function skeletonKey(word: string): string {
  const p = phoneticKey(word);
  if (p.length < 2 || /^\d+$/.test(p)) return '';
  return (p[0] + p.slice(1).replace(/[aeiou]/g, '')).replace(/(.)\1+/g, '$1');
}

export function splitWords(text: string): string[] {
  return text
    .normalize('NFC')
    .toLowerCase()
    .split(/[\s,()/\-_.+&]+/u)
    .filter((w) => w.length > 0);
}

/** Groups of words that mean the same item. Any member matches the whole group. */
const SYNONYMS: string[][] = [
  ['rice', 'chawal', 'चावल'],
  ['flour', 'atta', 'aata', 'आटा'],
  ['sugar', 'cheeni', 'chini', 'चीनी', 'shakkar', 'शक्कर'],
  ['salt', 'namak', 'नमक'],
  ['oil', 'tel', 'तेल'],
  ['lentil', 'lentils', 'dal', 'daal', 'दाल'],
  ['tea', 'chai', 'chay', 'चाय', 'patti'],
  ['milk', 'doodh', 'दूध'],
  ['curd', 'dahi', 'दही'],
  ['soap', 'sabun', 'साबुन'],
  ['turmeric', 'haldi', 'हल्दी'],
  ['chilli', 'chili', 'mirch', 'mirchi', 'मिर्च'],
  ['coriander', 'dhaniya', 'dhania', 'धनिया'],
  ['cumin', 'jeera', 'jira', 'जीरा'],
  ['mustard', 'sarson', 'सरसों', 'rai', 'राई'],
  ['biscuit', 'biscuits', 'biskut', 'बिस्कुट'],
  ['matchbox', 'machis', 'माचिस'],
  ['jaggery', 'gud', 'gur', 'गुड़'],
  ['gram', 'besan', 'बेसन'],
  ['semolina', 'suji', 'sooji', 'rava', 'सूजी'],
  ['flattened', 'poha', 'पोहा'],
  ['egg', 'eggs', 'anda', 'ande', 'अंडा'],
  ['bread', 'pav', 'ब्रेड'],
  ['detergent', 'washing', 'surf'],
  ['incense', 'agarbatti', 'अगरबत्ती'],
  ['wheat', 'gehu', 'gehun', 'गेहूं'],
  ['groundnut', 'peanut', 'moongphali', 'मूंगफली'],
  ['sunflower', 'surajmukhi', 'सूरजमुखी'],
  ['ghee', 'घी'],
  ['coffee', 'kofi', 'कॉफ़ी'],
  ['noodles', 'noodle', 'नूडल्स'],
  ['toothpaste', 'manjan', 'टूथपेस्ट'],
  ['chips', 'wafers', 'चिप्स'],
  ['namkeen', 'bhujia', 'भुजिया', 'नमकीन'],
];

const synonymIndex: Map<string, string[]> = (() => {
  const m = new Map<string, string[]>();
  for (const group of SYNONYMS) {
    const keys = [...new Set(group.map(phoneticKey).filter(Boolean))];
    for (const k of keys) m.set(k, [...new Set([...(m.get(k) ?? []), ...keys])]);
  }
  return m;
})();

/** Other sound keys that mean the same item: rice ↔ chawal. */
export const synonymKeys = (key: string): string[] => synonymIndex.get(key) ?? [];

/** Build the search keys stored on a product. */
export function buildSearchKeys(...texts: (string | null | undefined)[]): string[] {
  const keys = new Set<string>();
  for (const text of texts) {
    if (!text) continue;
    for (const w of splitWords(text)) {
      const p = phoneticKey(w);
      if (!p) continue;
      keys.add('p:' + p);
      const sk = skeletonKey(w);
      if (sk.length >= 2) keys.add('s:' + sk);
      for (const syn of synonymIndex.get(p) ?? []) keys.add('p:' + syn);
    }
  }
  return [...keys];
}

/** Turn a search box query into per-word key prefixes to look up. */
export function queryKeys(query: string): { phonetic: string; skeleton: string }[] {
  return splitWords(query)
    .map((w) => ({ phonetic: phoneticKey(w), skeleton: skeletonKey(w) }))
    .filter((k) => k.phonetic.length > 0);
}
