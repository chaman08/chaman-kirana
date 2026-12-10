# Chaman Kirana Stores: Build Plan

Status: data model approved. Phase (a) done.

## 1. What we are building

A store app that runs in the phone's browser. You can install it on the home screen like a normal app. It works with no internet and backs itself up to the cloud when the internet comes back. The phone camera does the barcode scanning. Running cost is ₹0 a month.

## 2. Stack (and where I changed your suggestion)

| Piece | Choice | Why |
|---|---|---|
| UI | React 18 + Vite + TypeScript (strict) + Tailwind | As you suggested. Small, fast, well known. |
| Routing | **wouter** (~2 KB) instead of react-router (~20 KB) | Gives the same `/admin` and `/shop` route groups at a tenth of the size. That matters on 3–4 GB phones and slow data. |
| Local database | Dexie (IndexedDB) | As you suggested. |
| Cloud | Supabase free tier (Postgres, auth, RLS, realtime) | As you suggested. |
| Offline / install | vite-plugin-pwa (Workbox) | Standard, and creates the service worker for us. |
| Hosting | **Cloudflare Pages** (not Vercel) | Free with unlimited bandwidth. Vercel's free "Hobby" plan is meant for non-commercial use, and a shop is commercial. |
| Barcode scan | `BarcodeDetector` when the phone has it, otherwise `@zxing/browser` (loaded only when needed) | As you suggested. Most Android Chrome phones have BarcodeDetector, so they never download zxing. |
| UPI QR | `qrcode-generator` (~10 KB) | Tiny. |
| Code128 labels | Our own small encoder that draws an SVG (~150 lines) | Avoids a heavy barcode library. |
| PDF bill | jsPDF, **loaded only when you tap "Share PDF"** | Keeps it out of the first download. |
| Excel import | `read-excel-file`, loaded only on the import screen; CSV parser written by us | SheetJS is ~400 KB, which is too heavy. |
| Charts | Plain CSS bars | No chart library needed for simple shop reports. |
| Tests | Vitest (unit) + Playwright (end to end) + Lighthouse CLI (mobile, throttled) | As you asked. |

Initial download target: **under 150 KB gzipped JS** for the lock screen and the billing screen. Reports, import, labels, PDF and zxing load only when opened.

## 3. Assumptions (I'll go ahead with these unless you say otherwise)

1. **Phone:** Android with Chrome, version 2023 or newer. Laptop: Chrome or Edge.
2. **One shop, one owner** today. The data model supports more users later.
3. **Money** is stored as whole paise (₹12.50 = `1250`). **Quantities** are stored as whole thousandths of the unit (0.250 kg = `250`, 3 pcs = `3000`). So no floating-point numbers ever touch money or stock. Line total = price × qty / 1000, rounded half-up to the paisa.
4. **Bill rounding:** the bill total is rounded to the nearest rupee (as most kirana shops do), and the round-off is shown as its own line. You can turn this off in Settings.
5. **GST:** off by default. When it's on, selling prices are treated as **GST-inclusive** (like MRP), and the bill shows the tax part per rate (0/5/12/18/28%). I am **not** building full GST-invoice/e-invoice compliance (GSTR filing, HSN summaries). That can come later if you register for GST.
6. **Bill numbers** are made on the phone with no internet: `CK-YYMMDD-NNNN` (resets each day). Each bill also gets a 6-character **public short code** (e.g. `K7M2QX`) for future self checkout.
7. **Stock is never edited directly.** Every change (sale, purchase, adjustment, breaking a sack) writes a stock movement. The stock number on a product is a running total of those movements. This is what makes the audit trail and multi-device sync safe.
8. **Khata entries are append-only too** (I added this to your rule). A mistake is fixed with a reversing entry, never by editing, so balances can always be traced.
9. **Sync:** last-write-wins by `updated_at` for master data (products, customers, suppliers, settings). Append-only for bills, bill items, payments, stock movements, khata entries. Bills can change *status* (paid → cancelled), which is tracked as a status change with a reason, never a delete.
10. **Supabase free tier pauses a project after 7 days with no activity.** The app syncs whenever it's online, so normal daily use keeps it awake. The README explains how to un-pause it if that happens (one click, and no data is lost).
11. **UPI:** personal UPI cannot be verified automatically. The screen shows the QR and you tap **"Payment received"** after you see the money in your UPI app. The UI says this clearly.
12. **Hindi:** product names can be typed in English, Hindi (Devanagari) or Hinglish. Search works by building a "sound key" for every name (Devanagari is transliterated to Latin, then common spelling variants are folded: aa→a, ee→i, w→v, ph→f, etc.), plus a small synonym list (chawal↔rice, cheeni↔sugar, atta↔aata↔flour, dal↔daal…).
13. **App lock PIN** is stored only as a salted hash (PBKDF2) on the device. The PIN is separate from your Supabase cloud password.
14. **Open Food Facts** name suggestions only work online and only for packaged goods. Many Indian brands won't be found, and that's fine: you just type the name.
15. **Thermal printer:** print CSS for 58 mm and 80 mm paper using the browser's print dialog. Printing straight to a Bluetooth printer from the browser isn't reliable on Android, so the README suggests a free "print service" app for that.

