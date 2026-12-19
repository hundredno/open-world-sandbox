// Items and shop stock. Prices in dollarz (Melbourne = 1.0 cost of living).

export interface ItemEffect { hunger?: number; energy?: number; hygiene?: number; fun?: number; health?: number }

export type WeaponKind = 'taser' | 'gun';

export interface ItemDef {
  id: string;
  name: string;
  icon: string;
  price: number;
  eatNow?: boolean; // consumed on purchase (restaurant meals)
  carry?: boolean; // can go in pockets/backpack
  effect?: ItemEffect;
  fridgeMeals?: number; // groceries: adds meals at home
  backpackSlots?: number;
  outfit?: boolean;
  rubbish?: boolean; // leaves rubbish after use (Q to bin or litter)
  weapon?: WeaponKind;
  illegal?: boolean; // only from the black market; possession is an offence
  tool?: 'lockpick' | 'mask';
}

export const ITEMS: Record<string, ItemDef> = {
  burger: { id: 'burger', name: 'Burger meal', icon: '🍔', price: 13, eatNow: true, effect: { hunger: 45, fun: 4 } },
  coffee: { id: 'coffee', name: 'Flat white', icon: '☕', price: 5.5, carry: true, effect: { energy: 12, fun: 3 }, rubbish: true },
  sandwich: { id: 'sandwich', name: 'Sandwich', icon: '🥪', price: 9, carry: true, effect: { hunger: 30 }, rubbish: true },
  pie: { id: 'pie', name: 'Meat pie', icon: '🥧', price: 6, carry: true, effect: { hunger: 32, fun: 2 }, rubbish: true },
  water: { id: 'water', name: 'Bottle of water', icon: '💧', price: 3, carry: true, effect: { energy: 3, health: 1 }, rubbish: true },
  energydrink: { id: 'energydrink', name: 'Energy drink', icon: '⚡', price: 4.5, carry: true, effect: { energy: 18, health: -1 }, rubbish: true },
  snack: { id: 'snack', name: 'Chips', icon: '🍟', price: 3.5, carry: true, effect: { hunger: 12, fun: 2 }, rubbish: true },
  groceries: { id: 'groceries', name: 'Week of groceries', icon: '🛒', price: 75, fridgeMeals: 10 },
  restaurant: { id: 'restaurant', name: 'Restaurant dinner', icon: '🍝', price: 32, eatNow: true, effect: { hunger: 60, fun: 12 } },
  pub: { id: 'pub', name: 'Pub meal', icon: '🍽️', price: 24, eatNow: true, effect: { hunger: 55, fun: 10 } },
  firstaid: { id: 'firstaid', name: 'First-aid kit', icon: '🩹', price: 18, carry: true, effect: { health: 20 } },
  backpack_s: { id: 'backpack_s', name: 'Small backpack (+6 slots)', icon: '🎒', price: 45, backpackSlots: 6 },
  backpack_m: { id: 'backpack_m', name: 'Daypack (+10 slots)', icon: '🎒', price: 110, backpackSlots: 10 },
  backpack_l: { id: 'backpack_l', name: 'Hiking pack (+16 slots)', icon: '🎒', price: 220, backpackSlots: 16 },
  outfit: { id: 'outfit', name: 'New outfit', icon: '👕', price: 65, outfit: true },
  // shelf goods you can pick up (F) and pay for at the checkout
  milk: { id: 'milk', name: 'Milk', icon: '🥛', price: 3.2, carry: true, effect: { hunger: 8 }, rubbish: true },
  bread: { id: 'bread', name: 'Bread', icon: '🍞', price: 4.5, carry: true, effect: { hunger: 15 } },
  apple: { id: 'apple', name: 'Apples', icon: '🍎', price: 5, carry: true, effect: { hunger: 10, health: 1 } },
  cereal: { id: 'cereal', name: 'Cereal', icon: '🥣', price: 6, carry: true, effect: { hunger: 18 } },
  medicine: { id: 'medicine', name: 'Painkillers', icon: '💊', price: 9, carry: true, effect: { health: 8 } },
  shirt: { id: 'shirt', name: 'T-shirt', icon: '👕', price: 30, carry: true },
  // stolen goods (hot): fenced later in the crime update
  hot_tv: { id: 'hot_tv', name: 'Flat-screen TV (stolen)', icon: '📺', price: 700, carry: true },
  hot_laptop: { id: 'hot_laptop', name: 'Laptop (stolen)', icon: '💻', price: 900, carry: true },
  hot_jewellery: { id: 'hot_jewellery', name: 'Jewellery (stolen)', icon: '💍', price: 1200, carry: true },
  hot_cash: { id: 'hot_cash', name: 'Cash tin (stolen)', icon: '💵', price: 300, carry: true },
  hot_phone: { id: 'hot_phone', name: 'Phone (stolen)', icon: '📱', price: 400, carry: true },
  found_wallet: { id: 'found_wallet', name: 'Lost wallet (someone else’s)', icon: '👛', price: 0, carry: true },
  // black market
  taser: { id: 'taser', name: 'Taser', icon: '⚡', price: 450, carry: true, weapon: 'taser', illegal: true },
  handgun: { id: 'handgun', name: 'Handgun', icon: '🔫', price: 2600, carry: true, weapon: 'gun', illegal: true },
  lockpick: { id: 'lockpick', name: 'Lock picks', icon: '🗝️', price: 220, carry: true, tool: 'lockpick', illegal: true },
  balaclava: { id: 'balaclava', name: 'Balaclava', icon: '🥷', price: 60, carry: true, tool: 'mask' },
};

