import Dexie, { type Table } from 'dexie';
import type {
  AuditEntry, BarcodeCacheRow, Bill, BillPage, BillItem, CashClosing, Category, Customer, DraftPurchaseScan, Expense, HeldCart, KhataEntry, Membership,
  MembershipPayment, MembershipPlan, PackConversion, Payment, Product, ProductBarcode, ProductPhoto, Purchase, PurchaseDocument, PurchaseImage, PurchaseItem, PurchaseVoid, SettingRow, Shop, ShopRules, StockMovement, Supplier,
  SupplierItemAlias, SupplierLayoutProfile, SupplierPayment, SyncQueueItem, User,
} from './types';
import { isDemo } from '../services/device';

export class KiranaDB extends Dexie {
  shops!: Table<Shop, string>;
  users!: Table<User, string>;
  categories!: Table<Category, string>;
  products!: Table<Product, string>;
  product_barcodes!: Table<ProductBarcode, string>;
  customers!: Table<Customer, string>;
  khata_entries!: Table<KhataEntry, string>;
  suppliers!: Table<Supplier, string>;
  purchases!: Table<Purchase, string>;
  purchase_items!: Table<PurchaseItem, string>;
  supplier_payments!: Table<SupplierPayment, string>;
  bills!: Table<Bill, string>;
  bill_items!: Table<BillItem, string>;
  payments!: Table<Payment, string>;
  stock_movements!: Table<StockMovement, string>;
  expenses!: Table<Expense, string>;
  cash_closings!: Table<CashClosing, string>;
  audit_log!: Table<AuditEntry, string>;
  shop_rules!: Table<ShopRules, string>;
  membership_plans!: Table<MembershipPlan, string>;
  memberships!: Table<Membership, string>;
  membership_payments!: Table<MembershipPayment, string>;
  purchase_documents!: Table<PurchaseDocument, string>;
  purchase_voids!: Table<PurchaseVoid, string>;
  supplier_item_aliases!: Table<SupplierItemAlias, string>;
  supplier_layout_profiles!: Table<SupplierLayoutProfile, string>;
  product_pack_conversions!: Table<PackConversion, string>;
  draft_purchase_scans!: Table<DraftPurchaseScan, string>;
  product_barcode_cache!: Table<BarcodeCacheRow, string>;
  sync_queue!: Table<SyncQueueItem, number>;
  settings!: Table<SettingRow, string>;
  held_carts!: Table<HeldCart, string>;
  bill_pages!: Table<BillPage, string>;
  purchase_images!: Table<PurchaseImage, string>;
  product_photos!: Table<ProductPhoto, string>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      shops: 'id, updated_at',
      users: 'id, auth_user_id, updated_at',
      categories: 'id, sort_order, updated_at',
      products: 'id, *search_keys, category_id, internal_code, parent_product_id, default_supplier_id, expiry_date, updated_at',
      product_barcodes: 'id, barcode, product_id, updated_at',
      customers: 'id, phone, name, updated_at',
      khata_entries: 'id, customer_id, bill_id, created_at, updated_at',
      suppliers: 'id, name, updated_at',
      purchases: 'id, supplier_id, purchase_date, created_at, updated_at',
      purchase_items: 'id, purchase_id, product_id, created_at, updated_at',
      supplier_payments: 'id, supplier_id, created_at, updated_at',
      bills: 'id, &bill_no, public_code, status, business_date, customer_id, created_at, updated_at',
      bill_items: 'id, bill_id, product_id, created_at, updated_at',
      payments: 'id, bill_id, method, created_at, updated_at',
      stock_movements: 'id, product_id, reason, [ref_type+ref_id], created_at, updated_at',
      expenses: 'id, expense_date, updated_at',
      cash_closings: 'id, &closing_date, updated_at',
      audit_log: 'id, entity_id, created_at, updated_at',
      sync_queue: '++seq, table_name, row_id',
      settings: 'key',
      held_carts: 'id, created_at',
    });
    // Version 2 only adds tables; everything already on the phone stays as it is.
    this.version(2).stores({
      shop_rules: 'id, updated_at',
      membership_plans: 'id, updated_at',
      memberships: 'id, customer_id, updated_at',
      membership_payments: 'id, membership_id, customer_id, paid_on, created_at, updated_at',
    });
    this.version(3).stores({ customers: 'id, phone, name, member_code, updated_at' });
    // Version 4 only adds tables (bill scanning).
    this.version(4).stores({
      purchase_documents: 'id, purchase_id, updated_at',
      purchase_voids: 'id, purchase_id, updated_at',
      supplier_item_aliases: 'id, supplier_id, product_id, updated_at',
      supplier_layout_profiles: 'id, supplier_id, updated_at',
      product_pack_conversions: 'id, product_id, updated_at',
      draft_purchase_scans: 'id, status, updated_at',
      product_barcode_cache: 'id, barcode, updated_at',
    });
    // Version 5: pictures of the bills being reviewed, on this phone only.
    this.version(5).stores({ bill_pages: 'id, draft_id' });
    // Version 6: pictures of saved bills, waiting to be uploaded.
    this.version(6).stores({ purchase_images: 'id, purchase_id, uploaded' });
    // Version 7: photos of items, waiting to be uploaded, and for showing them without internet.
    this.version(7).stores({ product_photos: 'id, product_id, draft_id, uploaded' });
  }
}

export const LIVE_DB_NAME = 'chaman-kirana';
export const DEMO_DB_NAME = 'chaman-kirana-demo';

let current: KiranaDB | null = null;

/** The open database: the demo one in demo mode, otherwise your real shop data. */
export function db(): KiranaDB {
  if (!current) current = new KiranaDB(isDemo() ? DEMO_DB_NAME : LIVE_DB_NAME);
  return current;
}

/** Tests only: open a fresh, empty database with a unique name. */
export async function useTestDb(name: string): Promise<KiranaDB> {
  if (current) current.close();
  await Dexie.delete(name);
  current = new KiranaDB(name);
  await current.open();
  return current;
}
