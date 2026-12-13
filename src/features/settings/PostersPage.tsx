/**
 * Printable A4 posters with the shop's QR codes, in Hindi and English:
 *  - "Order from home": the customer app link, for the shop window, a pamphlet or WhatsApp status.
 *  - "Scan & pay in store": the in-shop link with the poster token (stops working when you rotate the QR).
 * Print from the phone's browser (Share → Print, or Chrome's ⋮ → Share → Print) or save as PDF and print at a shop.
 */
import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { useApp } from '../../app/AppContext';
import { registerStrings, useI18n } from '../../i18n/i18n';
import { qrSvg } from '../../lib/qr';
import { customerAppUrl, onlineApi, scanPayUrl, type OnlineSettings } from '../../sync/onlineApi';
import { friendlyError, supabaseCloud } from '../../sync/supabaseCloud';
import { Button, Card, PageHeader, Toggle } from '../../ui/kit';

registerStrings({
  'po.title': 'Print posters',
  'po.hint': 'A4 size, Hindi and English on each. Tap Print, then choose your printer or "Save as PDF" and print it at any print shop.',
  'po.order': 'Order from home (shop window, pamphlets)',
  'po.scan': 'Scan & pay in store (inside the shop)',
  'po.scanOff': 'Scan & pay is switched off in Online shop, so this poster is not offered.',
  'po.print': 'Print {n} posters',
  'po.rotateNote': 'If you ever rotate the shop QR, print the scan & pay poster again.',
}, {
  'po.title': 'पोस्टर छापें',
  'po.hint': 'A4 साइज़, हर पोस्टर पर हिंदी और अंग्रेज़ी। Print दबाएँ, फिर प्रिंटर चुनें या "Save as PDF" करके किसी भी प्रिंट की दुकान पर छपवाएँ।',
  'po.order': 'घर से ऑर्डर (दुकान की खिड़की, पर्चे)',
  'po.scan': 'दुकान में स्कैन और भुगतान (दुकान के अंदर)',
  'po.scanOff': 'ऑनलाइन दुकान में स्कैन और भुगतान बंद है, इसलिए यह पोस्टर नहीं दिखाया गया।',
  'po.print': '{n} पोस्टर छापें',
  'po.rotateNote': 'अगर आप दुकान का QR बदलें, तो स्कैन वाला पोस्टर फिर से छापें।',
});

const api = onlineApi(supabaseCloud);

export default function PostersPage() {
  const { t } = useI18n();
  const { shop } = useApp();
  const [, navigate] = useLocation();
  const [s, setS] = useState<OnlineSettings | null>(null);
  const [err, setErr] = useState('');
  const [order, setOrder] = useState(true);
  const [scan, setScan] = useState(true);
  useEffect(() => { api.getSettings().then(setS).catch((e) => setErr(friendlyError(e))); }, []);

  const scanOn = !!s?.self_checkout_enabled;
  const posters = [order && 'order', scan && scanOn && 'scan'].filter(Boolean) as ('order' | 'scan')[];

  return (
    <>
      <style>{`
        @media print {
          @page { size: A4; margin: 0; }
          body * { visibility: hidden; }
          .poster-sheet, .poster-sheet * { visibility: visible; }
          .poster-sheet { position: absolute; left: 0; top: 0; display: block !important; }
          .poster { break-after: page; }
        }
      `}</style>
      <div className="no-print px-3 pb-6">
        <PageHeader title={t('po.title')} onBack={() => navigate('/online')} />
        <p className="mb-3 px-1 text-gray-700">{t('po.hint')}</p>
        {err && <p role="alert" className="mb-2 rounded-xl bg-red-50 p-3 text-red-800">{err}</p>}
        {s && (
          <div className="flex flex-col gap-3">
            <Card className="flex flex-col gap-2">
              <Toggle label={t('po.order')} checked={order} onChange={setOrder} />
              {scanOn ? <Toggle label={t('po.scan')} checked={scan} onChange={setScan} /> : <p className="text-sm text-gray-700">{t('po.scanOff')}</p>}
            </Card>
            {/* the same posters, shrunk, so you see what will print */}
            <div className="flex flex-wrap justify-center gap-3" aria-hidden="true">
              {posters.map((p) => (
                <div key={p} className="overflow-hidden rounded-lg shadow ring-1 ring-black/10" style={{ width: 210 * 0.75 + 'px', height: 297 * 0.75 + 'px' }}>
                  <div style={{ transform: 'scale(0.2)', transformOrigin: 'top left', width: '210mm' }}>
                    <Poster kind={p} shopName={shop.name} phone={shop.phone} token={s.poster_token} />
                  </div>
                </div>
              ))}
            </div>
            <Button big icon="print" disabled={!posters.length} onClick={() => window.print()}>{t('po.print', { n: posters.length })}</Button>
            {scanOn && <p className="text-sm text-gray-700">{t('po.rotateNote')}</p>}
          </div>
        )}
      </div>
      {s && (
        <div className="poster-sheet hidden" data-testid="poster-sheet">
          {posters.map((p) => <Poster key={p} kind={p} shopName={shop.name} phone={shop.phone} token={s.poster_token} />)}
        </div>
      )}
    </>
  );
}

