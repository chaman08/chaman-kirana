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
| `mrp`, `purchase_price`, `selling_price` | In paise, per 1 unit. `purchase_price` is the **cost price**, `selling_price` the **regular price**. Customers never see the cost |
| `member_price` | What members pay. Blank = automatic: the cost (perishable: cost + margin), rounded up. A number = typed by you |
| `is_perishable`, `perishable_margin_bp` | Milk, bread, vegetables… and its own margin, percent × 100. Blank margin = the shop default |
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
| `price_tier` | `regular` or `member`: which prices this bill used |
| `created_by` | Which user made it |
| `device_id` | Which phone made it (keeps bill numbers unique across devices) |

### bill_items · Append
The lines on a bill. Name and prices are **copied** at sale time, so old bills never change when you edit an item later.
`bill_id`, `product_id`, `name_snapshot`, `unit`, `qty`, `unit_price`, `discount`, `line_total`, `cost_price_snapshot` (for profit), `gst_rate`, `regular_price` and `member_price` (both prices that day, for "You saved"), `is_perishable`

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

**Khata rules (0016).** Only customers with a running membership (**active**, not in the grace days) get new khata. Payments are always taken.
* Everything up to the bill day is one khata bill, to be paid by the pay day after it. The shop default is month end, paid by the 10th.
* The day after the pay date, khata stops if any of that bill is unpaid. It starts again by itself when the whole bill is paid. Newer purchases wait for the next bill. Payments settle the oldest money first.
* The limit is `customers.credit_limit`, or the shop default when blank. Exactly at the limit is allowed.
* The owner can allow one bill over the limit or while late (`audit_log`, action `khata_override`, shown on the customer's page). Never for non-members.
* None of this is stored: it is worked out from the entries and dates in `src/lib/khata.ts`. Only `customers.khata_reminded_on` is kept, so a reminder is not sent twice.

---

## Membership

### shop_rules · LWW
One row: `perishable_margin_bp` (percent × 100), `member_round_to` (50 or 100 paise, always up), `grace_days`, `credit_limit_default` (paise), `khata_bill_day` (1 to 28, or 31 = month end), `khata_due_day`

### memberships · LWW
`customer_id`, `plan_id`, `start_date`, `paid_until`, `cancelled_at`
Whether someone is a member is never stored, it is worked out from the dates: **active** up to and including `paid_until`, then **grace** for `grace_days`, then **expired**. Cancelled: no refund, member prices and free delivery until `paid_until`, no grace days, and no new khata from the moment of cancelling (a new fee starts khata again).

### membership_plans · LWW, membership_payments · Append
Plans with a monthly fee, and fee payments with receipt numbers.

### Fees and joining (0015)

* **A month** runs from date to date. `memberships.cycle_day` is the day it falls due, so 31 Jan → 28 Feb → 31 Mar. Paid early or in the grace days: the month starts from the old due date. Paid after it ended: from the day of payment.
* **`membership_payments`** is append-only. A wrong entry is undone the same day by a second row (`kind` = `void`, `voids_id` = the first). `prev_paid_until` and `prev_cancelled_at` say what to go back to. `gst_bp` is the tax contained in the amount (0 = none). Cash fees are in the daily closing (`cash_closings.cash_fees`).
* **`customers.member_code`** is the QR code in the member's app. Scanning it on the Bill screen picks the customer.
* **`join_requests`** (cloud only): a customer asks to join (`join`) or to connect a membership they have (`link`). The owner's yes sets `customer_accounts.customer_id`. A matching phone number alone never connects anyone, because numbers in the app are typed, not checked.
* **Online prices** are decided in the database (`check_cart`, `place_order`, `owner_edit_order`) from the membership dates, never by the phone. Orders keep `price_tier` and both prices of each item.

---

## Home delivery (0017, cloud only)

* **A delivery is an `orders` row** with `fulfilment` = `delivery`, number `D-…`, and no pickup code. It also has `delivery_address` (copied when ordered), `delivery_fee`, `helper_id`, `delivered_by` and `out_at`.
* **Steps:** `placed` → `accepted` → `packing` → `ready` (shown as Packed) → `out_for_delivery` → `collected` (shown as Delivered). "Could not deliver" goes back to `ready`.
* **The fee** is decided in the database: 0 for active and grace members, otherwise `shop_settings.delivery_fee`. `subtotal` is items only; `grand_total` = subtotal + fee, then rounded. On the bill it is a line "Home delivery" without a product. Bill `source` is `online_delivery`.
* **Times:** `shop_settings.delivery_slots` and `delivery_slot_counts` (orders booked per time, locked while ordering so the last place is sold once).
* **Address:** `customer_accounts.addr_house`, `addr_block`. Removed by "delete my data".
* **`helpers`:** one row per family login, apart from `users`, so every owner function, sync and table rule refuses them. They can call only `helper_deliveries`, `helper_set_status` and `helper_deliver`. UPI they report is saved as not yet confirmed by the owner.

---

## Pre-orders (0018)

* **`products.pre_order_only`**: online it is never limited by stock. `order_items.pre_order` keeps how it was when ordered.
* **The day:** an order for a day must be placed before `shop_settings.preorder_cutoff` (India time) of the day before. Closed days are skipped. The database checks this in `place_order`; `src/lib/preorder.ts` only shows the same day earlier.
* **`orders.preorder_until`**: the cutoff that applied to this order. The customer can cancel until then. Changing the setting does not change orders already placed.
* **The purchase list** (`owner_purchase_lists`) is worked out from the orders, never stored. Rejected, cancelled and expired orders do not count.

---

## Membership report (0019)

* **`shop_rules.target_income`**: paise a month, ₹50,000 to start. Owner only.
* Everything else is worked out on the phone (`src/services/memberReportService.ts`, `src/lib/target.ts`) and never stored.
* **Members needed** = (target − fees of paying members) ÷ cheapest active plan, rounded up, all without GST. Paying = active or in the grace days, and not cancelled.
* **Member sales** are bills with `price_tier = 'member'`; all others are "not members". The two add up to all sales and all profit in Reports.

---

## Money & closing

### expenses · LWW
`category` (`rent`, `electricity`, `salary`, `other`), `amount`, `expense_date`, `note`, `paid_from_cash` (yes/no, used in cash closing)

### cash_closings · LWW
One per day.
`closing_date`, `opening_cash`, `cash_sales`, `cash_khata_repayments`, `cash_expenses`, `cash_supplier_payments`, `expected_cash`, `counted_cash`, `difference`, `note`

---

## Bill scanning (update 0020)

All owner only, like purchases. Money is paise, quantity is thousandths, as everywhere.

| Table | What it holds |
|---|---|
| `purchase_documents` · Append | Pictures of a bill: `purchase_id`, `page_no`, `storage_path` (private bucket `purchase-bills`) |
| `purchase_voids` · Append | A purchase entered by mistake: `purchase_id` (once only), `reason`, `created_by`. The purchase itself is never changed |
| `supplier_item_aliases` | What a supplier's printed name means: `supplier_id`, `bill_text`, `bill_key`, `product_id`, `purchase_unit`, `pieces_per_unit`, `times_confirmed` |
| `supplier_layout_profiles` | Where the columns are on a supplier's bills: `supplier_id`, `layout_key`, `hints`, `times_used` |
| `product_pack_conversions` | 1 case = 24 pieces: `product_id`, `purchase_unit`, `pieces_per_unit` |
| `draft_purchase_scans` | Unfinished reviews: `status`, `supplier_id`, `purchase_id`, `state` (emptied when finished) |
| `product_barcode_cache` | Open Food Facts answers: `barcode`, `source`, `found`, `name`, `brand`, `quantity`, `image_url`, `fetched_at` |

New columns:
- `products`: `needs_details`, `avg_cost` (only shown; `purchase_price` stays the last cost), `brand`, `hsn`
- `suppliers`: `gstin`
- `purchases`: `invoice_date` (on the bill; `purchase_date` stays the day it was recorded), `source`, `tax_total`, `round_off`
- `purchase_items`: `bill_text`, `bill_qty`, `bill_unit`, `pieces_per_unit`, `mrp`, `gst_rate`, `batch_no`, `expiry_date`, `is_free`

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
