/**
 * Owner: online pickup orders. List (new / waiting / packing / ready), one order (accept, reject, weigh and
 * change items, substitute, pack, ready, collect with the pickup code → normal bill), and a pick list.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, Route, Switch, useLocation } from 'wouter';
import { db } from '../../db/db';
import type { Product } from '../../db/types';
import { registerStrings, useI18n, type TFn } from '../../i18n/i18n';
import { addDays, istDate } from '../../lib/dates';
import { formatINR, type Milli, type Paise } from '../../lib/money';
import { effectiveQty, isDelivery, istTime, needsConfirmation, ownerActions, parsePickupQr, type Order, type OrderItem, type OrderStatus } from '../../lib/orders';
import { formatQty, parseQty, qtyToInput } from '../../lib/qty';
import { displayName, listCategories, searchProducts } from '../../services/productService';
import { getLink, syncNow } from '../../sync/engine';
import { refreshOwnerOrders } from '../../sync/orderWatch';
import { currentSession, friendlyError, supabaseCloud } from '../../sync/supabaseCloud';
import { Chips } from '../../ui/inputs';
import { Scanner } from '../../scanner/Scanner';
import { Button, Card, Field, PageHeader, SectionTitle, Sheet } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { DeliverSheet, FailedSheet, slotLabel } from './DeliveryParts';
import { useOwnerOrders, upsertOwnerOrder } from './orderStore';
import { itemsInWalkOrder, pickList, type ShelfInfo } from './pickList';
import { ScanPayLog, ScanPayPage } from './ScanPayPages';
import { ComplaintsPage } from './ComplaintsPage';
import { PurchaseListPage } from './PurchaseListPage';
import { OnlinePaymentsPage } from './OnlinePaymentsPage';
import { whatsappLink } from '../billing/receipt';
import { useApp } from '../../app/AppContext';
import { disablePush, enablePush, pushState, type PushState } from '../../lib/push';

registerStrings({
  'or.title': 'Online orders',
  'or.needCloud': 'Online orders come through your cloud. Switch on cloud backup first.',
  'or.goCloud': 'Open Backup & cloud',
  'or.none': 'No open orders right now.',
  'or.new': 'New: accept or reject',
  'or.waiting': 'Waiting for the customer to agree',
  'or.working': 'Accepted and packing',
  'or.ready': 'Ready for pickup',
  'or.updated': 'Updated {time}',
  'or.refresh': 'Refresh',
  'or.pickList': 'Pick list',
  'or.items': '{n} items',
  'or.f.show': 'Show',
  'or.pre': 'Pre-order',
  'or.buy': 'To buy for pre-orders',
  'or.buyN': '{n} items tomorrow',
  'or.f.all': 'All ({n})',
  'or.f.pickup': 'Pickup ({n})',
  'or.f.slot': '🛵 {slot} ({n})',
  'or.f.none': 'No open orders here.',
  'or.packed': 'Packed: give to someone and send',
  'or.out': 'Out for delivery',
  'or.delivery': '🛵 Home delivery',
  'or.st.out_for_delivery': 'Out for delivery',
  'or.d.ready': 'Packed',
  'or.d.collected': 'Delivered',
  'or.d.expired': 'Not delivered (closed)',
  'or.readyPacked': 'Mark packed',
  'or.send': 'Out for delivery',
  'or.payDoor': 'Pays at the door, cash or UPI',
  'or.fee': 'Delivery charge',
  'or.feeFree': 'Free delivery (member)',
  'or.helper': 'Who delivers it',
  'or.helperMe': 'Me',
  'or.helperAdd': 'Add family members in More → Delivery helpers',
  'or.helperTag': 'With {name}',
  'or.helperNone': 'Not given to anyone',
  'or.delivered': 'Delivered. Bill {no} made.',
  'or.wa.d.ready': 'Namaste {name}, your order {no} from {shop} is packed. We will bring it {slot}. Total {total}.',
  'or.wa.d.out_for_delivery': 'Namaste {name}, your order {no} from {shop} is on the way. Please keep {total} ready, cash or UPI.',
  'or.paidClaim': 'Says paid by UPI{ref}: check your UPI app',
  'or.payAtShop': 'Pays at the shop',
  'or.payUpi': 'Will pay by UPI when ready',
  'or.st.placed': 'New',
  'or.st.accepted': 'Accepted',
  'or.st.packing': 'Packing',
  'or.st.awaiting_confirmation': 'Waiting for customer',
  'or.st.ready': 'Ready',
  'or.st.collected': 'Collected',
  'or.st.rejected': 'Rejected',
  'or.st.cancelled': 'Cancelled by customer',
  'or.st.expired': 'Not collected (expired)',
  'or.st.awaiting_prepayment': 'Waiting for advance payment',
  'or.noShows': 'Did not collect {n} earlier orders',
  'or.prepayWait': 'This customer must pay online first because of missed pickups. The order becomes New once paid; nothing to do until then.',
  'or.call': 'Call {name}',
  'or.note': 'Customer note: {note}',
  'or.itemNote': 'Note: {note}',
  'or.ifCall': 'If not available: call',
  'or.ifSkip': 'If not available: skip',
  'or.shelf': 'Shelf {n}',
  'or.removed': 'Removed',
  'or.instead': 'Instead of {name}',
  'or.total': 'Total',
  'or.loose': 'Has loose items: weigh them and enter the real weight (Change items).',
  'or.accept': 'Accept',
  'or.reject': 'Reject',
  'or.pack': 'Start packing',
  'or.readyBtn': 'Mark ready',
  'or.edit': 'Change items / weigh',
  'or.collect': 'Customer is here: collect',
  'or.rejectTitle': 'Reject this order?',
  'or.reason': 'Reason (the customer sees this)',
  'or.r.stock': 'Items not available',
  'or.r.closing': 'Shop closing early',
  'or.r.busy': 'Too busy right now',
  'or.r.contact': 'Could not reach the customer',
  'or.rejectGo': 'Reject order',
  'or.editTitle': 'Change items',
  'or.editHint': 'Enter the weighed amount, lower a quantity, remove an item (0), or give a substitute at today\'s price.',
  'or.qtyFor': 'Amount of {name}',
  'or.substitute': 'Substitute',
  'or.subFor': 'Substitute for {name}',
  'or.subSearch': 'Search item',
  'or.subQty': 'Amount',
  'or.subAdd': 'Use this item',
  'or.message': 'Message to the customer (optional)',
  'or.newTotal': 'New total {total}',
  'or.needsOk': 'More than 10% above what the customer agreed ({old}). They must confirm before you continue.',
  'or.saveEdit': 'Save changes',
  'or.collectTitle': 'Collect order {no}',
  'or.code': 'Pickup code the customer tells you',
  'or.scanQr': 'Scan the customer\'s pickup QR',
  'or.qrNot': 'That is not a pickup QR. Ask for the QR on the customer\'s order screen.',
  'or.qrOther': 'This QR is for a different order.',
  'or.payWith': 'Paid with',
  'or.cash': 'Cash',
  'or.upi': 'UPI',
  'or.collectGo': 'Collect {amount} and make bill',
  'or.collected': 'Collected. Bill {no} made.',
  'or.bill': 'Bill {no}',
  'or.history': 'History',
  'or.allPick': 'Everything to pick for {n} open orders',
  'or.pickNone': 'Nothing to pick.',
  'or.complaints': 'Complaints & data requests',
  'or.complaintsOpen': '{n} new',
  'or.paidOnline': '✓ Paid online {amount}',
  'or.paidOnlineRef': 'Confirmed by {gateway}, ref. {ref}. Nothing to take at the counter.',
  'or.refund': 'Online payment needs a refund: {problem}',
  'or.collectPaid': 'Hand over: already paid {amount}',
  'or.payments': 'Online payments',
  'or.paymentsRefund': '{n} to refund',
  'or.push.title': 'Notifications on this phone',
  'or.push.hint': 'Get a buzz for new orders and payments even when the app is closed.',
  'or.push.on': 'Turn on',
  'or.push.isOn': 'Notifications are on for this phone.',
  'or.push.off': 'Turn off',
  'or.push.denied': 'Notifications are blocked. Allow them for this site in the browser settings.',
  'or.push.ios': 'On iPhone, add this app to the Home Screen first (Share → Add to Home Screen), then open it from there.',
  'or.push.failed': 'Could not turn on notifications.',
  'or.wa': 'WhatsApp {name}',
  'or.wa.accepted': 'Namaste {name}, your order {no} from {shop} is accepted. We will message you when it is ready.',
  'or.wa.packing': 'Namaste {name}, we are packing your order {no} from {shop}.',
  'or.wa.ready': 'Namaste {name}, your order {no} from {shop} is ready for pickup. Total {total}. Please bring your pickup code.',
  'or.wa.awaiting_confirmation': 'Namaste {name}, after weighing your order {no} comes to {total}. Please open the app and say yes or no.',
  'or.wa.other': 'Namaste {name}, this is {shop} about your order {no}.',
  'or.inOrders': 'For {orders}',
  'or.noShelf': 'No shelf number',
  'or.done': 'Done',
  'or.scanPay': 'Scan & pay at the counter',
  'or.scanCount': '{n} open, {paid} say paid',
  'or.block': 'Block this customer',
  'or.blockTitle': 'Block {name} ({phone})?',
  'or.blockHint': 'They will not be able to place online orders with this phone number or from this mobile. Their open orders are cancelled (orders already paid online are kept). You can unblock them in More → Online shop.',
  'or.blockReason': 'Why (only you see this)',
  'or.blockGo': 'Block customer',
  'or.blockDone': 'Blocked. {n} open orders cancelled.',
}, {
  'or.title': 'ऑनलाइन ऑर्डर',
  'or.needCloud': 'ऑनलाइन ऑर्डर आपके क्लाउड से आते हैं। पहले क्लाउड बैकअप चालू करें।',
  'or.goCloud': 'बैकअप और क्लाउड खोलें',
  'or.none': 'अभी कोई खुला ऑर्डर नहीं।',
  'or.new': 'नए: स्वीकार या मना करें',
  'or.waiting': 'ग्राहक की हाँ का इंतज़ार',
  'or.working': 'स्वीकार और पैकिंग',
  'or.ready': 'पिकअप के लिए तैयार',
  'or.updated': '{time} अपडेट',
  'or.refresh': 'ताज़ा करें',
  'or.pickList': 'निकालने की सूची',
  'or.items': '{n} सामान',
  'or.f.show': 'दिखाएँ',
  'or.pre': 'प्री-ऑर्डर',
  'or.buy': 'प्री-ऑर्डर के लिए ख़रीदना है',
  'or.buyN': 'कल के लिए {n} सामान',
  'or.f.all': 'सभी ({n})',
  'or.f.pickup': 'पिकअप ({n})',
  'or.f.slot': '🛵 {slot} ({n})',
  'or.f.none': 'यहाँ कोई खुला ऑर्डर नहीं।',
  'or.packed': 'पैक: किसी को दें और भेजें',
  'or.out': 'डिलीवरी के लिए निकले',
  'or.delivery': '🛵 घर तक डिलीवरी',
  'or.st.out_for_delivery': 'डिलीवरी के लिए निकला',
  'or.d.ready': 'पैक',
  'or.d.collected': 'पहुँचा दिया',
  'or.d.expired': 'नहीं पहुँचा (बंद)',
  'or.readyPacked': 'पैक हो गया',
  'or.send': 'डिलीवरी के लिए भेजें',
  'or.payDoor': 'दरवाज़े पर देंगे, नकद या UPI',
  'or.fee': 'डिलीवरी शुल्क',
  'or.feeFree': 'मुफ़्त डिलीवरी (सदस्य)',
  'or.helper': 'कौन पहुँचाएगा',
  'or.helperMe': 'मैं',
  'or.helperAdd': 'परिवार के लोगों को और → डिलीवरी सहायक में जोड़ें',
  'or.helperTag': '{name} के पास',
  'or.helperNone': 'किसी को नहीं दिया',
  'or.delivered': 'पहुँचा दिया। बिल {no} बना।',
  'or.wa.d.ready': 'नमस्ते {name}, {shop} से आपका ऑर्डर {no} पैक है। हम {slot} लाएँगे। कुल {total}।',
  'or.wa.d.out_for_delivery': 'नमस्ते {name}, {shop} से आपका ऑर्डर {no} रास्ते में है। कृपया {total} तैयार रखें, नकद या UPI।',
  'or.paidClaim': 'कहते हैं UPI से दिया{ref}: अपना UPI ऐप देखें',
  'or.payAtShop': 'दुकान पर देंगे',
  'or.payUpi': 'तैयार होने पर UPI से देंगे',
  'or.st.placed': 'नया',
  'or.st.accepted': 'स्वीकार',
  'or.st.packing': 'पैकिंग',
  'or.st.awaiting_confirmation': 'ग्राहक का इंतज़ार',
  'or.st.ready': 'तैयार',
  'or.st.collected': 'ले गए',
  'or.st.rejected': 'मना किया',
  'or.st.cancelled': 'ग्राहक ने रद्द किया',
  'or.st.expired': 'नहीं ले गए (समय ख़त्म)',
  'or.st.awaiting_prepayment': 'पहले पेमेंट का इंतज़ार',
  'or.noShows': 'पहले के {n} ऑर्डर नहीं ले गए',
  'or.prepayWait': 'पिछले ऑर्डर न लेने की वजह से इस ग्राहक को पहले ऑनलाइन पेमेंट करना होगा। पेमेंट होते ही ऑर्डर नया बनेगा; तब तक कुछ नहीं करना।',
  'or.call': '{name} को कॉल करें',
  'or.note': 'ग्राहक का नोट: {note}',
  'or.itemNote': 'नोट: {note}',
  'or.ifCall': 'न हो तो: कॉल करें',
  'or.ifSkip': 'न हो तो: छोड़ दें',
  'or.shelf': 'शेल्फ़ {n}',
  'or.removed': 'हटाया',
  'or.instead': '{name} की जगह',
  'or.total': 'कुल',
  'or.loose': 'खुला सामान है: तौलकर असली वज़न डालें (सामान बदलें)।',
  'or.accept': 'स्वीकार करें',
  'or.reject': 'मना करें',
  'or.pack': 'पैकिंग शुरू',
  'or.readyBtn': 'तैयार है',
  'or.edit': 'सामान बदलें / तौलें',
  'or.collect': 'ग्राहक आ गए: दें',
  'or.rejectTitle': 'यह ऑर्डर मना करें?',
  'or.reason': 'कारण (ग्राहक को दिखेगा)',
  'or.r.stock': 'सामान नहीं है',
  'or.r.closing': 'दुकान जल्दी बंद',
  'or.r.busy': 'अभी बहुत भीड़ है',
  'or.r.contact': 'ग्राहक से बात नहीं हुई',
  'or.rejectGo': 'ऑर्डर मना करें',
  'or.editTitle': 'सामान बदलें',
  'or.editHint': 'तौला हुआ वज़न डालें, मात्रा कम करें, सामान हटाएँ (0), या आज के दाम पर दूसरा सामान दें।',
  'or.qtyFor': '{name} की मात्रा',
  'or.substitute': 'दूसरा दें',
  'or.subFor': '{name} की जगह',
  'or.subSearch': 'सामान खोजें',
  'or.subQty': 'मात्रा',
  'or.subAdd': 'यह सामान दें',
  'or.message': 'ग्राहक के लिए संदेश (ज़रूरी नहीं)',
  'or.newTotal': 'नया कुल {total}',
  'or.needsOk': 'ग्राहक ने जो माना ({old}) उससे 10% से ज़्यादा। आगे बढ़ने से पहले ग्राहक को हाँ करनी होगी।',
  'or.saveEdit': 'बदलाव सेव करें',
  'or.collectTitle': 'ऑर्डर {no} दें',
  'or.code': 'ग्राहक का बताया पिकअप कोड',
  'or.scanQr': 'ग्राहक का पिकअप QR स्कैन करें',
  'or.qrNot': 'यह पिकअप QR नहीं है। ग्राहक के ऑर्डर वाले स्क्रीन का QR माँगें।',
  'or.qrOther': 'यह QR किसी दूसरे ऑर्डर का है।',
  'or.payWith': 'पेमेंट',
  'or.cash': 'नकद',
  'or.upi': 'UPI',
  'or.collectGo': '{amount} लें और बिल बनाएँ',
  'or.collected': 'दे दिया। बिल {no} बना।',
  'or.bill': 'बिल {no}',
  'or.history': 'इतिहास',
  'or.allPick': '{n} खुले ऑर्डर का सारा सामान',
  'or.pickNone': 'निकालने को कुछ नहीं।',
  'or.complaints': 'शिकायतें और डेटा अनुरोध',
  'or.complaintsOpen': '{n} नई',
  'or.paidOnline': '✓ ऑनलाइन भुगतान हो गया {amount}',
  'or.paidOnlineRef': '{gateway} ने पक्का किया, नंबर {ref}। काउंटर पर कुछ नहीं लेना।',
  'or.refund': 'ऑनलाइन पेमेंट लौटाना है: {problem}',
  'or.collectPaid': 'सामान दें: {amount} पहले ही मिल चुका',
  'or.payments': 'ऑनलाइन पेमेंट',
  'or.paymentsRefund': '{n} लौटाने हैं',
  'or.push.title': 'इस फ़ोन पर सूचनाएँ',
  'or.push.hint': 'ऐप बंद होने पर भी नए ऑर्डर और भुगतान की सूचना मिलेगी।',
  'or.push.on': 'चालू करें',
  'or.push.isOn': 'इस फ़ोन पर सूचनाएँ चालू हैं।',
  'or.push.off': 'बंद करें',
  'or.push.denied': 'सूचनाएँ बंद हैं। ब्राउज़र सेटिंग में इस साइट के लिए चालू करें।',
  'or.push.ios': 'iPhone पर पहले ऐप को होम स्क्रीन पर जोड़ें (Share → Add to Home Screen), फिर वहीं से खोलें।',
  'or.push.failed': 'सूचनाएँ चालू नहीं हुईं।',
  'or.wa': '{name} को WhatsApp',
  'or.wa.accepted': 'नमस्ते {name}, {shop} से आपका ऑर्डर {no} मंज़ूर हो गया है। तैयार होने पर बताएँगे।',
  'or.wa.packing': 'नमस्ते {name}, {shop} पर आपका ऑर्डर {no} पैक हो रहा है।',
  'or.wa.ready': 'नमस्ते {name}, {shop} से आपका ऑर्डर {no} तैयार है। कुल {total}। कृपया अपना पिकअप कोड साथ लाएँ।',
  'or.wa.awaiting_confirmation': 'नमस्ते {name}, तौल के बाद आपका ऑर्डर {no} {total} का हुआ। कृपया ऐप खोलकर हाँ या ना बताएँ।',
  'or.wa.other': 'नमस्ते {name}, {shop} से आपके ऑर्डर {no} के बारे में।',
  'or.inOrders': '{orders} के लिए',
  'or.noShelf': 'शेल्फ़ नंबर नहीं',
  'or.done': 'हो गया',
  'or.scanPay': 'काउंटर पर स्कैन-पेमेंट',
  'or.scanCount': '{n} खुले, {paid} ने पेमेंट बताया',
  'or.block': 'इस ग्राहक को ब्लॉक करें',
  'or.blockTitle': '{name} ({phone}) को ब्लॉक करें?',
  'or.blockHint': 'वे इस फ़ोन नंबर से या इस मोबाइल से ऑनलाइन ऑर्डर नहीं दे पाएँगे। उनके खुले ऑर्डर रद्द हो जाएँगे (ऑनलाइन भुगतान वाले ऑर्डर रहेंगे)। अनब्लॉक: और → ऑनलाइन दुकान।',
  'or.blockReason': 'क्यों (सिर्फ़ आपको दिखेगा)',
  'or.blockGo': 'ग्राहक को ब्लॉक करें',
  'or.blockDone': 'ब्लॉक हो गया। {n} खुले ऑर्डर रद्द हुए।',
});

const money = (p: Paise) => formatINR(p, { hideZeroPaise: true });
const qty = (i: Pick<OrderItem, 'unit' | 'is_loose'>, q: Milli) => formatQty(q, i.unit);
const name = (i: Pick<OrderItem, 'name_en' | 'name_hi'>, lang: 'en' | 'hi') => displayName(i, lang);

function slotText(t: TFn, o: Order): string {
  return slotLabel(t, o.slot_start, o.slot_end);
}

/** A delivery's "ready" is Packed and its "collected" is Delivered. */
const statusText = (t: TFn, s: OrderStatus, delivery: boolean) =>
  t(delivery && (s === 'ready' || s === 'collected' || s === 'expired') ? `or.d.${s}` : `or.st.${s}`);

