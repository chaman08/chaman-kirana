/** Owner: customer complaints (you are the grievance officer unless you named someone else) and data requests. */
import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { registerStrings, useI18n } from '../../i18n/i18n';
import { friendlyError, supabaseCloud } from '../../sync/supabaseCloud';
import { Button, Card, PageHeader, SectionTitle, Sheet } from '../../ui/kit';
import { useToast } from '../../ui/toast';

registerStrings({
  'cp.title': 'Complaints',
  'cp.hint': 'Customers write these from "Help & complaints". The law expects an answer within 90 days; aim for 7.',
  'cp.none': 'No complaints. 🙏',
  'cp.st.open': 'New',
  'cp.st.in_progress': 'Looking into it',
  'cp.st.resolved': 'Resolved',
  'cp.cat.order': 'Order', 'cp.cat.payment': 'Payment', 'cp.cat.product': 'Item', 'cp.cat.privacy': 'Their data', 'cp.cat.other': 'Other',
  'cp.deleted': 'Deleted customer',
  'cp.answer': 'Answer',
  'cp.reply': 'Reply (the customer sees this)',
  'cp.status': 'Status',
  'cp.save': 'Save and tell the customer',
  'cp.saved': 'Saved.',
  'cp.daysOld': '{n} days old',
  'cp.log': 'Data requests (last 200)',
  'cp.logHint': 'Customers who downloaded or deleted their data from the app. Deleting removes name, phone and notes; bills stay.',
  'cp.log.export': 'Downloaded their data',
  'cp.log.delete': 'Deleted their data',
  'cp.logNone': 'None yet.',
}, {
  'cp.title': 'शिकायतें',
  'cp.hint': 'ग्राहक इन्हें "मदद और शिकायत" से लिखते हैं। क़ानून 90 दिन में जवाब चाहता है; 7 दिन में देने की कोशिश करें।',
  'cp.none': 'कोई शिकायत नहीं। 🙏',
  'cp.st.open': 'नई',
  'cp.st.in_progress': 'देख रहे हैं',
  'cp.st.resolved': 'हल हो गई',
  'cp.cat.order': 'ऑर्डर', 'cp.cat.payment': 'भुगतान', 'cp.cat.product': 'सामान', 'cp.cat.privacy': 'उनका डेटा', 'cp.cat.other': 'अन्य',
  'cp.deleted': 'मिटाया गया ग्राहक',
  'cp.answer': 'जवाब दें',
  'cp.reply': 'जवाब (ग्राहक को दिखेगा)',
  'cp.status': 'स्थिति',
  'cp.save': 'सेव करें और ग्राहक को बताएँ',
  'cp.saved': 'सेव हो गया।',
  'cp.daysOld': '{n} दिन पुरानी',
  'cp.log': 'डेटा अनुरोध (पिछले 200)',
  'cp.logHint': 'जिन ग्राहकों ने ऐप से अपना डेटा डाउनलोड किया या मिटाया। मिटाने पर नाम, फ़ोन और नोट हटते हैं; बिल रहते हैं।',
  'cp.log.export': 'अपना डेटा डाउनलोड किया',
  'cp.log.delete': 'अपना डेटा मिटाया',
  'cp.logNone': 'अभी कोई नहीं।',
});

type Status = 'open' | 'in_progress' | 'resolved';
interface Complaint {
  id: string; category: string; text: string; status: Status; reply: string; created_at: string; order_no: string | null;
  name: string; phone: string; deleted: boolean;
}

