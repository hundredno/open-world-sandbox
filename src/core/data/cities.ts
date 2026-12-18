// Static, presentation-free city data used by the UI, the sim and the balance script.

export type CityId = 'sydney' | 'melbourne' | 'perth' | 'adelaide' | 'hobart' | 'canberra';

export interface University {
  id: string;
  name: string; // fictional
  stars: 1 | 2 | 3 | 4 | 5;
  fields: string[];
}

export interface CityInfo {
  id: CityId;
  name: string;
  startable: boolean;
  blurb: string;
  flavour: string[];
  priceMultiplier: number; // housing + rent
  costOfLiving: number; // groceries, bills
  rural: string;
  freeAmbulance: boolean;
  universities: University[];
  utcOffsetHours: number;
}

export const CITIES: Record<CityId, CityInfo> = {
  sydney: {
    id: 'sydney', name: 'Sydney', startable: true,
    blurb: 'Harbour city of ferries, the Bridge and the Opera House. Most expensive rents in the country.',
    flavour: ['Harbour ferries + light rail', 'Humid summers', 'Highest prices'],
    priceMultiplier: 1.4, costOfLiving: 1.15, rural: 'Hawkesbury', freeAmbulance: false, utcOffsetHours: 11,
    universities: [
      { id: 'harbour', name: 'Harbour University', stars: 5, fields: ['Law', 'Medicine', 'Business', 'Politics & Economics'] },
      { id: 'westplains', name: 'Western Plains Institute of Technology', stars: 3, fields: ['IT', 'Engineering', 'Design', 'Nursing'] },
    ],
  },
  melbourne: {
    id: 'melbourne', name: 'Melbourne', startable: true,
    blurb: 'Trams, laneway cafés, the MCG and the Yarra. Famous for four seasons in one day.',
    flavour: ['Trams (CBD free zone)', 'Changeable weather', 'Big uni town'],
    priceMultiplier: 1.0, costOfLiving: 1.0, rural: 'Yarra Valley', freeAmbulance: false, utcOffsetHours: 11,
    universities: [
      { id: 'yarra', name: 'Yarra University', stars: 5, fields: ['Medicine', 'Law', 'Science', 'Arts'] },
      { id: 'docklands', name: 'Docklands Institute of Technology', stars: 3, fields: ['Engineering', 'IT', 'Business', 'Teaching'] },
    ],
  },
  perth: {
    id: 'perth', name: 'Perth', startable: true,
    blurb: 'Sunny river city with Kings Park and Elizabeth Quay. Mining money flows here.',
    flavour: ['Hot and sunny', 'Mining jobs', 'Swan River ferries'],
    priceMultiplier: 0.9, costOfLiving: 1.0, rural: 'Swan Valley', freeAmbulance: false, utcOffsetHours: 8,
    universities: [
      { id: 'swanriver', name: 'Swan River University', stars: 4, fields: ['Mining & Geology', 'Engineering', 'Science'] },
      { id: 'sunsetcoast', name: 'Sunset Coast University', stars: 2, fields: ['Nursing', 'Teaching', 'Business'] },
    ],
  },
  adelaide: {
    id: 'adelaide', name: 'Adelaide', startable: true,
    blurb: 'A tidy grid ringed by parklands, with Adelaide Oval on the Torrens. Cheaper living.',
    flavour: ['Park Lands ring', 'Glenelg tram', 'Affordable'],
    priceMultiplier: 0.85, costOfLiving: 0.95, rural: 'Adelaide Hills', freeAmbulance: false, utcOffsetHours: 10.5,
    universities: [
      { id: 'parklands', name: 'Parklands University', stars: 4, fields: ['Agriculture & Wine Science', 'Aerospace Engineering', 'Medicine'] },
      { id: 'gulf', name: 'Gulf College', stars: 2, fields: ['Teaching', 'Nursing', 'Business'] },
    ],
  },
  hobart: {
    id: 'hobart', name: 'Hobart', startable: true,
    blurb: 'Sandstone Salamanca under kunanyi/Mt Wellington. Cold, cheapest, close to farmland.',
    flavour: ['Cheapest city', 'Cold winters', 'Free ambulance'],
    priceMultiplier: 0.75, costOfLiving: 0.95, rural: 'Huon Valley', freeAmbulance: true, utcOffsetHours: 11,
    universities: [
      { id: 'southernisle', name: 'University of the Southern Isle', stars: 3, fields: ['Marine & Antarctic Science', 'Agriculture', 'Teaching', 'Arts'] },
    ],
  },
  canberra: {
    id: 'canberra', name: 'Canberra', startable: false,
    blurb: 'The planned capital around Lake Burley Griffin. Unlocks after winning a seat in parliament.',
    flavour: ['Parliament House', 'Roundabouts', 'Planned city'],
    priceMultiplier: 1.05, costOfLiving: 1.05, rural: '—', freeAmbulance: false, utcOffsetHours: 11,
    universities: [
      { id: 'nationalcapital', name: 'National Capital University', stars: 5, fields: ['Politics & Public Policy', 'Law', 'International Relations', 'Science'] },
    ],
  },
};

export const START_CITIES: CityId[] = ['sydney', 'melbourne', 'perth', 'adelaide', 'hobart'];
