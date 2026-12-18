// Items and shop stock. Prices in dollarz (Melbourne = 1.0 cost of living).

export interface ItemEffect { hunger?: number; energy?: number; hygiene?: number; fun?: number; health?: number }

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
