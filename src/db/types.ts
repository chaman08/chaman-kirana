import type { Milli, Paise } from '../lib/money';
import type { PriceTier } from '../lib/pricing';
import type { Unit } from '../lib/qty';

/** Fields every synced row has. Field names are snake_case so they match the Supabase columns 1:1. */
export interface BaseRow {
  id: string;
  shop_id: string;
  created_at: string; // UTC ISO
  updated_at: string; // UTC ISO
  deleted: boolean;
}

export type Role = 'owner' | 'staff' | 'customer';
export type Lang = 'en' | 'hi';

export interface Shop extends BaseRow {
  name: string;
  address: string;
  phone: string;
  upi_id: string;
  upi_payee_name: string;
  bill_footer: string;
  gst_enabled: boolean;
  gstin: string;
  round_off_enabled: boolean;
  default_language: Lang;
  bill_prefix: string;
}

export interface User extends BaseRow {
  auth_user_id: string | null;
  name: string;
  phone: string;
  role: Role;
  active: boolean;
}

export interface Category extends BaseRow {
  name_en: string;
  name_hi: string;
  sort_order: number;
}

export interface Product extends BaseRow {
  name_en: string;
  name_hi: string;
  search_keys: string[];
  category_id: string | null;
  unit: Unit;
  is_loose: boolean;
  mrp: Paise;
  /** The cost price. Never shown to customers. */
  purchase_price: Paise;
  /** The REGULAR price (what non-members pay). */
  selling_price: Paise;
  gst_rate: number; // basis points, 5% = 500
  stock_qty: Milli; // cached running total of stock_movements. Never set directly.
  low_stock_level: Milli;
  expiry_date: string | null; // YYYY-MM-DD
  internal_code: string | null;
  default_supplier_id: string | null;
  parent_product_id: string | null;
  parent_conversion_qty: Milli | null; // how much of THIS product one parent unit makes
  is_public: boolean;
  // Customer app (added with the online shop; older rows don't have them, so they are optional)
  /** Never offer the last N units online. null/undefined = the shop's default. */
  hold_back_qty?: Milli | null;
  /** Show "Few left" at or below this many available. null/undefined = automatic. */
  few_left_qty?: Milli | null;
  /** Short offer text shown on the item, e.g. "Buy 2 get 1". */
  offer_label?: string;
  /** Shelf or rack number, for a faster pick list when packing orders. */
  shelf_no?: number | null;
  image_path?: string | null;
  // Member prices (see lib/pricing.ts; older rows don't have them)
  /** Typed by the owner. null/undefined = worked out from the cost. */
  member_price?: Paise | null;
  is_perishable?: boolean;
  /** Bought only when ordered: online it can be ordered without stock, for the next day (0018). */
  pre_order_only?: boolean;
  /** This item's own perishable margin, basis points. null/undefined = the shop's default. */
  perishable_margin_bp?: number | null;
  // Added with bill scanning (0020)
  /** Made from a bill without all its details: listed under "Needs details". */
  needs_details?: boolean;
  /** Weighted average cost. Only shown: purchase_price (the last cost) decides profit and member prices. */
  avg_cost?: Paise | null;
  brand?: string;
  hsn?: string;
}

/** Pricing and membership rules: one row per shop, id = shop id. Missing = DEFAULT_RULES. */
export interface ShopRules extends BaseRow {
  perishable_margin_bp: number;
  member_round_to: number;
  grace_days: number;
  /** GST contained in the membership fee, in basis points. 0 or missing = none. */
  fee_gst_bp?: number;
  /** Khata rules (lib/khata.ts). Missing = the defaults there. */
  credit_limit_default?: Paise;
  khata_bill_day?: number;
  khata_due_day?: number;
  /** Target income from membership fees a month (lib/target.ts). Missing = ₹50,000. */
  target_income?: Paise;
}

