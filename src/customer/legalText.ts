/**
 * The full privacy notice, terms and default refund policy, in English and Hindi, filled in with the shop's details.
 * Written to match India's Digital Personal Data Protection Act 2023 and its 2025 Rules in plain words.
 * Have a lawyer or CA read it once before going live (README). Change PRIVACY_VERSION when the meaning changes.
 * Loaded only with the Shop details page, so it costs nothing on the other screens.
 */
import type { ShopPublic } from './store';

export const PRIVACY_VERSION = '2026-12-v2';
export const PRIVACY_DATE = '15 December 2026';

export interface Section { id: string; title: string; paras: string[] }

interface Facts {
  shop: string; legal: string; address: string; phone: string; email: string;
  officer: string; officerContact: string; refund: string;
}

export function facts(info: ShopPublic, lang: 'en' | 'hi'): Facts {
  const s = info.settings; const sh = info.shop;
  const shop = sh.name || (lang === 'hi' ? 'चमन किराना स्टोर्स' : 'Chaman Kirana Stores');
  return {
    shop,
    legal: s.legal_name || shop,
    address: [sh.address, s.landmark].filter(Boolean).join(', '),
    phone: sh.phone,
    email: s.email,
    officer: s.grievance_name || (lang === 'hi' ? 'दुकान के मालिक' : 'the shop owner'),
    officerContact: s.grievance_contact || [sh.phone, s.email].filter(Boolean).join(', '),
    refund: (lang === 'hi' ? s.refund_policy_hi || s.refund_policy_en : s.refund_policy_en || s.refund_policy_hi) || '',
  };
}

export function defaultRefund(lang: 'en' | 'hi'): string[] {
  return lang === 'hi' ? [
    'अगर कोई सामान ख़राब, टूटा या एक्सपायर्ड निकले, तो 2 दिन के अंदर बिल के साथ दुकान पर लाएँ। हम सामान बदल देंगे या पैसे लौटा देंगे।',
    'खुले सामान (जैसे चावल, दाल) का वज़न दुकान पर आपके सामने किया जाता है। पैक होने के बाद ये वापस नहीं होते, जब तक इनमें कोई ख़राबी न हो।',
    'अगर आपने UPI से भुगतान किया और ऑर्डर रद्द हुआ या कोई सामान नहीं मिला, तो पैसे उसी UPI ID पर 3 कामकाजी दिनों में लौटाए जाएँगे।',
  ] : [
    'If an item is damaged, broken or past its expiry date, bring it to the shop with the bill within 2 days. We will replace it or give your money back.',
    'Loose items (like rice or dal) are weighed at the shop. Once packed they cannot be returned unless something is wrong with them.',
    'If you paid by UPI and the order was cancelled or an item was missing, we send the money back to the same UPI ID within 3 working days.',
  ];
}

