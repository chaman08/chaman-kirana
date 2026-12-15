/**
 * Demo data: ~40 common kirana items with realistic prices (Dec 2026), suppliers and khata customers.
 * Only ever loaded into the separate DEMO database, never into your real shop data.
 * Barcodes are made-up numbers with valid check digits (they will not match real packets).
 */
import { db } from './db';
import type { Bill, BillItem, CartLine, Customer, KhataEntry, Membership, MembershipPayment, Payment, Product, StockMovement, Supplier } from './types';
import { insert, tx } from './write';
import { gs1CheckDigit } from '../lib/barcode';
import { createShop, getShop } from '../services/shopService';
import { addExpense, cashFlowFor, saveClosing } from '../services/reportService';
import { billTotals } from '../lib/billing';
import { addDays, istDate, istDayRange } from '../lib/dates';
import { publicCode } from '../lib/ids';
import { savePlan } from '../services/membershipService';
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
  await seedMembers();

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
      is_perishable: it.cat === 'dairy',
      default_supplier_id: supIds[it.sup],
    });
    if (it.en === 'Rice Sack 25 kg') sackId = p.id;
    if (it.en === 'Loose Rice (Sona Masoori)') looseRiceId = p.id;
  }
  // 1 sack of rice = 25 kg of loose rice
  if (sackId && looseRiceId) await updateProduct(looseRiceId, { parent_product_id: sackId, parent_conversion_qty: 25000 });
  await seedHistory();
}

/** One plan, and members in every state: running, fee due soon, fee late, ended. Fees were paid by UPI, so the cash closings stay simple. */
async function seedMembers(): Promise<void> {
  const plan = await savePlan({ name: 'Monthly', monthly_fee: 29900, active: true });
  const today = istDate();
  const people: [string, string, string, number, number][] = [ // name, phone, code, paid until (days from today), paid (days ago)
    ['Priya Sharma', '9822000004', 'CKMPRYA2345', 20, 10],
    ['Anita Rao', '9822000005', 'CKMANTA2345', 2, 28],
    ['Imran Khan', '9822000006', 'CKMMRAN2345', -1, 31],
    ['Geeta Joshi', '9822000007', 'CKMGETA2345', -12, 42],
    ['Kavita Patil', '9822000008', 'CKMKAVT2345', 15, 15],
  ];
  await tx(['customers', 'memberships', 'membership_payments', 'khata_entries'], async () => {
    for (const [name, phone, member_code, until, ago] of people) {
      const paid_on = addDays(today, -ago);
      const at = istDayRange(paid_on)[0];
      const old = await db().customers.where('phone').equals(phone).first();
      const c = old ?? await insert<Customer>('customers', { name, phone, address: '', credit_limit: null, notes: '' });
      await db().customers.update(c.id, { member_code });
      const paid_until = addDays(today, until);
      const m = await insert<Membership>('memberships', { customer_id: c.id, plan_id: plan.id, start_date: paid_on, paid_until, cancelled_at: null, cycle_day: Number(paid_until.slice(8)) });
      await insert<MembershipPayment>('membership_payments', {
        created_at: at, membership_id: m.id, customer_id: c.id, plan_id: plan.id, receipt_no: `CK-M${paid_on.slice(2).replace(/-/g, '')}-01`, amount: plan.monthly_fee,
        method: 'upi', paid_on, period_from: paid_on, period_to: paid_until, note: plan.name, kind: 'fee', voids_id: null, prev_paid_until: null, prev_cancelled_at: null, gst_bp: 0,
      });
      // an old khata bill that was never paid: long enough ago to be late on any day of the month
      if (name === 'Kavita Patil') {
        await insert<KhataEntry>('khata_entries', { created_at: istDayRange(addDays(today, -45))[0], customer_id: c.id, type: 'adjustment', amount: 85000, bill_id: null, method: null, note: 'Old balance' });
      }
    }
  });
}

// ---------- 3 weeks of past sales, expenses and closings, so Reports have something to show ----------

/** Small repeatable random generator (same demo every time). */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** How often each item sells (higher = more). Items not listed never sell, so they show up as dead stock. */
const POPULARITY: Record<string, number> = {
  'Toned Milk 500 ml': 14, 'Glucose Biscuits': 9, 'Egg': 8, 'White Bread 400 g': 7, 'Sugar': 7, 'Loose Rice (Sona Masoori)': 6,
  'Wheat Atta 5 kg': 5, 'Potato Chips': 6, 'Instant Noodles 70 g': 5, 'Loose Atta': 4, 'Toor Dal': 4, 'Tea Leaves 250 g': 4,
  'Curd 400 g': 4, 'Mustard Oil 1 L': 3, 'Bath Soap 100 g': 3, 'Dishwash Bar': 3, 'Iodised Salt 1 kg': 3, 'Matchbox': 3,
  'Cream Biscuits': 3, 'Sunflower Oil 1 L Pouch': 2, 'Moong Dal': 2, 'Chana Dal': 2, 'Turmeric Powder 100 g': 2,
  'Red Chilli Powder 100 g': 2, 'Detergent Powder 1 kg': 2, 'Bhujia Namkeen 200 g': 2, 'Toothpaste 100 g': 1, 'Poha 500 g': 1,
  'Besan 500 g': 1, 'Basmati Rice': 1, 'Masoor Dal': 1, 'Coriander Powder 100 g': 1, 'Jeera 100 g': 1, 'Suji (Rava) 500 g': 1,
};

