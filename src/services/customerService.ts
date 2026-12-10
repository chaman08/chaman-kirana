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