const STEPS = {
  order: {
    hiTitle: 'घर बैठे ऑर्डर करें', enTitle: 'Order from home, pick up at the shop',
    steps: [
      ['फ़ोन के कैमरे से यह QR स्कैन करें', 'Scan this QR with your phone camera'],
      ['सामान चुनें और लेने का समय चुनें', 'Choose items and a pickup time'],
      ['दुकान पर आकर पिकअप कोड बताएँ', 'Come to the shop and tell your pickup code'],
    ],
    foot: ['कोई ऐप डाउनलोड नहीं · कोई अतिरिक्त शुल्क नहीं', 'No app to download · No extra charges'],
  },
  scan: {
    hiTitle: 'ख़ुद स्कैन करें, UPI से भुगतान करें', enTitle: 'Scan & pay in store',
    steps: [
      ['यह QR स्कैन करें', 'Scan this QR'],
      ['सामान का बारकोड स्कैन करें', 'Scan the barcode on each item'],
      ['UPI से भुगतान करें', 'Pay by UPI'],
      ['जाने से पहले काउंटर पर अपना पास दिखाएँ', 'Show your pass at the counter before leaving'],
    ],
    foot: ['हर बिल काउंटर पर जाँचा जाता है। धन्यवाद!', 'Every bill is checked at the counter. Thank you!'],
  },
} as const;

/** One A4 page. Plain inline styles in millimetres, black on white, so any printer gets it right. */
function Poster({ kind, shopName, phone, token }: { kind: 'order' | 'scan'; shopName: string; phone: string; token: string }) {
  const c = STEPS[kind];
  const url = kind === 'order' ? customerAppUrl() : scanPayUrl(token);
  return (
    <section className="poster" data-kind={kind} style={{
      width: '210mm', height: '297mm', boxSizing: 'border-box', padding: '16mm 16mm 12mm', background: '#fff', color: '#111',
      fontFamily: 'system-ui, "Noto Sans Devanagari", sans-serif', display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center',
      borderTop: '10mm solid #9a3412',
    }}>
      <div style={{ fontSize: '30pt', fontWeight: 800, lineHeight: 1.1 }}>{shopName}</div>
      <div style={{ fontSize: '30pt', fontWeight: 800, marginTop: '8mm', lineHeight: 1.15 }}>{c.hiTitle}</div>
      <div style={{ fontSize: '19pt', fontWeight: 600, marginTop: '2mm' }}>{c.enTitle}</div>
      <div style={{ width: '105mm', height: '105mm', marginTop: '8mm', padding: '4mm', border: '1.5mm solid #111', borderRadius: '6mm' }}
        dangerouslySetInnerHTML={{ __html: qrSvg(url, 'Q') }} />
      <ol style={{ listStyle: 'none', padding: 0, margin: '8mm 0 0', width: '100%', textAlign: 'left' }}>
        {c.steps.map(([hi, en], i) => (
          <li key={i} style={{ display: 'flex', alignItems: 'center', gap: '5mm', margin: '0 0 4mm' }}>
            <span style={{ flex: '0 0 12mm', height: '12mm', borderRadius: '6mm', background: '#9a3412', color: '#fff', fontSize: '18pt', fontWeight: 800,
              display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{i + 1}</span>
            <span><span style={{ display: 'block', fontSize: '17pt', fontWeight: 700 }}>{hi}</span><span style={{ display: 'block', fontSize: '13pt' }}>{en}</span></span>
          </li>
        ))}
      </ol>
      <div style={{ marginTop: 'auto', fontSize: '13pt', fontWeight: 600 }}>{c.foot[0]}<br />{c.foot[1]}</div>
      {phone && <div style={{ marginTop: '3mm', fontSize: '15pt', fontWeight: 700 }}>☎ {phone}</div>}
      <div style={{ marginTop: '2mm', fontSize: '9pt', color: '#444', wordBreak: 'break-all' }}>{url}</div>
    </section>
  );
}
