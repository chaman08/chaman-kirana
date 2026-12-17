# Add stock from a bill photo: plan

Status: **approved 17 Dec 2026. All 8 phases are built and tested on this computer. The live database has not been touched.**

There is no ARCHITECTURE.md in this project. `PLAN.md`, `DATA_MODEL.md` and README section 17 do that job, and this plan follows them.

## 1. What your 12 sample bills showed

`OCR SAMPLE .pdf` has 12 scanned pages from 6 suppliers and no text layer, so every page needs OCR.

I ran plain Tesseract.js on all 12 pages on this laptop, with no parser and no special cleanup. I turned the sideways pages by hand. The count below is how many of the 108 line amounts came out exactly right.

| Long edge of image | Automatic page mode | Single block mode |
|---|---|---|
| 2000 px | 50 of 108 | 65 of 108 |
| 2800 px | 62 of 108 | 79 of 108 |
| 3500 px | 75 of 108 | 78 of 108 |

Reading took 2 to 3 seconds a page on the laptop. A cheap phone will be slower, and that is not measured yet.

This is only a starting point and covers one number per line. It does not yet say how many whole lines would be right.

What this changes:

| What I saw | What the app will do |
|---|---|
| 2000 px, the top of the range in your request, reads fewer amounts than a larger image | Choose the size by measurement on your bills. Use a smaller size only if the phone runs short of memory |
| 10 of 12 pages are sideways | Turn the page automatically, with a manual rotate button |
| Decimal points vanish: `470.03` is read as `47003`, `56.00` as `5600` | Put the point back when the column has 2 decimals **and** the line's arithmetic agrees. Otherwise flag it |
| Your pen ticks cross out quantities (VS bill 3984: 6 of 18 amounts read in single block mode) | Work out a missing quantity from amount ÷ rate and mark it "worked out, please check". Advice for you: take the photo **before** ticking the bill |
| Table lines are read as `\|` or stray letters | Try removing ruled lines before OCR, and keep that step only if it scores better |
| Flipkart/Walmart items take 4 to 6 printed rows (freight, fees, offers) | Group those rows into one item and ignore the zero rows |
| Vikash prints the rate **per case** but the quantity in pieces: 2149.71 ÷ 264 × 24 = 195.43 | Try each way of reading the rate and keep the one where the arithmetic works |
| Krishna prints quantity as `0/36` (cartons/pieces) | Read it as cartons and pieces, using the PK column |
| Narayani sells in "Patta" and "Box" | Ask once how many pieces that is, then remember it |
| Vikash uses two different bill designs with one GSTIN | Remember more than one layout per supplier |
| The VS "estimate memo" has no GSTIN | Recognise that supplier by name |
| Pages 1, 2 and 4 come from three different Walmart invoices, each with its other page missing | Warn when pages in one scan have different invoice numbers, or when "Total from Page 01" shows a page is missing |

## 2. What I will reuse

- **Purchases:** `createPurchase`, the supplier ledger, `recordMovement` and cost history. Bill scan will extend the same save path, so there is only one way to add stock.
- **New purchase screen:** stays as it is. It gains the two new buttons and the manual shortcuts.
- **Phone database and sync queue:** new tables join the same queue and work offline the same way.
- **Scanner, internal CK codes, label printing, name search** (it already handles Hindi and Hinglish sounds), photo shrinking and the Open Food Facts lookup.
- **English and Hindi text,** loaded only with the screen that needs it.

## 3. What I will add

| Part | What it does |
|---|---|
| Capture | Camera guide, torch, retake, several pages, 4-corner crop, rotate, straighten. No OpenCV |
| PDF | pdf.js. Uses real text if the PDF has it, otherwise turns pages into images |
| OCR | Tesseract.js in a background worker: one page at a time, progress, cancel, time limit, shut down afterwards |
| Parser | Plain rules, no AI. Finds columns, rebuilds lines, checks the arithmetic |
| Matcher | Size-aware matching plus what it learned from your corrections |
| Review | One card per line with a picture of that bill row, autosaved |
| Setup wizard | Barcode, photo and price for new items, one by one |
| Manual ways | Photo pinned while typing, scan and count, frequent items, repeat last purchase |
| Evaluation script | Measures the whole pipeline on your real bills |

**Download size.** The scanner is fetched only on first use: about **4.5 MB** for English (language data 2.9 MB, OCR engine 1.5 MB, compressed). PDF support adds about 0.5 MB, only when you open a PDF. I will measure Hindi before offering it. All of it is served from your own site. By default Tesseract.js fetches these files from a public CDN, and I will switch that off.

