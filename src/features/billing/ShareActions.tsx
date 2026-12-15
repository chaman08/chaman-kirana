import { useEffect, useState } from 'react';
import { useApp } from '../../app/AppContext';
import { useI18n } from '../../i18n/i18n';
import type { Paise } from '../../lib/money';
import type { BillFull } from '../../services/billService';
import { customerBalance } from '../../services/customerService';
import { Button } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { PrintReceipt, printReceipt } from './PrintReceipt';
import { receiptText, sharePdf, whatsappLink } from './receipt';

/** WhatsApp / PDF / Print buttons for a saved bill. */
export function ShareActions({ full }: { full: BillFull }) {
  const { t, lang } = useI18n();
  const { shop } = useApp();
  const toast = useToast();
  const [bal, setBal] = useState<Paise | null>(null);
  useEffect(() => {
    if (full.customer) void customerBalance(full.customer.id).then(setBal);
  }, [full.customer]);
  const text = receiptText(shop, full, bal, lang);
  return (
    <div className="grid grid-cols-3 gap-2">
      <a href={whatsappLink(text, full.customer?.phone)} target="_blank" rel="noreferrer"
        className="flex h-14 items-center justify-center gap-2 rounded-xl bg-[#25D366] text-lg font-bold text-black">
        {t('done.whatsapp')}
      </a>
      <Button variant="secondary" className="h-14" icon="share"
        onClick={async () => { if ((await sharePdf(shop, full, lang)) === 'downloaded') toast(t('done.downloaded')); }}>
        {t('done.pdf')}
      </Button>
      <Button variant="secondary" className="h-14" icon="print" onClick={printReceipt}>{t('done.print')}</Button>
      <PrintReceipt shop={shop} full={full} lang={lang} />
    </div>
  );
}
