import { db } from '../db/db';
import { uuid } from '../lib/ids';
import type { Shop, User } from '../db/types';
import { getSetting, insert, setCurrentUserId, setSetting, setShopId, tx, update, audit } from '../db/write';

export interface ShopSetupInput {
  name: string;
  phone: string;
  address?: string;
  upi_id?: string;
  owner_name?: string;
}

/** Load the shop on app start. Returns null if the app has never been set up. */
export async function loadShop(): Promise<Shop | null> {
  const id = await getSetting<string | null>('shop_id', null);
  if (!id) return null;
  const shop = await db().shops.get(id);
  if (!shop) return null;
  setShopId(shop.id);
  setCurrentUserId(await getSetting<string | null>('user_id', null));
  return shop;
}

export async function createShop(input: ShopSetupInput): Promise<Shop> {
  const shopId = uuid();
  setShopId(shopId);
  return tx(['shops', 'users', 'settings'], async () => {
    const shop = await insert<Shop>('shops', {
      id: shopId,
      shop_id: shopId,
      name: input.name.trim(),
      address: input.address?.trim() ?? '',
      phone: input.phone.trim(),
      upi_id: input.upi_id?.trim() ?? '',
      upi_payee_name: input.name.trim(),
      bill_footer: 'Thank you! Visit again.',
      gst_enabled: false,
      gstin: '',
      round_off_enabled: true,
      default_language: 'en',
      bill_prefix: 'CK',
    });
    const owner = await insert<User>('users', {
      auth_user_id: null,
      name: input.owner_name?.trim() || 'Owner',
      phone: input.phone.trim(),
      role: 'owner',
      active: true,
    });
    await setSetting('shop_id', shop.id);
    await setSetting('user_id', owner.id);
    setCurrentUserId(owner.id);
    return shop;
  });
}

export async function getShop(): Promise<Shop> {
  const id = await getSetting<string | null>('shop_id', null);
  const shop = id ? await db().shops.get(id) : undefined;
  if (!shop) throw new Error('Shop not set up');
  return shop;
}

export type ShopEditable = Pick<Shop,
  'name' | 'address' | 'phone' | 'upi_id' | 'upi_payee_name' | 'bill_footer' | 'gst_enabled' | 'gstin' | 'round_off_enabled' | 'default_language'>;

export async function updateShop(changes: Partial<ShopEditable>): Promise<Shop> {
  return tx(['shops', 'settings'], async () => {
    const shop = await getShop();
    const next = await update<Shop>('shops', shop, changes);
    await audit('shop', shop.id, 'settings_changed', changes);
    return next;
  });
}