function StatusChip({ s, delivery }: { s: OrderStatus; delivery: boolean }) {
  const { t } = useI18n();
  const cls = s === 'placed' ? 'bg-accent text-black' : s === 'ready' ? 'bg-green-100 text-green-900'
    : s === 'awaiting_confirmation' ? 'bg-amber-100 text-amber-950' : 'bg-brand-light text-brand-dark';
  return <span className={`rounded-full px-2 py-0.5 text-sm font-bold ${cls}`}>{statusText(t, s, delivery)}</span>;
}

/** Shelf number and category for each product, from this phone's own item list. */
function useShelves(): Map<string, ShelfInfo> {
  const [m, setM] = useState(new Map<string, ShelfInfo>());
  useEffect(() => {
    void (async () => {
      const [products, cats] = await Promise.all([db().products.toArray(), listCategories()]);
      const c = new Map(cats.map((x) => [x.id, x]));
      setM(new Map(products.map((p: Product) => {
        const cat = p.category_id ? c.get(p.category_id) : undefined;
        return [p.id, { shelf_no: p.shelf_no ?? null, category: cat?.name_en ?? '', category_order: cat?.sort_order ?? Number.MAX_SAFE_INTEGER }];
      })));
    })();
  }, []);
  return m;
}

/** Cloud linked and signed in? Otherwise show how to switch it on. */
function useCloudReady(): 'loading' | 'ready' | 'needCloud' {
  const [s, setS] = useState<'loading' | 'ready' | 'needCloud'>('loading');
  useEffect(() => {
    void (async () => setS((await getLink()) && (await currentSession()) ? 'ready' : 'needCloud'))();
  }, []);
  return s;
}