export const BLACK_MARKET_STOCK = ['balaclava', 'lockpick', 'taser', 'handgun'];
/** The fence pays a fraction of value; stolen goods ('hot_*') and anything you carry. */
export function fencePrice(id: string): number {
  const it = ITEMS[id];
  if (!it) return 0;
  return Math.round(it.price * (id.startsWith('hot_') ? 0.45 : it.illegal ? 0.5 : 0.3));
}

/** Items stocked on shop shelves (walk-in shops) by POI kind. */
export const SHELF_STOCK: Record<string, string[]> = {
  supermarket: ['milk', 'bread', 'apple', 'cereal', 'snack', 'water', 'energydrink', 'sandwich'],
  convenience: ['milk', 'bread', 'snack', 'water', 'energydrink'],
  fuel: ['snack', 'water', 'energydrink', 'pie'],
  pharmacy: ['medicine', 'firstaid', 'water'],
  clothes: ['shirt'],
  department_store: ['shirt', 'firstaid'],
  sports: ['water', 'energydrink'],
  bakery: ['bread', 'pie'],
};

/** What each real-map POI kind sells. */
export const SHOP_STOCK: Record<string, { title: string; items: string[] }> = {
  fast_food: { title: 'Fast food', items: ['burger', 'snack', 'water', 'coffee'] },
  cafe: { title: 'Café', items: ['coffee', 'sandwich', 'water'] },
  bakery: { title: 'Bakery', items: ['pie', 'sandwich', 'coffee'] },
  restaurant: { title: 'Restaurant', items: ['restaurant', 'water'] },
  pub: { title: 'Pub', items: ['pub', 'water'] },
  supermarket: { title: 'Supermarket', items: ['groceries', 'sandwich', 'snack', 'water', 'energydrink', 'firstaid'] },
  convenience: { title: 'Convenience store', items: ['snack', 'water', 'energydrink', 'pie', 'sandwich'] },
  fuel: { title: 'Servo', items: ['pie', 'snack', 'water', 'energydrink', 'coffee'] },
  pharmacy: { title: 'Pharmacy', items: ['firstaid', 'water'] },
  clothes: { title: 'Clothing store', items: ['outfit', 'backpack_s'] },
  department_store: { title: 'Department store', items: ['outfit', 'backpack_s', 'backpack_m', 'firstaid'] },
  sports: { title: 'Sports store', items: ['backpack_m', 'backpack_l', 'water', 'energydrink'] },
  mall: { title: 'Shopping centre', items: ['outfit', 'backpack_s', 'backpack_m', 'groceries', 'burger', 'coffee'] },
};

export const POCKET_SLOTS = 3;