## 4. Phases (each one runs on its own and gets its own git commit)

| Phase | What you can do at the end of it |
|---|---|
| **a. Setup** | Project, Tailwind, Dexie schema, PWA (installable, works offline), PIN lock screen, bottom navigation, `/admin` and `/shop` layouts, service layer skeleton, demo data loader. |
| **b. Products & scanning** | Item list, add/edit item, camera scanner (torch, beep, vibrate), keyboard-scanner input, unknown-barcode quick add, Open Food Facts suggestion, loose items and breaking a sack, internal codes, A4 label sheet, CSV/Excel import + template, scan-to-add stock taking. |
| **c. Billing** | Continuous scan to cart, search, most-sold grid, qty/price/discount editing, hold/resume, cash/UPI/khata/split payment, UPI QR, WhatsApp share, PDF, 58/80 mm print, optional GST, cancel bill with reason. |
| **d. Stock & purchases** | Supplier purchases, cost-price history, adjustments with reason, low-stock, expiring-soon, reorder list by supplier (WhatsApp), supplier ledger. |
| **e. Khata** | Customers, credit on bills, repayments, running balance, history, credit limit, WhatsApp reminder. |
| **f. Reports & closing** | Today's sales/profit, payment split, top/slow sellers, dead stock, by category, daily cash closing, expenses, monthly profit, CSV export. |
| **g. Sync & backup** | Supabase SQL (tables + RLS for owner/staff/customer), login, two-way sync queue, one-tap JSON backup/restore. |
| **h. Hindi, polish, performance** | Full Hindi UI, Lighthouse run on a throttled mobile profile, bundle trimming, README, ARCHITECTURE.md. |

Tests are written as I go: money math and stock movement in (a–c), khata balances in (e), the Playwright billing flow in (c), and Lighthouse in (h).

## 5. Folder layout (planned)

```
src/
  app/            routes, /admin and /shop layouts
  features/       billing, products, stock, khata, reports, settings (UI only)
  services/       all data access: productService, billService, ... (UI never touches Dexie directly)
  db/             Dexie schema, migrations, seed data
  lib/            money, qty, dates, search keys, upi, code128, i18n
  sync/           Supabase client and sync engine (lazy loaded)
supabase/         schema.sql and rls.sql to paste into Supabase
tests/            unit (vitest) and e2e (playwright)
```

## 6. Self checkout readiness (details go in ARCHITECTURE.md)

- `/shop` route group with its own layout, empty for now.
- Services are plain TypeScript functions, so a customer client can reuse them.
- `bills.source`, `bills.status`, `bills.public_code`, `users.role` are in the schema from day one.
- RLS: customers can read only the `public_catalogue` view (no purchase price) and only their own bills.
- A `stock_reservations` table is in the cloud schema (holding stock for N minutes during checkout) but is not used yet.