export interface MembershipPlan extends BaseRow {
  name: string;
  monthly_fee: Paise;
  active: boolean;
}

/** One per customer. Active, grace or expired is worked out from paid_until (lib/membership.ts). */
export interface Membership extends BaseRow {
  customer_id: string;
  plan_id: string | null;
  start_date: string; // YYYY-MM-DD
  paid_until: string; // YYYY-MM-DD, that day included
  cancelled_at: string | null;
  /** Day of the month the fee is due (31 = last day in short months). */
  cycle_day?: number | null;
  last_reminded_on?: string | null;
}

export interface MembershipPayment extends BaseRow {
  membership_id: string;
  customer_id: string;
  plan_id: string | null;
  receipt_no: string;
  amount: Paise;
  method: 'cash' | 'upi';
  paid_on: string;
  period_from: string;
  period_to: string;
  note: string;
  /** 'void' undoes the payment in voids_id (entered by mistake, same day only). */
  kind?: 'fee' | 'void';
  voids_id?: string | null;
  prev_paid_until?: string | null;
  prev_cancelled_at?: string | null;
  gst_bp?: number;
}

export type BarcodeFormat = 'ean13' | 'ean8' | 'upca' | 'code128' | 'qr' | 'internal' | 'other';

export interface ProductBarcode extends BaseRow {
  product_id: string;
  barcode: string;
  format: BarcodeFormat;
}

export type BillSource = 'counter' | 'self_checkout' | 'online_pickup' | 'online_delivery';
export type BillStatus = 'draft' | 'awaiting_payment' | 'paid' | 'verified' | 'cancelled';

export interface Bill extends BaseRow {
  bill_no: string;
  public_code: string;
  source: BillSource;
  status: BillStatus;
  business_date: string; // YYYY-MM-DD in IST
  customer_id: string | null;
  subtotal: Paise;
  discount_total: Paise;
  tax_total: Paise;
  round_off: Paise;
  grand_total: Paise;
  cancel_reason: string | null;
  cancelled_at: string | null;
  cancelled_by: string | null;
  created_by: string | null;
  device_id: string;
  /** Which prices this bill used. Missing on older bills = regular. */
  price_tier?: PriceTier;
}

export interface BillItem extends BaseRow {
  bill_id: string;
  product_id: string | null;
  name_snapshot: string;
  unit: Unit;
  qty: Milli;
  unit_price: Paise;
  discount: Paise;
  line_total: Paise;
  cost_price_snapshot: Paise;
  gst_rate: number;
  /** Both prices on the day of the sale. Missing/null on older bills. */
  regular_price?: Paise | null;
  member_price?: Paise | null;
  is_perishable?: boolean;
}

export type PaymentMethod = 'cash' | 'upi' | 'khata';

export interface Payment extends BaseRow {
  bill_id: string;
  method: PaymentMethod;
  amount: Paise;
  upi_ref: string | null;
  confirmed_by_owner: boolean;
}

export type StockReason =
  | 'sale' | 'sale_cancel' | 'purchase' | 'damage' | 'expiry' | 'theft'
  | 'count_correction' | 'pack_break_out' | 'pack_break_in' | 'opening' | 'return';

export interface StockMovement extends BaseRow {
  product_id: string;
  qty_change: Milli;
  reason: StockReason;
  ref_type: 'bill' | 'purchase' | 'adjustment' | 'pack_break' | 'import' | null;
  ref_id: string | null;
  note: string;
  created_by: string | null;
}

export interface Supplier extends BaseRow {
  name: string;
  phone: string;
  address: string;
  notes: string;
  gstin?: string;
}

export interface Purchase extends BaseRow {
  supplier_id: string | null;
  invoice_no: string;
  /** The day it was recorded: cash paid counts in that day's closing. */
  purchase_date: string; // YYYY-MM-DD
  total: Paise;
  paid_amount: Paise;
  due_amount: Paise;
  paid_from_cash: boolean;
  note: string;
  // Added with bill scanning (0020)
  /** The date printed on the supplier's bill. */
  invoice_date?: string | null;
  source?: 'manual' | 'bill_scan';
  tax_total?: Paise;
  round_off?: Paise;
}