export async function seedHistory(days = 21): Promise<void> {
  const shop = await getShop();
  const rand = rng(20261210);
  const products = (await db().products.toArray()).filter((p) => POPULARITY[p.name_en]);
  const bag: Product[] = products.flatMap((p) => Array<Product>(POPULARITY[p.name_en]!).fill(p));
  const today = istDate();
  const first = addDays(today, -days);
  const sold = new Map<string, number>();

  await tx(['bills', 'bill_items', 'payments', 'stock_movements', 'products'], async () => {
    for (let d = first; d < today; d = addDays(d, 1)) {
      const [dayStart] = istDayRange(d);
      const count = 6 + Math.floor(rand() * 7) + (new Date(`${d}T00:00:00Z`).getUTCDay() === 0 ? 4 : 0);
      const times = Array.from({ length: count }, () => Math.floor((8 + rand() * 13) * 3600000)).sort((a, b) => a - b);
      for (let b = 0; b < count; b++) {
        const lines: CartLine[] = [];
        const nItems = 1 + Math.floor(rand() * 4);
        for (let k = 0; k < nItems; k++) {
          const p = bag[Math.floor(rand() * bag.length)]!;
          if (lines.some((l) => l.product_id === p.id)) continue;
          const qty = p.is_loose ? (1 + Math.floor(rand() * 8)) * 250 : (rand() < 0.75 ? 1 : 2) * 1000;
          lines.push({ key: p.id, product_id: p.id, name: p.name_en, unit: p.unit, qty, unit_price: p.selling_price, discount: 0, cost_price: p.purchase_price, gst_rate: p.gst_rate, is_loose: p.is_loose });
        }
        const totals = billTotals(lines, { gst: shop.gst_enabled, roundOff: shop.round_off_enabled });
        const at = new Date(new Date(dayStart).getTime() + times[b]!).toISOString();
        const stampAt = { created_at: at, updated_at: at };
        const bill = await insert<Bill>('bills', {
          ...stampAt,
          bill_no: `${shop.bill_prefix}-${d.slice(2).replace(/-/g, '')}-${String(b + 1).padStart(4, '0')}`,
          public_code: publicCode(), source: 'counter', status: 'paid', business_date: d, customer_id: null,
          subtotal: totals.subtotal, discount_total: totals.discount_total, tax_total: totals.tax_total, round_off: totals.round_off,
          grand_total: totals.grand_total, cancel_reason: null, cancelled_at: null, cancelled_by: null, created_by: null, device_id: 'demo',
        });
        for (let i = 0; i < lines.length; i++) {
          const l = lines[i]!;
          await insert<BillItem>('bill_items', {
            ...stampAt, bill_id: bill.id, product_id: l.product_id, name_snapshot: l.name, unit: l.unit, qty: l.qty, unit_price: l.unit_price,
            discount: 0, line_total: totals.lines[i]!.total, cost_price_snapshot: l.cost_price, gst_rate: shop.gst_enabled ? l.gst_rate : 0,
          });
          await insert<StockMovement>('stock_movements', {
            ...stampAt, product_id: l.product_id!, qty_change: -l.qty, reason: 'sale', ref_type: 'bill', ref_id: bill.id, note: '', created_by: null,
          });
          sold.set(l.product_id!, (sold.get(l.product_id!) ?? 0) + l.qty);
        }
        const upi = rand() < 0.4;
        await insert<Payment>('payments', { ...stampAt, bill_id: bill.id, method: upi ? 'upi' : 'cash', amount: totals.grand_total, upi_ref: null, confirmed_by_owner: true });
      }
    }
    // The stock that was sold was there to begin with: today's stock stays as listed.
    const [startIso] = istDayRange(addDays(first, -1));
    for (const [id, qty] of sold) {
      await insert<StockMovement>('stock_movements', {
        created_at: startIso, updated_at: startIso, product_id: id, qty_change: qty, reason: 'opening', ref_type: null, ref_id: null, note: 'Opening stock', created_by: null,
      });
    }
    // Items have been in the shop for a while (so never-sold items count as dead stock).
    const old = istDayRange(addDays(today, -45))[0];
    await db().products.toCollection().modify({ created_at: old });
  });

  // Expenses and a cash closing for each past day (a couple of days a little short).
  await addExpense({ category: 'rent', amount: 800000, expense_date: `${today.slice(0, 7)}-01`, paid_from_cash: false, note: 'Shop rent' });
  await addExpense({ category: 'electricity', amount: 145000, expense_date: addDays(today, -6), paid_from_cash: false, note: 'Bijli bill' });
  await addExpense({ category: 'salary', amount: 600000, expense_date: addDays(today, -9), paid_from_cash: false, note: 'Helper (UPI)' });
  await addExpense({ category: 'other', amount: 25000, expense_date: addDays(today, -2), paid_from_cash: true, note: 'Plastic bags' });
  await addExpense({ category: 'other', amount: 6000, expense_date: addDays(today, -1), paid_from_cash: true, note: 'Tea for staff' });
  let opening = 300000;
  for (let d = first; d < today; d = addDays(d, 1)) {
    const f = await cashFlowFor(d, opening);
    const short = rand() < 0.15 ? -(Math.floor(rand() * 5) + 1) * 1000 : 0;
    const counted = Math.max(0, f.expected_cash + short);
    await saveClosing(d, counted, { opening, note: short ? 'Short, checking' : '' });
    // Most days the owner takes the extra cash home and leaves ₹3,000 change in the drawer.
    opening = Math.min(counted, 300000);
  }
}