export function privacySections(f: Facts, lang: 'en' | 'hi'): Section[] {
  if (lang === 'hi') {
    return [
      { id: 'who', title: 'हम कौन हैं', paras: [
        `यह ऐप ${f.legal} ("${f.shop}") चलाता है${f.address ? `, पता: ${f.address}` : ''}। आपके डेटा के लिए ज़िम्मेदार हम हैं (डेटा फ़िड्यूशरी)।`,
        `संपर्क: ${[f.phone, f.email].filter(Boolean).join(', ')}।`,
      ] },
      { id: 'what', title: 'हम क्या रखते हैं', paras: [
        'आपका नाम और मोबाइल नंबर; आपके ऑर्डर (सामान, मात्रा, कीमत, समय, लेने का समय); आपके लिखे नोट; अगर आप लिखें तो UPI रेफ़रेंस नंबर; आपकी शिकायतें; आपकी भाषा।',
        'अगर आप घर तक डिलीवरी चाहें: आपका मकान नंबर और ब्लॉक।',
        'अगर आप सदस्य बनें: आपका प्लान, फ़ीस के भुगतान, सदस्यता की तारीखें, बचत, और दुकान में आपके ग्राहक खाते से इस ऐप का जुड़ाव।',
        'हर फ़ोन को एक गुमनाम ID मिलती है ताकि आपके ऑर्डर आपके फ़ोन पर दिखें। अगर आप Google से अकाउंट सेव करें, तो Google आपका ईमेल हमें देता है।',
        'स्कैन और भुगतान में: अगर दुकान ने जगह की जाँच चालू की हो, तो सिर्फ़ यह कि आप दुकान से कितने मीटर दूर थे (आपकी असली जगह नहीं), और फ़ोन का प्रकार।',
        'अगर आप सूचनाएँ चालू करें, तो आपके फ़ोन का सूचना पता।',
        'हम आपका UPI PIN, बैंक खाता, कार्ड, संपर्क सूची या फ़ोटो कभी नहीं देखते या रखते। भुगतान सीधे आपके UPI ऐप से दुकान को जाता है।',
      ] },
      { id: 'why', title: 'क्यों रखते हैं', paras: [
        'आपका ऑर्डर तैयार करने और देने के लिए; सदस्यता चलाने और सदस्य दाम देने के लिए; ऑर्डर के बारे में आपको कॉल या संदेश करने के लिए; स्कैन और भुगतान में आपका भुगतान जाँचने के लिए; क़ानून के अनुसार बिल रखने के लिए; आपकी शिकायत का जवाब देने के लिए।',
        'हम आपका डेटा न बेचते हैं, न विज्ञापन के लिए किसी को देते हैं। आपकी सहमति इन्हीं कामों के लिए है।',
      ] },
      { id: 'others', title: 'और कौन देखता है', paras: [
        'दुकान के मालिक; और दुकान के कर्मचारी सिर्फ़ ऑर्डर पैक करने के लिए। घर तक डिलीवरी में, सामान पहुँचाने वाला परिवार का सदस्य आपका नाम, नंबर, पता और ऑर्डर देखता है। ये कंपनियाँ हमारे लिए काम करती हैं और डेटा सिर्फ़ हमारे निर्देश पर रखती हैं: Supabase (डेटाबेस, भारत में मुंबई सर्वर), Vercel (ऐप की फ़ाइलें)।',
        'सूचनाएँ आपके फ़ोन की कंपनी (Google या Apple) की सेवा से पहुँचती हैं। WhatsApp पर कुछ तभी जाता है जब आप ख़ुद भेजें। Google सिर्फ़ तब जब आप Google से साइन इन करें।',
        'क़ानून के अनुसार माँगे जाने पर सरकारी विभाग को।',
      ] },
      { id: 'keep', title: 'कब तक रखते हैं', paras: [
        'आपका नाम, नंबर और पता तब तक, जब तक आप ऐप इस्तेमाल करते हैं या मिटाने को नहीं कहते।',
        'बिल, सदस्यता फ़ीस और ऑर्डर की राशि उतने साल, जितना टैक्स और हिसाब-किताब का क़ानून कहता है (आमतौर पर 8 साल तक)। मिटाने पर भी ये रहते हैं, पर आपके नाम, नंबर और पते के बिना।',
        'दुकान से दूरी और फ़ोन का प्रकार 90 दिन बाद मिट जाते हैं। "आने पर बताएँ" वाले अनुरोध बताने के 30 दिन बाद मिट जाते हैं।',
      ] },
      { id: 'rights', title: 'आपके अधिकार (मुफ़्त)', paras: [
        '"मेरा अकाउंट" में आप: अपना डेटा देख और डाउनलोड कर सकते हैं; नाम, नंबर या पता ठीक कर सकते हैं; सहमति वापस ले सकते हैं (फिर नए ऑर्डर नहीं होंगे, जब तक दोबारा सहमति न दें); अपना डेटा मिटा सकते हैं।',
        'आप किसी व्यक्ति को नामित कर सकते हैं जो आपकी मृत्यु या असमर्थता की स्थिति में आपकी ओर से ये अधिकार इस्तेमाल करे: शिकायत अधिकारी को बताएँ।',
        'सहमति वापस लेने से पहले जो हुआ, वह सही रहता है।',
      ] },
      { id: 'grievance', title: 'शिकायत अधिकारी', paras: [
        `${f.officer}${f.officerContact ? `, ${f.officerContact}` : ''}। आप ऐप में "मदद और शिकायत" से भी लिख सकते हैं। हम 7 दिनों में जवाब देने की कोशिश करते हैं, और 90 दिनों से ज़्यादा कभी नहीं।`,
        'अगर आप हमारे जवाब से संतुष्ट नहीं हैं, तो आप भारत के डेटा संरक्षण बोर्ड (Data Protection Board of India) में शिकायत कर सकते हैं।',
      ] },
      { id: 'children', title: 'बच्चे', paras: ['यह ऐप 18 साल या उससे बड़े लोगों के लिए है। अगर आप 18 से कम हैं, तो कृपया माता-पिता से ऑर्डर करवाएँ।'] },
      { id: 'safety', title: 'सुरक्षा', paras: ['डेटा सुरक्षित कनेक्शन (https) से जाता है और ऐसे डेटाबेस में रहता है जहाँ हर ग्राहक सिर्फ़ अपना डेटा देख सकता है। डेटा लीक होने पर हम आपको और डेटा संरक्षण बोर्ड को बताएँगे।'] },
      { id: 'changes', title: 'बदलाव', paras: [`संस्करण ${PRIVACY_VERSION}, ${PRIVACY_DATE}। मतलब बदलने पर हम अगले ऑर्डर पर आपसे फिर पूछेंगे।`] },
    ];
  }
  return [
    { id: 'who', title: 'Who we are', paras: [
      `This app is run by ${f.legal} ("${f.shop}")${f.address ? `, ${f.address}` : ''}. We decide how your data is used, so we are responsible for it (the "data fiduciary").`,
      `Contact: ${[f.phone, f.email].filter(Boolean).join(', ')}.`,
    ] },
    { id: 'what', title: 'What we keep', paras: [
      'Your name and mobile number; your orders (items, amounts, prices, times, pickup time); notes you write; the UPI reference number if you type it; your complaints; your language.',
      'If you ask for home delivery: your house number and block.',
      'If you become a member: your plan, fee payments, membership dates, what you saved, and the connection between this app and your customer record at the shop.',
      'Each phone gets an anonymous ID so your orders show on your phone. If you save your account with Google, Google gives us your email address.',
      'For scan & pay: if the shop has switched on the location check, only how many metres you were from the shop (not where you are), and the type of phone.',
      'If you turn on notifications, your phone\'s notification address.',
      'We never see or keep your UPI PIN, bank account, card, contacts or photos. Payment goes straight from your UPI app to the shop.',
    ] },
    { id: 'why', title: 'Why we keep it', paras: [
      'To prepare and hand over your order; to run your membership and give you member prices; to call or message you about it; to check scan & pay payments; to keep bills as the law requires; to answer your complaints.',
      'We do not sell your data or share it for advertising. Your consent covers only these purposes.',
    ] },
    { id: 'others', title: 'Who else sees it', paras: [
      'The shop owner, and shop staff only to pack orders. For home delivery, the family member who brings it sees your name, number, address and order. These companies work for us and keep the data only on our instructions: Supabase (database, servers in Mumbai, India) and Vercel (the app\'s files).',
      'Notifications travel through your phone maker\'s service (Google or Apple). Something goes to WhatsApp only when you send it yourself. Google is involved only if you sign in with Google.',
      'Government authorities, when the law requires it.',
    ] },
    { id: 'keep', title: 'How long we keep it', paras: [
      'Your name, number and address: while you use the app, or until you ask us to delete them.',
      'Bills, membership fees and order amounts: as long as tax and accounting law requires (usually up to 8 years). They stay after deletion, but without your name, number and address.',
      'Distance from the shop and phone type: deleted after 90 days. "Tell me when it is back" requests: deleted 30 days after we tell you.',
    ] },
    { id: 'rights', title: 'Your rights (free of charge)', paras: [
      'In "My account" you can: see and download your data; correct your name, number or address; withdraw your consent (then no new orders until you agree again); delete your data.',
      'You can name a person who may use these rights for you if you die or cannot act yourself: tell the grievance officer.',
      'Withdrawing consent does not undo what was done before.',
    ] },
    { id: 'grievance', title: 'Grievance officer', paras: [
      `${f.officer}${f.officerContact ? `, ${f.officerContact}` : ''}. You can also write from "Help & complaints" in the app. We aim to reply within 7 days, and never later than 90 days.`,
      'If you are not happy with our answer, you can complain to the Data Protection Board of India.',
    ] },
    { id: 'children', title: 'Children', paras: ['This app is for people aged 18 or over. If you are under 18, please ask a parent to order for you.'] },
    { id: 'safety', title: 'Keeping it safe', paras: ['Data travels over a secure (https) connection and is stored in a database where each customer can only see their own data. If there is ever a data breach, we will tell you and the Data Protection Board.'] },
    { id: 'changes', title: 'Changes', paras: [`Version ${PRIVACY_VERSION}, ${PRIVACY_DATE}. If the meaning changes, we will ask you again at your next order.`] },
  ];
}

