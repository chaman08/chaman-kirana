# Customer App Plan: Chaman Kirana Stores

Status: **all 8 phases done (see §12). Going live is the owner's setup, step by step in README.md.** This file is the design for the customer side (order for pickup, and scan & pay in store) and the owner app additions that go with it.

---

## 0. The big finding: the cloud side was never built

The brief says "build on the SAME Supabase backend". **There is no Supabase backend yet.** The original build plan had eight phases (a to h). Phases a–f are done and live. Phase **g** (Supabase tables, row level security, owner login, sync) and phase **h** (ARCHITECTURE.md, final polish) were never started. So today:

| Brief assumes | What actually exists |
|---|---|
| Supabase schema, migrations, RLS policies | None. No `supabase/` folder, no Supabase package installed. |
| Owner and staff roles enforced in the cloud | `users.role` column exists on the phone only. No cloud login. |
| Sync between the phone and the cloud | Every write is queued in `sync_queue` on the phone, but **nothing ever uploads it**. All shop data lives only on the owner's phone. |
| ARCHITECTURE.md | Never written. |
| `/shop` route group | Exists, but it is a placeholder page inside the owner bundle. |
| `bills.source`, `bills.status`, `bills.public_code` | Exist and are used. Good. |
| `products.is_public` ("show in customer app") | Exists, default yes. Good. |

This **blocks** the customer side completely: a customer's phone cannot see products, prices or stock that exist only inside the owner's phone.

**Smallest fix (added as phase 1a below):** build the missing part of phase g, and only the part the customer side needs:

1. Cloud tables that mirror the 18 phone tables **column for column** (the phone already uses snake_case names that match Postgres, uuids made on the phone, and soft deletes, so this is a straight copy).
2. Owner sign-in to the cloud (email + password, with Google as an option), linked to the existing `users` row and its role.
3. A sync engine on the owner phone: **push** the existing `sync_queue` to the cloud, and **pull** back the rows the cloud creates (online bills, their stock movements, order changes).
4. A one-time first upload of the existing shop data, **after** a JSON backup file is saved on the phone.

Everything else in phase g (multi-device staff sync conflict screens, restore-from-cloud onto a new phone) stays out of scope unless you ask for it. JSON backup and restore was also never built; phase 1a includes "download backup" because the brief requires a backup before touching live data.

---

## 1. Decisions and assumptions

I am going ahead with these. Tell me if any is wrong.

1. **Supabase project.** You create one free project (region **Mumbai, ap-south-1**, closest to the shop and keeps data in India). I cannot create it for you. Until then, everything is built and tested locally (see §9). The README walks you through it.
2. **No live data is touched by me.** Your live data is on your phone. Nothing leaves the phone until you sign in to the cloud from the owner app and press "Start cloud backup", which first saves a backup file. I will tell you before that step is reachable on the live app.
3. **The server is the authority for stock customers see.** The phone remains the authority for what happens at the counter. Details in §4.
4. **Price is locked when the order is placed.** If you change a price after a customer orders, that order keeps the price they saw. Loose items keep the per-kg price; only the weighed quantity changes.
5. **Online bill numbers** use their own series so they never clash with counter bills made offline: `CK-261213-W001`. Counter bills stay `CK-261213-0001`.
6. **Customers are not khata customers.** Online customers get their own table (`customer_accounts`). They are **not** linked to your khata `customers` table in version 1, because that link would expose private balances to anyone who types a phone number. Linking comes after verified phone OTP.
7. **Hosting** stays on Vercel (your choice on 2026-12-13). Reminder: Vercel's free Hobby plan is for non-commercial use, and a public customer app makes the shop's commercial use more visible. The build is plain static files, so moving to Cloudflare Pages (free, commercial use allowed) is a 10-minute job if Vercel ever objects. Listed as a risk.
8. **The printed poster QR cannot change daily.** The brief asks for a daily rotating token in the shop QR, and also for a printed A4 poster. Paper can't rotate. So:
   - The **poster token** stays the same until you press "Rotate shop QR" (then you reprint).
   - An optional **"QR on screen"** mode in the owner app shows an in-store QR that rotates daily, for when an old phone or tablet can sit at the counter.
   - The real protection is still you verifying at the exit, plus the daily value cap, one open cart per customer and the optional location check. Section §6 is honest about this.
9. **Product images** don't exist yet. I'll add an optional photo per product (taken in the owner app, shrunk on the phone to a ~15 KB thumbnail, stored in Supabase Storage free tier). Products without a photo show a clean letter tile.
10. **Shelf order for the pick list** uses category order, then a new optional "shelf" number per product.
11. **"Pay now by UPI" for pickup orders is paid when the order is Ready**, not when it's placed. Only then is the final amount (after weighing and any edits) fixed, so nobody ever needs a refund for a weight difference. The customer sees "Pay ₹X now" once you mark it ready.
12. **A substitute is charged at today's price of the new item.** The original item's locked price doesn't carry over.
13. **Self checkout bill code** (6 letters) is created when the cart is made and becomes the bill's `public_code` when you verify it, so the code the customer shows at the exit is the same one on the bill.

---

## 2. What exists and what I will reuse

| Existing piece | Reused for |
|---|---|
| `src/lib/money.ts`, `qty.ts`, `billing.ts` (paise and milli-units, bill totals, round-off, inclusive GST) | Customer cart totals **and** the same math re-written in SQL for the server, with tests proving both give identical results. |
| `src/lib/search.ts` (Hindi/Hinglish sound keys, chawal/aata/atta) | Customer search, unchanged. The catalogue carries each product's `search_keys`. |
| `src/scanner/*` (BarcodeDetector + lazy zxing, beep, vibration) | Self checkout scanning, unchanged. |
| `src/lib/upi.ts`, `qr.ts` | Self checkout UPI deep link and the poster QR codes. |
| `src/lib/barcode.ts` (barcode variants, e.g. UPC-A vs EAN-13) | Matching scanned codes on the customer side. |
| `src/i18n` (English + Hindi, TypeScript forces every Hindi string) | Customer strings live in a **separate** customer string file so owner text doesn't ship to customers. |
| `src/ui/kit.tsx` (Button, Card, Field, Toggle…) | Shared, so both apps look the same. |
| Dexie write layer (`insert` / `update` / `tx` → `sync_queue`) | Phase 1a sync engine pushes from this queue. No change to how services write. |
| `bills` / `bill_items` / `payments` / `stock_movements` | Online and self checkout sales become **normal bills** here. No parallel sales system. `reportService` keeps working; it gains a "source" split. |
| `bills.public_code` (6 letters like `K7M2QX`) | The self checkout bill code shown at the exit. |
| `products.is_public` | The "show in customer app" switch. |
| Demo mode (separate database) | Extended to a separate **demo shop** in the cloud (see §8). |

---

## 3. What I will add

### Code layout

