// Cars and driver licensing. Prices in dollarz.

export interface CarModel {
  id: string;
  name: string;
  price: number;
  topSpeed: number; // m/s
  accel: number; // m/s^2
  grip: number; // steering response 0..1
  length: number;
  width: number;
  height: number;
  kind: 'hatch' | 'sedan' | 'ute' | 'suv' | 'coupe' | 'van';
  blurb: string;
}

export const CARS: CarModel[] = [
  { id: 'beater', name: '1998 hatchback "beater"', price: 1200, topSpeed: 38, accel: 3.2, grip: 0.7, length: 3.9, width: 1.7, height: 1.45, kind: 'hatch', blurb: 'Rusty, loud, runs. Mostly.' },
  { id: 'sedan', name: 'Used family sedan', price: 6500, topSpeed: 48, accel: 4.2, grip: 0.8, length: 4.7, width: 1.82, height: 1.45, kind: 'sedan', blurb: 'Reliable and boring.' },
  { id: 'ute', name: 'Dual-cab ute', price: 18000, topSpeed: 47, accel: 4.4, grip: 0.75, length: 5.3, width: 1.9, height: 1.8, kind: 'ute', blurb: 'Tray for the farm, the tip run and moving house.' },
  { id: 'suv', name: 'Family SUV', price: 32000, topSpeed: 52, accel: 5, grip: 0.82, length: 4.8, width: 1.92, height: 1.75, kind: 'suv', blurb: 'Room for everyone.' },
  { id: 'van', name: 'Delivery van', price: 24000, topSpeed: 42, accel: 3.6, grip: 0.7, length: 5.2, width: 1.95, height: 2.3, kind: 'van', blurb: 'For couriers and removalists.' },
  { id: 'coupe', name: 'Sports coupe', price: 75000, topSpeed: 68, accel: 8.5, grip: 0.92, length: 4.5, width: 1.88, height: 1.28, kind: 'coupe', blurb: 'Fast. Speed cameras love it.' },
  { id: 'luxury', name: 'Luxury sedan', price: 120000, topSpeed: 64, accel: 7, grip: 0.95, length: 5.1, width: 1.95, height: 1.48, kind: 'sedan', blurb: 'Leather, quiet, expensive.' },
];
export const CAR_BY_ID: Record<string, CarModel> = Object.fromEntries(CARS.map((c) => [c.id, c]));

export const CAR_COLORS = ['#c0392b', '#2d6cdf', '#f5f5f5', '#1f2933', '#7f8c8d', '#bdc3c7', '#16a085', '#8e44ad', '#d35400', '#2c3e50', '#f1c40f', '#27ae60'];

/** Learner permit knowledge test (Australian road rules, simplified). */
export const QUIZ: { q: string; options: string[]; answer: number }[] = [
  { q: 'Which side of the road do you drive on in Australia?', options: ['Left', 'Right', 'Either, if it is clear'], answer: 0 },
  { q: 'The default speed limit in a built-up area with no signs is…', options: ['40 km/h', '50 km/h', '60 km/h'], answer: 1 },
  { q: 'Learner and P-plate drivers must have a blood alcohol level of…', options: ['Under 0.05', 'Under 0.02', 'Zero'], answer: 2 },
  { q: 'At a roundabout you give way to…', options: ['Vehicles already in the roundabout', 'Vehicles on your left', 'Nobody if you are going straight'], answer: 0 },
  { q: 'Holding your phone while driving is…', options: ['Fine at a red light', 'Illegal', 'Fine under 40 km/h'], answer: 1 },
  { q: 'A flashing yellow light at a pedestrian crossing means…', options: ['Speed up', 'Give way to pedestrians still crossing', 'Stop permanently'], answer: 1 },
  { q: 'Who must wear a seatbelt?', options: ['Only the driver', 'Everyone in the car', 'Only front-seat passengers'], answer: 1 },
  { q: 'When a school zone sign is active the limit is usually…', options: ['40 km/h', '25 km/h', '60 km/h'], answer: 0 },
];

export const LICENCE_FEES = { knowledge: 45, driving: 80 };
