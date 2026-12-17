# Chaman Kirana Stores: shop app and customer app

This folder holds two apps that run in the phone's browser and can be installed on the home screen like normal apps.

| App | Address | Who uses it |
|---|---|---|
| **Shop app** (owner and staff) | `https://your-site/admin/` | You and your staff: billing, items, stock, udhaar (khata), reports, online orders, scan & pay checks. Works with no internet. |
| **Customer app** | `https://your-site/shop/` (the plain site address `https://your-site/` opens this too) | Customers: browse items and prices, order for pickup, or scan & pay inside the shop. |

Both apps use the same cloud database (Supabase), so prices, items and stock are shared. The shop app keeps everything on the phone first and uploads it when there is internet. **Running cost: ₹0 a month** on the free plans described below.

Customers only **pick up** at the shop. There is no delivery.

---

## Contents

1. [What you need](#1-what-you-need)
2. [Set up the cloud database (Supabase)](#2-set-up-the-cloud-database-supabase)
3. [Put the apps online (Vercel)](#3-put-the-apps-online-vercel)
4. [Connect the shop app to the cloud](#4-connect-the-shop-app-to-the-cloud)
5. [Open the online shop](#5-open-the-online-shop)
6. [Posters for the shop](#6-posters-for-the-shop)
7. [Product photos](#7-product-photos)
8. [Reports](#8-reports)
9. [Notifications (optional)](#9-notifications-optional)
10. [Google sign-in for customers (optional)](#10-google-sign-in-for-customers-optional)
11. [Online payments through a payment company (optional)](#11-online-payments-through-a-payment-company-optional)
12. [Legal and privacy: before going live](#12-legal-and-privacy-before-going-live)
13. [Backups, free limits and things to know](#13-backups-free-limits-and-things-to-know)
14. [Trying everything on this computer](#14-trying-everything-on-this-computer)
15. [Tests](#15-tests)
16. [Speed and accessibility results](#16-speed-and-accessibility-results)
17. [Where things are in the code](#17-where-things-are-in-the-code)
18. [Adding stock from a bill photo](#18-adding-stock-from-a-bill-photo)

---

## 1. What you need

- A computer with **Node.js 22.6 or newer** (free from nodejs.org). In this folder, run `npm ci` once to download what the apps need.
- A free **Supabase** account (supabase.com) for the cloud database.
- A free **Vercel** account (vercel.com) to put the apps online. It is already set up for this project at `https://chaman-kirana.vercel.app`.

> Vercel's free "Hobby" plan is meant for personal, non-commercial use. If you want to be strictly within the rules for a shop, **Cloudflare Pages** is also free and allows commercial use. The same build works there; see [section 3](#3-put-the-apps-online-vercel).

---

## 2. Set up the cloud database (Supabase)

You do this once.

1. On supabase.com, create a **new project**.
   - **Region: Mumbai (ap-south-1)**, so data stays in India and the apps are fast.
   - Choose a strong database password and keep it somewhere safe (not in this folder).
2. **Switch on two add-ons** (Database → Extensions): **pg_cron** and **pg_net**.
   - pg_cron runs the timed jobs: expiring old orders, the nightly privacy clean-up, sending notifications.
   - pg_net lets the database wake the notification sender.
3. **Create the tables and rules.** Open **SQL Editor**. For each file below, in this order, open it from `supabase/migrations/`, copy everything into a new query and press **Run**:

   | Order | File | What it adds |
   |---|---|---|
   | 1 | `0001_base.sql` | Cloud copy of the shop app's data, and sync |
   | 2 | `0002_customer.sql` | Customers, orders, pickup slots, scan & pay, security rules |
   | 3 | `0003_schedule.sql` | Old orders expire by themselves |
   | 4 | `0004_default_shop.sql` | The customer app finds your shop by itself |
   | 5 | `0005_self_checkout.sql` | Scan & pay improvements |
   | 6 | `0006_notifications.sql` | Notifications and back-in-stock alerts |
   | 7 | `0007_privacy.sql` | Complaints, download my data, delete my data, nightly clean-up |
   | 8 | `0008_reports_photos.sql` | Online reports, the "left behind" list, product photo storage |
   | 9 | `0009_payments.sql` | Online payments through Razorpay or Cashfree (off until you choose one) |
   | 10 | `0010_claim_fix.sql` | Fixes "UPDATE requires a WHERE clause" when you press **Start cloud backup** |
   | 11 | `0011_owner_gate.sql` | Lets the shop app check which shop owns the cloud, so only the owner account can open it on a new phone |
   | 12 | `0012_abuse_guard.sql` | Spam protection: open-order limits, blocking a customer, and pickup times freed when an order is rejected or cancelled |
   | 13 | `0013_trust.sql` | Customers signed in with Google are trusted more, guests get 1 open order, and customers who miss pickups pay online first |
   | 14 | `0014_membership_pricing.sql` | Member prices and memberships. **Run this before you update the shop app**: the new app waits with syncing until it is there (nothing is lost, changes stay on the phone) |
   | 15 | `0015_members.sql` | Membership fees, requests to join from the customer app, member prices online. **Run this before you update the shop app**, after 14 |
   | 16 | `0016_khata_rules.sql` | Khata rules: shop credit limit, bill day and pay day. **Run this before you update the shop app**, after 15 |
   | 17 | `0017_delivery.sql` | Home delivery, delivery times, customer addresses and helper logins. **Run this before you update the shop app**, after 16. Then upload the notification sender again (section 9, step 4) |
   | 18 | `0018_preorders.sql` | Pre-order items (milk, vegetables), the cutoff time and the purchase list. **Run this before you update the shop app**, after 17 |
   | 19 | `0019_target_income.sql` | Your target income for the membership report. **Run this before you update the shop app**, after 18 |
   | 20 | `0020_bill_scan.sql` | Adding stock from a photo of the supplier's bill: what the app learns about each supplier, drafts, and a private folder for bill pictures. **Back up first, then run this before you update the shop app**, after 19 |

   Every file has a matching `.down.sql` file that undoes it, if ever needed. **Do not run the `.down` files** unless you mean to remove that part (and only after a backup).
4. **Allow customers in without a password.** Authentication → Sign In / Providers → **Allow anonymous sign-ins: ON**. Customers then get a guest account automatically; they only type their name and phone when they order.
5. **Site URL.** Authentication → URL Configuration → **Site URL**: your app address, for example `https://chaman-kirana.vercel.app`. Under **Redirect URLs** add `https://chaman-kirana.vercel.app/**` (the `/**` allows every page of the app). Without it, the email link sent when you create your owner account lands on the home page and does not sign you in.
6. **Copy two values** from Project Settings → API (or "Data API"):
   - **Project URL** (looks like `https://abcd1234.supabase.co`)
   - **anon / public key** (a long text)

   Both are safe to put in the apps: the database rules decide what anyone can see. **Never** copy the `service_role` key into the apps, `.env.local` or Vercel. It stays inside Supabase.

### What the security rules do

- Every table has row-level security switched on, and by default nobody can read anything.
- Customers can read only the public catalogue: name, Hindi name, barcode, category, unit, selling price, MRP, "In stock / Few left / Out of stock", and photo. They **never** see your cost price or exact stock.
- Customers can read and create only **their own** orders, through checked database functions. Prices are always taken from the database, never from the phone.
- You (owner) and staff keep full access to your own shop, as before.
- **The shop app is only for the owner.** The site address opens the customer app; the shop app lives under `/admin/`. Once your shop is in the cloud, a phone that does not already hold your shop (a customer's phone, a new phone, a demo) shows only **Owner sign-in**: no "Set up my shop" and no demo. Only your owner account gets in, and it must then choose a PIN. Your own phone keeps opening with just the PIN, even without internet.
- Signing in to the shop app with any other account (for example a customer's) is refused by the database itself, not only by the app.
- Orders and scan & pay bills are limited per phone and per number (rate limits), and every input is checked on the server.
- Spam orders are held back even from someone who keeps making new guest accounts and typing made-up numbers; see [Spam and bot protection](#spam-and-bot-protection) below.
- These rules are tested with real database queries in `supabase/tests/` (see [section 15](#15-tests)).

### Spam and bot protection

Guest accounts are free to make and phone numbers are not checked, so the app limits what fake orders can do:

- **Regulars and guests.** A *regular* has signed in with Google (see [section 10](#10-google-sign-in-for-customers-optional)) or has collected an order here before. Everyone else is a *guest*. Signing in with email does not count, because anyone can make email accounts.
- **Open orders a regular can have** (usual: 2) and **open orders a guest can have** (usual: 1). Counted by phone number *and* by mobile, so a new number on the same mobile still counts. Collecting or cancelling one makes room. Guests are told they can sign in with Google to order more.
- **Open orders from new customers, all together** (usual: 10). Guests share this limit. A flood of fake orders fills it, not your shop: regulars can still order.
- **Missed pickups → pay first** (usual: after 2). An order you marked ready that the customer never collected is a missed pickup. After 2 in the last 60 days (counted since their last collected order), that customer's next order must be paid online before you see it. They have 20 minutes to pay; then the order, its pickup time and its items are let go. Once paid, it arrives as a normal new order, already paid, and the order screen shows "Did not collect 2 earlier orders". This needs a payment company ([section 11](#11-online-payments-through-a-payment-company-optional)); without one, such customers are asked to order at the shop. Set it to 0 to switch it off. A customer's own "I paid by UPI" never counts as paying first.
- Orders already **paid online** never count towards these limits.
- **Block a customer**: open their order → **Block this customer**. That blocks their phone number and their mobile, and cancels their other open orders (orders already paid online stay). See and undo blocks, and change all four numbers, under More → Online shop → **Spam protection**.
- When you reject an order or the customer cancels it, its pickup time is free again for someone else.

**Bot check at sign-up (recommended once you go live).** This stops a script from making thousands of guest accounts. Most people never see it; Cloudflare shows a tick box only when it is unsure. It is free.

1. Cloudflare dashboard (a free account) → **Turnstile** → **Add widget**. Hostname: your app address without `https://` (for example `chaman-kirana.vercel.app`). Widget mode: **Managed**. You get a **Site key** (public) and a **Secret key**.
2. Vercel → Project → Settings → Environment Variables: add `VITE_TURNSTILE_SITE_KEY` = the site key. **Deploy again** and open both apps once, so they have the new version.
3. Only then: Supabase → Authentication → **Attack Protection** → **Enable CAPTCHA protection** → provider **Turnstile** → paste the **secret key** → Save. From now on Supabase refuses customer sign-ups and your owner sign-in, sign-up and password reset without the check. (Do step 2 first, or nobody can sign up.)
4. Supabase → Authentication → **Rate Limits**: lower **anonymous users** (sign-ups per hour from one internet address) to about **10**.

The secret key goes only into Supabase, never into Vercel or `.env.local`. To switch the check off, turn CAPTCHA protection off in Supabase first, then remove the Vercel variable.

---

## 3. Put the apps online (Vercel)

1. In Vercel → your project → Settings → **Environment Variables**, add:

   | Name | Value | Needed? |
   |---|---|---|
   | `VITE_SUPABASE_URL` | Project URL from step 2.6 | Yes |
   | `VITE_SUPABASE_ANON_KEY` | anon / public key from step 2.6 | Yes |
   | `VITE_VAPID_PUBLIC_KEY` | from [section 9](#9-notifications-optional) | Only for notifications |
   | `VITE_GOOGLE_AUTH` | `1` | Only after [section 10](#10-google-sign-in-for-customers-optional) |

2. Deploy. From this folder: `npx vercel deploy --prod --yes`. Or push to GitHub, if the Vercel GitHub app is connected.

`npm run build` builds both apps: the shop app into `dist/` and the customer app into `dist/shop/`. `vercel.json` already sends the plain site address `/` and `/shop/...` to the customer app, and `/admin/...` to the shop app. It also stops other websites from showing the apps inside their own pages.

**Cloudflare Pages instead:** build command `npm run build`, output folder `dist`, the same environment variables. Then add a `_redirects` file to `public/` with these two lines:

```
/        /shop/            302
/shop/*  /shop/index.html  200
/*       /index.html       200
```

For working on this computer, copy `.env.example` to `.env.local` and fill in the same values. `.env.local` is never uploaded to GitHub.

---

## 4. Connect the shop app to the cloud

On your phone, in the shop app:

1. More → **Backup & cloud** → **Download backup file** (step 1). Keep this file safe; it is a full copy of your shop.
2. Create your **owner account** (email and password), open the email link, then **Upload this shop** (step 2).
3. From now on the phone backs up by itself whenever there is internet. "Sync now" does it at once.

Staff phones sign in with their own accounts. Their role (staff) decides what they can do.

**On a new phone** (or after clearing the browser's data): open `https://your-site/admin/`, sign in with the owner email and password, and choose a PIN. The whole shop comes down from the cloud. If the phone had some other shop's data on it, a backup file of that data is saved first.

**Forgot the owner password?** On the Owner sign-in screen, type the owner email and press **Forgot password?**. Open the emailed link on the same phone and choose a new password. (The link works because of the `/**` redirect URL from step 2.5.)

**Keep the owner password secret, and use a strong one.** Anyone with it can open your shop app.

---

## 5. Open the online shop

More → **Online shop**:

- **Taking pickup orders now**: the main on/off switch. It takes effect at once.
- Opening hours, pickup slot length, packing time, most orders per slot, how many days ahead customers can order, minimum order.
- **Pay now by UPI**: on or off, and the UPI ID to use.
- **Scan & pay in the shop**: on or off, **daily limit per customer** (you can change it any time), how long items are held, optional location check.
- Shop details for the policies page: business name, address, email, grievance officer.
- Announcements and offers shown on the customer home screen.

For each item (Items → item), the **Customer app** section sets: show in the customer app or not, how many to keep back for counter customers, an offer label, and a shelf number (used for the walking-order pick list).

### How a pickup order works

1. Customer orders and chooses a pickup time. You get a loud alert and a red count on **Orders**.
2. **Accept**, then **Start packing**. Weigh loose items or change items if needed. If the total goes up more than 10%, the customer must agree first.
3. **Mark ready**. The customer sees a 4-digit pickup code and a QR.
4. At the counter: Orders → **Scan the customer's pickup QR** (or open the order and type the code the customer says), then choose cash or UPI → **Collect**. A normal bill (`CK-…-W001`) is made and stock goes down, just like a counter sale.

### Home delivery

Off until you switch it on: More → Online shop → **Home delivery**. There you set who can order it, the charge for non-members (₹20 to start; members, grace days included, always free), the delivery times, how many orders fit in one time, and how long before it ordering stops.

1. The customer chooses **Deliver to my home**, types their house number once, and picks a time. Full times are not shown.
2. You accept it, pack it, and press **Mark packed**. Choose who delivers it, then **Out for delivery**.
3. At the door: **Delivered**, with cash or UPI. The bill is made then. Khata is never offered on a delivery.
4. Nobody at home? **Could not deliver** puts it back to Packed, with the reason.

**Helpers** (More → Delivery helpers): make a login for a family member and send them the link, `your-app-address/admin/helper`. They see only the deliveries you gave them: address, phone, items and amount. No costs, reports, khata or other orders. Their list refreshes every 20 seconds while open; there is no notification, so tell them when you give them an order. The page also shows you how much cash to take from each helper today. If Supabase asks new logins to confirm their email, the helper must open that email first.

### Pre-orders (milk, vegetables)

1. Edit the item and switch on **Pre-order only**. Customers can now order it even when you have no stock.
2. The cutoff is in More → Online shop → Pickup orders (8:00 pm to start). An order before it comes the next day; a later one comes one day after that. Days you are closed are skipped.
3. One pre-order item makes the whole order a pre-order: one order, one bill, on that day. The customer pays the price shown when ordering, even if the market price changes.
4. Orders → **To buy for pre-orders** shows how much of each item you need for each day. Accept or reject new orders first. You can send the list on WhatsApp.
5. After buying, press **Bought it: enter the purchase**. The amounts are filled in; type the prices you paid.

The customer can cancel until the cutoff. After it only you can reject the order.

### How scan & pay works

1. Customers scan the poster QR in the shop ([section 6](#6-posters-for-the-shop)), scan item barcodes with their phone camera, and pay by UPI.
2. **"I have paid" is only a claim, not proof.** The customer shows a full-screen pass with a code and a moving clock.
3. Orders → **Scan & pay at the counter**: find the code, **open your own UPI app and check the money arrived**, then **Verify**. Only then is the bill made. Otherwise **Reject** (the customer sees your reason) or **Flag**.
4. Protection against misuse: name and phone are required, one open bill per customer, the daily limit you set, limits on attempts, and the **scan & pay log** (Orders → Scan & pay → log), which you can review any time.

With a payment company switched on ([section 11](#11-online-payments-through-a-payment-company-optional)), customers can instead pay online. The payment is then confirmed automatically: no claim to check, and the bill is made at once.

---

## 6. Posters for the shop

More → Online shop → **Print posters (A4)**.

- **Order from home** poster: QR to the customer app, with steps in Hindi and English, your phone number and the web address.
- **Scan & pay** poster (only when scan & pay is on): QR that opens scan & pay for your shop.
- Choose which ones you want and tap **Print**. On a phone, choose "Save as PDF" and print it at any print shop. Use A4 paper with no scaling ("Actual size" or 100%).
- If someone misuses the scan & pay QR, use **Rotate shop QR** in Online shop. Old posters stop working, so print new ones.

---

## 7. Product photos

Items → open an item → **Take or choose photo**. Cut it to a square. It is made small on the phone first (at most 480 × 480 pixels, about 60 KB), so it uploads fast and stays inside the free storage. Customers see it in the catalogue after the next sync. **Remove photo** deletes it. Without a photo, the customer app shows the first letter of the item name.

Photos are stored in Supabase Storage (bucket `product-images`, created by migration 0008). Only you and your staff can add, change or remove photos; anyone can view them.

---

## 8. Reports

Reports (in the shop app):

- **Membership report**:
  - members today: active, fee late, ended;
  - **how many more members you need** for your target income (₹50,000 a month to start; change it in More → Prices & membership rules → Target income). Only membership fees count. Today's members count at the fee of their own plan, new ones at your cheapest active plan. Members who cancelled do not count, and GST inside the fee is not income;
  - for this month or last month: fees collected, what members saved, sales and margin of members and of everyone else, and of perishables. Perishables are already inside the other two lines, so don't add them;
  - khata today: what customers owe, the limits of active members, and who is overdue.
- **Where sales came from**: counter, online pickup, and scan & pay, with amounts and bill counts. It appears once you have online or scan & pay bills.
- **Online orders** (needs cloud backup), for today, this week or this month:
  - pickup orders placed, collected, cancelled, rejected, expired and still open, sales, and the average time to get an order ready;
  - scan & pay bills started, verified, rejected, abandoned and flagged, with sales;
  - customers, and how many came back;
  - busiest hours and top items;
  - **Left behind (last 7 days)**: orders that expired and scan & pay carts that were abandoned, with name and phone, so you can call if you wish.

---

## 9. Notifications (optional)

Without this step the apps still work: they check for news by themselves every 15–20 seconds while open. With it, you and your customers get phone notifications even when the app is closed (on iPhone, only once the customer adds the app to the home screen).

Do this once, from this folder. You need the free Supabase command-line tool (`npx supabase login`, then `npx supabase link --project-ref YOUR-PROJECT-ID`).

1. Make the key pair: `node scripts/make-vapid.mjs`. It prints a **public** key and a **private** key.
2. Put the **public** key in Vercel (and `.env.local`) as `VITE_VAPID_PUBLIC_KEY`, then deploy again.
3. Make up a long random secret, for example 40 random letters and numbers. Then give Supabase the secrets. These live **only** in Supabase, never in this folder:

   ```
   npx supabase secrets set VAPID_PUBLIC_KEY=the-public-key VAPID_PRIVATE_KEY=the-private-key VAPID_SUBJECT=mailto:your@email.com PUSH_WEBHOOK_SECRET=your-random-secret
   ```

4. Upload the sender: `npx supabase functions deploy send-push --no-verify-jwt`
5. Tell the database where the sender is. In SQL Editor, run (with your project id and the same secret):

   ```sql
   insert into private.push_config (function_url, secret)
   values ('https://YOUR-PROJECT-ID.supabase.co/functions/v1/send-push', 'your-random-secret')
   on conflict (id) do update set function_url = excluded.function_url, secret = excluded.secret;
   ```

6. If pg_net was not switched on before step 2.3, run the last block of `0006_notifications.sql` again (the one that starts with `-- Backup: try sending every minute`).
7. Test it: Orders → **Notifications on this phone** → on. Place a test order from another phone; you should get a notification.

---

## 10. Google sign-in for customers (optional)

This lets a customer keep their orders when they change phones, and makes them a *regular* for spam protection: more than one open order, and never held back when many new customers order at once (see [Spam and bot protection](#spam-and-bot-protection)).

1. In Google Cloud Console, create an OAuth client (type "Web application"). Add the redirect address Supabase shows you on its Google provider page.
2. Supabase → Authentication → Sign In / Providers → **Google**: on, and paste the client id and secret.
3. Supabase → Authentication → **Allow manual linking: ON** (so a guest account can be joined to Google).
4. Supabase → Authentication → URL Configuration → Redirect URLs: `https://your-site/**` covers it (from step 2.5).
5. Vercel: add `VITE_GOOGLE_AUTH` = `1`, deploy again. "Save my account with Google" then appears on My orders.

---

## 11. Online payments through a payment company (optional)

**Without this step**, customers pay by UPI straight to your UPI ID (no fee), and you check each payment in your UPI app ("I have paid" is only a claim).

**With a payment company** (Razorpay or Cashfree), customers tap **Pay ₹… online** and pay by UPI, card or net banking in the company's own payment window. The company tells the app when the money has really arrived, so there is nothing to check by hand:
- **Scan & pay:** the bill is made at once. The customer sees "Payment confirmed" and can leave.
- **Pickup ("pay now" orders):** the order shows **✓ Paid online** to you and the customer. At the counter you only check the pickup code; the button says "Hand over: already paid".
- The old way (pay to your UPI ID + "I have paid") stays below as a second choice.
- The phone never decides that something is paid. Only the payment company does: the server checks the company's signed message, or asks the company itself. A forged "paid" message is refused.
- If money arrives for an order that was cancelled, rejected, expired, or for the wrong amount, **no bill is made**. You get a notification, and Orders → **Online payments** shows it under **Refund these**. Refund it from the company's dashboard, then tap **I refunded it**.
- Once an order is paid online, its total can't be changed.

### Fees (December 2026; check the company's pricing page before signing up)

| | Your own UPI ID (no company) | Razorpay | Cashfree |
|---|---|---|---|
| Fee on UPI payments | ₹0 | About 2% + 18% GST (≈ ₹2.36 on ₹100) | Its UPI page says 0% on UPI for payment-gateway merchants |
| Cards, net banking, wallets | not possible | About 2% + GST | About 1.6–1.95% + GST |
| Setup or yearly fee | none | none | none |
| Money reaches your bank | at once | usually 2 working days | usually 1–2 working days |
| Checking payments | you, by hand | automatic | automatic |
| Pricing page | | [razorpay.com/pricing](https://razorpay.com/pricing/) | [cashfree.com/payment-gateway-charges](https://www.cashfree.com/payment-gateway-charges/) |

Both companies run offers for new shops (for example, no fee for the first months up to a limit). **India's rules on fees for UPI were changing in late 2026**; one change that was reported is a small fee on some UPI payments above ₹2,000. Check the current rules and the company's current price before deciding. For a kirana shop where almost everyone pays by UPI, the **UPI line** is the one that matters most.

### Set it up (once)

You need the Supabase command-line tool, as in [section 9](#9-notifications-optional) (`npx supabase login`, `npx supabase link …`). Both companies need your KYC first: PAN, bank account and shop details. Your app already has the pages they ask for: contact details, terms, privacy and refund policy, at `https://your-site/shop/legal`.

**Razorpay**
1. On razorpay.com, sign up and finish KYC. Start in **Test mode**.
2. Account & Settings → **API Keys** → Generate. You get a **Key Id** (`rzp_test_…`) and a **Key Secret**.
3. Account & Settings → **Webhooks** → Add new webhook:
   - URL: `https://YOUR-PROJECT-ID.supabase.co/functions/v1/payments/webhook/razorpay`
   - Secret: make up a long random one
   - Events: `order.paid`, `payment.captured`, `payment.failed`
4. Account & Settings → **Payment capture**: **automatic**. Otherwise payments stay "authorised" and Razorpay returns them to the customer.
5. Give the keys to Supabase (they live only there, never in this folder or on Vercel):
   ```
   npx supabase secrets set RAZORPAY_KEY_ID=rzp_test_... RAZORPAY_KEY_SECRET=... RAZORPAY_WEBHOOK_SECRET=the-webhook-secret
   ```

**Cashfree**
1. On cashfree.com, sign up and finish KYC. Start in the **Test (sandbox)** environment.
2. Developers → **API Keys**: copy the **App ID** and **Secret Key**.
3. Give the keys to Supabase:
   ```
   npx supabase secrets set CASHFREE_APP_ID=... CASHFREE_SECRET_KEY=...
   ```
   For real money later, add `CASHFREE_ENV=production` with the live keys. The webhook address is sent with every payment, so there is nothing else to set. If Cashfree asks you to whitelist your website, add your app address.

**Then, for either one**
1. Upload the payment service: `npx supabase functions deploy payments --no-verify-jwt`
2. In the shop app: More → Online shop → **Payment company** → choose it. It should say **Keys found on the server ✓** and, while you test, **Test keys: no real money moves**. Then **Save**.
3. Try it: make a scan & pay bill or a "pay now" pickup order from your own phone and pay with the company's test details. Their test pages list them, for example Razorpay's test UPI ID `success@razorpay`.
4. **Going live:** make live keys in the company's dashboard (for Razorpay, also add the webhook again in Live mode). Set them with `npx supabase secrets set …` as above, then deploy again. The Online shop screen stops saying "Test keys".

To switch it off, choose **Off** in Online shop. Customers then go back to paying your UPI ID.

---

## 12. Legal and privacy: before going live

The customer app has a privacy notice, terms of use and a refund policy in English and Hindi, written for India's data protection law (DPDP Act 2023). It also has: consent with a tick before the first order, "download my data", "withdraw consent", "delete my data", and a complaints page with your replies.

**Before you open to customers:**

1. Ask a **lawyer or CA to read the privacy notice, terms and refund policy once.** They are a careful starting point, not legal advice. Customers can see them at `/shop/legal`.
2. In More → Online shop → shop details, fill in your **legal business name**, **address**, **email**, and the **grievance officer** (name, phone, email). Usually that is you.
3. Answer complaints within 7 days: Orders → **Complaints & data requests**. Items older than 3 days turn red.

What is kept and for how long:

- Distance from the shop and phone type for scan & pay: removed after 90 days.
- Back-in-stock requests: removed 30 days after the customer was told.
- When a customer deletes their data, their name, phone and notes are removed. **Bills and amounts stay**, because tax law requires it.

---

## 13. Backups, free limits and things to know

- **Back up regularly.** More → Backup & cloud → **Download backup file**, at least once a week, and keep copies off the phone (Google Drive, email to yourself). Before any change to the cloud database (a new migration), take a backup first.
- **Supabase free plan pauses a project after 7 days with no activity.** A shop that syncs every day never pauses. If it does pause, open supabase.com and press **Restore**; nothing is lost. The phone keeps working offline meanwhile.
- **Free plan limits** (well above a single kirana shop): 500 MB database, 1 GB file storage (about 15,000 product photos, or 6,500 pages of supplier bills, or a mix), 50,000 monthly users, 500,000 function calls a month for notifications. The Supabase dashboard shows your usage.
- **Supabase's free plan has no automatic daily backups you can download**, which is why your own backup file matters.
- The customer app works on slow data and shows the last saved prices when offline, but **ordering needs internet**.
- No SMS OTP: the system is ready for it, but SMS costs money per message, so customers are identified by name and phone they type, plus their guest or Google account.
- Without a payment company ([section 11](#11-online-payments-through-a-payment-company-optional)), UPI payments are checked by you in your UPI app.

---

## 14. Trying everything on this computer

You can try both apps without a Supabase account, using a pretend cloud that keeps everything in memory (lost when you stop it). **Never put the pretend cloud online.** It is not secure.

```
npm run cloud:local
```

In a second window, set the two values in `.env.local`:

```
VITE_SUPABASE_URL=http://127.0.0.1:54321
VITE_SUPABASE_ANON_KEY=local-anon-key
```

Then `npm run build` and `npm run preview`, and open `http://localhost:4173/` (shop app) and `http://localhost:4173/shop/` (customer app).

For quick changes: `npm run dev` (shop app) and `npm run dev:customer` (customer app on port 5174).

---

## 15. Tests

| Command | What it checks |
|---|---|
| `npm run typecheck` | The code has no type mistakes |
| `npm test` | 440 quick tests: money and stock maths, sync, reports, messages, and **the database security rules with real queries** (`supabase/tests/`: the real migration files run on a real Postgres engine (PGlite) as a visitor, guest, customer, another customer, staff and owner) |
| `npm run test:e2e` | 56 full runs in a real browser (Pixel 7 size, Indian time). They cover both apps against the pretend cloud: billing, stock, khata, pickup orders, scan & pay (also with a fake camera), online payments (with a pretend Razorpay), notifications, privacy, posters, photos, reports, supplier bills from photo to stock, and an **accessibility check of every main screen** |

The first `test:e2e` needs `npx playwright install chromium` once.

---

## 16. Speed and accessibility results

Lighthouse (Google's page checker), mobile phone, slow 4G and a slow phone CPU, against the built customer app (December 2026):

| Page | Performance | Accessibility | Best practices | SEO | First content | Largest content |
|---|---|---|---|---|---|---|
| Customer home `/shop/` | 97 | 100 | 100 | 100 | 1.6 s | 2.4 s |
| Catalogue `/shop/catalogue` | 97 | 100 | 100 | 100 | 1.6 s | 2.3 s |

- The customer app's first download is about 100 KB (compressed). Each screen loads only when opened, and it works offline after the first visit.
- The shop app's first download is about 145 KB.
- Every main screen of both apps passes the automatic accessibility check (WCAG 2.1 AA rules: contrast, labels, button names, language) in `tests/e2e/a11y.spec.ts`.
- Buttons are at least 48 pixels tall and text is large, for older eyes and cheap phones.

---

## 17. Where things are in the code

| Folder / file | What is there |
|---|---|
| `src/features/` | Shop app screens (billing, items, stock, khata, reports, orders, settings) |
| `src/features/billscan/` | Supplier bills: camera, cropping, reading, checking |
| `src/lib/bill*.ts` | The rules that turn the words on a bill into items, without any screen |
| `tests/eval/` | Measures reading and speed on your own sample bills (`npm run eval:bills`, `npm run eval:speed`). The samples stay on this computer |
| `src/customer/` | Customer app screens |
| `src/sync/` | Phone ↔ cloud sync |
| `src/db/` | The phone's own database (Dexie) |
| `supabase/migrations/` | Cloud database: tables, rules and functions (each with a `.down.sql`) |
| `supabase/tests/` | Tests of the database rules with real queries |
| `supabase/functions/send-push/` | Notification sender |
| `supabase/functions/payments/` | Online payments: Razorpay and Cashfree, signature checks |
| `scripts/local-cloud.mjs` | Pretend Supabase for this computer and tests |
| `scripts/serve-dist.mjs` | Serves the built apps the way Vercel does |
| `PLAN.md`, `DATA_MODEL.md`, `CUSTOMER_PLAN.md` | The plans and the full progress log |

---

## 18. Adding stock from a bill photo

Stock → **New purchase** → **Add from bill photo**, or **Upload bill** for a picture or PDF from WhatsApp. The phone itself reads the bill. Bill pictures and text are never sent to another company, and there is nothing to pay per bill.

**Nothing changes in your stock until you tap the last button, "Save and add to stock".** Until then the bill waits under **Unfinished bills** and you can close the app at any time.

### Take a good photo

- Photograph the bill **before you tick the items with a pen**. A number under a pen mark cannot be read.
- Put the bill flat, in good light, without your own shadow on it. Go close, so the bill fills the frame.
- One photo for each page: **Photo of next page**. Put only one bill in each scan.
- Drag the four corners to the corners of the bill. The writing must run from left to right; use **Turn** if it does not.
- A PDF from the supplier is better than a photo of a printout.

### Check and correct

1. Tap **Read the bill**.
2. Check the supplier, the bill number and the total at the top. A supplier the app knows is filled in by itself.
3. Look at the lines. Each one shows a picture of that line on the paper, so you can compare. **Lines that need you are marked**; the button at the bottom takes you to the next one.
4. To correct a line: **Edit** changes quantity, unit, rate, amount or MRP. **Choose** or **Change** picks the right item. You can also leave a line out or add one that is missing.
5. If the bill is in cases or boxes, the app asks once how many pieces are in one.
6. The total of the lines must match the total of the bill. If they differ, the app shows by how much.
7. Choose paid, paid a part, or not paid. Then **Save and add to stock**.

The app warns you if a bill with this number from this supplier is already saved.

### A new item from a bill

- If an item is not in your list, tap **New item** on its line. Then **Set up new items** goes through them one by one: scan the barcode, take a photo, and check name, MRP and price.
- No barcode on the packet? Let the app make one. Its stickers are then waiting under Items → **Print labels**.
- No time now? **Finish later** adds the stock and keeps the item hidden from the online shop. It waits under Stock → **Needs details**.
- The selling price starts as the MRP. Members pay your cost price. The last price you paid, including GST, is your cost price.

### How the app learns

It remembers a correction when you save the bill, separately for each supplier:

- which of your items a printed name means, so you choose it only once;
- how many pieces are in a case or box;
- where the columns are on that supplier's bills, and their GST number.

If it learned something wrong, correct it on the next bill; the new answer replaces the old one. All of this stays in your own shop's data.

### When it cannot be read: type it

It cannot read **handwriting**. Badly crumpled, torn, faded or blurry bills, and numbers under pen marks, often fail too. The app then says "Couldn't read this bill" and opens the typing screen **with the photo at the top**. You can also choose **Type it yourself** at any time. To make typing quick:

- **Scan and count:** open the camera beside "Add item", scan an item, type the quantity, scan the next one. An unknown barcode opens "Add new item".
- **Often bought from …** lists what this supplier usually brings, with the last quantity and cost. Tap to add.
- **Repeat last purchase** fills in the whole last purchase of this supplier; you only change the quantities.
- What you type is saved as you go, also without a photo.

A photo of the bill can always be added: while typing, or later on the saved purchase. A photo added later is not cropped or straightened.

### Cancel a purchase that was a mistake

Stock → Purchases → open it → **Cancel this purchase**, and choose a reason. The stock goes out again, and the money owed, the cash paid and the cost price go back. The purchase stays in the list, marked "Cancelled"; nothing is ever deleted. To enter it correctly, tap **Enter this purchase again** and change what was wrong.

- If some of it is already sold, the app warns you, and the stock of that item goes below zero.
- If that day's cash is already closed, the closing stays as you saved it.
- Do not use this for goods you send back to a supplier.

### Use it without internet

The reader is downloaded once, the first time you use it: about 4.5 MB for English, 1.4 MB more for Hindi. To do it beforehand on Wi-Fi: More → **Bill reader** → **Download**. Opening PDFs needs up to 0.7 MB more, downloaded with the first PDF. After that, photos, reading, checking and saving all work without internet. The pictures are uploaded to your cloud later.

Choose Hindi only if the item names on your bills are printed in Hindi. It is slower and reads English bills a little worse.

### How well it works, and how long it takes

Measured on your 12 sample pages with 108 items. The app was improved on these same pages, so expect **worse results on bills from other suppliers**.

| | Right |
|---|---|
| Items found | 108 of 108 |
| Quantity | 103 |
| Rate | 103 |
| Amount | 107 |
| Cost price worked out from them | 102 |
| Lines the app marked as "right" by itself | 99, and none of those 99 was wrong |

The other lines are marked for you to check. Which of *your* items a line means was only tested against a made-up item list, so the first bill of each supplier needs the most corrections.

Time for one page, average of the 12 pages:

| | Cropping or opening the PDF | Reading |
|---|---|---|
| A laptop | about 1 second | about 4 seconds |
| A laptop slowed down to a sixth of one processor core, as a stand-in for a cheap phone | about 8 seconds | about 26 seconds |

**No real phone has been measured yet.** One photo uses about 200 MB of the phone's memory for a short time; 12 pages at once used about 900 MB in total. On a cheap phone, scan one bill at a time.

### Space for the pictures

- The cloud keeps a smaller copy of each page. On the 12 sample pages it was **about 150 KB a page** (the largest 200 KB, the limit is about 250 KB).
- The free 1 GB holds about **6,500 pages**. With 5 pages a day that is about 270 MB a year, so more than 3 years, shared with your product photos.
- The database itself grows very little: a bill is a few KB of text.
- On the phone, a page being checked takes about 1.4 MB. This is freed when you save the bill or throw it away. The small copy stays on the phone for 90 days after it is safely in your cloud.
- Bill pictures are in a private folder that only your owner account can open. **They are not inside the backup file** from More → Backup & cloud.
