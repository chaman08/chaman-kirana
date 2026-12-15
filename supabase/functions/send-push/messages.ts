/**
 * The words on each push notification, in English and Hindi. Pure code (no Deno, no network) so it is unit-tested
 * with the rest of the app: tests/unit/pushMessages.test.ts.
 */

export type PushKind =
  | 'order_status' | 'confirm_total' | 'order_changed'
  | 'new_order' | 'order_cancelled' | 'scan_paid' | 'pickup_paid'
  | 'back_in_stock'
  | 'new_complaint' | 'complaint_reply'
  | 'paid_online' | 'refund_needed';

export interface PushPayload {
  order_id?: string;
  order_no?: string;
  order_kind?: 'pickup' | 'self_checkout';
  fulfilment?: 'pickup' | 'delivery';
  status?: string;
  total?: number; // paise
  message?: string | null;
  name?: string | null;
  slot_start?: string | null;
  product_id?: string;
  name_en?: string;
  name_hi?: string | null;
  complaint_id?: string;
  category?: string;
}

export interface PushMessage { title: string; body: string; url: string; tag: string }

type Lang = 'en' | 'hi';

const rupees = (paise = 0) => '₹' + (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 });

function slotTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
}

const STATUS: Record<string, { en: [string, string]; hi: [string, string] }> = {
  accepted: { en: ['Order accepted', 'The shop is getting order {no} ready.'], hi: ['ऑर्डर मंज़ूर', 'दुकान ऑर्डर {no} तैयार कर रही है।'] },
  ready: { en: ['Ready for pickup', 'Order {no} is packed. Show your pickup code at the counter.'], hi: ['लेने के लिए तैयार', 'ऑर्डर {no} पैक है। काउंटर पर अपना कोड दिखाएँ।'] },
  rejected: { en: ['Order not accepted', 'Sorry, the shop could not take order {no}.'], hi: ['ऑर्डर नहीं लिया गया', 'माफ़ कीजिए, दुकान ऑर्डर {no} नहीं ले पाई।'] },
  expired: { en: ['Order closed', 'Order {no} was not picked up in time and has been closed.'], hi: ['ऑर्डर बंद', 'ऑर्डर {no} समय पर नहीं लिया गया, इसलिए बंद कर दिया गया।'] },
  verified: { en: ['Payment checked', 'You can leave the shop. Show your exit pass if asked.'], hi: ['भुगतान जाँच लिया', 'आप जा सकते हैं। पूछे जाने पर अपना पास दिखाएँ।'] },
};

/** Where a home delivery needs other words. */
const DELIVERY: typeof STATUS = {
  out_for_delivery: { en: ['On the way', 'Order {no} is on the way to you. Total {total}.'], hi: ['रास्ते में', 'ऑर्डर {no} आपके घर आ रहा है। कुल {total}।'] },
  collected: { en: ['Delivered', 'Order {no} was delivered. Thank you!'], hi: ['पहुँच गया', 'ऑर्डर {no} पहुँचा दिया गया। धन्यवाद!'] },
  expired: { en: ['Order closed', 'Order {no} was not delivered and has been closed. Please call the shop.'], hi: ['ऑर्डर बंद', 'ऑर्डर {no} नहीं पहुँचा और बंद कर दिया गया। कृपया दुकान को कॉल करें।'] },
};

const fill = (s: string, vars: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '');