## 7. Progress log

- **Phase a (done):** Vite 8 + React 19 + TypeScript 7 (strict) + Tailwind 4 + Dexie 4. PWA works offline (verified by an automated test). First-run setup, PIN lock (PBKDF2 hash, back-off after 5 wrong tries, re-lock after time in background), bottom navigation, `/admin` and `/shop` route groups, service layer, demo mode in a separate database, English/Hindi switch. First download: ~115 KB gzipped JS. Tests: 21 unit + 3 end-to-end.
- **Phase b (done):** Camera scanner (built-in BarcodeDetector, zxing fallback loaded only when needed; torch, beep, vibration, no double-adds), USB/Bluetooth keyboard-scanner detection, add/edit item with all fields, unknown-barcode quick add with Open Food Facts suggestion, item detail with barcodes and full stock history, stock adjustments with reasons, opening a bulk pack into loose stock, CK internal codes, A4 label sheet (Code 128 or QR), CSV/Excel import with template and per-row errors, scan-and-count stock taking. A camera test plays a fake video of a printed label to prove scanning works. First download still ~118 KB gzipped.
- **Phase c (done):** Billing screen: continuous camera + keyboard-scanner input, Hindi/Hinglish search, most-sold quick grid, loose items open a weight sheet (quick weights or "₹20 worth"), per-line qty/price/discount, hold and resume, open bill survives app restart. Payment: cash with change, UPI QR (upi://pay with exact amount and bill number in the note) with a clear "cannot be verified automatically" warning and a "Payment received" button, khata with customer and credit limit check, split. Bills are saved in one transaction (bill, items, payments, stock, khata). WhatsApp text share, PDF (receipt drawn on canvas so Hindi works, wrapped by our own tiny PDF writer, shared via the phone's share sheet), 58/80 mm thermal print layout. Bill history by day, search by bill number or public code, cancel with reason (stock and khata reversed, audit logged). GST optional (inclusive), round-off to rupee.
- **Phase d (done):** Purchase entry (supplier, bill no., date, items by search or scan, cost per unit, optional new selling price, paid now vs owed, paid-from-cash flag). Cost price recorded per purchase (history on each item) and becomes the current cost; price changes audited. Supplier ledger with running balance and payments (cash/UPI/bank). Low-stock list and reorder list grouped by supplier with a WhatsApp order message. Expiring-soon list (30 days) with one-tap removal as an "expired" stock adjustment. Hardening found by tests: big-number overflow (a scanner typing into a price box) now can't crash; a crash screen with Reload replaces a blank page; keyboard-scanner detection uses event timestamps.
- **Phase e (done):** Khata list sorted by who owes most, total to collect, search. Customer page: balance, "Payment received" (cash/UPI), old balance / correction entries (with required note, audited), full history with running balance and links to bills, edit name/phone/limit, call, WhatsApp reminder (English or Hindi, with your UPI ID). Credit limit warning before a khata bill crosses it. Khata entries are append-only.
- **Phase f (done):** Reports tab (loaded only when opened): today / yesterday / 7 days / this month / any dates. Sales, bill count, profit (sales − GST − purchase cost at time of sale), cash/UPI/khata split with a warning for UPI not marked received, cost, GST, discounts, sales-per-day chart, best sellers (all items on tap), sales by category. Daily cash closing (opening carried from last closing, + cash sales + cash khata payments − cash expenses − cash to suppliers incl. purchases paid from drawer, vs counted, difference + note; redo replaces the day, audited). Expenses (rent/electricity/salary/other, from drawer or not; removal is soft + audited). Monthly profit for the last 6 months. Slow sellers and dead stock (30/60/90 days, money stuck at cost). CSV downloads: bills, items sold, expenses, cash closings. Demo now has 3 weeks of past sales, expenses and closings (today's stock unchanged). UPI QR code library now loads on demand: first download 144 KB gzipped.
