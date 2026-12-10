import { useState } from 'react';
import { useLocation } from 'wouter';
import { useApp } from '../../app/AppContext';
import { useI18n } from '../../i18n/i18n';
import { updateShop } from '../../services/shopService';
import { Button, Card, Field, PageHeader, Toggle } from '../../ui/kit';
import { useToast } from '../../ui/toast';

export function ShopSettingsPage() {
  const { t } = useI18n();
  const { shop, reloadShop } = useApp();
  const [, navigate] = useLocation();
  const toast = useToast();
  const [f, setF] = useState({
    name: shop.name, phone: shop.phone, address: shop.address, upi_id: shop.upi_id, upi_payee_name: shop.upi_payee_name,
    bill_footer: shop.bill_footer, gst_enabled: shop.gst_enabled, gstin: shop.gstin, round_off_enabled: shop.round_off_enabled,
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const upiOk = !f.upi_id || /^[\w.-]{2,}@[a-zA-Z]{2,}$/.test(f.upi_id.trim());

  const save = async () => {
    await updateShop({ ...f, upi_id: f.upi_id.trim(), gstin: f.gstin.trim().toUpperCase() });
    await reloadShop();
    toast(t('common.saved'));
    navigate('/');
  };

  return (
    <div className="px-3">
      <PageHeader title={t('more.shop')} onBack={() => navigate('/')} />
      <Card className="flex flex-col gap-4">
        <Field label={t('setup.shopName')} value={f.name} onChange={(e) => set('name', e.target.value)} />
        <Field label={t('setup.phone')} value={f.phone} onChange={(e) => set('phone', e.target.value)} inputMode="tel" />
        <Field label={t('setup.address')} value={f.address} onChange={(e) => set('address', e.target.value)} />
        <Field label={t('setup.upi')} value={f.upi_id} onChange={(e) => set('upi_id', e.target.value.trim())} inputMode="email"
          autoCapitalize="none" hint={t('setup.upiHint')} error={!upiOk ? 'name@bank' : null} />
        <Field label={t('more.upiName')} value={f.upi_payee_name} onChange={(e) => set('upi_payee_name', e.target.value)} />
        <Field label={t('more.billFooter')} value={f.bill_footer} onChange={(e) => set('bill_footer', e.target.value)} />
        <Toggle label={t('more.roundOff')} checked={f.round_off_enabled} onChange={(v) => set('round_off_enabled', v)} />
        <Toggle label={t('more.gst')} hint={t('more.gstHint')} checked={f.gst_enabled} onChange={(v) => set('gst_enabled', v)} />
        {f.gst_enabled && <Field label={t('more.gstin')} value={f.gstin} onChange={(e) => set('gstin', e.target.value)} autoCapitalize="characters" />}
        <Button big onClick={() => void save()} disabled={!f.name.trim() || !upiOk}>{t('common.save')}</Button>
      </Card>
    </div>
  );
}