/** Build the notification for one outbox row. `lang` is the person's language; owner messages use the shop's. */
export function buildMessage(kind: PushKind, p: PushPayload, lang: string, shopName: string): PushMessage {
  const L: Lang = lang === 'hi' ? 'hi' : 'en';
  const no = p.order_no ?? '';
  const vars = { no, total: rupees(p.total), name: (p.name ?? '').trim() || (L === 'hi' ? 'ग्राहक' : 'A customer'), time: slotTime(p.slot_start) };
  const shop = shopName.trim() || (L === 'hi' ? 'दुकान' : 'Shop');
  const customerUrl = p.order_kind === 'self_checkout' ? `/shop/scan/order/${p.order_id}` : `/shop/orders/${p.order_id}`;
  const ownerUrl = p.order_kind === 'self_checkout' ? '/admin/orders/scan' : `/admin/orders/${p.order_id}`;
  const tag = `order-${p.order_id ?? ''}`;

  switch (kind) {
    case 'order_status': {
      const s = (p.fulfilment === 'delivery' && DELIVERY[p.status ?? '']) || STATUS[p.status ?? ''];
      if (!s) return { title: shop, body: fill(L === 'hi' ? 'ऑर्डर {no} में बदलाव हुआ है।' : 'Order {no} was updated.', vars), url: customerUrl, tag };
      const [title, body] = s[L];
      const reason = p.status === 'rejected' && p.message ? ` ${p.message}` : '';
      return { title: `${title} · ${shop}`, body: fill(body, vars) + reason, url: customerUrl, tag };
    }
    case 'confirm_total':
      return {
        title: L === 'hi' ? 'कृपया नई राशि मंज़ूर करें' : 'Please confirm the new total',
        body: fill(L === 'hi' ? 'तौल के बाद ऑर्डर {no} का कुल {total} हुआ। हाँ या ना बताएँ।' : 'After weighing, order {no} comes to {total}. Tap to say yes or no.', vars),
        url: customerUrl, tag,
      };
    case 'order_changed':
      return {
        title: L === 'hi' ? `ऑर्डर में बदलाव · ${shop}` : `Order changed · ${shop}`,
        body: fill(L === 'hi' ? 'दुकान ने ऑर्डर {no} में कुछ बदला है। नया कुल {total}।' : 'The shop changed something in order {no}. New total {total}.', vars),
        url: customerUrl, tag,
      };
    case 'new_order': {
      const home = p.fulfilment === 'delivery';
      return {
        title: fill(L === 'hi' ? 'नया ऑर्डर {no}' : 'New order {no}', vars),
        body: fill(L === 'hi' ? '{name} · {total}' + (vars.time ? (home ? ' · घर तक डिलीवरी, {time} से' : ' · {time} पर लेंगे') : '') : '{name} · {total}' + (vars.time ? (home ? ' · home delivery from {time}' : ' · pickup {time}') : ''), vars),
        url: ownerUrl, tag,
      };
    }
    case 'order_cancelled':
      return {
        title: fill(L === 'hi' ? 'ऑर्डर {no} रद्द' : 'Order {no} cancelled', vars),
        body: fill(L === 'hi' ? '{name} ने ऑर्डर रद्द कर दिया। सामान वापस रख दें।' : '{name} cancelled it. Put the items back on the shelf.', vars),
        url: ownerUrl, tag,
      };
    case 'scan_paid':
      return {
        title: L === 'hi' ? 'स्कैन और भुगतान: जाँचें' : 'Scan & pay: please check',
        body: fill(L === 'hi' ? '{name} कहते हैं उन्होंने {total} दिए। UPI ऐप में देखें, फिर पास दें।' : '{name} says they paid {total}. Check your UPI app, then verify.', vars),
        url: ownerUrl, tag,
      };
    case 'pickup_paid':
      return {
        title: fill(L === 'hi' ? 'ऑर्डर {no}: भुगतान का दावा' : 'Order {no}: payment claimed', vars),
        body: fill(L === 'hi' ? '{name} कहते हैं उन्होंने UPI से {total} दिए। अपने UPI ऐप में जाँचें।' : '{name} says they paid {total} by UPI. Check your UPI app.', vars),
        url: ownerUrl, tag,
      };
    case 'paid_online':
      return {
        title: fill(L === 'hi' ? 'ऑर्डर {no}: ऑनलाइन भुगतान हो गया' : 'Order {no}: paid online', vars),
        body: fill(L === 'hi' ? '{name} ने {total} ऑनलाइन दिए (गेटवे ने पुष्टि की)। काउंटर पर कुछ नहीं लेना है।' : '{name} paid {total} online (confirmed by the payment company). Nothing to collect at the counter.', vars),
        url: ownerUrl, tag,
      };
    case 'refund_needed':
      return {
        title: fill(L === 'hi' ? 'ऑर्डर {no}: पैसे वापस करने हैं' : 'Order {no}: refund needed', vars),
        body: fill(L === 'hi' ? '{name} के {total} ऑनलाइन आए, पर बिल नहीं बना। गेटवे डैशबोर्ड से पैसे लौटाएँ।' : '{total} from {name} arrived online but no bill was made. Refund it from the payment company\'s dashboard.', vars),
        url: '/admin/orders/payments', tag: `refund-${p.order_id ?? ''}`,
      };
    case 'new_complaint':
      return {
        title: L === 'hi' ? 'नई शिकायत' : 'New complaint',
        body: `${vars.name}: ${p.message ?? ''}`,
        url: '/admin/orders/complaints', tag: `complaint-${p.complaint_id ?? ''}`,
      };
    case 'complaint_reply':
      return {
        title: L === 'hi' ? `${shop} का जवाब` : `Reply from ${shop}`,
        body: p.message || (L === 'hi' ? 'आपकी शिकायत हल हो गई है।' : 'Your complaint has been resolved.'),
        url: '/shop/help', tag: `complaint-${p.complaint_id ?? ''}`,
      };
    case 'back_in_stock': {
      const item = (L === 'hi' && p.name_hi) || p.name_en || '';
      return {
        title: L === 'hi' ? `फिर से मिल रहा है · ${shop}` : `Back in stock · ${shop}`,
        body: L === 'hi' ? `${item} अब फिर से उपलब्ध है।` : `${item} is available again.`,
        url: `/shop/p/${p.product_id}`, tag: `stock-${p.product_id ?? ''}`,
      };
    }
  }
}
