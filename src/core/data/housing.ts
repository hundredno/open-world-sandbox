// Housing ladder (plan §4.18). Prices in dollarz for Melbourne (1.0x); scaled by city multiplier.

export interface HousingTier {
  tier: number;
  name: string;
  buy: number;
  rent: number; // per week
  kinds: number[]; // BuildingKind values that can host this tier
  minArea: number;
  maxArea: number;
  adds: string;
}

// BuildingKind: 1 house, 2 terrace, 3 apartments, 4 office, 0 generic, 12 hotel
export const HOUSING: HousingTier[] = [
  { tier: 1, name: 'Shack', buy: 40_000, rent: 120, kinds: [1, 10], minArea: 0, maxArea: 90, adds: 'A roof. Outdoor shower, no garage.' },
  { tier: 2, name: 'Run-down apartment', buy: 180_000, rent: 250, kinds: [3, 0], minArea: 150, maxArea: 2000, adds: 'Basic furniture.' },
  { tier: 3, name: 'Studio apartment', buy: 300_000, rent: 350, kinds: [3, 0], minArea: 150, maxArea: 3000, adds: 'Own bathroom, better sleep.' },
  { tier: 4, name: '1-bedroom unit', buy: 450_000, rent: 450, kinds: [3], minArea: 150, maxArea: 3000, adds: 'More furniture, a desk.' },
  { tier: 5, name: '2-bedroom apartment', buy: 650_000, rent: 600, kinds: [3], minArea: 200, maxArea: 4000, adds: 'Balcony, guest room, car space.' },
  { tier: 6, name: 'Townhouse', buy: 900_000, rent: 750, kinds: [2, 1], minArea: 60, maxArea: 260, adds: 'Courtyard, single garage.' },
  { tier: 7, name: 'Family house', buy: 1_200_000, rent: 900, kinds: [1], minArea: 110, maxArea: 400, adds: 'Backyard, double garage, workshop.' },
  { tier: 8, name: 'Renovated terrace', buy: 1_800_000, rent: 1200, kinds: [2, 1], minArea: 80, maxArea: 350, adds: 'Character home, prestige.' },
  { tier: 9, name: 'Penthouse', buy: 3_000_000, rent: 2000, kinds: [3, 4, 0, 12], minArea: 300, maxArea: 20000, adds: 'City views, concierge, pool.' },
  { tier: 10, name: 'Waterfront house', buy: 6_000_000, rent: 3500, kinds: [1], minArea: 180, maxArea: 900, adds: 'Water views, pool, jetty.' },
  { tier: 11, name: 'Mansion', buy: 12_000_000, rent: 0, kinds: [1, 0], minArea: 400, maxArea: 5000, adds: 'Pool, cinema, 6-car garage, staff, security gate.' },
];

export const HOUSING_BY_TIER: Record<number, HousingTier> = Object.fromEntries(HOUSING.map((h) => [h.tier, h]));
