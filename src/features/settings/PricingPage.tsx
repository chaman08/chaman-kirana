/** The shop's rules for member prices: perishable margin, rounding and grace days. */
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { registerStrings, useI18n } from '../../i18n/i18n';
import { formatINR, paiseToInput, parseRupees } from '../../lib/money';
import { autoMemberPrice, type PricingRules } from '../../lib/pricing';
import { getRules, saveRules } from '../../services/membershipService';
import { KhataSettings } from '../khata/KhataStatus';
import { TargetSettings } from '../members/TargetSettings';
import { PlanSettings } from '../members/PlanSettings';
import { Chips } from '../../ui/inputs';
import { Button, Card, Field, PageHeader } from '../../ui/kit';
import { useToast } from '../../ui/toast';

registerStrings({
  'pricing.title': 'Prices & fees',
  'pricing.intro': 'Members pay your cost price. You can type a different member price on any item.',
  'pricing.margin': 'Margin on perishables for members (%)',
  'pricing.marginHint': 'Milk, bread, eggs, vegetables and fruit: cost plus this, to cover spoilage.',
  'pricing.round': 'Round member prices up to',
  'pricing.roundHint': 'Always up, so you never sell below cost.',
  'pricing.grace': 'Grace days after the fee is due',
  'pricing.graceHint': 'Members keep member prices for this many days, then pay regular prices.',
  'pricing.example': 'Example: cost {cost} → a member pays {plain}, or {perish} if perishable.',
}, {
  'pricing.title': 'दाम और फ़ीस',
  'pricing.intro': 'सदस्य आपके लागत दाम पर सामान लेते हैं। किसी भी सामान पर अलग सदस्य दाम लिख सकते हैं।',
  'pricing.margin': 'जल्दी खराब होने वाले सामान पर मार्जिन (%)',
  'pricing.marginHint': 'दूध, ब्रेड, अंडे, सब्ज़ी, फल: लागत + इतना, खराबी का खर्च निकालने के लिए।',
  'pricing.round': 'सदस्य दाम ऊपर की ओर राउंड करें',
  'pricing.roundHint': 'हमेशा ऊपर, ताकि लागत से कम में कभी न बिके।',
  'pricing.grace': 'फ़ीस की तारीख के बाद छूट के दिन',
  'pricing.graceHint': 'इतने दिन सदस्य दाम मिलते रहेंगे, फिर सामान्य दाम लगेंगे।',
  'pricing.example': 'उदाहरण: लागत {cost} → सदस्य {plain} देगा, जल्दी खराब होने वाला हो तो {perish}।',
});

const SAMPLE = { purchase_price: 2720, selling_price: 999999, unit: 'pcs' as const };

function Form({ rules }: { rules: PricingRules }) {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const toast = useToast();
  const [margin, setMargin] = useState(paiseToInput(rules.perishable_margin_bp));
  const [round, setRound] = useState(rules.member_round_to);
  const [grace, setGrace] = useState(String(rules.grace_days));
  const bp = parseRupees(margin); // "5" → 500 = 5% in basis points
  const marginOk = bp !== null && bp <= 10000;
  const graceOk = /^\d{1,2}$/.test(grace) && Number(grace) <= 31;
  const next: PricingRules = { perishable_margin_bp: marginOk ? bp : 0, member_round_to: round, grace_days: graceOk ? Number(grace) : 0 };

  return (
    <Card className="flex flex-col gap-5">
      <p className="text-gray-700">{t('pricing.intro')}</p>
      <Field label={t('pricing.margin')} hint={t('pricing.marginHint')} value={margin} inputMode="decimal"
        error={marginOk ? null : t('items.marginInvalid')} onChange={(e) => setMargin(e.target.value.replace(/[^\d.]/g, ''))} />
      <div>
        <Chips label={t('pricing.round')} value={round} onChange={setRound} options={[{ value: 50, label: '₹0.50' }, { value: 100, label: '₹1' }]} />
        <p className="mt-1 text-sm text-gray-600">{t('pricing.roundHint')}</p>
      </div>
      <Field label={t('pricing.grace')} hint={t('pricing.graceHint')} value={grace} inputMode="numeric"
        error={graceOk ? null : '0–31'} onChange={(e) => setGrace(e.target.value.replace(/\D/g, '').slice(0, 2))} />
      <p className="rounded-xl bg-brand-light p-3 font-semibold">
        {t('pricing.example', {
          cost: formatINR(SAMPLE.purchase_price), plain: formatINR(autoMemberPrice(SAMPLE, next)!),
          perish: formatINR(autoMemberPrice({ ...SAMPLE, is_perishable: true }, next)!),
        })}
      </p>
      <Button big disabled={!marginOk || !graceOk} onClick={async () => {
        try { await saveRules(next); toast(t('common.saved')); navigate('/'); } catch (e) { toast((e as Error).message, 'error'); }
      }}>{t('common.save')}</Button>
    </Card>
  );
}

export default function PricingPage() {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  const rules = useLiveQuery(getRules, []);
  return (
    <div className="px-3 pb-6">
      <PageHeader title={t('pricing.title')} onBack={() => navigate('/')} />
      {rules && <Form rules={rules} />}
      <PlanSettings />
      <TargetSettings />
      <KhataSettings />
    </div>
  );
}