**PaddleOCR experiment:** left out for now. I will look at it only if Tesseract's measured results are not good enough.

## 4. Where I suggest changing your request

1. **Invoice number.** `purchases` already has `invoice_no`. A second `invoice_number` column would leave two places to look, so I will use the existing one.
2. **Invoice date is a new column.** The existing `purchase_date` decides which day's cash closing a cash payment belongs to. Putting an old bill date there would change an old day's cash. So `purchase_date` stays the day you record it, and `invoice_date` is what the bill says.
3. **Void is a separate record.** Saved purchases can never be edited, on the phone or in the cloud. A void will be a new row pointing at the purchase, plus reversing stock movements.
4. **Line totals are saved as printed.** 36 packs for ₹163.64 is ₹4.5456 each. Rounded to ₹4.55, it adds up to ₹163.80. Saving the printed total keeps the supplier ledger exact.
5. **Cost price changes need care.** Your member prices are worked out from cost, so a misread cost would change what members pay. Any cost change will be shown on the card and must pass your review.
6. **User-Agent for Open Food Facts.** Browsers do not let a web app set this. I will send the app's name in the web address instead, which carries nothing about you or the shop. Only the barcode is sent.

## 5. Database changes, in plain words

One migration, `0020_bill_scan.sql`, with an undo file. It only adds things. Nothing existing is changed or removed.

**New tables.** Owner only, protected by the same rules as purchases today:

| Table | What it remembers |
|---|---|
| `purchase_documents` | Which bill pictures belong to which purchase |
| `purchase_voids` | Which purchase was voided, when and why |
| `supplier_item_aliases` | "This supplier's *GD CASHW MRP 10/-* is my Good Day Cashew ₹10", and how often you confirmed it |
| `supplier_layout_profiles` | Where the columns are on each supplier's bills |
| `product_pack_conversions` | "1 case = 24 pieces" for a product |
| `draft_purchase_scans` | Unfinished reviews |
| `product_barcode_cache` | Open Food Facts answers, so each barcode is asked once |

**New columns on existing tables.** All optional, so old rows stay valid:

| Table | New columns |
|---|---|
| `products` | needs details, average cost, brand, HSN |
| `purchases` | invoice date, source (manual or bill scan), tax total, round off |
| `purchase_items` | text on the bill, quantity and unit as printed, pieces per unit, MRP, GST %, batch, expiry, free item |
| `suppliers` | GSTIN |

**New private storage folder** `purchase-bills`. Only the owner can open it. Product photos are public, and bills must not be.

**Kept on the phone only:** original photos until you confirm, and raw OCR text, deleted after 30 days.

**Order when going live.** Take a backup, run the SQL, then put the new app online. If the app goes first, sync waits until the SQL is run. Nothing is lost while it waits.

> **Before applying anything to live data:** in the app, go to More → Backup & cloud and save a backup file. Also take a copy of the Supabase database. I will remind you again at that point and will not run it myself.

## 6. Risks

| Risk | What I will do |
|---|---|
| A wrong guess gets into stock | Nothing is saved until Confirm. Doubtful fields are marked, and the footer shows the gap to the printed total |
| A wrong number still passes the checks | It can happen. The row picture sits beside every line so you can compare |
| Cheap phone runs out of memory | One page at a time, worker closed after each scan, smaller image as a fallback. Tested on a throttled profile, then on your phone |
| OCR files download for everyone | The app currently stores every script for offline use. These files must be excluded, and a test will check that |
| Half-finished items appear in your online shop | See question 4 |
| Photos taken offline | They wait on the phone and upload later. They are not in the JSON backup until uploaded |
| 1 GB free storage | I will measure the real size per bill and show what is used |
| Suppliers' phone numbers and bank details in the samples | The PDF stays on this computer, out of GitHub and Vercel. Automatic tests will use made-up bills |

## 7. Phases

I will stop after each one, with tests run, a commit and steps to check on your phone.

1. Migration, phone tables, aliases, pack conversions, drafts
2. Capture, crop, straighten, PDF
3. OCR worker and offline download
4. Parser, evaluation script, first honest results table
5. Matching and supplier memory
6. Review, confirm and save
7. New items, barcodes, photos, wizard, Needs details list
8. Manual ways, repeat purchase, void, speed, README

For phase 4 I will write down the correct answers for your 12 pages and ask you to check them. Good extra samples would be a WhatsApp PDF, a photo taken before ticking, and complete multi-page bills.

## 8. Rules I will follow unless you say otherwise

- A void means "entered by mistake". The purchase stops counting in stock, the supplier ledger and cash. You can void even if some stock was sold, with a warning.
- Goods sent back to a supplier are not a void and are not part of this work.
- Stock is counted in the unit you sell, usually pieces.
- Free items add stock at zero cost and do not change the item's last cost.