export interface PurchaseItem extends BaseRow {
  purchase_id: string;
  product_id: string;
  qty: Milli;
  cost_price: Paise;
  line_total: Paise;
  // As printed on the bill (0020)
  bill_text?: string;
  bill_qty?: Milli | null;
  bill_unit?: string;
  pieces_per_unit?: Milli | null;
  mrp?: Paise | null;
  gst_rate?: number | null;
  batch_no?: string;
  expiry_date?: string | null;
  is_free?: boolean;
}

/** A picture of the bill, in the private storage bucket "purchase-bills". */
export interface PurchaseDocument extends BaseRow {
  purchase_id: string;
  page_no: number;
  storage_path: string;
}

/** A purchase entered by mistake. The purchase itself is never changed. */
export interface PurchaseVoid extends BaseRow {
  purchase_id: string;
  reason: string;
  created_by: string | null;
}

/** What a supplier's printed item name means. Learned from the owner's corrections. */
export interface SupplierItemAlias extends BaseRow {
  supplier_id: string;
  bill_text: string;
  /** bill_text without case, punctuation and spacing (lib/packs.ts billTextKey). */
  bill_key: string;
  product_id: string;
  purchase_unit: string;
  pieces_per_unit: Milli | null;
  times_confirmed: number;
}

export interface SupplierLayoutProfile extends BaseRow {
  supplier_id: string;
  /** Tells apart the different bill designs of one supplier. */
  layout_key: string;
  hints: Record<string, unknown>;
  times_used: number;
}

export interface PackConversion extends BaseRow {
  product_id: string;
  purchase_unit: string;
  pieces_per_unit: Milli; // 1 case = 24 pieces = 24000
}

export interface DraftPurchaseScan extends BaseRow {
  status: 'draft' | 'done' | 'discarded';
  supplier_id: string | null;
  purchase_id: string | null;
  state: Record<string, unknown>;
}

/** One word on a page, in pixels of the page picture. conf: 0–100 (text taken straight from a PDF is 100). */
export interface BillWord { text: string; x0: number; y0: number; x1: number; y1: number; conf: number }

/** Phone-only: a page of a bill being reviewed. Pictures are too big for the sync queue. */
export interface BillPage {
  id: string;
  draft_id: string;
  page_no: number;
  created_at: string;
  /** 'pdf_text': the PDF had real text, so nothing needs to be read from the picture. */
  kind: 'photo' | 'pdf_scan' | 'pdf_text';
  original: Blob;
  /** The straightened, cleaned picture (for pdf_text: the page as it looks). */
  clean: Blob;
  w: number;
  h: number;
  /** How it was cut out, to adjust it again. Corners as in lib/billImage.ts. */
  quad: { x: number; y: number }[];
  turn: number;
  words: BillWord[] | null;
}

/** Phone-only: a picture of a saved bill, until it is in the cloud (and for a while after). id = its purchase_documents row. */
export interface PurchaseImage { id: string; purchase_id: string; page_no: number; path: string; blob: Blob; uploaded: 0 | 1; created_at: string }

/** Phone-only: the small photo of an item, kept here after the upload too. draft_id: the bill it was taken for, until that is saved. */
export interface ProductPhoto { id: string; draft_id: string | null; product_id: string | null; path: string; blob: Blob; off: boolean; uploaded: 0 | 1; created_at: string }

/** An answer from Open Food Facts or a sister site, so a barcode is asked only once. */
export interface BarcodeCacheRow extends BaseRow {
  barcode: string;
  source: string;
  found: boolean;
  name: string;
  brand: string;
  quantity: string;
  image_url: string;
  fetched_at: string;
}

