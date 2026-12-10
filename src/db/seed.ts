/**
 * Demo data: ~40 common kirana items with realistic prices (Dec 2026), suppliers and khata customers.
 * Only ever loaded into the separate DEMO database, never into your real shop data.
 * Barcodes are made-up numbers with valid check digits (they will not match real packets).
 */
import { db } from './db';
import type { Customer, Supplier } from './types';
import { insert, tx } from './write';
import { gs1CheckDigit } from '../lib/barcode';
import { createShop } from '../services/shopService';
import { createCategory, createProduct, updateProduct } from '../services/productService';
import type { Unit } from '../lib/qty';

type Cat = 'grains' | 'dal' | 'sugar' | 'oil' | 'spices' | 'tea' | 'dairy' | 'snacks' | 'home';

const CATEGORIES: Record<Cat, [string, string]> = {
  grains: ['Rice, Atta & Grains', 'चावल, आटा और अनाज'],
  dal: ['Dal & Pulses', 'दालें'],
  sugar: ['Sugar, Salt & Jaggery', 'चीनी, नमक और गुड़'],
  oil: ['Oil & Ghee', 'तेल और घी'],
  spices: ['Masala & Spices', 'मसाले'],
  tea: ['Tea & Coffee', 'चाय और कॉफ़ी'],
  dairy: ['Dairy, Bread & Eggs', 'दूध, ब्रेड और अंडे'],
  snacks: ['Biscuits & Snacks', 'बिस्कुट और नमकीन'],
  home: ['Soap & Household', 'साबुन और घरेलू सामान'],
};

type SupplierKey = 'grain' | 'fmcg' | 'dairy';

interface SeedItem {
  en: string; hi: string; cat: Cat; unit: Unit; loose?: boolean;
  mrp: number; cost: number; sell: number; // rupees, may have paise (e.g. 8.6)
  stock: number; low: number; // in units (kg for loose)
  barcode?: boolean; expiryInDays?: number; sup: SupplierKey; gst?: number;
}