## 9. Your decisions (17 Dec 2026)

1. **Cost includes GST.**
2. **Last cost** decides profit and member prices. The average cost is only shown.
3. **A new item's selling price is the MRP.** Members pay cost price. This is the automatic member price the app already has: cost, rounded up to the next 50 paise or rupee, and for perishables cost plus your margin. If the bill shows no MRP, the app suggests cost + 10% and you can change it.
4. **New items stay hidden from the online shop** until their details are complete.

## 10. Changes made while building

- **Drafts:** saved on the phone at every change, and sent to the cloud with the regular sync instead of at every key press.
- **Two phones:** if both learn the same thing while offline, they end up with one shared row. The newer one wins.

### Phase 2: photo, crop, straighten, PDF

- **Pictures stay on the phone.** The photos of an unfinished bill are not sent to the cloud. On a second phone the unfinished bill is listed, but its photos are missing and the app says so.
- **Limit:** 20 pages per bill.
- **Page size:** cleaned pages are at most 2800 pixels on the long side. At 2000 pixels a trial reader found clearly fewer amounts on the sample bills. Each page takes about 1 MB on the phone (original and cleaned picture) until the bill is finished or thrown away.
- **Trial reading, not the final result:** Tesseract found 84 of the 108 line amounts on the cleaned sample pages exactly, using its "sparse text" setting (78 with the "single block" setting). This was on a laptop, with no correction and no sum checks yet. Phase 4 will measure this properly.
- **Sideways pages** are turned automatically. The app cannot yet tell an upside-down page: page 3 of the samples came out upside down. It is fixed by hand with "Adjust corners" and "Turn". Solved in phase 3.
- **PDF with real text** (12 words or more on a page): the words are taken from the file, so there are no reading mistakes. All 12 sample pages are scans, so this was tested only with a made-up PDF.
- **Time:** the 12-page sample PDF took 12.5 seconds on a laptop. Not measured on a phone yet.
- **Download:** the bill screen adds about 10 KB to the app. The PDF reader (0.56 MB compressed, plus up to 0.15 MB for some scanned files) is downloaded only when the first PDF is opened, and works offline after that.

### Phase 3: reading the words

- **Reader:** Tesseract.js 7 (free, open source, Apache licence), served from our own site. Bills are read on the phone and sent to nobody.
- **Download:** 4.5 MB once, only when the owner taps "Read the bill" or downloads it under More → Bill reader. Hindi is 1.4 MB more. Afterwards it works without internet.
- **Result in the real app on the 12 sample pages (laptop):** 81 of the 108 line amounts exactly right. This is raw reading, without corrections, sum checks or sorting into items. The earlier trial outside the app found 84.
- **Scanned PDFs** are now opened at 3600 pixels before cleaning. At 2800 the app found only 74.
- **English or Hindi + English:** in the trial outside the app, on the same pages, English found 84 at 3.0 seconds a page, and both together found 79 at 5.4 seconds. English is the default. None of the sample bills has printed Hindi item names, so reading Hindi has not been measured.
- **Upside-down pages:** the right way up, the reader is sure of 54 to 94% of the longer words; upside down, 4 to 31%. Below 42% the page is read again the other way up and the better one is kept. Page 3 is now turned by itself.
- **"Hard to read"** is shown below 60%. Of the samples only page 10 gets it (12 of 18 amounts right).
- **Weakest pages:** 1 and 2 (Walmart, very small print): 3 of 10 amounts.
- **Time:** 12 pages in 45 to 47 seconds on a laptop, 3.9 seconds a page. A phone will be slower; not measured yet. A page stops after 3 minutes with a message.
- **Text** that was read is deleted from the phone after 30 days. It can be read again from the picture. "What was read on this page" is visible to everyone for now, so it can be checked; phase 6 will limit it to testing.

### Phase 4: from words to a list of items

- **How it works:** plain rules, no AI. The app looks for the columns where quantity × rate = amount, so it does not need readable headings. The same sum puts back lost decimal points and works out a quantity under a pen tick.
- **"Right" needs proof.** A line gets a green tick only if its sum works out. One sum can settle only one unknown number. A corrected amount also needs the total of the bill to agree. Everything else is marked "Not sure. Compare with the bill."
- **Result in the real app on the 12 sample pages (laptop),** compared with answers typed from the pictures by hand:

| What | Right |
|---|---|
| Items found | 108 of 108, none invented |
| Quantity and amount both right | 102 of 108 (94%) |
| Marked right by the app | 99 of 108; none of them wrong |
| Quantity | 103 of 108 |
| Rate | 103 of 108 |
| Amount | 107 of 108 |
| GST % | 69 of 69 |
| MRP | 81 of 85 |
| Item name (mostly readable) | 103 of 108 |
| HSN | 61 of 69 |
| Supplier | 12 of 12 |
| Bill number | 11 of 12 |
| Date | 11 of 11 |
| Total of the bill | 8 of 10 |
| GST number | 8 of 10 |
| Tax total | 6 of 8 |

- **This result flatters the app.** The rules were tuned on these same 12 pages, from 7 suppliers. Expect less on bills from new suppliers.
- **The tick can be wrong.** To test it, 1 in 100 digits on these pages was changed at random: 1 to 2 in 100 ticked lines were then wrong. The difference between the items and the total of the bill is therefore always shown.
- **Known mistakes:** page 9's bill number is read as A008650 instead of A006650. Page 2's total is misread, and its first page is missing. Page 11's total is taken as 680 instead of 682, because the "Two" in the amount in words was not read with the rest.
- **Time:** sorting the words takes about 30 ms a page on a laptop, after 4 seconds for reading it.
- **Measure again:** `npm run eval:bills` reads the 12 pages in the real app and writes the table to `tests/fixtures/bills-private/result.txt`. It only works on the computer that has the private samples.
- **On the screen:** "What I found on this bill" appears once every page has been read. It is only to look at; nothing is saved to stock.

### Phase 5: which item is it, and remembering

- **How it works:** plain rules, no AI. Names are compared word by word and by groups of three letters, with the Hindi and English words the search already knows. Size must agree: "Parle-G 800 g" never matches "Parle-G 56 g".
- **Three results:** found (picked for you), maybe (up to three to choose from), or not in your list yet.
- **Result on the 108 item lines of the 12 sample pages, read in the real app,** with nothing remembered yet:

| What | Lines |
|---|---|
| Right item picked | 55 |
| Not picked, but the right item is offered first | 33 |
| Not in the list, and the app says so | 7 |
| In the list, but not offered first | 13 |
| Wrong item picked, or an item offered for something not in the list | 0 |

- **This result flatters the app.** The shop list used here (about 115 items) is made up, because the real list is not on this computer. It was written by the same hand as the rules. The real list is longer and its names are different, so wrong picks are possible.
- **Memory helps most.** When the choices from one reading of these pages were used on another reading of the same pages, 93 of 108 lines were recognised from memory. One was wrong: a name read only as "5.00". Names with fewer than three letters are no longer remembered.
- **What is remembered now:** your own choice, at once, for that supplier. Choosing "It is a new item" forgets an earlier choice. The app's own guesses will be remembered only when you press Confirm (phase 6).
- **Suppliers:** recognised on 12 of 12 pages, by GST number and also by name alone. An unknown supplier can be added with one tap.
- **Where the columns are:** the app can use the column positions of a supplier's earlier bills to settle a doubt. They will be saved at Confirm (phase 6), so this does nothing yet. On the undamaged sample pages it changed nothing. With random digits changed, it gave fewer wrong ticks, but little fewer when it had learned only from other pages.
- **Time:** 20 lines against 3,000 items takes about 0.4 seconds on a laptop. Not measured on a phone.

### Phase 6: check, correct, save