export interface SupplierPayment extends BaseRow {
  supplier_id: string;
  amount: Paise;
  method: 'cash' | 'upi' | 'bank';
  note: string;
}

export interface Customer extends BaseRow {
  name: string;
  phone: string;
  address: string;
  credit_limit: Paise | null; // null = the shop's default limit
  notes: string;
  /** Printed as a QR code in the customer's app; scanning it on the Bill screen picks this customer. */
  member_code?: string | null;
  /** When the last reminder about a khata bill was sent. */
  khata_reminded_on?: string | null;
}

export type KhataType = 'credit' | 'repayment' | 'adjustment';

export interface KhataEntry extends BaseRow {
  customer_id: string;
  type: KhataType;
  /** credit & repayment: positive. adjustment: + increases what they owe, − reduces it. */
  amount: Paise;
  bill_id: string | null;
  method: 'cash' | 'upi' | null; // for repayments
  note: string;
}

export type ExpenseCategory = 'rent' | 'electricity' | 'salary' | 'other';

export interface Expense extends BaseRow {
  category: ExpenseCategory;
  amount: Paise;
  expense_date: string;
  note: string;
  paid_from_cash: boolean;
}

export interface CashClosing extends BaseRow {
  closing_date: string;
  opening_cash: Paise;
  cash_sales: Paise;
  cash_khata_repayments: Paise;
  /** Membership fees taken in cash. Missing on closings saved before memberships. */
  cash_fees?: Paise;
  cash_expenses: Paise;
  cash_supplier_payments: Paise;
  expected_cash: Paise;
  counted_cash: Paise;
  difference: Paise;
  note: string;
}

export interface AuditEntry extends BaseRow {
  entity: string;
  entity_id: string;
  action: string;
  before: unknown;
  after: unknown;
  user_id: string | null;
}

/** Phone-only. */
export interface SyncQueueItem {
  seq?: number;
  table_name: SyncedTable;
  row_id: string;
  attempts: number;
  last_error: string | null;
  queued_at: string;
}

/** Phone-only key/value store (bill counters, last sync time, ...). */
export interface SettingRow {
  key: string;
  value: unknown;
}

/** Phone-only: carts on hold. Not a bill until it is paid. */
export interface HeldCart {
  id: string;
  label: string;
  created_at: string;
  lines: CartLine[];
  customer_id: string | null;
}

export interface CartLine {
  key: string;
  product_id: string | null;
  name: string;
  unit: Unit;
  qty: Milli;
  unit_price: Paise;
  discount: Paise;
  cost_price: Paise;
  gst_rate: number;
  is_loose: boolean;
  /** Both prices when the item was added (missing on bills held before member prices existed). */
  regular_price?: Paise;
  member_price?: Paise;
  is_perishable?: boolean;
  /** The owner typed this line's price: it stays when the customer changes. */
  price_edited?: boolean;
}

export const SYNCED_TABLES = [
  'shops', 'users', 'categories', 'products', 'product_barcodes', 'customers', 'khata_entries',
  'suppliers', 'purchases', 'purchase_items', 'supplier_payments', 'bills', 'bill_items', 'payments',
  'stock_movements', 'expenses', 'cash_closings', 'audit_log',
  'shop_rules', 'membership_plans', 'memberships', 'membership_payments',
  'purchase_documents', 'purchase_voids', 'supplier_item_aliases', 'supplier_layout_profiles', 'product_pack_conversions',
  'draft_purchase_scans', 'product_barcode_cache',
] as const;
export type SyncedTable = (typeof SYNCED_TABLES)[number];

/** Append-only tables: rows are only inserted (bills may also change status). */
export const APPEND_ONLY: readonly SyncedTable[] = [
  'bills', 'bill_items', 'payments', 'stock_movements', 'khata_entries', 'purchases', 'purchase_items',
  'supplier_payments', 'audit_log', 'membership_payments', 'purchase_documents', 'purchase_voids',
];