```
src/
  shared/           (moved here only when both apps need it; pure code, no Dexie)
  customer/         the customer app: its own entry, routes, strings, data client
    main.tsx        entry for shop/index.html
    api/            ShopApi interface + Supabase implementation (+ local test implementation)
    features/       home, catalogue, cart, checkout, orders, self-checkout, account, legal
  sync/             owner phone ↔ cloud sync engine (lazy loaded)
  features/orders/  owner Orders tab, order screen, pick list
  features/selfcheckout/  owner verification screen
  features/online/  owner online settings, QR posters, announcements
supabase/
  migrations/       numbered, additive SQL files, each with a matching "down" file
  functions/        Edge Functions: push-send, payment-webhook (disabled)
  tests/            SQL/RLS tests (run with PGlite in Vitest)
shop/index.html     customer app HTML entry
```

### Two separate apps, one repository

- **Two builds**: `vite build` (owner, as today) then `vite build -c vite.customer.config.ts` (customer, into `dist/shop/`). Separate builds make it **impossible** for owner code to end up in the customer bundle. A test checks the customer bundle for owner-only module names.
- **Customer PWA**: own manifest (name "Chaman Kirana Stores", own icons, theme colour), own service worker at `/shop/sw.js` with scope `/shop/`. The shop QR points to `/shop/?in_store=1&t=…`. A redirect sends `/shop` to `/shop/`.
- **Owner PWA**: manifest gets `scope: '/admin/'` and an explicit `id: '/admin/bill'` (the same id it has today, so your installed app is not duplicated), and its service worker ignores `/shop/` pages.
- **Customer first load**: the catalogue is fetched with a plain `fetch` (a few hundred bytes of code). The Supabase library (~45 KB) loads only when the customer starts checkout or opens an order. Target: **under 70 KB gzipped JS** to see the home page and catalogue.
- `vercel.json`: `/shop/*` rewrites to `/shop/index.html`; `Permissions-Policy` changes from `geolocation=()` to `geolocation=(self)` (needed for the optional location check).

---

## 4. The hard part: one true stock

### Who is the authority for what

| Number | Authority | Why |
|---|---|---|
| Stock on hand (`products.stock_qty` in the cloud) | **Cloud**, computed by adding up every `stock_movements` row it has received | Movements are append-only, so adding them up in any order gives the same answer. |
| Stock shown on the owner phone | The phone, from the movements it knows about. After each pull it re-adds them (`recomputeStock` already exists for this). | Counter keeps working offline. |
| What a customer may buy (`available`) | Cloud only: `stock_qty − active reservations − hold_back_qty` | Never exposed as a number, only as a label. |

### How the numbers flow

1. **Counter sale offline.** The phone writes a bill + `stock_movements(reason='sale')` as today. When online, the sync engine pushes them. A cloud trigger on `stock_movements` insert adds `qty_change` to the cloud `products.stock_qty`.
2. **Phone pushes a product edit** (name, price, hold-back…). The cloud **ignores** any `stock_qty` the phone sends; a trigger keeps the cloud value. Only movements change stock. (The current code comment in `stockService.ts` already says this was the intent.)
3. **Online order placed.** `place_order()` creates `stock_reservations` rows. Stock on hand does not change yet.
4. **Order collected / self checkout verified.** One cloud function creates the bill, bill items, payments and `stock_movements(reason='sale')`, and marks the reservations `consumed`, in one transaction. The phone **pulls** these rows down, so your reports, profit and stock on the phone include online sales. Nothing is entered twice.
5. **Order rejected, cancelled or expired.** Reservations become `released`. Stock on hand never moved, so nothing to undo.

### Formulas (unit-tested in TypeScript and SQL)

```
reserved(p)  = sum(qty) of reservations where product = p and status = 'active' and expires_at > now()
available(p) = stock_qty(p) − reserved(p) − hold_back_qty(p)

label(p) = 'out'  if available ≤ 0 or product hidden
         = 'few'  if available ≤ few_left_level(p)   (default: low_stock_level, or 3 units / 1 kg)
         = 'in'   otherwise
```

### Placing an order: one database function, one transaction

`place_order(request jsonb)` is the **only** way an order is created. The browser has no insert rights on `orders`, `order_items` or `stock_reservations`.

1. Check the caller is signed in (anonymous counts), has name + phone + consent, and is under the rate limit.
2. If `client_request_id` was seen before for this customer, **return that same order** (idempotent: a double tap or retry never makes two orders). Enforced by a unique index, not just a lookup.
3. Check ordering is on and the shop is open for the chosen slot; lock the slot's capacity row (`SELECT … FOR UPDATE`) and check it isn't full.
4. Lock the product rows (`SELECT … FOR UPDATE`, sorted by id so two orders can never deadlock), **re-read prices from `products`** and ignore any price the client sent.
5. Compute available for each product. If any line is short, return a structured "changed" result (what changed, new price or new availability) **without** creating anything, so the cart can show a clear message.
6. Insert order, order items, reservations (`expires_at` = slot end + grace, default 2 h), first `order_events` row, and bump slot count.
7. Return order id, order number, pickup code and final totals computed by the server.

Two customers racing for the last packet: step 4 makes the second one wait for the first transaction to finish, then it sees `available = 0` and gets "Sorry, this just sold out". There is an automated test for this.

### Expiry

A `pg_cron` job (free on Supabase) runs `expire_reservations()` every minute:
- in-store carts not paid in 15 min → order `expired`, reservations released;
- pickup orders not collected by slot end + grace → order `expired`, reservations released.
The customer sees "Expired" (via realtime, or on next open). The function is also safe to call any time (it is called at the start of `place_order` too, so expiry works even if cron is late).

### Honest limits (and how they're handled)

- **Counter sales made offline are invisible to the cloud until the phone reconnects.** If you sell the last packet at the counter while your phone has no data, a customer could still order it for a few minutes. Mitigations: (1) the **hold-back** quantity (default 1 unit / 0.5 kg per product, you can change it) means the app never offers your last units; (2) the phone pushes each bill immediately when online; (3) **you accept** every pickup order, so you'll see it before packing, and can **edit** it (remove / reduce / substitute). The customer is told. This is the correct trade-off for an offline-first counter: the counter must never stop because the internet is down.
- **Reserved stock at the counter.** The counter will show "2 reserved for online orders" next to stock on the item, once pulled, but will **not** stop you selling it. Your shop, your call.

---

## 5. Order and self checkout lifecycle

```
pickup:       placed → accepted → packing → ready → collected
                  ↘ rejected   ↘ cancelled (by customer, only before packing)   ↘ expired
               (accepted/packing) → awaiting_confirmation → (customer OK) → packing/ready
self checkout: open (scanning) → payment_claimed ("I have paid") → verified (bill created)
                  ↘ expired (15 min)             ↘ rejected / flagged (by you)
```

