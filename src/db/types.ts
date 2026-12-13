import type { Milli, Paise } from '../lib/money';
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
  purchase_price: Paise;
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
}

export type BarcodeFormat = 'ean13' | 'ean8' | 'upca' | 'code128' | 'qr' | 'internal' | 'other';

export interface ProductBarcode extends BaseRow {
  product_id: string;
  barcode: string;
  format: BarcodeFormat;
}

export type BillSource = 'counter' | 'self_checkout' | 'online_pickup';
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
}

export interface Purchase extends BaseRow {
  supplier_id: string | null;
  invoice_no: string;
  purchase_date: string; // YYYY-MM-DD
  total: Paise;
  paid_amount: Paise;
  due_amount: Paise;
  paid_from_cash: boolean;
  note: string;
}

export interface PurchaseItem extends BaseRow {
  purchase_id: string;
  product_id: string;
  qty: Milli;
  cost_price: Paise;
  line_total: Paise;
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
  credit_limit: Paise | null;
  notes: string;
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
}

export const SYNCED_TABLES = [
  'shops', 'users', 'categories', 'products', 'product_barcodes', 'customers', 'khata_entries',
  'suppliers', 'purchases', 'purchase_items', 'supplier_payments', 'bills', 'bill_items', 'payments',
  'stock_movements', 'expenses', 'cash_closings', 'audit_log',
] as const;
export type SyncedTable = (typeof SYNCED_TABLES)[number];

/** Append-only tables: rows are only inserted (bills may also change status). */
export const APPEND_ONLY: readonly SyncedTable[] = [
  'bills', 'bill_items', 'payments', 'stock_movements', 'khata_entries', 'purchases', 'purchase_items',
  'supplier_payments', 'audit_log',
];