export default function OrdersRoutes() {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const cloud = useCloudReady();
  if (cloud === 'loading') return <div className="p-6 text-center">{t('common.loading')}</div>;
  if (cloud === 'needCloud') {
    return (
      <div className="px-3">
        <PageHeader title={t('or.title')} />
        <Card className="flex flex-col gap-3"><p>{t('or.needCloud')}</p>
          <Button icon="cloud" onClick={() => navigate('~/admin/more/cloud')}>{t('or.goCloud')}</Button></Card>
      </div>
    );
  }
  return (
    <Switch>
      <Route path="/" component={OrdersList} />
      <Route path="/pick" component={PickListPage} />
      <Route path="/buy" component={PurchaseListPage} />
      <Route path="/scan" component={ScanPayPage} />
      <Route path="/scan/log" component={ScanPayLog} />
      <Route path="/complaints" component={ComplaintsPage} />
      <Route path="/payments" component={OnlinePaymentsPage} />
      <Route path="/:id">{(p) => <OrderDetail id={p.id} />}</Route>
    </Switch>
  );
}

/** A pickup QR scanned on the orders list: the order opens with its code filled in. */
let scannedCode: { orderId: string; code: string } | null = null;

function OrdersList() {
  const { t } = useI18n();
  const { orders, scan, at, error } = useOwnerOrders();
  const scanWaiting = (scan ?? []).filter((o) => o.status === 'payment_claimed').length;
  const [, go] = useLocation();
  const [scanning, setScanning] = useState(false);
  const [scanErr, setScanErr] = useState('');
  useEffect(() => { void refreshOwnerOrders(); }, []);
  const [complaints, setComplaints] = useState<number | null>(null);
  useEffect(() => { void supabaseCloud.rpc<unknown[]>('owner_list_complaints', { p_status: 'open' }).then((l) => setComplaints(l.length)).catch(() => undefined); }, []);
  // Online payments (owner only): shown once there is any, with a count of refunds to do.
  const [pays, setPays] = useState<{ n: number; refund: number } | null>(null);
  useEffect(() => {
    void supabaseCloud.rpc<{ needs_refund: number; items: unknown[] }>('owner_online_payments', { p_days: 30 })
      .then((r) => setPays({ n: r.items.length, refund: r.needs_refund })).catch(() => undefined);
  }, []);
  // how many different things to buy for tomorrow's pre-orders
  const [buy, setBuy] = useState(0);
  useEffect(() => {
    void supabaseCloud.rpc<{ day: string; items: unknown[] }[]>('owner_purchase_lists')
      .then((l) => setBuy(l.find((x) => x.day === addDays(istDate(), 1))?.items.length ?? 0)).catch(() => undefined);
  }, [at]);
  // "All", "Pickup", and one button per delivery time that has open orders
  const [show, setShow] = useState('all');
  const open = orders ?? [];
  const deliveries = open.filter(isDelivery).sort((a, b) => (a.slot_start ?? '').localeCompare(b.slot_start ?? ''));
  const slots = [...new Set(deliveries.map((o) => o.slot_start ?? ''))];
  const filter = show === 'all' || show === 'pickup' || slots.includes(show) ? show : 'all';
  const list = filter === 'all' ? open : filter === 'pickup' ? open.filter((o) => !isDelivery(o)) : deliveries.filter((o) => o.slot_start === filter);
  const groups: { title: string; list: Order[] }[] = [
    { title: t('or.new'), list: list.filter((o) => o.status === 'placed') },
    { title: t('or.waiting'), list: list.filter((o) => o.status === 'awaiting_confirmation') },
    { title: t('or.working'), list: list.filter((o) => o.status === 'accepted' || o.status === 'packing') },
    { title: t('or.packed'), list: list.filter((o) => o.status === 'ready' && isDelivery(o)) },
    { title: t('or.out'), list: list.filter((o) => o.status === 'out_for_delivery') },
    { title: t('or.ready'), list: list.filter((o) => o.status === 'ready' && !isDelivery(o)) },
  ];
  return (
    <div className="px-3">
      <PageHeader title={t('or.title')} right={<Link href="/pick" className="flex min-h-12 items-center rounded-xl px-3 font-semibold text-brand underline">{t('or.pickList')}</Link>} />
      {error && <p role="alert" className="mb-2 rounded-xl bg-red-50 p-3 text-red-800">{error}</p>}
      {scanning ? (
        <Scanner className="mb-2" onClose={() => setScanning(false)} onScan={(text) => {
          const q = parsePickupQr(text);
          if (!q) { setScanErr(t('or.qrNot')); return; }
          scannedCode = q;
          setScanning(false);
          go(`/${q.orderId}`);
        }} />
      ) : (
        <Button variant="secondary" icon="scan" className="mb-2 w-full" onClick={() => { setScanErr(''); setScanning(true); }}>{t('or.scanQr')}</Button>
      )}
      {scanErr && <p role="alert" className="mb-2 font-semibold text-red-800">{scanErr}</p>}
      <Link href="/scan" className={`mb-2 flex min-h-14 items-center justify-between rounded-2xl px-4 font-bold ${scanWaiting ? 'bg-accent text-black' : 'bg-white ring-1 ring-black/5'}`}>
        <span>{t('or.scanPay')}</span>
        <span>{t('or.scanCount', { n: (scan ?? []).length, paid: scanWaiting })} →</span>
      </Link>
      <Link href="/buy" className="mb-2 flex min-h-14 items-center justify-between rounded-2xl bg-white px-4 font-bold ring-1 ring-black/5">
        <span>{t('or.buy')}</span><span>{buy ? t('or.buyN', { n: buy }) : ''} →</span>
      </Link>
      {orders === null ? <p className="p-6 text-center">{t('common.loading')}</p>
        : orders.length === 0 ? <p className="p-6 text-center text-gray-700">{t('or.none')}</p> : null}
      {deliveries.length > 0 && (
        <div className="mt-3"><Chips label={t('or.f.show')} value={filter} onChange={setShow} options={[
          { value: 'all', label: t('or.f.all', { n: open.length }) },
          { value: 'pickup', label: t('or.f.pickup', { n: open.length - deliveries.length }) },
          ...slots.map((s) => {
            const inSlot = deliveries.filter((o) => o.slot_start === s);
            return { value: s, label: t('or.f.slot', { slot: slotText(t, inSlot[0]!), n: inSlot.length }) };
          }),
        ]} /></div>
      )}
      {orders !== null && orders.length > 0 && list.length === 0 && <p className="p-6 text-center text-gray-700">{t('or.f.none')}</p>}
      {groups.filter((g) => g.list.length).map((g) => (
        <section key={g.title}>
          <SectionTitle>{g.title}</SectionTitle>
          <ul className="space-y-2">
            {g.list.map((o) => (
              <li key={o.id}>
                <Link href={`/${o.id}`} className={`block rounded-2xl bg-white p-4 shadow-sm ring-1 ${o.status === 'placed' ? 'ring-2 ring-accent' : 'ring-black/5'}`}>
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-lg font-bold">{o.order_no}</span><StatusChip s={o.status} delivery={isDelivery(o)} />
                  </span>
                  <span className="flex justify-between gap-2 text-gray-800">
                    <span>{o.contact_name} · {t('or.items', { n: o.items.filter((i) => effectiveQty(i) > 0).length })}</span>
                    <span className="tabular font-semibold">{money(o.grand_total)}</span>
                  </span>
                  <span className="block text-sm font-semibold text-gray-700">{isDelivery(o) ? '🛵 ' : ''}{slotText(t, o)}{isDelivery(o) ? ` · ${o.delivery_address}` : ''}{o.preorder_until ? ` · ${t('or.pre')}` : ''}</span>
                  {isDelivery(o) && o.status !== 'placed' && <span className={`block text-sm font-semibold ${o.helper ? 'text-brand' : 'text-gray-600'}`}>{o.helper ? t('or.helperTag', { name: o.helper.name }) : t('or.helperNone')}</span>}
                  {o.paid_online_at ? <span className="block text-sm font-bold text-green-800">{t('or.paidOnline', { amount: money(o.grand_total) })}</span>
                    : o.paid_claimed_at && <span className="block text-sm font-bold text-amber-900">{t('or.paidClaim', { ref: o.upi_ref ? ` (${o.upi_ref})` : '' })}</span>}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p className="mt-4 flex items-center justify-between text-sm text-gray-600">
        {at ? t('or.updated', { time: new Date(at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', second: '2-digit' }) }) : ''}
        <button type="button" onClick={() => void refreshOwnerOrders()} className="min-h-12 rounded-xl px-3 font-semibold text-brand underline">{t('or.refresh')}</button>
      </p>
      {pays && (pays.n > 0 || pays.refund > 0) && (
        <Link href="/payments" className={`mt-4 flex min-h-14 items-center justify-between rounded-2xl px-4 font-bold ${pays.refund ? 'bg-red-700 text-white' : 'bg-white ring-1 ring-black/5'}`}>
          <span>{t('or.payments')}</span><span>{pays.refund ? t('or.paymentsRefund', { n: pays.refund }) : ''} →</span>
        </Link>
      )}
      <Link href="/complaints" className={`mt-4 flex min-h-14 items-center justify-between rounded-2xl px-4 font-bold ${complaints ? 'bg-accent text-black' : 'bg-white ring-1 ring-black/5'}`}>
        <span>{t('or.complaints')}</span><span>{complaints ? t('or.complaintsOpen', { n: complaints }) : ''} →</span>
      </Link>
      <OwnerPush />
    </div>
  );
}

function PickListPage() {
  const { t, lang } = useI18n();
  const [, navigate] = useLocation();
  const { orders } = useOwnerOrders();
  const shelves = useShelves();
  const open = (orders ?? []).filter((o) => o.status === 'placed' || o.status === 'accepted' || o.status === 'packing');
  const rows = useMemo(() => pickList(open, shelves), [open, shelves]);
  return (
    <div className="px-3">
      <PageHeader title={t('or.pickList')} onBack={() => navigate('/')} />
      <p className="mb-2 text-gray-700">{t('or.allPick', { n: open.length })}</p>
      {rows.length === 0 && <p className="p-6 text-center">{t('or.pickNone')}</p>}
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.product_id} className="rounded-2xl bg-white p-3 ring-1 ring-black/5">
            <span className="flex justify-between gap-2">
              <span className="text-lg font-semibold">{name(r, lang)}</span>
              <span className="tabular text-lg font-bold">{qty(r, r.qty)}</span>
            </span>
            <span className="block text-sm text-gray-700">
              {r.shelf_no !== null ? t('or.shelf', { n: r.shelf_no }) : t('or.noShelf')}{r.category ? ` · ${r.category}` : ''} · {t('or.inOrders', { orders: r.orders.join(', ') })}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The WhatsApp message for this order's customer (never the pickup code: that stays the customer's proof). */
export function waText(t: TFn, o: Pick<Order, 'status' | 'contact_name' | 'order_no' | 'grand_total' | 'fulfilment' | 'slot_start' | 'slot_end'>, shop: string): string {
  if (isDelivery(o) && (o.status === 'ready' || o.status === 'out_for_delivery')) {
    return t(`or.wa.d.${o.status}`, { name: o.contact_name, no: o.order_no, shop, total: money(o.grand_total), slot: slotLabel(t, o.slot_start, o.slot_end) });
  }
  const key = ['accepted', 'packing', 'ready', 'awaiting_confirmation'].includes(o.status) ? `or.wa.${o.status}` : 'or.wa.other';
  return t(key, { name: o.contact_name, no: o.order_no, shop, total: money(o.grand_total) });
}

/** Turn on push notifications for new orders on this phone. */
function OwnerPush() {
  const { t } = useI18n();
  const toast = useToast();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void pushState().then(setState); }, []);
  if (state === null || state === 'unsupported' || state === 'no_key') return null;
  return (
    <Card className="mt-4 space-y-2">
      <p className="font-bold">{t('or.push.title')}</p>
      {state === 'on' ? (
        <p className="flex items-center justify-between gap-2">{t('or.push.isOn')}
          <button type="button" className="min-h-12 px-2 font-semibold text-brand underline"
            onClick={() => void disablePush((ep) => supabaseCloud.rpc('delete_push_subscription', { p_endpoint: ep })).then(setState)}>{t('or.push.off')}</button>
        </p>
      ) : state === 'needs_install' ? <p>{t('or.push.ios')}</p>
        : state === 'denied' ? <p className="text-red-800">{t('or.push.denied')}</p> : (
        <>
          <p className="text-gray-700">{t('or.push.hint')}</p>
          <Button disabled={busy} onClick={() => {
            setBusy(true);
            void (async () => {
              try {
                const link = await getLink();
                if (!link) throw new Error('no link');
                setState(await enablePush((sub) => supabaseCloud.rpc('save_push_subscription', { p_shop: link.shop_id, p_sub: sub })));
              } catch { toast(t('or.push.failed'), 'error'); } finally { setBusy(false); }
            })();
          }}>{t('or.push.on')}</Button>
        </>
      )}
    </Card>
  );
}

function OrderDetail({ id }: { id: string }) {
  const { t, lang } = useI18n();
  const { shop } = useApp();
  const toast = useToast();
  const [, navigate] = useLocation();
  const shelves = useShelves();
  const [o, setO] = useState<Order | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<'reject' | 'edit' | 'collect' | 'block' | 'deliver' | 'failed' | null>(null);

  const load = () => supabaseCloud.rpc<Order>('get_order', { p_order: id }).then((x) => {
    setO(x);
    // came from scanning the customer's QR: go straight to "collect"
    if (scannedCode?.orderId === x.id && x.status === 'ready') setSheet((cur) => cur ?? 'collect');
  }).catch((e) => setErr(friendlyError(e)));
  useEffect(() => { void load(); const timer = setInterval(() => void load(), 20_000); return () => clearInterval(timer); }, [id]);

  const act = async (fn: string, args: Record<string, unknown>, done?: (o: Order) => void) => {
    setBusy(true);
    try {
      const next = await supabaseCloud.rpc<Order>(fn, { p_order: id, ...args });
      setO(next);
      upsertOwnerOrder(next);
      setSheet(null);
      done?.(next);
    } catch (e) {
      toast(friendlyError(e), 'error');
    } finally { setBusy(false); }
  };

  if (!o) return <div className="px-3"><PageHeader title={t('or.title')} onBack={() => navigate('/')} /><p className="p-6 text-center">{err || t('common.loading')}</p></div>;
  const actions = ownerActions(o);
  const delivery = isDelivery(o);
  const items = itemsInWalkOrder(o.items, shelves);
  const gone = o.items.filter((i) => effectiveQty(i) === 0);
  const byId = new Map(o.items.map((i) => [i.id, i]));

  return (
    <div className="px-3 pb-6">
      <PageHeader title={o.order_no} onBack={() => navigate('/')} right={<StatusChip s={o.status} delivery={isDelivery(o)} />} />
      <Card className="space-y-1">
        <p className="text-lg font-semibold">{o.contact_name}</p>
        {!!o.no_shows && <p className="font-bold text-red-800">⚠ {t('or.noShows', { n: o.no_shows })}</p>}
        {o.status === 'awaiting_prepayment' && <p className="rounded-lg bg-amber-50 p-2">{t('or.prepayWait')}</p>}
        <span className="flex flex-wrap gap-x-4">
          <a href={`tel:${o.contact_phone}`} className="inline-flex min-h-12 items-center font-semibold text-brand underline">{t('or.call', { name: o.contact_phone })}</a>
          <a href={whatsappLink(waText(t, o, shop.name), o.contact_phone)} target="_blank" rel="noreferrer" data-testid="or.wa"
            className="inline-flex min-h-12 items-center font-semibold text-brand underline">{t('or.wa', { name: o.contact_name })}</a>
        </span>
        {delivery && <p className="font-bold text-brand">{t('or.delivery')}</p>}
        {delivery && <p className="text-xl font-bold">{o.delivery_address}</p>}
        <p className="font-semibold">{slotText(t, o)}{o.preorder_until ? ` · ${t('or.pre')}` : ''}</p>
        <p>{t(delivery ? 'or.payDoor' : o.payment_choice === 'upi_now' ? 'or.payUpi' : 'or.payAtShop')}</p>
        <PaidOnline o={o} />
        {o.paid_claimed_at && !o.paid_online_at && <p className="font-bold text-amber-900">{t('or.paidClaim', { ref: o.upi_ref ? ` (${o.upi_ref})` : '' })}</p>}
        {o.note && <p className="rounded-lg bg-amber-50 p-2">{t('or.note', { note: o.note })}</p>}
        {o.reject_reason && <p className="text-red-800">{o.reject_reason}</p>}
        {o.cancel_reason && <p className="text-red-800">{o.cancel_reason}</p>}
        {o.bill_no && <p className="font-bold">{t('or.bill', { no: o.bill_no })}</p>}
      </Card>

      {delivery && actions.length > 0 && <AssignCard order={o} onDone={(next) => { setO(next); upsertOwnerOrder(next); }} />}

      <SectionTitle>{t('or.pickList')}</SectionTitle>
      <Card>
        <ul className="divide-y divide-gray-100">
          {items.map((i) => {
            const s = shelves.get(i.product_id);
            const instead = i.substitute_for ? byId.get(i.substitute_for) : null;
            return (
              <li key={i.id} className="py-2">
                <span className="flex justify-between gap-2">
                  <span className="font-semibold">{name(i, lang)}</span>
                  <span className="tabular shrink-0 font-bold">{qty(i, effectiveQty(i))}</span>
                </span>
                <span className="flex justify-between gap-2 text-sm text-gray-700">
                  <span>
                    {s?.shelf_no != null ? t('or.shelf', { n: s.shelf_no }) : ''}{s?.category ? ` · ${s.category}` : ''}
                    {i.final_qty !== null && i.final_qty !== i.requested_qty ? ` · (${qty(i, i.requested_qty)})` : ''}
                  </span>
                  <span className="tabular">{money(i.line_total)}</span>
                </span>
                {instead && <span className="block text-sm font-semibold text-amber-900">{t('or.instead', { name: name(instead, lang) })}</span>}
                {i.note && <span className="block text-sm font-semibold">{t('or.itemNote', { note: i.note })}</span>}
                <span className="block text-xs text-gray-600">{t(i.if_unavailable === 'call' ? 'or.ifCall' : 'or.ifSkip')}</span>
              </li>
            );
          })}
          {gone.filter((i) => !o.items.some((x) => x.substitute_for === i.id)).map((i) => (
            <li key={i.id} className="py-2 text-gray-500"><s>{name(i, lang)}</s> · {t('or.removed')}</li>
          ))}
        </ul>
        {delivery && <p className="mt-2 flex justify-between border-t border-gray-200 pt-2"><span>{t(o.delivery_fee ? 'or.fee' : 'or.feeFree')}</span><span className="tabular">{money(o.delivery_fee ?? 0)}</span></p>}
        <p className="mt-2 flex justify-between border-t border-gray-200 pt-2 text-xl font-bold"><span>{t('or.total')}</span><span className="tabular">{money(o.grand_total)}</span></p>
        {o.has_loose && actions.includes('edit') && <p className="mt-1 text-sm text-gray-700">{t('or.loose')}</p>}
      </Card>

      {actions.length > 0 && (
        <div className="mt-4 grid gap-2">
          {actions.includes('accept') && <Button big disabled={busy} onClick={() => void act('owner_set_status', { p_to: 'accepted' })}>{t('or.accept')}</Button>}
          {actions.includes('pack') && <Button big disabled={busy} onClick={() => void act('owner_set_status', { p_to: 'packing' })}>{t('or.pack')}</Button>}
          {actions.includes('ready') && <Button big disabled={busy} onClick={() => void act('owner_set_status', { p_to: 'ready' })}>{t(delivery ? 'or.readyPacked' : 'or.readyBtn')}</Button>}
          {actions.includes('send') && <Button big disabled={busy} onClick={() => void act('owner_set_status', { p_to: 'out_for_delivery' })}>{t('or.send')}</Button>}
          {actions.includes('deliver') && <Button big variant={o.status === 'ready' ? 'secondary' : 'primary'} disabled={busy} onClick={() => setSheet('deliver')}>{o.paid_online_at ? t('dl.deliverPaid') : t('dl.deliver', { amount: money(o.grand_total) })}</Button>}
          {actions.includes('failed') && <Button variant="secondary" disabled={busy} onClick={() => setSheet('failed')}>{t('dl.failed')}</Button>}
          {actions.includes('collect') && <Button big variant={o.status === 'ready' ? 'primary' : 'secondary'} disabled={busy} onClick={() => setSheet('collect')}>{t('or.collect')}</Button>}
          {actions.includes('edit') && <Button variant="secondary" disabled={busy} onClick={() => setSheet('edit')}>{t('or.edit')}</Button>}
          {actions.includes('reject') && <Button variant="ghost" className="text-red-800" disabled={busy} onClick={() => setSheet('reject')}>{t('or.reject')}</Button>}
        </div>
      )}
      <Button variant="ghost" className="mt-2 w-full text-red-800" disabled={busy} onClick={() => setSheet('block')}>{t('or.block')}</Button>

      <SectionTitle>{t('or.history')}</SectionTitle>
      <Card>
        <ul className="space-y-1 text-sm">
          {o.events.map((e) => (
            <li key={e.at + e.kind}><span className="text-gray-600">{istTime(e.at)}</span> · {e.actor} · {e.to ? statusText(t, e.to, delivery) : e.kind}{e.message ? ` · ${e.message}` : ''}</li>
          ))}
        </ul>
      </Card>

      <BlockSheet open={sheet === 'block'} busy={busy} name={o.contact_name} phone={o.contact_phone} onClose={() => setSheet(null)}
        onBlock={async (reason) => {
          setBusy(true);
          try {
            const r = await supabaseCloud.rpc<{ rejected: number; order: Order }>('owner_block_customer', { p_order: id, p_reason: reason });
            setO(r.order); upsertOwnerOrder(r.order); setSheet(null);
            toast(t('or.blockDone', { n: r.rejected }));
            void refreshOwnerOrders();
          } catch (e) { toast(friendlyError(e), 'error'); } finally { setBusy(false); }
        }} />
      <RejectSheet open={sheet === 'reject'} busy={busy} onClose={() => setSheet(null)} onReject={(reason) => void act('owner_set_status', { p_to: 'rejected', p_reason: reason })} />
      {sheet === 'failed' && <FailedSheet busy={busy} onClose={() => setSheet(null)} onDone={(reason) => void act('owner_set_status', { p_to: 'ready', p_reason: reason })} />}
      {sheet === 'deliver' && <DeliverSheet orderNo={o.order_no} total={o.grand_total} paidOnline={!!o.paid_online_at} upi={{ id: shop.upi_id, name: shop.upi_payee_name || shop.name }}
        busy={busy} onClose={() => setSheet(null)} onDone={(method) => void act('owner_deliver_order', { p_payments: [{ method, amount: o.grand_total }] }, (done) => {
          toast(t('or.delivered', { no: done.bill_no ?? '' }));
          void syncNow(supabaseCloud).catch(() => {});
        })} />}
      {sheet === 'edit' && <EditSheet order={o} busy={busy} onClose={() => setSheet(null)}
        onSave={(edits, message) => void act('owner_edit_order', { p_edits: edits, p_message: message })} />}
      {sheet === 'collect' && <CollectSheet order={o} busy={busy} onClose={() => setSheet(null)}
        onCollect={(code, method) => { scannedCode = null; void act('owner_collect_order', { p_code: code, p_payments: [{ method, amount: o.grand_total }] }, (done) => {
          toast(t('or.collected', { no: done.bill_no ?? '' }));
          // bring the new bill and the stock change down to this phone now
          void syncNow(supabaseCloud).catch(() => {});
        }); }} />}
    </div>
  );
}

/** Give a delivery to a family member. "Me" = no helper: the owner takes it. */
function AssignCard({ order, onDone }: { order: Order; onDone: (o: Order) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [helpers, setHelpers] = useState<{ id: string; name: string; active: boolean }[] | null>(null);
  useEffect(() => { void supabaseCloud.rpc<{ id: string; name: string; active: boolean }[]>('owner_helpers').then(setHelpers).catch(() => undefined); }, []);
  if (!helpers) return null;
  const on = helpers.filter((h) => h.active);
  const pick = async (id: string) => {
    try { onDone(await supabaseCloud.rpc<Order>('owner_assign_delivery', { p_order: order.id, p_helper: id === 'me' ? null : id })); } catch (e) { toast(friendlyError(e), 'error'); }
  };
  return (
    <Card className="mt-3">
      {on.length ? <Chips label={t('or.helper')} value={order.helper?.id ?? 'me'} onChange={(v) => void pick(v)} options={[{ value: 'me', label: t('or.helperMe') }, ...on.map((h) => ({ value: h.id, label: h.name }))]} />
        : <Link href="~/admin/more/helpers" className="flex min-h-12 items-center font-semibold text-brand underline">{t('or.helperAdd')}</Link>}
    </Card>
  );
}

function RejectSheet({ open, busy, onClose, onReject }: { open: boolean; busy: boolean; onClose: () => void; onReject: (reason: string) => void }) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  return (
    <Sheet open={open} onClose={onClose} title={t('or.rejectTitle')}>
      <div className="mb-3 flex flex-wrap gap-2">
        {(['or.r.stock', 'or.r.closing', 'or.r.busy', 'or.r.contact'] as const).map((k) => (
          <button key={k} type="button" onClick={() => setReason(t(k))} className="min-h-11 rounded-xl bg-white px-3 font-semibold ring-2 ring-gray-300">{t(k)}</button>
        ))}
      </div>
      <Field label={t('or.reason')} value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
      <Button big variant="danger" className="mt-3 w-full" disabled={busy || !reason.trim()} onClick={() => onReject(reason.trim())}>{t('or.rejectGo')}</Button>
    </Sheet>
  );
}

function BlockSheet({ open, busy, name, phone, onClose, onBlock }: {
  open: boolean; busy: boolean; name: string; phone: string; onClose: () => void; onBlock: (reason: string) => void;
}) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  return (
    <Sheet open={open} onClose={onClose} title={t('or.blockTitle', { name, phone })}>
      <p className="mb-3 text-gray-700">{t('or.blockHint')}</p>
      <Field label={t('or.blockReason')} value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
      <Button big variant="danger" className="mt-3 w-full" disabled={busy} onClick={() => onBlock(reason.trim())}>{t('or.blockGo')}</Button>
    </Sheet>
  );
}

type Edit = { item_id: string; qty: Milli } | { substitute_for: string; product_id: string; qty: Milli };

function EditSheet({ order, busy, onClose, onSave }: { order: Order; busy: boolean; onClose: () => void; onSave: (edits: Edit[], message: string) => void }) {
  const { t, lang } = useI18n();
  const live = order.items.filter((i) => effectiveQty(i) > 0);
  const [qtys, setQtys] = useState<Record<string, string>>(() => Object.fromEntries(live.map((i) => [i.id, qtyToInput(effectiveQty(i))])));
  const [subs, setSubs] = useState<Record<string, { product: Product; qty: string }>>({});
  const [subFor, setSubFor] = useState<OrderItem | null>(null);
  const [message, setMessage] = useState('');

  const edits: Edit[] = [];
  let bad = false;
  let total = 0;
  for (const i of live) {
    const sub = subs[i.id];
    if (sub) {
      const q = parseQty(sub.qty);
      if (q === null || q <= 0 || (!sub.product.is_loose && q % 1000 !== 0)) { bad = true; continue; }
      edits.push({ substitute_for: i.id, product_id: sub.product.id, qty: q });
      total += Math.round((sub.product.selling_price * q) / 1000);
      continue;
    }
    const q = parseQty(qtys[i.id] ?? '');
    if (q === null || (!i.is_loose && q % 1000 !== 0)) { bad = true; continue; }
    if (q !== effectiveQty(i)) edits.push({ item_id: i.id, qty: q });
    total += Math.round((i.unit_price * q) / 1000);
  }
  if (total > 0) total += order.delivery_fee ?? 0;
  // rough preview only (paisa rounding and round-off are done by the cloud)
  const over = needsConfirmation(total, order.confirmed_total);

  return (
    <Sheet open onClose={onClose} title={t('or.editTitle')}>
      <p className="mb-3 text-sm text-gray-700">{t('or.editHint')}</p>
      <ul className="space-y-3">
        {live.map((i) => (
          <li key={i.id} className="rounded-xl bg-white p-3 ring-1 ring-black/5">
            {subs[i.id] ? (
              <>
                <p className="font-semibold"><s className="text-gray-500">{name(i, lang)}</s> → {displayName(subs[i.id]!.product, lang)}</p>
                <label className="mt-1 flex items-center gap-2">
                  <span className="text-sm font-semibold">{t('or.subQty')}</span>
                  <input value={subs[i.id]!.qty} inputMode="decimal" aria-label={t('or.qtyFor', { name: displayName(subs[i.id]!.product, lang) })}
                    onChange={(e) => setSubs({ ...subs, [i.id]: { ...subs[i.id]!, qty: e.target.value.replace(/[^\d.]/g, '') } })}
                    className="tabular h-12 w-28 rounded-xl border-2 border-gray-300 px-3 text-lg font-semibold" />
                  <span>{subs[i.id]!.product.unit}</span>
                  <button type="button" className="ml-auto min-h-11 px-2 text-sm font-semibold underline" onClick={() => { const n = { ...subs }; delete n[i.id]; setSubs(n); }}>{t('common.cancel')}</button>
                </label>
              </>
            ) : (
              <>
                <p className="font-semibold">{name(i, lang)} <span className="text-sm text-gray-600">({qty(i, i.requested_qty)} × {money(i.unit_price)})</span></p>
                <div className="mt-1 flex items-center gap-2">
                  <input value={qtys[i.id] ?? ''} inputMode={i.is_loose ? 'decimal' : 'numeric'} aria-label={t('or.qtyFor', { name: name(i, lang) })}
                    onChange={(e) => setQtys({ ...qtys, [i.id]: e.target.value.replace(i.is_loose ? /[^\d.]/g : /\D/g, '') })}
                    className="tabular h-12 w-28 rounded-xl border-2 border-gray-300 px-3 text-lg font-semibold" />
                  <span>{i.unit}</span>
                  <button type="button" className="min-h-11 rounded-xl px-2 text-sm font-semibold text-red-800 underline" onClick={() => setQtys({ ...qtys, [i.id]: '0' })}>{t('or.removed')}</button>
                  <button type="button" className="ml-auto min-h-11 rounded-xl px-2 text-sm font-semibold underline" onClick={() => setSubFor(i)}>{t('or.substitute')}</button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
      <Field className="mt-3" label={t('or.message')} value={message} maxLength={200} onChange={(e) => setMessage(e.target.value)} />
      <p className="mt-3 text-lg font-bold">{t('or.newTotal', { total: money(total) })}</p>
      {over && <p className="font-semibold text-amber-900">{t('or.needsOk', { old: money(order.confirmed_total) })}</p>}
      <Button big className="mt-3 w-full" disabled={busy || bad || edits.length === 0} onClick={() => onSave(edits, message.trim())}>{t('or.saveEdit')}</Button>
      {subFor && <SubstituteSheet item={subFor} onClose={() => setSubFor(null)} onPick={(p) => {
        setSubs({ ...subs, [subFor.id]: { product: p, qty: qtyToInput(p.is_loose === subFor.is_loose ? effectiveQty(subFor) : 1000) } });
        setSubFor(null);
      }} />}
    </Sheet>
  );
}

function SubstituteSheet({ item, onClose, onPick }: { item: OrderItem; onClose: () => void; onPick: (p: Product) => void }) {
  const { t, lang } = useI18n();
  const [q, setQ] = useState('');
  const [list, setList] = useState<Product[]>([]);
  useEffect(() => { void searchProducts(q, 20).then((r) => setList(r.filter((p) => p.id !== item.product_id))); }, [q, item.product_id]);
  return (
    <Sheet open onClose={onClose} title={t('or.subFor', { name: name(item, lang) })}>
      <Field label={t('or.subSearch')} type="search" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      <ul className="mt-2 divide-y divide-gray-100">
        {list.map((p) => (
          <li key={p.id}>
            <button type="button" onClick={() => onPick(p)} className="flex min-h-14 w-full items-center justify-between gap-2 text-left">
              <span className="font-semibold">{displayName(p, lang)}</span><span className="tabular">{money(p.selling_price)}</span>
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

/** Paid through the payment company (confirmed by it, not a claim), or money that came but must go back. */
function PaidOnline({ o }: { o: Order }) {
  const { t } = useI18n();
  const p = o.online_payment;
  if (p && p.status === 'refund_needed') return <p role="alert" className="rounded-lg bg-red-50 p-2 font-bold text-red-800">{t('or.refund', { problem: p.problem ?? '' })}</p>;
  if (!o.paid_online_at) return null;
  return (
    <div className="rounded-lg bg-green-50 p-2 text-green-900 ring-1 ring-green-700" data-testid="or.paidOnline">
      <p className="font-bold">{t('or.paidOnline', { amount: money(p?.amount ?? o.grand_total) })}</p>
      {p && <p className="text-sm">{t('or.paidOnlineRef', { gateway: p.gateway === 'razorpay' ? 'Razorpay' : 'Cashfree', ref: p.payment_ref ?? '' })}</p>}
    </div>
  );
}

function CollectSheet({ order, busy, onClose, onCollect }: { order: Order; busy: boolean; onClose: () => void; onCollect: (code: string, method: 'cash' | 'upi') => void }) {
  const { t } = useI18n();
  const [code, setCode] = useState(() => (scannedCode?.orderId === order.id ? scannedCode.code : ''));
  const [method, setMethod] = useState<'cash' | 'upi'>(order.payment_choice === 'upi_now' || order.paid_claimed_at ? 'upi' : 'cash');
  const [scanning, setScanning] = useState(false);
  const [scanErr, setScanErr] = useState('');
  return (
    <Sheet open onClose={onClose} title={t('or.collectTitle', { no: order.order_no })}>
      {scanning ? (
        <Scanner className="mb-3" onClose={() => setScanning(false)} onScan={(text) => {
          const q = parsePickupQr(text);
          if (q && q.orderId === order.id) { setCode(q.code); setScanErr(''); setScanning(false); }
          else setScanErr(t(q ? 'or.qrOther' : 'or.qrNot'));
        }} />
      ) : (
        <Button variant="secondary" icon="scan" className="mb-3 w-full" onClick={() => { setScanErr(''); setScanning(true); }}>{t('or.scanQr')}</Button>
      )}
      {scanErr && <p role="alert" className="mb-2 font-semibold text-red-800">{scanErr}</p>}
      <Field label={t('or.code')} value={code} inputMode="numeric" autoComplete="off" maxLength={4} autoFocus
        onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 4))} className="mb-3" />
      {order.paid_online_at ? <PaidOnline o={order} /> : (
        <>
          {order.paid_claimed_at && <p className="mb-3 font-bold text-amber-900">{t('or.paidClaim', { ref: order.upi_ref ? ` (${order.upi_ref})` : '' })}</p>}
          <Chips label={t('or.payWith')} value={method} onChange={setMethod} options={[{ value: 'cash', label: t('or.cash') }, { value: 'upi', label: t('or.upi') }]} />
        </>
      )}
      <Button big className="mt-4 w-full" disabled={busy || code.length !== 4} onClick={() => onCollect(code, order.paid_online_at ? 'upi' : method)}>
        {t(order.paid_online_at ? 'or.collectPaid' : 'or.collectGo', { amount: money(order.grand_total) })}
      </Button>
    </Sheet>
  );
}