- `awaiting_confirmation` happens only when weighing makes the total more than **10% higher**. Under 10%: customer is just notified.
- Every status change writes an `order_events` row (who, when, from → to, reason). That is the audit log you can review, and what the customer timeline shows.
- **Pickup code**: 4 random digits per order, plus a QR of the order number + code. You type or scan it in "Mark collected"; the function refuses a wrong code.
- **Self checkout bill code** = the bill's `public_code` (6 letters). Valid for display for 30 minutes after verification, with a live countdown and the current time on screen so a screenshot is easy to spot; the true check is your "recently verified" list.

---

## 6. Security

### Roles

| Who | How they sign in | What they get |
|---|---|---|
| Owner | Email + password (or Google), linked to `users.role = 'owner'` | Everything in their shop (as designed in DATA_MODEL.md). |
| Staff | Same, `role = 'staff'` | As designed: billing, items, khata, orders; no purchase prices, no profit, no delete/restore. |
| Customer | Supabase **anonymous** sign-in (free) → optional Google upgrade (same account, history kept) | Public catalogue + their **own** orders, complaints, consents. Nothing else. |
| Not signed in | Supabase `anon` key | Public catalogue and shop details only. |

### Rules

- **RLS is on for every table.** Default deny. Customers have **no direct write** on any table; every customer write goes through a `SECURITY DEFINER` function that validates input (lengths, ranges, integers, enums) and checks the caller.
- **Public catalogue view** exposes only: id, name_en, name_hi, search_keys, barcodes, category, unit, is_loose, selling_price, mrp, availability label (`in`/`few`/`out`), image path, offer flag. **No `purchase_price`, no `stock_qty`, no hold-back.** A test reads the view's column list and fails if `purchase_price` or `stock_qty` ever appears.
- **Rate limits** inside the functions, per customer account and per phone number: e.g. 5 orders / hour, 10 self-checkout starts / hour, 3 complaints / day (tunable). Cloudflare Turnstile (free) on anonymous sign-in is optional and listed for later.
- **Self checkout friction**: name + phone required; only one open cart per customer; a daily self-checkout value cap per phone (default ₹2,000, you can change it); every attempt logged and visible to you.
- **Secrets** (service role key, VAPID private key, gateway keys) live only in Supabase Edge Function secrets. The browser only ever gets the public `anon` key.
- **RLS tests use real queries**: they switch to the `anon` / `authenticated` role with a fake signed-in user and run `select`, `insert`, `update`, `delete` against every table, checking what's allowed and refused. Checked into `supabase/tests/`.

### Auth layer designed for OTP later

`customer_accounts` has `phone` (what the customer typed) and `phone_verified_at` (null in v1). All "private data" features check `phone_verified_at is not null`. Turning on WhatsApp/SMS OTP later (MSG91 via a Supabase auth hook) only fills that column; nothing else changes. **Khata balance in the customer app is deliberately not built** until then.

---

## 7. Schema changes (all additive, each with a "down" file)

Money is integer paise (`bigint`), quantities integer thousandths (`bigint`), as on the phone. Every new table: `id uuid`, `shop_id`, `created_at`, `updated_at`, RLS on.

