import { db } from '../db/db';
import type { Customer, KhataEntry } from '../db/types';
import { audit, insert, tx, update } from '../db/write';
import type { Paise } from '../lib/money';

export async function listCustomers(): Promise<Customer[]> {
  return (await db().customers.toArray()).filter((c) => !c.deleted).sort((a, b) => a.name.localeCompare(b.name));
}

export async function getCustomer(id: string): Promise<Customer | undefined> {
  return db().customers.get(id);
}

export function normalisePhone(phone: string): string {
  const d = phone.replace(/\D/g, '');
  return d.length > 10 ? d.slice(-10) : d;
}

export async function createCustomer(input: { name: string; phone?: string; address?: string; credit_limit?: Paise | null; notes?: string }): Promise<Customer> {
  if (!input.name.trim()) throw new Error('Customer name is required');
  return tx(['customers'], () => insert<Customer>('customers', {
    name: input.name.trim(), phone: normalisePhone(input.phone ?? ''), address: input.address?.trim() ?? '',
    credit_limit: input.credit_limit ?? null, notes: input.notes?.trim() ?? '',
  }));
}

export async function updateCustomer(id: string, changes: Partial<Pick<Customer, 'name' | 'phone' | 'address' | 'credit_limit' | 'notes'>>): Promise<Customer> {
  return tx(['customers'], async () => {
    const c = await db().customers.get(id);
    if (!c) throw new Error('Customer not found');
    const next = await update<Customer>('customers', c, { ...changes, ...(changes.phone !== undefined ? { phone: normalisePhone(changes.phone) } : {}) });
    if (changes.credit_limit !== undefined && changes.credit_limit !== c.credit_limit) {
      await audit('customer', id, 'credit_limit_changed', { credit_limit: c.credit_limit }, { credit_limit: changes.credit_limit });
    }
    return next;
  });
}

/** What the customer owes: credits − repayments ± adjustments. Positive = they owe you. */
export function balanceOf(entries: readonly KhataEntry[]): Paise {
  let b = 0;
  for (const e of entries) {
    if (e.deleted) continue;
    if (e.type === 'credit') b += e.amount;
    else if (e.type === 'repayment') b -= e.amount;
    else b += e.amount; // adjustment carries its own sign
  }
  return b;
}

export async function khataEntries(customerId: string): Promise<KhataEntry[]> {
  const rows = await db().khata_entries.where('customer_id').equals(customerId).toArray();
  return rows.filter((r) => !r.deleted).sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
}

export async function customerBalance(customerId: string): Promise<Paise> {
  return balanceOf(await khataEntries(customerId));
}

/** All balances at once (for lists). */
export async function allBalances(): Promise<Map<string, Paise>> {
  const m = new Map<string, Paise>();
  const all = await db().khata_entries.toArray();
  const by = new Map<string, KhataEntry[]>();
  for (const e of all) by.set(e.customer_id, [...(by.get(e.customer_id) ?? []), e]);
  for (const [id, es] of by) m.set(id, balanceOf(es));
  return m;
}

// ---------- khata entries (append-only: mistakes are fixed with a reversing entry) ----------

export async function recordRepayment(customerId: string, amount: Paise, method: 'cash' | 'upi', note = ''): Promise<KhataEntry> {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Amount must be more than zero');
  return tx(['khata_entries', 'customers'], async () => {
    if (!(await db().customers.get(customerId))) throw new Error('Customer not found');
    return insert<KhataEntry>('khata_entries', { customer_id: customerId, type: 'repayment', amount, bill_id: null, method, note: note.trim() });
  });
}

/**
 * Manual entry: positive = customer owes more (e.g. old balance from the paper khata),
 * negative = owes less (e.g. correcting a mistake). A note is required so the history explains itself.
 */
export async function addAdjustment(customerId: string, amount: Paise, note: string): Promise<KhataEntry> {
  if (!Number.isSafeInteger(amount) || amount === 0) throw new Error('Amount cannot be zero');
  if (!note.trim()) throw new Error('Write a note for this entry');
  return tx(['khata_entries', 'customers'], async () => {
    if (!(await db().customers.get(customerId))) throw new Error('Customer not found');
    const e = await insert<KhataEntry>('khata_entries', { customer_id: customerId, type: 'adjustment', amount, bill_id: null, method: null, note: note.trim() });
    await audit('customer', customerId, 'khata_adjustment', null, { amount, note });
    return e;
  });
}

export interface StatementRow { entry: KhataEntry; change: Paise; balance: Paise; bill_no: string | null }

/** Full history with running balance, oldest first. */
export async function khataStatement(customerId: string): Promise<StatementRow[]> {
  const entries = await khataEntries(customerId);
  const billIds = [...new Set(entries.map((e) => e.bill_id).filter((x): x is string => !!x))];
  const bills = new Map((await db().bills.bulkGet(billIds)).filter((b) => !!b).map((b) => [b!.id, b!.bill_no]));
  let bal = 0;
  return entries.map((e) => {
    const change = e.type === 'credit' ? e.amount : e.type === 'repayment' ? -e.amount : e.amount;
    bal += change;
    return { entry: e, change, balance: bal, bill_no: e.bill_id ? bills.get(e.bill_id) ?? null : null };
  });
}

export async function totalOutstanding(): Promise<{ total: Paise; customers: number }> {
  const bal = await allBalances();
  let total = 0, customers = 0;
  for (const v of bal.values()) if (v > 0) { total += v; customers++; }
  return { total, customers };
}

/** Pre-filled WhatsApp reminder. */
export function reminderText(lang: 'en' | 'hi', shopName: string, customerName: string, balanceText: string, upiId?: string): string {
  const upi = upiId ? (lang === 'hi' ? `\nUPI: ${upiId}` : `\nUPI: ${upiId}`) : '';
  return lang === 'hi'
    ? `नमस्ते ${customerName} जी,\n${shopName} के खाते में आपका ${balanceText} बाकी है। सुविधा अनुसार भुगतान कर दें।${upi}\nधन्यवाद 🙏`
    : `Namaste ${customerName} ji,\nYour khata balance at ${shopName} is ${balanceText}. Please pay when convenient.${upi}\nThank you 🙏`;
}
