/** Shop details, refund policy, privacy notice and terms, in the customer's language. Opens offline from saved data. */
import { useEffect } from 'react';
import { PageHeader } from '../../ui/kit';
import { useT } from '../i18n';
import { defaultRefund, facts, privacySections, PRIVACY_VERSION, termsSections, type Section } from '../legalText';
import { useShop } from '../store';

export default function LegalPage() {
  const { t, lang } = useT();
  const { info } = useShop();
  // Opened with #privacy (from the consent form) or #refund: scroll there once the page is drawn.
  useEffect(() => {
    const id = location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView();
  }, []);
  if (!info) return null;
  const f = facts(info, lang);
  const refund = f.refund ? f.refund.split(/\n+/).filter(Boolean) : defaultRefund(lang);
  const row = (label: string, value: string) => value ? (
    <div className="flex flex-col py-1"><dt className="text-sm text-gray-700">{label}</dt><dd className="font-semibold">{value}</dd></div>
  ) : null;

  return (
    <div>
      <PageHeader title={t('legal.title')} onBack={() => history.back()} />
      <div className="space-y-4 px-4 pb-8 leading-relaxed">
        <section id="shop" className="rounded-2xl bg-white p-4 ring-1 ring-black/5">
          <h2 className="mb-1 text-xl font-bold">{t('legal.shop')}</h2>
          <dl>
            {row(t('legal.legalName'), f.legal)}
            {row(t('legal.address'), f.address)}
            {row(t('legal.phone'), f.phone)}
            {row(t('legal.email'), f.email)}
            {row(t('legal.officer'), [f.officer, f.officerContact].filter(Boolean).join(', '))}
          </dl>
        </section>

        <section id="refund" className="rounded-2xl bg-white p-4 ring-1 ring-black/5">
          <h2 className="mb-2 text-xl font-bold">{t('legal.refund')}</h2>
          {refund.map((p, i) => <p key={i} className="mb-2">{p}</p>)}
        </section>

        <Block id="privacy" title={t('legal.privacy')} note={t('legal.version', { v: PRIVACY_VERSION })} sections={privacySections(f, lang)} />
        <Block id="terms" title={t('legal.terms')} sections={termsSections(f, lang)} />
      </div>
    </div>
  );
}

function Block({ id, title, note, sections }: { id: string; title: string; note?: string; sections: Section[] }) {
  return (
    <section id={id} className="rounded-2xl bg-white p-4 ring-1 ring-black/5">
      <h2 className="text-xl font-bold">{title}</h2>
      {note && <p className="text-sm text-gray-600">{note}</p>}
      {sections.map((s) => (
        <div key={s.id} className="mt-3">
          <h3 className="font-bold">{s.title}</h3>
          {s.paras.map((p, i) => <p key={i} className="mt-1">{p}</p>)}
        </div>
      ))}
    </section>
  );
}
