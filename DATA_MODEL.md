# Data Model: Chaman Kirana Stores

Every table below also has these five fields. They aren't repeated in each table:

| Field | Meaning |
|---|---|
| `id` | A unique id (uuid), created on the phone so it works offline |
| `shop_id` | Which shop the row belongs to (always yours today) |
| `created_at`, `updated_at` | When it was made and last changed (UTC in storage, shown in Asia/Kolkata) |
| `deleted` | Soft delete: hidden from the app but never actually erased |

**Money** is always whole paise (`₹45.50` → `4550`). **Quantity** is always whole thousandths of the unit (`0.250 kg` → `250`, `2 pcs` → `2000`).

**Sync type.** **LWW** means last write wins (the newer `updated_at` wins). **Append** means rows are only ever added, never edited or deleted.

---

## Shop & people

### shops · LWW
Your shop's details, used on every bill.
`name`, `address`, `phone`, `upi_id`, `upi_payee_name`, `bill_footer`, `gst_enabled`, `gstin`, `round_off_enabled`, `default_language` (en/hi), `bill_prefix` (e.g. `CK`)

### users · LWW
Who can use the app. Today it's only you.
`auth_user_id` (Supabase login), `name`, `phone`, `role` (`owner` / `staff` / `customer`), `active`

### categories · LWW
Groups like "Grains", "Oil & Ghee", "Snacks".
`name_en`, `name_hi`, `sort_order`

---

## Items

### products · LWW (except stock, see note)
One row per item you sell.

| Field | Meaning |
|---|---|
| `name_en`, `name_hi` | Name in English and Hindi (either may be blank) |
| `search_keys` | Auto-made "sound keys" for Hindi/Hinglish search (not typed by you) |
| `category_id` | Its category |
| `unit` | `pcs`, `kg`, `g`, `litre`, `ml`, `packet` |
| `is_loose` | Sold by weight/volume (rice, dal, oil) and accepts decimals |
| `mrp`, `purchase_price`, `selling_price` | In paise, per 1 unit |
| `gst_rate` | Percent × 100 (5% → `500`). Only used when GST is on |
| `stock_qty` | Current stock in thousandths. **Never typed directly.** It's the running total of stock_movements |
| `low_stock_level` | Warn when stock falls to this level |
| `expiry_date` | Optional |
| `internal_code` | Our own code for items with no barcode (e.g. `CK00042`) |
| `default_supplier_id` | For the reorder list |
| `parent_product_id`, `parent_conversion_qty` | For breaking packs: "1 Rice Sack 25 kg = 25000 of Loose Rice (kg)" |
| `is_public` | Show in the future customer catalogue (default yes) |

### product_barcodes · LWW
One item can have several barcodes (e.g. old and new packaging).
`product_id`, `barcode`, `format` (`ean13`, `ean8`, `upca`, `code128`, `qr`, `internal`)

---

## Selling

### bills · Append (status changes are logged, never deleted)
One row per bill.

| Field | Meaning |
|---|---|
| `bill_no` | `CK-241210-0007` |
| `public_code` | 6-character code for self checkout later (`K7M2QX`) |
| `source` | `counter` or `self_checkout` |
| `status` | `draft` (held), `awaiting_payment`, `paid`, `verified`, `cancelled` |
| `customer_id` | Optional. Required if any part is paid by khata |
| `subtotal`, `discount_total`, `tax_total`, `round_off`, `grand_total` | All in paise |
| `cancel_reason`, `cancelled_at`, `cancelled_by` | Filled only when cancelled |
| `created_by` | Which user made it |
| `device_id` | Which phone made it (keeps bill numbers unique across devices) |

### bill_items · Append
The lines on a bill. Name and prices are **copied** at sale time, so old bills never change when you edit an item later.
`bill_id`, `product_id`, `name_snapshot`, `unit`, `qty`, `unit_price`, `discount`, `line_total`, `cost_price_snapshot` (for profit), `gst_rate`

### payments · Append
How a bill was paid. A split bill has several rows.
`bill_id`, `method` (`cash`, `upi`, `khata`), `amount`, `upi_ref` (optional note), `confirmed_by_owner` (true after you tap "Payment received")

---

## Stock

### stock_movements · Append
**Every** change to stock, forever. This is the audit trail.
`product_id`, `qty_change` (+ or −, thousandths), `reason` (`sale`, `sale_cancel`, `purchase`, `damage`, `expiry`, `theft`, `count_correction`, `pack_break_out`, `pack_break_in`, `opening`), `ref_type` + `ref_id` (the bill/purchase it came from), `note`, `created_by`

### suppliers · LWW
`name`, `phone`, `address`, `notes`

### purchases · Append
One delivery or bill from a supplier.
`supplier_id`, `invoice_no`, `purchase_date`, `total`, `paid_amount`, `due_amount`, `note`

### purchase_items · Append
`purchase_id`, `product_id`, `qty`, `cost_price` (per unit, paise), `line_total`
This is the **cost-price history**. Each purchase also updates the product's current `purchase_price`.

### supplier_payments · Append *(added: needed for the supplier ledger)*
Money you pay a supplier later, separate from a purchase.
`supplier_id`, `amount`, `method`, `note`
**Amount owed to a supplier** = all purchase `due_amount` − all supplier_payments.

---

## Khata (customer credit)

### customers · LWW
`name`, `phone`, `address`, `credit_limit` (paise, optional), `notes`

### khata_entries · Append
`customer_id`, `type` (`credit` = they took goods on credit, `repayment` = they paid you, `adjustment`), `amount`, `bill_id` (for credit from a bill), `note`
**Balance** = all credits − all repayments ± adjustments. A mistake is fixed with a reversing entry, never by editing.

---

## Money & closing

### expenses · LWW
`category` (`rent`, `electricity`, `salary`, `other`), `amount`, `expense_date`, `note`, `paid_from_cash` (yes/no, used in cash closing)

### cash_closings · LWW
One per day.
`closing_date`, `opening_cash`, `cash_sales`, `cash_khata_repayments`, `cash_expenses`, `cash_supplier_payments`, `expected_cash`, `counted_cash`, `difference`, `note`

---

## Sync & future

### sync_queue · phone only (never uploaded itself)
A to-do list of rows waiting to go to the cloud.
`table_name`, `row_id`, `operation` (`upsert`), `attempts`, `last_error`, `queued_at`

### stock_reservations · cloud only, not used yet *(added for self checkout)*
Holds stock while a customer is paying, so two people can't buy the last item.
`product_id`, `bill_id`, `qty`, `expires_at`, `status` (`active`, `consumed`, `released`)

### audit_log · Append *(added: covers changes that aren't stock or money)*
`entity`, `entity_id`, `action` (e.g. `price_changed`, `bill_cancelled`, `restore_from_backup`), `before`, `after`, `user_id`

### settings · phone only
Things for this device only: language, PIN hash, device id, last sync time, scanner beep on/off.

---

## Who can see what (row level security, cloud)

| Role | Can see / do |
|---|---|
| owner | Everything in their shop |
| staff | Billing, items, khata. Can't see purchase prices or profit reports, and can't delete or restore (rules written now, used later) |
| customer | Only the `public_catalogue` view (name, price, barcode, in-stock yes/no, **never purchase price**) and only **their own** bills |

### held_carts · phone only *(added during phase a)*
Bills you put on hold while serving someone else. A held cart is **not a bill yet**: it becomes a bill (with a bill number) only when it is paid, because bills can never be edited once saved. The `draft` bill status is kept for future self-checkout carts that live in the cloud.
`label`, `lines` (the items), `customer_id`