export function ComplaintsPage() {
  const { t } = useI18n();
  const toast = useToast();
  const [, navigate] = useLocation();
  const [list, setList] = useState<Complaint[] | null>(null);
  const [log, setLog] = useState<{ kind: 'export' | 'delete'; at: string }[]>([]);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<Complaint | null>(null);
  const [reply, setReply] = useState('');
  const [status, setStatus] = useState<Status>('in_progress');
  const [busy, setBusy] = useState(false);

  const load = () => Promise.all([
    supabaseCloud.rpc<Complaint[]>('owner_list_complaints', {}).then(setList),
    supabaseCloud.rpc<{ kind: 'export' | 'delete'; at: string }[]>('owner_privacy_log', {}).then(setLog),
  ]).catch((e) => setErr(friendlyError(e)));
  useEffect(() => { void load(); }, []);

  const save = async () => {
    if (!open) return;
    setBusy(true);
    try {
      const c = await supabaseCloud.rpc<Complaint>('owner_answer_complaint', { p_id: open.id, p_status: status, p_reply: reply });
      setList((l) => (l ?? []).map((x) => (x.id === c.id ? c : x)));
      setOpen(null);
      toast(t('cp.saved'));
    } catch (e) { toast(friendlyError(e), 'error'); } finally { setBusy(false); }
  };
  const days = (iso: string) => Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

  return (
    <div className="px-3 pb-6">
      <PageHeader title={t('cp.title')} onBack={() => navigate('/')} />
      <p className="mb-2 px-1 text-gray-700">{t('cp.hint')}</p>
      {err && <p role="alert" className="mb-2 rounded-xl bg-red-50 p-3 text-red-800">{err}</p>}
      {list?.length === 0 && <p className="p-6 text-center text-gray-700">{t('cp.none')}</p>}
      <ul className="space-y-2">
        {(list ?? []).map((c) => (
          <li key={c.id}>
            <Card className={`space-y-1 ${c.status === 'open' ? 'ring-2 ring-accent' : ''}`}>
              <p className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold">{c.deleted ? t('cp.deleted') : c.name}{c.phone && <a href={`tel:${c.phone}`} className="ml-2 font-semibold text-brand underline">{c.phone}</a>}</span>
                <span className={`rounded-full px-2 py-0.5 text-sm font-bold ${c.status === 'resolved' ? 'bg-green-100 text-green-900' : 'bg-amber-100 text-amber-950'}`}>{t(`cp.st.${c.status}`)}</span>
              </p>
              <p className="text-sm text-gray-700">
                {when(c.created_at)} · {t(`cp.cat.${c.category}`)}{c.order_no ? ` · ${c.order_no}` : ''}
                {c.status !== 'resolved' && days(c.created_at) >= 3 && <span className="font-bold text-red-800"> · {t('cp.daysOld', { n: days(c.created_at) })}</span>}
              </p>
              <p className="whitespace-pre-line">{c.text}</p>
              {c.reply && <p className="rounded-lg bg-surface p-2 text-gray-800">↳ {c.reply}</p>}
              <Button variant="secondary" onClick={() => { setOpen(c); setReply(c.reply); setStatus(c.status === 'open' ? 'resolved' : c.status); }}>{t('cp.answer')}</Button>
            </Card>
          </li>
        ))}
      </ul>

      <SectionTitle>{t('cp.log')}</SectionTitle>
      <p className="mb-2 px-1 text-sm text-gray-700">{t('cp.logHint')}</p>
      {log.length === 0 ? <p className="px-1 text-gray-700">{t('cp.logNone')}</p> : (
        <ul className="divide-y divide-gray-100 rounded-2xl bg-white px-4 ring-1 ring-black/5">
          {log.map((l, i) => <li key={i} className="flex justify-between gap-2 py-2"><span>{t(`cp.log.${l.kind}`)}</span><span className="text-gray-700">{when(l.at)}</span></li>)}
        </ul>
      )}

      <Sheet open={open !== null} onClose={() => setOpen(null)} title={t('cp.answer')}>
        <fieldset className="mb-3">
          <legend className="mb-1 font-semibold">{t('cp.status')}</legend>
          <div className="flex flex-wrap gap-2" role="radiogroup">
            {(['open', 'in_progress', 'resolved'] as const).map((s) => (
              <button key={s} type="button" role="radio" aria-checked={status === s} onClick={() => setStatus(s)}
                className={`min-h-12 rounded-full border-2 px-4 font-semibold ${status === s ? 'border-brand bg-brand text-white' : 'border-gray-300 bg-white'}`}>{t(`cp.st.${s}`)}</button>
            ))}
          </div>
        </fieldset>
        <label className="block">
          <span className="mb-1 block font-semibold">{t('cp.reply')}</span>
          <textarea value={reply} onChange={(e) => setReply(e.target.value.slice(0, 1000))} rows={4}
            className="w-full rounded-xl border-2 border-gray-300 p-3 text-lg outline-none focus:border-brand" />
        </label>
        <Button big disabled={busy} onClick={() => void save()} className="mt-3 w-full">{t('cp.save')}</Button>
      </Sheet>
    </div>
  );
}