### 0001_base.sql: mirror of the phone (the missing phase g)
All 18 synced tables exactly as in `src/db/types.ts`, plus on each:
- `server_seq bigint` set from a sequence on every insert/update (the pull cursor; phone clocks can be wrong, so `updated_at` can't be the cursor).
Plus: `stock_movements` → `products.stock_qty` trigger; trigger ignoring client-sent `stock_qty`; helper functions `auth_shop_id()`, `auth_role()`; owner/staff RLS as in DATA_MODEL.md; `sync_push(rows jsonb)` function applying last-write-wins for master data and insert-only for append tables (bills may only change status, as on the phone).

### 0002_customer.sql: customer side
| Change | Purpose |
|---|---|
| `products` + `hold_back_qty`, `few_left_qty`, `image_path`, `shelf_no`, `offer_label` (all nullable / defaulted) | Hold back, "few left", photo, pick list order, offer filter |
| `bills.source` check gains `'online_pickup'`; `bills` + `order_id` (nullable) | Online sales are normal bills |
| `shop_settings` (1 row per shop) | ordering on/off, opening hours (per weekday, JSON), slot length, prep time, max orders per slot, grace period, min order, default hold-back, UPI ID for online, legal name, email, grievance officer name/contact, refund policy text, self-checkout on/off, daily cap, location check on/off + shop lat/long + radius, poster token, daily token, gateway provider (`none` / `razorpay` / `cashfree`), demo flag |
| `announcements` | Offers and notices on the home screen (title en/hi, body, from/to dates) |
| `customer_accounts` | auth user id, name, phone, `phone_verified_at`, language, deleted_at |
| `consents` | account, notice version, language, text hash, accepted_at, withdrawn_at |
| `orders` | number, kind (`pickup` / `self_checkout`), status, account, contact snapshot, slot start/end, payment choice, pickup code, totals (estimate and final), `client_request_id` (unique per account), bill_id, upi_ref, reject reason, flags |
| `order_items` | product, name snapshot, unit, is_loose, unit_price (locked), requested qty, final qty (after weighing / edit), line totals, note, if-unavailable (`skip` / `call`), substitute_of |
| `order_events` | status history + edits, actor, reason |
| `stock_reservations` | product, order, qty, status (`active` / `consumed` / `released`), expires_at |
| `pickup_slots` | shop, slot_start, booked count (row is locked when booking: solves the "max orders per slot" race) |
| `stock_alerts` | "notify me when back in stock" (account, product, notified_at) |
| `push_subscriptions` | web push endpoint + keys per account or owner device |
| `complaints` | account, order, text, status (`open` / `in_progress` / `resolved`), reply |
| `rate_limit_hits` | bucket key, window, count |
| `data_requests` | export/delete requests log (DPDP) |
| view `public_catalogue`, view `public_shop` | the only things the `anon` role can read |
| `pg_cron` job | `expire_reservations()` every minute |

"Delete my data" **anonymises** the account (name, phone → removed; orders and bills kept with "Deleted customer") because sale records must be kept for accounting. The privacy notice says this plainly. Confirm wording with a CA/lawyer (noted in the README).

---

## 8. Demo mode

A second shop row (`shop_settings.is_demo = true`) with demo products, in the same Supabase project. The customer app opened as `/shop/?demo=1` uses the demo shop and shows a yellow "DEMO" bar. The owner app's existing demo switch points at the demo shop. You can run both flows end to end on two phones without touching real stock. A "reset demo" button reseeds it.

---

## 9. Testing

| What | How |
|---|---|
| Availability, reservation math, totals, loose repricing (+10% rule), idempotency, slot generation | Vitest unit tests (TypeScript) |
| Every SQL function, trigger and RLS policy | **PGlite** (real Postgres compiled to WebAssembly) inside Vitest. No Docker or install needed on your laptop. A small shim provides Supabase's `auth.uid()` and roles. The exact migration files that go to Supabase are the ones tested. |
| Race for the last item | Two concurrent `place_order` calls (PGlite runs them serially, so the race test also runs against a real Supabase test project when `SUPABASE_TEST_URL` is set; otherwise it is marked skipped, not passed) |
| End-to-end (Playwright): pickup order full cycle; owner edits; customer sees updates; collect + bill; self checkout + verify; reservation expiry; offline banner and blocked checkout | Two browser contexts (owner + customer) against a **local test server** that runs the same SQL in PGlite and answers the small set of calls the apps make. Realtime falls back to polling in this mode. Also runnable against a real Supabase test project. |
| Lighthouse | Throttled mobile profile, customer home + catalogue. Numbers reported in the README. |

Keeping the customer app's calls to a **small list of database functions** (not free-form table queries) is what makes the local test server small, and it is also the safest design.

---

## 10. Risks

| Risk | Plan |
|---|---|
| Cloud sync is new and touches your real data | Backup file first; first upload is a button you press; push is idempotent (same row id = same row); nothing is ever deleted in the cloud by sync. |
| Offline counter sale of an item someone ordered online | Hold-back + owner accepts + edit order (§4). |
| Supabase free project pauses after 7 days without use | Customer traffic and phone sync keep it active. README has the one-click un-pause. |
| Free tier limits (500 MB database, 1 GB storage, 2 GB egress/month, 200 realtime connections) | A kirana's data is a few MB a year. Thumbnails ~15 KB. Catalogue cached on phones. Plenty of headroom; README says what to watch. |
| iPhone push only works from the Home Screen (iOS 16.4+) | Install guide on iPhone; WhatsApp link + in-app realtime as fallback. |
| Self checkout is trust-based | You verify every payment by eye; cap, one cart, log, location warning. Gateway adapter ready for automatic confirmation later. |
| "I have paid" is only a claim | UI says so in plain words, to the customer and to you. |
| Vercel Hobby is non-commercial | Same build runs on Cloudflare Pages; README section. |
| Poster QR can be photographed and used from home | Remote misuse only gets as far as an unverified cart; it can't leave the shop with goods without your check. Optional on-screen daily QR. |
| 4-digit pickup code is guessable over many tries | Only usable in person at your counter; the collect function also checks the order is "ready"; you see the name. |

---

## 11. Phases (each ends with tests passing and its own commit)

| Phase | Done when |
|---|---|
| **1a. Cloud foundation** (missing phase g) | Migrations for the 18 phone tables + sync functions + owner/staff RLS; PGlite test harness; sync engine (push/pull) in the owner app behind "Cloud backup" in More; backup file download; owner cloud sign-in. |
| **1b. Customer schema** | 0002 migration (everything in §7), public views, `place_order` and status functions, expiry, RLS tests for customer/anon/owner/staff. |
| 2. Catalogue + owner settings | Customer app shell (separate build/PWA), home, catalogue, search, product page, cart, offline banner; owner "Online shop" settings, product visibility / hold-back / photo. |
| 3. Pickup orders end to end | Checkout, slots, track order, realtime; owner Orders tab with badge + sound, accept/reject/edit/pack/ready/collect, pick list, weighing, bill on collection, pull to phone. |
| 4. Self checkout end to end | Shop QR token, scan, UPI link, "I have paid", bill code screen; owner verification + recently verified; caps and log. |
| 5. Notifications + reorder | Web push (Edge Function), WhatsApp links, install nudges, order again, my usual items, back-in-stock alerts. |
| 6. Legal + privacy | Shop details, refund policy, complaints, consent notice (en/hi), download/delete my data. |
| 7. Posters, reports, polish | A4 posters, online reports, abandoned carts, Lighthouse + accessibility pass, README. |
| 8. Payment gateway adapters | Interface + disabled Razorpay and Cashfree adapters + signed webhook Edge Function, behind the settings flag; fee comparison in README. |

---

## 12. Progress log

- **Phase 1, database part (done):**
  - `supabase/migrations/0001_base.sql`: cloud copy of all 18 phone tables, `claim_shop` (first-time setup, once per project, real accounts only), `sync_push` (newer edit wins for master data; bills/movements/khata are insert-only; a cancelled bill stays cancelled; the stock number a phone sends is ignored; a phone can't change sign-in links or roles), `sync_pull` (cursor that never skips a row from a still-running transaction), owner/staff read rules.
  - `0002_customer.sql`: everything in §7, plus `place_order` (one transaction, server prices, idempotent, locked slots and products), owner actions (accept, pack, edit/weigh/substitute with the +10% rule, ready, reject with reason, collect with pickup code → normal bill), self checkout (QR token, one open cart, daily cap, "I have paid" as a claim, verify/reject/flag → normal bill), expiry, settings, QR rotation, announcements.
  - `0003_schedule.sql`: expiry every minute via pg_cron.
  - Every migration has a `.down.sql`; a test runs all the down files and re-applies everything.
  - **38 SQL tests** in `supabase/tests/` run the real migration files on PGlite (real Postgres in WebAssembly), as a visitor, a guest customer, a second customer, staff, the owner and the server. Totals: 99 tests passing (61 existing + 38 new). Type check clean.
  - **Known limit of the local tests:** PGlite has one connection, so the "two customers race for the last item" test runs the two orders one after the other. It proves the second order sees the first one's reservation, but not true simultaneous locking. That needs the same test against a real Supabase test project (planned for phase 3, when the end-to-end setup exists).
- **Phase 1a, phone side (done):**
  - `src/sync/engine.ts`: push (the queue, 200 rows at a time; each row succeeds or fails on its own; an edit made during an upload stays queued; a row refused 8 times waits for "Sync now"), pull (pages of 500, cursor only moves past settled rows, pulled rows are never queued again, cloud timestamps converted to the app's format, stock recomputed from movements), link (first-time `claim_shop`, refuses an account of another shop, re-queues every row so the first upload is complete).
  - Background sync (`src/sync/runner.ts`): on opening the app, every minute, when the internet returns, when the app comes back to the front, and 3 seconds after any change (so a counter bill goes up almost at once). Only loaded if cloud backup is on; never in demo mode.
  - Backup file (`src/services/backupService.ts`): download everything as one JSON file; restore it (checked first; replaces everything; switches cloud backup off).
  - Screen: More → **Backup & cloud**: backup file, sign in / create owner account, "Step 1: download a backup file" must be done before "Step 2: upload this shop", then status (last sync, waiting, failed rows with reasons, last problem), Sync now, Sign out. English and Hindi.
  - Size: first download unchanged at 144.6 KB gzipped. The Supabase library (59 KB gzipped) is in its own file, loaded only by the cloud screen or when cloud backup is on.
  - Tests: 12 sync tests run the real engine against the real migrations (first upload with matching stock, wrong shop refused, cancel goes up, edit during upload, refused rows, online bill pulled down as a normal bill with stock reduced, newer-wins both ways, cursor safety, error status, backup round trip). New browser test for download + restore. Totals: **111 unit/SQL tests and 17 browser tests passing.**
  - Settings needed later: `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (see `.env.example`). Supabase's "Site URL" must be the app's address so the sign-up email link comes back to the app (README).
- **Phase 2, customer catalogue and owner online settings (done):**
  - Owner app: each item has a **Customer app** section (show in customer app, keep back amount, offer label, shelf number). More → **Online shop**: "Taking pickup orders now" switch (takes effect at once), opening hours (two time ranges a day, copy to every day), pickup slot length, packing time, most orders per slot, days ahead, minimum order, pay now on/off, amounts kept back by default, online UPI ID, scan & pay settings (on/off, daily cap, hold time, location warning, rotate QR), shop details and grievance officer, refund policy, announcements and offers. English and Hindi.
  - Migration `0004_default_shop.sql` (+ down): `get_default_shop()` lets the customer app find the shop without a shop id baked into it.
  - **Customer app** (`/shop/`, built separately from `shop/index.html` and `src/customer/`): its own install name, icons, deep orange colour, service worker limited to `/shop/`. Home (open/closed in Indian time, "not taking orders" banner, announcements, call, directions, hours, the two big buttons; scan & pay first when opened from the in-shop QR), catalogue (search in English, Hindi and Hinglish, barcodes, categories, In stock / Offers filters, MRP struck through, only "In stock / Few left / Out of stock"), product page (250 g / 500 g / 1 kg / 2 kg or any amount for loose items), cart (kept on the phone, + / −, note per item, "if not available: skip / call me", re-checked with the shop every time it opens with a clear list of what changed, minimum order, loose-item weighing message, ordering blocked when offline or orders are off). Offline: shows the last saved prices with a banner. Hindi / English switch.
  - Size: first download **85 KB gzipped JS + 6.6 KB CSS** (most of it is React); each screen loads on its own (2–3 KB each). It talks to the cloud with plain `fetch` (no 59 KB Supabase library) and contains no owner code (checked: no Dexie, no sync, no owner screens).
  - `scripts/local-cloud.mjs`: a pretend Supabase on this computer (real migrations on PGlite, functions and sign-in) for trying both apps and for browser tests. Not secure; never put it online.
  - `scripts/serve-dist.mjs`: serves the built apps with the same routing as Vercel (`npm run preview`).
  - Tests: new browser test runs both apps against the local cloud (owner sets up, adds items, creates the cloud account, links, turns orders on; customer searches "chawal" / "daal", adds a packed and a loose item, cart total, cart survives reload, owner raises a price → customer's cart says so, offline banner and checkout blocked, orders off banner, Hindi). Totals: **125 unit/SQL tests and 18 browser tests passing.**
  - Left for later on purpose: uploading product photos (the app shows photos if `image_path` is set, otherwise a letter tile; upload screen comes with phase 7 polish), "Notify me when back in stock" (needs a customer account: phase 5), placing the order (phase 3) and scan & pay (phase 4); both show "coming soon" screens.
- **Phase 3, pickup orders end to end (done):**
  - Customer sign-in: every customer gets a guest account automatically (Supabase anonymous sign-in, no password or OTP), kept on the phone and refreshed by itself. **Supabase setting needed: Authentication → Sign In / Providers → "Allow anonymous sign-ins" ON** (README). Plain `fetch`, no Supabase library in the customer app.
  - Checkout: name and 10-digit mobile once, the privacy notice (English/Hindi) with a tick, stored in the cloud with the time, the notice version and a fingerprint of the exact text. Pickup times grouped as Today / Tomorrow / date in Indian time (full slots shown greyed), pay at shop or by UPI when ready (if switched on), a note, then **Place order**. Each cart gets one request id, so a double tap or a retry after a network drop never makes a second order. If a price or stock changed, nothing is saved and the customer goes back to the cart with the reason.
  - Order page: big status, five-step progress, pickup code (4 digits, large) with a QR, pickup time, items with weighed amounts, removed items and substitutes, messages from the shop, total, call the shop, cancel (before packing), agree / cancel when the total went up more than 10%, and "Pay by UPI" + "I have paid" (clearly a claim, the shop checks) once ready. Saved on the phone, so it opens without signal. Updates every 15 seconds while open. "Orders" tab and a card on the home screen for open orders.
  - Owner: **Orders** tab (shown once cloud backup is on) with a red count of new orders. A new order plays a loud three-tone alert twice and vibrates; the app checks every 20 seconds while open. Order screen: customer name and call button, pickup time, payment choice, "says paid by UPI" warning, items in **walking order** (shelf number, then category), notes, "if not available: call/skip". Buttons only for what is allowed next: Accept, Start packing, Mark ready, Customer is here: collect, Change items / weigh, Reject (with a reason the customer sees). Change items: type the weighed amount, lower or remove (0), or pick a substitute from your own item list (charged at today's price); it warns before saving when the total goes more than 10% over what the customer agreed, and the customer must then confirm. Collect: type the pickup code the customer says, cash or UPI → normal bill `CK-YYMMDD-W001` made in the cloud, then pulled to the phone at once (stock goes down like a counter sale). **Pick list** screen: everything to pick for all open orders, added up, shelf by shelf.
  - Decisions: live updates by checking every 15–20 seconds instead of Supabase Realtime for now (works the same on patchy data and needs no extra library; Realtime and web push come with phase 5). The owner screens never show the pickup code: the owner asks the customer for it. The QR on the order holds the order id and code, for owner-side scanning later (phase 7).
  - `scripts/local-cloud.mjs` gained a test-only reset (`POST /__local/reset`), so every browser test starts with an empty cloud.
  - Tests: unit tests for order steps, allowed actions, the 10% rule, slots in Indian time (including near midnight), and the pick list. Browser tests: (1) full pickup: order, owner sees the badge, accepts, weighs 1.2 kg (no question), then 2 kg (+28%, customer must agree, sees the shop's message, agrees), packs, ready, customer sees the code, wrong code refused, right code + cash → bill W001, customer sees "Collected" and the bill number, phone stock 30 → 28 and 20 kg → 18 kg; (2) two customers on the last screen at the same time for the last packets: the second is told "out of stock" and nothing is saved; after the first cancels, the second orders. Totals: **133 unit/SQL tests and 20 browser tests passing.**
  - Size: customer first download 90 KB gzipped (order page with QR is its own 12 KB file, loaded only when opened). Owner first download unchanged (144 KB).
  - Left for later on purpose: push notifications and WhatsApp share (phase 5), reorder / "My usual items" (phase 5), owner scanning the customer's QR (phase 7), reports of online orders (phase 7).
- **Phase 4, scan & pay in store end to end (done):**
  - Migration `0005_self_checkout.sql` (+ down, which restores 0002's `place_order` exactly): a scan & pay bill is no longer refused for "out of stock", because the customer is holding the item in the shop and the phone's stock can lag. Prices are still re-read from the database (a changed price still stops the bill) and the items are still reserved. New `check_scan_token()` answers only yes/no, so the app can say "this QR is old" before the customer scans anything.
  - Customer: opening the poster QR link (`/shop/?in_store=1&t=…`) saves the shop token on the phone (12 hours) and puts "Scan & pay" first on the home screen. **Scan & pay** screen: camera on demand (same scanner as the owner app, beep and vibration; it can also read the shop QR itself), type a barcode, or search items without one; loose items ask for the amount on the weighing label; unknown barcodes say "pay for it at the counter". **Pay** asks for name and phone once (required), sends the phone's location only if the owner switched the location check on (never blocks; 4 seconds at most), then shows the bill: UPI button with the exact amount and the bill number as the note, "I have paid" (with optional UPI reference and an honest note that it is a claim), cancel, and a countdown while items are held. After "I have paid": a **full-screen pass** in the shop colour with the 6-letter bill code, item count, total, time of payment, a live clock with seconds and a moving bar (so an old screenshot is easy to spot), and how long it stays valid. It checks every 5 seconds and turns into "Payment confirmed" (with the bill number) or "could not confirm" with the owner's reason.
  - Owner: Orders → **Scan & pay at the counter** (count of open bills and "says paid"). Bills that say paid come first; type the first letters of the code on the customer's screen to find it. Each card: big code, name and phone, items, total, time and UPI reference, distance from the shop when known, flags. **Money received: verify** asks once more ("Open your UPI app and check that ₹43 arrived") before making the bill (`CK-…-W…`, source self checkout, pulled to the phone at once). **Reject** with a reason the customer sees, **Flag** with a private note. Recently verified (3 hours). **Scan & pay log (7 days)**: every bill with status, bill number, UPI ref, distance, reject reasons and flags, plus today's total per phone number. The Orders badge and loud alert now also fire when a scan & pay customer says they paid.
  - Online shop screen: the **shop QR for posters** (stable until you rotate it) and **today's QR** (changes daily, for a screen at the counter), each with its link. Printable A4 posters remain phase 7. Rotate QR was already there; old links then show "This QR code is old".
  - Friction against abuse, as asked: name and phone required, one open bill per customer, daily value cap per phone (counts unpaid and claimed bills too, changeable in Online shop), rate limits from phase 1, the log, flags, and the owner's explicit "money arrived" check.
  - The camera scanner was split into a text-free view (`src/scanner/ScannerView.tsx`) so the customer app can use it without any owner-app code.
  - Tests: SQL (token check yes/no; buying past the online hold-back in the shop while a changed price still stops it); unit (reading the token from a QR link, rejecting anything else; countdown); browser: (1) poster link → type barcode (unknown refused, known added twice) → search "cheeni" → 500 g sugar → Pay ₹43 → details → UPI link with exact amount → "I have paid" with reference → pass with code → owner badge → finds it by code → verify → customer sees "Payment confirmed"; daily cap stops a second bill; a second customer is rejected with "Payment not received" and sees it; the log shows both; rotating the QR makes the saved one fail; (2) the customer's camera (Chrome fake camera) reads a printed label and adds the item. Totals: **137 unit/SQL tests and 22 browser tests passing.**
  - Size: customer first download 92 KB gzipped; the scan screen is its own 5.5 KB file; the fallback barcode reader (only for phones without a built-in one) loads only when the camera starts. Owner first download unchanged (144.5 KB).
  - Left for later on purpose: a real payment gateway (phase 8: until then "I have paid" stays a claim), printable posters (phase 7).
- **Phase 5, notifications, sharing, reorder and back in stock (done):**
  - Migration `0006_notifications.sql` (+ down): every order event that matters writes a row to a private **outbox** (customer: accepted, ready, refused, closed, payment checked, total went up, order changed; owner: new order, order cancelled, "says paid" for pickup and scan & pay). Writing the row never waits for or fails on sending. Phones save their push address with `save_push_subscription` (address must be https and the keys well formed; the owner's phone is saved as the shop's, anyone else only as a customer with a profile; rate limited). Back-in-stock requests (`add_stock_alert`, 20 open at most, only for public items) are turned into one message each when the item can be ordered again, and marked done. Only the server (service role) can take and mark messages (`push_take` / `push_done`); each message is tried at most 5 times, dead push addresses are removed.
  - Edge Function `supabase/functions/send-push` (Deno, free tier) sends with Web Push. It is woken at once by the database (pg_net, if `private.push_config` is set) and every minute by pg_cron as a backup. Secrets live only in Supabase function secrets: `PUSH_WEBHOOK_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`. `node scripts/make-vapid.mjs` makes the key pair; the public key also goes into `VITE_VAPID_PUBLIC_KEY` for both apps. The words are in `messages.ts` (English and Hindi, unit-tested). **README must cover:** making the keys, `supabase secrets set …`, deploying the function with `--no-verify-jwt`, and the one SQL line to fill `private.push_config` (function URL + the same secret). Without these, nothing breaks: the apps keep checking by themselves.
  - Decision: no Supabase Realtime. A push that arrives while an app is open tells it to refresh at once (service worker → page message); otherwise the 15–20 second checks stay. This works on patchy data, needs no extra library, and costs nothing.
  - Service worker: both apps load `push-sw.js` (shows the notification, focuses or opens the right screen when tapped).
  - Customer: "Turn on notifications" on an open order (iPhone: explains "Add to Home Screen" first, because iPhones only allow notifications for installed apps); **Send to family** (phone's share sheet, or WhatsApp) with order number, pickup time and code; **Order these again** on finished orders (today's prices; weighed amounts and swaps count; says what is not available); **My usual items** at the top of the catalogue (bought in 2 or more orders); **Tell me when it is back** on out-of-stock items (asks name and phone once), and a "Back in stock" card on the home screen that works even without notifications; **Add to home screen** card from the second visit or after an order (Android button, iPhone steps), never again once dismissed. **Google**: "Save my account with Google" on My orders and "Sign in with Google" on a new phone, hidden until `VITE_GOOGLE_AUTH=1`. **README must cover:** Supabase → Authentication → Providers → Google (client id and secret from Google Cloud), Authentication → **"Allow manual linking" ON**, and the customer app's `/shop/orders` address in the allowed redirect URLs.
  - Owner: **Notifications on this phone** at the bottom of Orders; **WhatsApp {customer}** on each order with a ready message for its status (accepted, packing, ready, weigh change). It never includes the pickup code: that stays the customer's proof.
  - Tests: SQL (outbox rows for each kind of event and who gets them; subscriptions for owner vs customer, bad addresses and keys refused, nobody else can see or delete them; only the service role can take/mark messages, right phones per message, dead addresses removed, 5 tries at most; back-in-stock queued once, only when available, remove only your own); unit (message words in English/Hindi and links; order again; usual items; back in stock; key decoding; iPhone detection); browser: (1) two orders → "My usual items", send-to-family link, owner WhatsApp link, cancel → order again → cart, out-of-stock → "Tell me" → owner counts stock and syncs → "Back in stock" card → OK hides it for good; (2) iPhone: install hint only from the second visit, "Not now" hides it. Push delivery itself needs a real push service, so it is checked by hand after setup (README). Totals: **150 unit/SQL tests and 24 browser tests passing.**
  - Two older browser tests were made sturdier (an exact name match now that the WhatsApp link also shows the customer's name; the Bill screen camera sometimes read the test label before the Items tab was tapped).
  - Size: customer first download 97 KB gzipped (was 92), owner unchanged (144.6 KB).
- **Phase 6, legal and privacy (done):**
  - Migration `0007_privacy.sql` (+ down): `submit_complaint` (name, phone and consent needed; own orders only; 5 to 1000 letters; 3 a day per account and per phone), `my_complaints`; owner-only `owner_list_complaints`, `owner_answer_complaint` (audit-logged; the customer gets a notification) and `owner_privacy_log`; `export_my_data` (account, consents, orders, in-store distance and phone type, complaints, back-in-stock requests; logged); `withdraw_consent` (no new orders until accepted again; notifications and open alerts removed); `delete_my_data` (refused while an order is open; then name, phone, order notes, item notes, distance, phone type and complaint text are removed, alerts and notification addresses deleted, consent withdrawn, account closed; bills and amounts stay, as tax law requires; logged). `private.purge_old()` nightly with pg_cron: clears distance and phone type after 90 days, back-in-stock requests 30 days after the customer was told (or after 180 days), old rate-limit counters. Push messages for "new complaint" (owner) and "reply" (customer).
  - Customer: **Shop details & policies** page (business name, address, phone, email, grievance officer; refund policy, the owner's own or a sensible default; full privacy notice; terms of use), all in English and Hindi, filled in from Online shop settings and loaded only when opened. **Help & complaints** (call / WhatsApp the shop, write about an order, payment, item, your data or anything else, see status and the shop's reply). **My account** (details and when you agreed, change details, notifications, Google, download my data as a file, withdraw consent, delete my data with a clear explanation and an "I understand" tick; afterwards everything personal is also cleared from the phone and a fresh guest account starts). Links from the home screen (account icon and footer) and My orders; the consent form links to the full notice.
  - Privacy notice covers, in plain words: who is responsible, what is kept (and what never is: UPI PIN, bank, contacts, photos; only distance from the shop, never the location), why, who else handles it (Supabase in Mumbai, Vercel, Google/Apple for notifications, WhatsApp only when the customer sends something, Google sign-in if used), how long, the rights (access, correction, withdrawal, erasure, nominating someone, all free), the grievance officer and a 7-day aim (90 days at most), the Data Protection Board of India, 18+ only, breach notice, version and date. **README must say: have a lawyer or CA read it once before going live, and fill in business name, email and grievance officer in Online shop.**
  - Owner: Orders → **Complaints & data requests** (count of new ones), each with name and phone (or "Deleted customer"), category, order, age in days (red after 3), and **Answer** (status + reply the customer sees). Below it, the log of data downloads and deletions.
  - Tests: SQL (complaint rules, own order only, owner-only reading and answering, staff refused, customers cannot write the table directly, reply notifies; daily limit; export holds everything about me and nothing about others or costs; withdraw blocks ordering until agreed again; delete refused with an open order, then removes name/phone/notes/complaint text but keeps the bill and amount, the old account can't read or save anything, a new guest account starts clean; nightly clean-up); unit (English and Hindi cover the same topics, shop details and fallbacks, the owner's own policy and officer); browser: policies page, complaint → owner answers → customer sees the reply, download file contents, delete refused with an open order, cancel, delete, nothing personal left on the phone, owner sees "Deleted customer" and both requests in the log. Totals: **160 unit/SQL tests and 25 browser tests passing.**
  - Size: customer first download 99 KB gzipped (the policy text is its own 6 KB file, only when opened), owner unchanged (144.6 KB).
  - Not done on purpose: phone OTP verification (the server is ready for it; it costs money per SMS), and an automatic yearly clean-up of guest accounts that never ordered (they hold no name or phone, so there is nothing personal in them).
- **Phase 7, posters, reports, photos, polish and README (done):**
  - Migration `0008_reports_photos.sql` (+ down): `owner_online_report(from, to)` (owner only; Indian dates; at most 400 days): pickup orders placed / collected / cancelled / rejected / expired / open, sales, average minutes to ready; scan & pay started / verified / rejected / abandoned / open / flagged, sales; customers and returning customers; orders by hour; top 10 items; complaints. `owner_abandoned(days)`: expired pickup orders and abandoned scan & pay carts with name, phone, total and item count (100 at most). Storage bucket `product-images` (public to view, 200 KB, JPEG/WebP only) with rules: only the shop's owner or staff can add, change or remove files, and only inside their own shop's folder. The down file removes the functions and rules but keeps the bucket and photos.
  - **Posters**: More → Online shop → Print posters (A4). "Order from home" and (when scan & pay is on) "Scan & pay" posters, Hindi first then English, big QR, three steps, shop phone and web address. Print-only page layout, one poster per A4 page.
  - **Product photos**: Items → item → Take or choose photo. Shrunk on the phone to at most 400 px and 60 KB (JPEG), uploaded to `{shop}/{item}-{time}.jpg`, old file removed, synced to the customer catalogue. The customer app's service worker keeps photos for 30 days. Shown only with cloud backup on and for items shown in the customer app.
  - **Owner scans the pickup QR**: Orders → "Scan the customer's pickup QR" opens the order, and on a ready order the collect sheet opens with the code filled in. Inside the collect sheet the QR can also be scanned; a QR for another order is refused.
  - **Reports**: "Where sales came from" (counter / online pickup / scan & pay) on the reports home; **Online orders** report (today / week / month) with the numbers above and the **Left behind (last 7 days)** list (abandoned carts).
  - **Accessibility pass**: `tests/e2e/a11y.spec.ts` runs axe (WCAG 2.1 A + AA) on 20 screens of both apps (customer home in English and Hindi, catalogue, product pages, cart, checkout, order, my orders, account, help, policies, scan & pay; owner bill, items, reports, orders, more, online shop, an order). Fixed: the language button's spoken name now starts with the word shown on it; the version line on More had too little contrast.
  - **Speed pass** (Lighthouse 12, mobile, slow 4G, 4× slower CPU): customer home and catalogue both **97 performance, 100 accessibility, 100 best practices, 100 SEO**; first content 1.6 s, largest 2.3–2.4 s, layout shift 0. Changes: the customer app starts connecting to Supabase while its code downloads (preconnect, only when the URL is set), `robots.txt` (customer shop open to search engines, `/admin` not), and the local server (`serve-dist.mjs`) now compresses and caches like Vercel so measurements are fair.
  - `scripts/local-cloud.mjs`: pretend Storage (upload checked by the real storage rules, public download, delete). Test database shim: `storage` schema.
  - **README.md**: written for the owner. Covers Supabase in Mumbai, extensions, running migrations 0001–0008, anonymous sign-ins, Site URL and redirects, environment variables, Vercel (and Cloudflare Pages), connecting the shop app, online shop settings, posters, photos, reports, notifications (keys, secrets, deploying the sender, the `push_config` line), Google sign-in with manual linking, having a lawyer/CA read the policies and filling in the legal details, backups, free-plan limits and the 7-day pause, local trial, tests, and the Lighthouse numbers.
  - Tests: SQL (report counts per status, abandoned list, owner only (staff, customer and visitor refused), storage rules for owner, staff, another shop, customer, visitor, wrong folder and root); unit (sales by source, pickup QR reading, photo size maths); browser: photo upload → shown to the owner and the customer; pickup collected → "Where sales came from" and online report numbers; posters (1 poster when scan & pay is off, 2 with the right QR links when on); accessibility of 20 screens. Totals: **167 unit/SQL tests and 27 browser tests passing.**
  - Size: customer first download 96 KB gzipped, owner 141 KB.
- **Phase 8, payment gateway adapters (done):**
  - Migration `0009_payments.sql` (+ down): `gateway_payments` (one row per attempt: gateway, amount fixed at start, status created / paid / failed / refund_needed / refunded, the gateway's order and payment ids; row level security on, no policies, so only functions touch it) and `orders.paid_online_at`. Customer functions: `payment_start` (own order only; scan & pay while open, pickup only when "pay now" and ready; refuses when the gateway is off or already paid; 12 an hour per account and per phone; tapping again within 30 minutes reuses the same attempt) and `payment_lookup`. Server-only (service role): `payment_attach`, `payment_confirm`, `payment_failed`. `payment_confirm` is safe to repeat; it checks that the amount equals both the attempt and the bill. Scan & pay → bill at once (verified, UPI with the gateway's reference). Pickup → paid online, kept 3 days. Anything else (closed order, wrong amount) → no bill, "refund needed", owner notified. Triggers: the total of a paid order can't change; rejecting, cancelling or expiring a paid order marks it "refund needed". Owner: `owner_online_payments`, `owner_mark_refunded`. Two 0002 functions get thin wrappers (`order_json` adds `online_payment`; `owner_collect_order` records a paid-online order as UPI whatever is tapped); the originals are moved, not changed, and the down file puts them back (tested).
  - Edge Function `supabase/functions/payments` (`index.ts` for Deno, logic in `handler.ts` and `gateways.ts`): `start` (as the customer → `payment_start`; create the order at the gateway; record it as the server; give the phone only public values), `check` (asks the gateway's API whether the order was paid; confirms if so), `webhook/razorpay` (hex HMAC of the raw body with the webhook secret), `webhook/cashfree` (base64 HMAC of timestamp + body with the secret key), `health` (yes/no per gateway, never the keys). Secrets only in Supabase: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_ENV`. Only captured (Razorpay) / SUCCESS (Cashfree) payments count. Deployed with `--no-verify-jwt`; customer calls are still checked by the database with the customer's own token.
  - Customer app: **Pay ₹… online** on the scan & pay bill and on a ready "pay now" pickup order, with the UPI-ID way kept below as "Or pay to the shop's UPI ID". The gateway's script loads from its own site only when tapped. After the window closes the server is always asked (5 tries if the window said success, once if closed). The attempt is remembered on the phone, so coming back from the UPI app re-checks. Messages for not finished, not confirmed yet (with "Check payment again"), test mode, refund. "✓ Paid online" with the payment number.
  - Owner app: Online shop → **Payment company** (Off / Razorpay / Cashfree) with a live "Keys found on the server ✓ / Test keys" check. Orders show **✓ Paid online** (list, order, collect sheet: no cash/UPI choice, "Hand over: already paid ₹…"). Orders → **Online payments** (shown once there are any; red with the number to refund): refunds first with the reason, then recent payments; **I refunded it** with a note. New notifications: "paid online" (pickup) and "refund needed".
  - Local cloud runs the real `handler.ts` (Node `--experimental-strip-types`, so Node 22.6+), with a pretend Razorpay and Cashfree in memory and test-only `/__local/gateway/pay`.
  - README §11: what changes, a fee comparison (own UPI ID ₹0; Razorpay about 2% + GST; Cashfree 0% on UPI by its own page, 1.6–1.95% + GST on cards; with links, and a note that UPI fee rules were changing in late 2026), and step-by-step setup for each company (keys, webhook, automatic capture, secrets, deploy, test, going live).
  - Tests: SQL (scan & pay paid → bill once even when confirmed twice; wrong amount → refund needed + owner notified; cancelled then paid → no bill, owner marks refunded; expired then paid → billed; pickup paid → owner notified, counter bill records UPI with the gateway reference even if "cash" is tapped; only ready "pay now" orders; total of a paid order can't change; reject after payment → refund needed; only the server can confirm, attach or fail; nobody reads the table directly; own orders only; owner-only list; gateway off; rate limit; unknown orders ignored; failed then paid; the down file restores the original functions); unit (HMAC against Node crypto; both signature schemes incl. wrong secret, changed body, changed timestamp; reading both gateways' messages; rupees → paise; what is sent to each gateway and to the phone (no secrets); only captured/SUCCESS counts; sandbox vs production; the handler's start / reuse / refusals / check / webhook / health; new notification words); browser: scan & pay paid online → "Payment confirmed" with bill; a second customer closes the window, cancels, money arrives anyway → owner sees "1 to refund" → marks refunded; pickup: window closed, forged webhook refused (401), coming back says not confirmed, signed webhook → "Paid online", owner hands over without taking money → bill; accessibility of the new screens.
  - Totals: **195 unit/SQL tests and 29 browser tests passing.** Size: customer first download 97 KB gzipped (the Pay online button is its own 2 KB file; the gateway's script only loads when tapped), owner 141 KB.

- **2026-12-13, fix after going live:** "Start cloud backup" failed on the real Supabase project with "UPDATE requires a WHERE clause". Supabase's safeupdate guard refuses an UPDATE/DELETE without WHERE on API calls, even inside a security definer function; PGlite has no such guard, so the tests had missed it. Only `claim_shop` (0001) had one. Migration `0010_claim_fix.sql` (+ down) redefines it with `where one`; no data changes. New `supabase/tests/safeupdate.test.ts` reads the SQL of every function in public and private and fails on any UPDATE/DELETE without WHERE. **197 unit/SQL tests passing.**
