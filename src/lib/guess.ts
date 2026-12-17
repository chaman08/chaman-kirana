/** First guesses for a new item, from its name. Always shown to the owner, who can change them. */
import type { Category, Product } from '../db/types';

const words = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length > 1 && !/\d/.test(w));

/** Words on bills → words that a shop's category for them probably has in its name. The first rule that fits both wins. */
const KINDS: [item: RegExp, category: RegExp][] = [
  [/\b(shampoo|soap|sabun|detergent|surf|washing|cleaner|phenyl|toothpaste|paste|brush|colgate|dettol|harpic|vim|bar soap|hair|cream|lotion|powder talc|talc|agarbatti|incense|matchbox|mosquito|diaper|pads?|sanitary|mehandi|handwash|scrub\w*)\b/, /soap|house|clean|personal|beauty|care|toilet|साबुन|घरेलू/],
  [/\b(biscuits?|cookies?|rusk|toast|namkeen|bhujia|chips|kurkure|crax|curls|wafers?|cake|noodles?|pasta|maggi|yippee|chocolates?|choco\w*|candy|toffee|snacks?|mixture|popcorn|munch|oats|flakes)\b/, /biscuit|snack|namkeen|confection|chocolate|noodle|बिस्कुट|नमकीन/],
  [/\b(tea|chai|coffee|nescafe|bru)\b/, /tea|coffee|चाय|beverage/],
  [/\b(juice|cola|soda|drinks?|squash|sharbat|water)\b/, /drink|beverage|juice|cold/],
  [/\b(oil|ghee|vanaspati|dalda|tel)\b/, /oil|ghee|तेल/],
  [/\b(masala|mirchi?|chilli?|chilly|haldi|turmeric|dhania|coriander|jeera|cumin|hing|methi|spices?|garam|elaichi|laung|ketchup|sauce|pickle|achar)\b/, /masala|spice|मसाल/],
  [/\b(dal|daal|chana|rajma|moong|urad|toor|arhar|masoor|besan|lentils?)\b/, /dal|pulse|दाल/],
  [/\b(sugar|salt|namak|chini|jaggery|gur)\b/, /sugar|salt|चीनी/],
  [/\b(rice|chawal|atta|maida|sooji|suji|poha|wheat|flour|basmati|chakki)\b/, /rice|atta|grain|flour|आटा/],
  [/\b(milk|doodh|curd|dahi|paneer|butter|cheese|bread|eggs?|milkmaid|cream)\b/, /dairy|milk|bread|दूध/],
];

/** Items the shop already has come first (what "Parle" is filed under here), then the list of words above. */
export function guessCategory(name: string, products: readonly Pick<Product, 'name_en' | 'category_id'>[], categories: readonly Pick<Category, 'id' | 'name_en' | 'name_hi'>[]): string | null {
  const low = name.toLowerCase();
  for (const [item, category] of KINDS) {
    const c = item.test(low) && categories.find((x) => category.test(`${x.name_en} ${x.name_hi}`.toLowerCase()));
    if (c) return c.id;
  }
  const brand = words(name)[0];
  if (!brand) return null;
  const same = products.filter((p) => p.category_id && words(p.name_en)[0] === brand).map((p) => p.category_id!);
  // only if all of them agree: a brand that sells both soap and snacks says nothing
  return same.length && same.every((c) => c === same[0]) && categories.some((c) => c.id === same[0]) ? same[0]! : null;
}

const BRANDS = ['Aashirvaad', 'Amul', 'Balaji', 'Bikano', 'Bingo', 'Boost', 'Bournvita', 'Britannia', 'Brooke Bond', 'Cadbury', 'Catch', 'Clinic Plus', 'Closeup', 'Colgate', 'Crax',
  'Dabur', 'Dettol', 'Dove', 'Everest', 'Fortune', 'Godrej', 'Goldiee', 'Haldiram', 'Harpic', 'Head & Shoulders', 'Horlicks', 'Kellogg\'s', 'Kissan', 'Knorr', 'Kurkure', 'Lay\'s', 'Lifebuoy', 'Lux',
  'Maggi', 'MDH', 'Nestle', 'Nescafe', 'Nirma', 'Pantene', 'Parachute', 'Parle', 'Patanjali', 'Pears', 'Pepsodent', 'Ponds', 'Rin', 'Red Label', 'Saffola', 'Sunfeast', 'Sunsilk', 'Surf Excel',
  'Tata', 'Taj Mahal', 'Tide', 'Unibic', 'Vaseline', 'Vicco', 'Vim', 'Wagh Bakri', 'Wheel', 'Yippee'];
const plain = (s: string) => ` ${s.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()} `;

export function guessBrand(name: string, products: readonly Pick<Product, 'brand'>[] = []): string {
  const n = plain(name);
  // the shop's own brands too; the longest that fits is the most exact
  const all = [...new Set([...BRANDS, ...products.map((p) => p.brand ?? '')])].filter((b) => plain(b).length > 4 && n.includes(plain(b)));
  return all.sort((a, b) => b.length - a.length)[0] ?? '';
}
