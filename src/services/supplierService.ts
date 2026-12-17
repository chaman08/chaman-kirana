import { db } from '../db/db';
import type { Supplier } from '../db/types';
import { insert, tx, update } from '../db/write';

export async function listSuppliers(): Promise<Supplier[]> {
  return (await db().suppliers.toArray()).filter((s) => !s.deleted).sort((a, b) => a.name.localeCompare(b.name));
}

export async function createSupplier(input: { name: string; phone?: string; address?: string; notes?: string; gstin?: string }): Promise<Supplier> {
  if (!input.name.trim()) throw new Error('Supplier name is required');
  return tx(['suppliers'], () => insert<Supplier>('suppliers', {
    name: input.name.trim(), phone: input.phone?.trim() ?? '', address: input.address?.trim() ?? '', notes: input.notes?.trim() ?? '',
    gstin: input.gstin?.trim().toUpperCase() ?? '',
  }));
}

export async function updateSupplier(id: string, changes: Partial<Pick<Supplier, 'name' | 'phone' | 'address' | 'notes' | 'gstin'>>): Promise<Supplier> {
  return tx(['suppliers'], async () => {
    const s = await db().suppliers.get(id);
    if (!s) throw new Error('Supplier not found');
    return update<Supplier>('suppliers', s, changes);
  });
}
