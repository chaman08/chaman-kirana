/** What the app understood from the pages: supplier, number, date, which of the shop's items each line is, and whether the sum is right. */
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { BillPage, DraftPurchaseScan, Product } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import { buildCatalog, matchLine, matchSupplier } from '../../lib/billMatch';
import { parseBill, type Columns, type ParsedLine } from '../../lib/billParse';
import { formatDate } from '../../lib/dates';
import { formatINR } from '../../lib/money';
import { qtyToInput } from '../../lib/qty';
import { choicesOf, choose, lineKey } from '../../services/billMatchService';
import { aliasesOf, layoutsOf } from '../../services/billMemoryService';
import { displayName, listProducts } from '../../services/productService';
import { createSupplier, listSuppliers } from '../../services/supplierService';
import { Icon } from '../../ui/Icon';
import { Button, Card, Sheet } from '../../ui/kit';
import { useToast } from '../../ui/toast';
import { ProductSearch } from '../products/ProductSearch';
import './strings';

interface Props { pages: BillPage[]; draft: DraftPurchaseScan; shopName: string; onSupplier: (id: string) => Promise<void> }

export function BillFound({ pages, draft, shopName, onSupplier }: Props) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const [open, setOpen] = useState<{ key: string; line: ParsedLine; options: Product[]; now: string | null } | null>(null);
  const supplierId = draft.supplier_id;

  const suppliers = useLiveQuery(listSuppliers, []);
  const products = useLiveQuery(listProducts, []);
  const memory = useLiveQuery(async () => ({ aliases: supplierId ? await aliasesOf(supplierId) : [], layouts: supplierId ? await layoutsOf(supplierId) : [] }), [supplierId]);

  // an answer saves the draft and loads the pages again; the same words need not be sorted again
  const same = pages.map((p) => `${p.id} ${p.w} ${p.h} ${p.words?.length} ${p.words?.reduce((s, w) => s + w.conf + w.x0, 0)}`).join();
  const words = useMemo(() => pages.map((p) => ({ words: p.words ?? [], w: p.w, h: p.h })), [same]);
  const columns = JSON.stringify(memory?.layouts.map((l) => l.hints) ?? []);
  const bill = useMemo(() => parseBill(words, { shopName, columns: JSON.parse(columns) as Columns[] }), [words, shopName, columns]);
  const catalog = useMemo(() => buildCatalog(products ?? []), [products]);
  const byId = useMemo(() => new Map(products?.map((p) => [p.id, p])), [products]);
  const matches = useMemo(() => bill.lines.map((l) => matchLine(l, catalog, memory?.aliases ?? [])), [bill, catalog, memory]);
  const choices = choicesOf(draft);

  // the supplier is filled in once, if the owner has not chosen one; the owner can change it
  const known = suppliers ? matchSupplier(bill, suppliers) : null;
  const filled = useRef(false);
  useEffect(() => {
    if (filled.current || supplierId || !known) return;
    filled.current = true;
    void onSupplier(known.id).then(() => toast(t('bs.f.known', { name: known.name })));
  }, [known, supplierId]);

  const { lines, gap } = bill;
  const sum = lines.reduce((s, l) => s + (l.total ?? 0), 0);
  const doubt = lines.filter((l) => l.status === 'check').length;
  const money = (v: number | null) => (v === null ? '?' : formatINR(v));
  const nameOf = (p: Product) => `${displayName(p, lang)}${p.mrp ? ` · ${formatINR(p.mrp, { hideZeroPaise: true })}` : ''}`;
  const row = (label: string, value: string | null) => (
    <div className="flex justify-between gap-3">
      <dt className="text-gray-700">{label}</dt>
      <dd className="min-w-0 text-right font-semibold break-words">{value ?? <span className="font-normal text-amber-800">{t('bs.f.none')}</span>}</dd>
    </div>
  );
  const note = (text: string) => <p key={text} className="rounded-lg bg-amber-50 p-2 text-amber-950">{text}</p>;

  const items = lines.map((line, i) => {
    const key = lineKey(line.text, `${pages[line.page]?.id}:${Math.round(line.box.y0)}`);
    const m = matches[i]!, mine = choices[key];
    const chosen = mine?.product_id ? byId.get(mine.product_id) : undefined; // an item deleted since does not count
    const isNew = mine ? mine.product_id === null : false;
    const product = chosen ?? (isNew ? undefined : byId.get(m.productId ?? ''));
    const options = m.options.map((o) => byId.get(o.id)).filter((p): p is Product => !!p);
    const state = product ? (chosen ? 'mine' : m.by === 'memory' ? 'memory' : 'name') : isNew || (!options.length && m.status === 'new') ? 'new' : 'ask';
    return { key, line, product, options, state } as const;
  });
  const ask = items.filter((x) => x.state === 'ask').length, fresh = items.filter((x) => x.state === 'new').length;

  const answer = async (product_id: string | null) => {
    if (!open) return;
    const done = await choose(draft.id, open.key, { text: open.line.text, product_id });
    setOpen(null);
    if (done && supplierId && product_id) toast(t('bs.f.learned'));
  };
  const addSupplier = async () => {
    const s = await createSupplier({ name: bill.supplier!, gstin: bill.gstin ?? '' });
    await onSupplier(s.id);
  };

  return (
    <section aria-label={t('bs.f.title')} data-testid="bill-found">
      <Card className="flex flex-col gap-3">
        <h2 className="text-lg font-bold">{t('bs.f.title')}</h2>
        <dl className="flex flex-col gap-1">
          {row(t('bs.supplier'), bill.supplier)}
          {bill.gstin && row('GSTIN', bill.gstin)}
          {row(t('bs.f.no'), bill.invoiceNo)}
          {row(t('bs.f.date'), bill.date && formatDate(bill.date))}
          {row(t('bs.f.total'), bill.total === null ? null : formatINR(bill.total))}
        </dl>
        {suppliers && !supplierId && !known && bill.supplier && (
          <Button variant="secondary" icon="plus" onClick={() => void addSupplier()}>{t('bs.f.addSupplier', { name: bill.supplier })}</Button>
        )}
        {known && supplierId && known.id !== supplierId && note(t('bs.f.otherSupplier', { name: known.name }))}
        {bill.warnings.map((w) => note(t(`bs.f.${w}`)))}
        {lines.length > 0 && (
          <>
            <p className="font-semibold">
              {t('bs.f.count', { n: lines.length })}
              {[[doubt, 'doubt'], [ask, 'ask'], [fresh, 'fresh']].map(([n, k]) => (n ? <span key={k} className="text-amber-800"> · {t(`bs.f.${k}`, { n: n as number })}</span> : null))}
            </p>
            <ul className="flex flex-col divide-y divide-black/10">
              {items.map(({ key, line: l, product, options, state }, i) => (
                <li key={i} className="flex gap-2 py-2">
                  <span className={l.status === 'ok' ? 'text-green-800' : 'text-amber-800'}><Icon name={l.status === 'ok' ? 'check' : 'alert'} size={20} /></span>
                  <div className="min-w-0 flex-1">
                    <div className="flex justify-between gap-2">
                      <p className="min-w-0 break-words">{l.text || t('bs.f.noName')}</p>
                      <p className="font-semibold whitespace-nowrap">{money(l.total)}</p>
                    </div>
                    <p className="text-sm text-gray-700">
                      {l.qty === null ? '?' : qtyToInput(l.qty)} {l.unit ?? ''} · {t('bs.f.rate')} {money(l.rate)}{l.gst ? ` + ${l.gst}% GST` : ''}
                    </p>
                    {l.status === 'check' ? <p className="text-sm font-semibold text-amber-800">{t('bs.f.check')}</p>
                      : l.mended.length > 0 && <p className="text-sm text-gray-700">{t('bs.f.mended', { what: l.mended.map((f) => t(`bs.f.${f}`)).join(', ') })}</p>}
                    {products && memory && (
                      <button type="button" onClick={() => setOpen({ key, line: l, options, now: product?.id ?? null })}
                        className={`mt-1 flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left ring-1 ${product ? 'bg-green-50 text-green-950 ring-green-700/30' : 'bg-amber-50 text-amber-950 ring-amber-700/40'}`}>
                        <span className="min-w-0">
                          <span className="block font-semibold break-words">{product ? nameOf(product) : t(state === 'new' ? 'bs.f.isNew' : 'bs.f.which')}</span>
                          {state !== 'new' && <span className="block text-sm">{state === 'ask' ? t('bs.f.maybe', { name: nameOf(options[0]!) }) : t(`bs.f.by.${state}`)}</span>}
                        </span>
                        <span className="text-sm font-semibold underline">{t(product ? 'bs.f.change' : 'bs.f.choose')}</span>
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <dl className="flex flex-col gap-1 border-t border-black/10 pt-2">
              {bill.carried !== null && row(t('bs.f.carried'), formatINR(bill.carried))}
              {row(t('bs.f.sum'), formatINR(sum + (bill.carried ?? 0)))}
            </dl>
            {gap !== null && (Math.abs(gap) < 100
              ? <p className="font-semibold text-green-800">{t('bs.f.fits')}</p>
              : note(t('bs.f.gap', { n: formatINR(Math.abs(gap)) })))}
          </>
        )}
        <p className="text-sm text-gray-700">{t('bs.f.later')}</p>
      </Card>

      <Sheet open={!!open} onClose={() => setOpen(null)} title={t('bs.f.which')}>
        {open && (
          <div className="flex min-h-[50dvh] flex-col gap-3">
            <p>{t('bs.f.onBill')} <b className="break-words">{open.line.text || t('bs.f.noName')}</b>{open.line.mrp ? ` · MRP ${formatINR(open.line.mrp, { hideZeroPaise: true })}` : ''}</p>
            {open.options.map((p) => (
              <Button key={p.id} variant={p.id === open.now ? 'primary' : 'secondary'} className="justify-start text-left" onClick={() => void answer(p.id)}>{nameOf(p)}</Button>
            ))}
            <ProductSearch onPick={(p) => void answer(p.id)} placeholder={t('bs.f.search')} />
            <Button variant="ghost" icon="plus" onClick={() => void answer(null)}>{t('bs.f.newItem')}</Button>
          </div>
        )}
      </Sheet>
    </section>
  );
}