export const DEMO_ITEMS: SeedItem[] = [
  { en: 'Loose Rice (Sona Masoori)', hi: 'चावल (सोना मसूरी) खुला', cat: 'grains', unit: 'kg', loose: true, mrp: 62, cost: 52, sell: 62, stock: 40, low: 10, sup: 'grain' },
  { en: 'Basmati Rice', hi: 'बासमती चावल', cat: 'grains', unit: 'kg', loose: true, mrp: 110, cost: 92, sell: 110, stock: 20, low: 5, sup: 'grain' },
  { en: 'Rice Sack 25 kg', hi: 'चावल बोरी 25 किलो', cat: 'grains', unit: 'pcs', mrp: 1550, cost: 1300, sell: 1500, stock: 3, low: 1, sup: 'grain' },
  { en: 'Wheat Atta 5 kg', hi: 'गेहूं आटा 5 किलो', cat: 'grains', unit: 'packet', mrp: 285, cost: 245, sell: 270, stock: 15, low: 4, barcode: true, sup: 'grain', gst: 0 },
  { en: 'Loose Atta', hi: 'आटा खुला', cat: 'grains', unit: 'kg', loose: true, mrp: 40, cost: 34, sell: 40, stock: 30, low: 8, sup: 'grain' },
  { en: 'Poha 500 g', hi: 'पोहा 500 ग्राम', cat: 'grains', unit: 'packet', mrp: 40, cost: 32, sell: 38, stock: 12, low: 4, barcode: true, sup: 'fmcg', gst: 500 },
  { en: 'Suji (Rava) 500 g', hi: 'सूजी 500 ग्राम', cat: 'grains', unit: 'packet', mrp: 35, cost: 28, sell: 33, stock: 10, low: 3, barcode: true, sup: 'fmcg', gst: 500 },
  { en: 'Toor Dal', hi: 'तूर दाल', cat: 'dal', unit: 'kg', loose: true, mrp: 160, cost: 138, sell: 160, stock: 18, low: 5, sup: 'grain' },
  { en: 'Moong Dal', hi: 'मूंग दाल', cat: 'dal', unit: 'kg', loose: true, mrp: 130, cost: 112, sell: 130, stock: 12, low: 4, sup: 'grain' },
  { en: 'Chana Dal', hi: 'चना दाल', cat: 'dal', unit: 'kg', loose: true, mrp: 95, cost: 82, sell: 95, stock: 15, low: 4, sup: 'grain' },
  { en: 'Masoor Dal', hi: 'मसूर दाल', cat: 'dal', unit: 'kg', loose: true, mrp: 105, cost: 90, sell: 105, stock: 3, low: 4, sup: 'grain' },
  { en: 'Besan 500 g', hi: 'बेसन 500 ग्राम', cat: 'dal', unit: 'packet', mrp: 65, cost: 52, sell: 60, stock: 9, low: 3, barcode: true, sup: 'fmcg', gst: 500 },
  { en: 'Sugar', hi: 'चीनी', cat: 'sugar', unit: 'kg', loose: true, mrp: 46, cost: 41, sell: 46, stock: 35, low: 10, sup: 'grain' },
  { en: 'Iodised Salt 1 kg', hi: 'नमक 1 किलो', cat: 'sugar', unit: 'packet', mrp: 28, cost: 22, sell: 28, stock: 24, low: 6, barcode: true, sup: 'fmcg' },
  { en: 'Jaggery 1 kg', hi: 'गुड़ 1 किलो', cat: 'sugar', unit: 'packet', mrp: 70, cost: 58, sell: 68, stock: 8, low: 3, barcode: true, sup: 'grain' },
  { en: 'Mustard Oil 1 L', hi: 'सरसों का तेल 1 लीटर', cat: 'oil', unit: 'pcs', mrp: 185, cost: 160, sell: 178, stock: 14, low: 4, barcode: true, sup: 'fmcg', gst: 500 },
  { en: 'Sunflower Oil 1 L Pouch', hi: 'सूरजमुखी तेल 1 लीटर', cat: 'oil', unit: 'pcs', mrp: 165, cost: 140, sell: 155, stock: 16, low: 4, barcode: true, sup: 'fmcg', gst: 500 },
  { en: 'Loose Groundnut Oil', hi: 'मूंगफली तेल खुला', cat: 'oil', unit: 'litre', loose: true, mrp: 190, cost: 170, sell: 190, stock: 10, low: 3, sup: 'grain' },
  { en: 'Desi Ghee 500 ml', hi: 'देसी घी 500 मिली', cat: 'oil', unit: 'pcs', mrp: 330, cost: 290, sell: 320, stock: 6, low: 2, barcode: true, sup: 'dairy', gst: 1200 },
  { en: 'Turmeric Powder 100 g', hi: 'हल्दी पाउडर 100 ग्राम', cat: 'spices', unit: 'packet', mrp: 38, cost: 29, sell: 36, stock: 20, low: 5, barcode: true, sup: 'fmcg', gst: 500 },
  { en: 'Red Chilli Powder 100 g', hi: 'लाल मिर्च पाउडर 100 ग्राम', cat: 'spices', unit: 'packet', mrp: 45, cost: 34, sell: 43, stock: 18, low: 5, barcode: true, sup: 'fmcg', gst: 500 },
  { en: 'Coriander Powder 100 g', hi: 'धनिया पाउडर 100 ग्राम', cat: 'spices', unit: 'packet', mrp: 32, cost: 24, sell: 30, stock: 15, low: 5, barcode: true, sup: 'fmcg', gst: 500 },
  { en: 'Jeera 100 g', hi: 'जीरा 100 ग्राम', cat: 'spices', unit: 'packet', mrp: 70, cost: 55, sell: 66, stock: 2, low: 4, barcode: true, sup: 'fmcg', gst: 500 },
  { en: 'Garam Masala 50 g', hi: 'गरम मसाला 50 ग्राम', cat: 'spices', unit: 'packet', mrp: 52, cost: 40, sell: 50, stock: 10, low: 3, barcode: true, sup: 'fmcg', gst: 500 },
  { en: 'Mustard Seeds (Rai) 100 g', hi: 'राई 100 ग्राम', cat: 'spices', unit: 'packet', mrp: 20, cost: 15, sell: 19, stock: 12, low: 3, barcode: true, sup: 'fmcg', gst: 500 },
  { en: 'Tea Leaves 250 g', hi: 'चाय पत्ती 250 ग्राम', cat: 'tea', unit: 'packet', mrp: 150, cost: 122, sell: 145, stock: 14, low: 4, barcode: true, sup: 'fmcg', gst: 500 },
  { en: 'Instant Coffee 50 g', hi: 'कॉफ़ी 50 ग्राम', cat: 'tea', unit: 'pcs', mrp: 175, cost: 150, sell: 170, stock: 5, low: 2, barcode: true, sup: 'fmcg', gst: 1800 },
  { en: 'Toned Milk 500 ml', hi: 'दूध 500 मिली', cat: 'dairy', unit: 'packet', mrp: 29, cost: 27, sell: 29, stock: 30, low: 10, barcode: true, expiryInDays: 1, sup: 'dairy' },
  { en: 'White Bread 400 g', hi: 'ब्रेड 400 ग्राम', cat: 'dairy', unit: 'packet', mrp: 45, cost: 38, sell: 45, stock: 8, low: 3, barcode: true, expiryInDays: 3, sup: 'dairy' },
  { en: 'Curd 400 g', hi: 'दही 400 ग्राम', cat: 'dairy', unit: 'pcs', mrp: 40, cost: 34, sell: 40, stock: 10, low: 3, barcode: true, expiryInDays: 2, sup: 'dairy', gst: 500 },
  { en: 'Egg', hi: 'अंडा', cat: 'dairy', unit: 'pcs', mrp: 7, cost: 5.8, sell: 7, stock: 90, low: 30, sup: 'dairy' },
  { en: 'Glucose Biscuits', hi: 'ग्लूकोज़ बिस्कुट', cat: 'snacks', unit: 'packet', mrp: 10, cost: 8.6, sell: 10, stock: 48, low: 12, barcode: true, sup: 'fmcg', gst: 1800 },
  { en: 'Cream Biscuits', hi: 'क्रीम बिस्कुट', cat: 'snacks', unit: 'packet', mrp: 30, cost: 25, sell: 30, stock: 24, low: 6, barcode: true, sup: 'fmcg', gst: 1800 },
  { en: 'Bhujia Namkeen 200 g', hi: 'भुजिया नमकीन 200 ग्राम', cat: 'snacks', unit: 'packet', mrp: 60, cost: 48, sell: 58, stock: 15, low: 4, barcode: true, expiryInDays: 20, sup: 'fmcg', gst: 1200 },
  { en: 'Potato Chips', hi: 'आलू चिप्स', cat: 'snacks', unit: 'packet', mrp: 10, cost: 8.4, sell: 10, stock: 40, low: 10, barcode: true, sup: 'fmcg', gst: 1200 },
  { en: 'Instant Noodles 70 g', hi: 'नूडल्स 70 ग्राम', cat: 'snacks', unit: 'packet', mrp: 15, cost: 12.8, sell: 15, stock: 60, low: 12, barcode: true, sup: 'fmcg', gst: 1200 },
  { en: 'Bath Soap 100 g', hi: 'नहाने का साबुन 100 ग्राम', cat: 'home', unit: 'pcs', mrp: 40, cost: 33, sell: 38, stock: 30, low: 6, barcode: true, sup: 'fmcg', gst: 1800 },
  { en: 'Detergent Powder 1 kg', hi: 'कपड़े धोने का पाउडर 1 किलो', cat: 'home', unit: 'packet', mrp: 120, cost: 100, sell: 115, stock: 12, low: 3, barcode: true, sup: 'fmcg', gst: 1800 },
  { en: 'Dishwash Bar', hi: 'बर्तन साबुन', cat: 'home', unit: 'pcs', mrp: 10, cost: 8.5, sell: 10, stock: 36, low: 8, barcode: true, sup: 'fmcg', gst: 1800 },
  { en: 'Toothpaste 100 g', hi: 'टूथपेस्ट 100 ग्राम', cat: 'home', unit: 'pcs', mrp: 58, cost: 48, sell: 55, stock: 12, low: 3, barcode: true, sup: 'fmcg', gst: 1800 },
  { en: 'Matchbox', hi: 'माचिस', cat: 'home', unit: 'pcs', mrp: 2, cost: 1.6, sell: 2, stock: 100, low: 20, sup: 'fmcg', gst: 1200 },
  { en: 'Agarbatti', hi: 'अगरबत्ती', cat: 'home', unit: 'packet', mrp: 30, cost: 22, sell: 28, stock: 0, low: 4, barcode: true, sup: 'fmcg', gst: 500 },
];