export function termsSections(f: Facts, lang: 'en' | 'hi'): Section[] {
  if (lang === 'hi') {
    return [
      { id: 'prices', title: 'कीमतें', paras: ['हर सामान के दो दाम हैं: सामान्य दाम सबके लिए, और सदस्य दाम चालू सदस्यता वालों के लिए। कोई छिपा शुल्क नहीं। ऑर्डर के समय की कीमत आपके ऑर्डर के लिए पक्की रहती है।'] },
      { id: 'member', title: 'सदस्यता', paras: [
        'सदस्यता हर महीने की है। फ़ीस दुकान पर नकद या UPI से दी जाती है, और दुकान के पक्का करने पर सदस्यता शुरू होती है। अपने आप कोई पैसा नहीं कटता।',
        'फ़ीस की तारीख निकल जाने पर दुकान कुछ दिन की छूट दे सकती है, जो ऐप में दिखती है। उसके बाद सामान्य दाम लगते हैं।',
        'आप ऐप में या दुकान पर कभी भी रद्द कर सकते हैं। दी हुई फ़ीस वापस नहीं होती; सदस्य दाम उस तारीख तक मिलते हैं जब तक की फ़ीस दी है। रद्द करते ही नया उधार (खाता) बंद हो जाता है; पहले का बाकी पैसा चुकाना होगा।',
        'सदस्यता एक ग्राहक के लिए है। खाता (उधार) दुकान की मर्ज़ी और तय सीमा पर है।',
      ] },
      { id: 'orders', title: 'ऑर्डर', paras: [
        'दुकान कोई ऑर्डर मना कर सकती है (जैसे सामान ख़त्म होने पर); तब आपको कारण बताया जाएगा।',
        'खुला सामान दुकान पर तौला जाता है। अगर कुल राशि 10% से ज़्यादा बढ़े, तो हम पहले आपसे पूछेंगे।',
        'अपने चुने समय पर सामान ले जाएँ। बहुत देर होने पर ऑर्डर बंद हो सकता है और सामान वापस शेल्फ़ पर रख दिया जाता है।',
        '"प्री-ऑर्डर" वाला सामान (जैसे दूध, सब्ज़ी) आपके ऑर्डर के बाद ख़रीदा जाता है। उसे ऐप में दिखाए समय तक रद्द किया जा सकता है, उसके बाद नहीं।',
        'पिकअप कोड सिर्फ़ उसी को दें जो सामान लेने जा रहा है।',
      ] },
      { id: 'delivery', title: 'घर तक डिलीवरी', paras: [
        'जब दुकान यह सुविधा दे, तो डिलीवरी दुकान के आसपास, आपके चुने समय के बीच होती है। सदस्यों के लिए मुफ़्त है; बाकी सबको शुल्क ऑर्डर करने से पहले दिखता है।',
        'भुगतान दरवाज़े पर नकद या UPI से होता है। डिलीवरी पर खाता (उधार) नहीं मिलता। कृपया उस समय घर पर रहें; कोई न मिले तो दुकान आपको कॉल करेगी।',
      ] },
      { id: 'pay', title: 'भुगतान', paras: [
        'भुगतान दुकान पर नकद या UPI से, या ऑर्डर तैयार होने पर ऐप से UPI द्वारा। पैसे सीधे दुकान के UPI खाते में जाते हैं।',
        '"मैंने भुगतान कर दिया" दबाना भुगतान का सबूत नहीं है; दुकान अपने UPI ऐप में देखकर पक्का करती है।',
      ] },
      { id: 'scan', title: 'स्कैन और भुगतान', paras: [
        'दुकान में ख़ुद स्कैन करके भुगतान करने पर, जाने से पहले काउंटर पर अपना पास दिखाएँ। दुकान सामान देख सकती है।',
        'दुकान रोज़ की एक सीमा रख सकती है। ग़लत भुगतान का दावा करने पर सेवा बंद की जा सकती है।',
      ] },
      { id: 'contact', title: 'संपर्क', paras: [`${f.shop}${f.phone ? `, फ़ोन ${f.phone}` : ''}${f.email ? `, ईमेल ${f.email}` : ''}।`] },
    ];
  }
  return [
    { id: 'prices', title: 'Prices', paras: ['Every item has a regular price for everyone and a member price for people with a running membership. There are no hidden charges. The price when you order is kept for that order.'] },
    { id: 'member', title: 'Membership', paras: [
      'Membership runs month by month. You pay the fee at the shop in cash or by UPI, and membership starts when the shop confirms it. Nothing is ever charged automatically.',
      'If the fee is late, the shop may allow a few extra days, shown in the app. After that, regular prices apply.',
      'You can cancel any time in the app or at the shop. A fee already paid is not returned; you keep member prices until the date it was paid for. New khata (credit) stops as soon as you cancel; what you already owe is still to be paid.',
      'A membership is for one customer. Khata (credit) is given at the shop\'s choice, up to the limit it sets.',
    ] },
    { id: 'orders', title: 'Orders', paras: [
      'The shop may refuse an order (for example if an item has run out); you will be told why.',
      'Loose items are weighed at the shop. If the total goes up by more than 10%, we ask you first.',
      'Please collect in the time you chose. If you are very late, the order may be closed and the items put back on the shelf.',
      'Items marked "Pre-order" (such as milk and vegetables) are bought after you order. You can cancel until the time shown in the app, not after it.',
      'Give your pickup code only to the person collecting the order.',
    ] },
    { id: 'delivery', title: 'Home delivery', paras: [
      'When the shop offers it, delivery is near the shop and within the time you chose. It is free for members; for everyone else the charge is shown before you order.',
      'Pay at the door in cash or by UPI. Khata (credit) is not given on deliveries. Please be at home at that time; if nobody is there, the shop will call you.',
    ] },
    { id: 'pay', title: 'Payment', paras: [
      'Pay at the shop in cash or by UPI, or by UPI from the app once the order is ready. Money goes straight to the shop\'s UPI account.',
      'Pressing "I have paid" is not proof of payment; the shop checks its UPI app to confirm.',
    ] },
    { id: 'scan', title: 'Scan & pay in store', paras: [
      'When you scan and pay yourself in the shop, show your pass at the counter before leaving. The shop may check the items.',
      'The shop may set a daily limit. False payment claims can lead to the service being stopped for you.',
    ] },
    { id: 'contact', title: 'Contact', paras: [`${f.shop}${f.phone ? `, phone ${f.phone}` : ''}${f.email ? `, email ${f.email}` : ''}.`] },
  ];
}