- **One card per line:** the cut-out picture of that line, the item, quantity, cost, MRP, selling price and expiry. Tap the picture to enlarge it, tap "Edit" for everything else. "What I found on this bill" from phase 4 is replaced by this.
- **Save stays off** until every line has an item, a quantity and an amount. Closing the app loses nothing.
- **Warnings** for: a rate far from last time, MRP below cost, an unusual quantity, a sum that does not work out, the same item twice, an expiry date that is close, a bill total that does not match, and a bill that is already saved.
- **Saving is all or nothing**, and works without internet: purchase, stock, last and average cost, confirmed prices, new items, payment, pictures, and what the app learned (names, pack sizes, columns, the supplier's GST number if it was empty).
- **New items** are created hidden from the online shop and marked "needs details". The list of them, barcodes and photos come in phase 7.
- **Pictures of a saved bill:** at most 1200 pixels and aimed at 250 KB a page, in the shop's own private cloud folder. The phone's copy is removed 90 days after it was sent.
- **Rate per case:** some suppliers print the rate for a case next to the number of pieces. The app then goes by the amount, not by the rate.
- **Quantity and rate swapped:** 12 x 65.00 and 65.00 x 12 give the same sum, so the sum cannot show this mistake. Without headings, the column printed with paise is now taken as the rate. A bill that prints neither headings nor paise can still be read the wrong way round.
- **Reading, measured again on the same 12 pages:** quantity 103, amount 107, cost 102 of 108; 99 lines marked right, none wrong. Choosing the item: unchanged. These are still the pages the rules were tuned on.
- **Size:** the bill screen is now 30 KB compressed.
- **Tests:** 417 unit tests and 53 browser tests pass, all with made-up bills. All 12 sample pages also opened in the screen: 108 cards, and one correction took about 0.2 seconds on a laptop. Not measured on a phone.
- Undoing a saved purchase (void) came in phase 8.

### Phase 7: new items, barcodes, photos, "Needs details"

- **"Set up new items"** on the bill goes through the new items one by one: barcode, photo, name, brand, category, MRP, selling price, online or not. Every item can be left for later.
- **Done or later:** "Done" makes the item complete, and visible in the online shop unless that is switched off. "Finish later" adds the stock anyway, keeps the item hidden online, and lists it under Stock → Needs details.
- **Before the bill is saved:** this happens while the bill is being checked, so a barcode that the shop already knows shows that the "new" item is an old one. One tap then uses the old item and no double is made. From "Needs details" this is not possible any more; the app only says which item has the barcode.
- **Barcode:** scan, type, or make our own CK code. A typing mistake is noticed by the check digit. Own codes put stickers on the "Print labels" list, one for each piece; loose goods get one. That list is now remembered on the phone until it is emptied.
- **Looking up a barcode:** Open Food Facts, then Open Products Facts, then Open Beauty Facts. Only the barcode number and a general app name are sent, at most one question a second. Every answer is kept, also "not known", so a barcode is asked only once. "Data from Open Food Facts" is shown with every suggestion. How many of the shop's items are known there has not been measured.
- **Photos:** cut to a square of at most 480 pixels, WebP, aimed at 60 KB. The original is not kept. The phone keeps the small photo and uploads it when there is internet. Photos from Open Food Facts are named as such in the customer app too, because their licence asks for it.
- **Category and brand** are guessed from words in the name and from what the shop already has. They are only a first guess and are marked so.
- **Also changed:** the photo button on an item now has the same square cut and works without internet. The item form has a "Brand" box when editing.
- **Size:** about 9 KB compressed more, loaded only with these screens.
- **Tests:** 431 unit tests and 54 browser tests pass. The lookup was tested with made-up answers; by hand I only checked that the real sites answer a web page. Photos were tested with made-up pictures, not with a phone camera.

### Phase 8: typing by hand, repeat, cancel, speed

- **Cancel a purchase:** adds a "void" next to the purchase and stock movements that take the goods out again. It stops counting in stock, money owed, the day's cash, cost history, usual quantities and the double-bill warning. Cost, MRP, selling price and expiry date go back, unless something else set them since; the average is worked out again. The ids are made from the purchase, so two phones cancelling it offline do it once. A day's closing that was already saved is not changed. What was learned from the bill, and new items made with it, stay.
- **"Couldn't read this bill":** shown when reading fails, when no item is found, or when most words are unreadable. If nothing at all was found, the typing screen opens by itself with the photo at the top. "Type it yourself" is there at any time.
- **Typing** is now saved as an unfinished bill too, with or without a photo. New: items this supplier often brings, repeat last purchase, enter a purchase again, a new item without leaving the screen, a warning for a bill number that is already saved.
- **Photo for any purchase:** while typing (cropped and straightened), or later on the saved purchase (as it is).
- **Speed, 12 sample pages, per page:** laptop 1.1 s opening and 3.7 s reading. With a sixth of one processor core: 8.2 s and 26.4 s. Browsers cannot slow down the part that reads, so the processor was limited from Windows. It is a stand-in, not a phone.
- **Memory:** one 12-megapixel photo adds about 200 MB to the app; all 12 pages at once came to about 900 MB.
- **App size (compressed), whole feature:** every start of the app loads 161.6 KB instead of 157.0 KB. The stock screens grew from 4.8 to 12.8 KB, and the bill screen itself (30 KB) loads only when it is opened.
- **Downloads:** nothing of the reader is loaded before it is used. First use 4.5 MB (Hindi 1.4 MB more), PDFs 0.56 MB (up to 0.15 MB more).
- **Kept pictures:** 148 KB a page on average, the largest 201 KB.
- **Tests:** 440 unit tests and 56 browser tests pass.
- **Not tested:** a real phone (camera, keyboard with the photo at the top, speed), and real handwriting. The test uses drawn scribbles. Real handwriting may give a few nonsense lines instead of none; then tap "Type it yourself".