function rupees(r: number): number {
  return Math.round(r * 100);
}

/** Made-up EAN-13 with Indian prefix 890 and a valid check digit. */
export function demoBarcode(i: number): string {
  const body = '890' + String(7000000001 + i * 37).slice(-9);
  return body + gs1CheckDigit(body);
}

function addDaysIso(n: number): string {
  const d = new Date(Date.now() + 330 * 60000);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Load the demo shop. The database must be empty. */
export async function seedDemo(): Promise<void> {
  if (await db().shops.count()) return;
  await createShop({
    name: 'Chaman Kirana Stores',
    phone: '9876543210',
    address: 'Main Bazaar, Demo Nagar',
    upi_id: 'chamankirana@upi',
    owner_name: 'Owner',
  });

  const catIds = {} as Record<Cat, string>;
  for (const [key, [en, hi]] of Object.entries(CATEGORIES) as [Cat, [string, string]][]) {
    catIds[key] = (await createCategory(en, hi)).id;
  }

  const supIds = {} as Record<SupplierKey, string>;
  await tx(['suppliers', 'customers'], async () => {
    supIds.grain = (await insert<Supplier>('suppliers', { name: 'Sharma Grain Traders', phone: '9811000001', address: 'Anaj Mandi', notes: 'Rice, dal, sugar, atta' })).id;
    supIds.fmcg = (await insert<Supplier>('suppliers', { name: 'Gupta Distributors', phone: '9811000002', address: 'Wholesale Market', notes: 'Packaged goods' })).id;
    supIds.dairy = (await insert<Supplier>('suppliers', { name: 'Shree Dairy', phone: '9811000003', address: '', notes: 'Milk, curd, bread daily' })).id;
    const customers: [string, string, number | null][] = [
      ['Ramesh Kumar', '9822000001', 200000],
      ['Sunita Devi', '9822000002', 100000],
      ['Mohd. Salim', '9822000003', null],
      ['Priya Sharma', '9822000004', 50000],
    ];
    for (const [name, phone, limit] of customers) {
      await insert<Customer>('customers', { name, phone, address: '', credit_limit: limit, notes: '' });
    }
  });

  let sackId = '';
  let looseRiceId = '';
  for (let i = 0; i < DEMO_ITEMS.length; i++) {
    const it = DEMO_ITEMS[i]!;
    const p = await createProduct({
      name_en: it.en,
      name_hi: it.hi,
      category_id: catIds[it.cat],
      unit: it.unit,
      is_loose: !!it.loose,
      mrp: rupees(it.mrp),
      purchase_price: rupees(it.cost),
      selling_price: rupees(it.sell),
      gst_rate: it.gst ?? 0,
      opening_stock: it.stock * 1000,
      low_stock_level: it.low * 1000,
      expiry_date: it.expiryInDays !== undefined ? addDaysIso(it.expiryInDays) : null,
      barcodes: it.barcode ? [demoBarcode(i)] : [],
      with_internal_code: !it.barcode,
      default_supplier_id: supIds[it.sup],
    });
    if (it.en === 'Rice Sack 25 kg') sackId = p.id;
    if (it.en === 'Loose Rice (Sona Masoori)') looseRiceId = p.id;
  }
  // 1 sack of rice = 25 kg of loose rice
  if (sackId && looseRiceId) await updateProduct(looseRiceId, { parent_product_id: sackId, parent_conversion_qty: 25000 });
}
