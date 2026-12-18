// Job catalogue. Pay is in dollarz per hour (tuned by the balance sim).

export type JobTier = 'entry' | 'skilled' | 'professional' | 'senior' | 'expert';

export interface JobDef {
  id: string;
  title: string;
  tier: JobTier;
  pay: number; // dollarz/hour
  poi: string[]; // workplace POI kinds (real buildings from the map)
  shiftHours: number;
  shiftsPerWeek: number;
  startHours: number[];
  casual: boolean; // casual jobs fire on the 2nd strike, others on the 3rd
  requires: { qualification?: string; field?: string; licence?: boolean; car?: boolean; cleanRecord?: boolean };
  energyCost: number; // extra energy drain per hour worked
  blurb: string;
}

export const JOBS: JobDef[] = [
  { id: 'fastfood', title: 'Fast food crew', tier: 'entry', pay: 25, poi: ['fast_food'], shiftHours: 6, shiftsPerWeek: 5, startHours: [7, 11, 16], casual: true, requires: {}, energyCost: 3, blurb: 'Flip burgers, take orders, survive the lunch rush.' },
  { id: 'barista', title: 'Barista', tier: 'entry', pay: 26, poi: ['cafe'], shiftHours: 6, shiftsPerWeek: 5, startHours: [6, 7, 10], casual: true, requires: {}, energyCost: 2.5, blurb: 'Flat whites for a city that has opinions about flat whites.' },
  { id: 'retail', title: 'Retail assistant', tier: 'entry', pay: 26, poi: ['supermarket', 'clothes', 'department_store', 'convenience', 'shop'], shiftHours: 7, shiftsPerWeek: 5, startHours: [8, 9, 13], casual: true, requires: {}, energyCost: 2, blurb: 'Stack shelves, run the register, smile.' },
  { id: 'cleaner', title: 'Office cleaner', tier: 'entry', pay: 27, poi: ['bank', 'library', 'townhall', 'hotel'], shiftHours: 5, shiftsPerWeek: 5, startHours: [5, 17, 18], casual: true, requires: {}, energyCost: 3, blurb: 'Early mornings or evenings, quiet buildings.' },
  { id: 'labourer', title: 'Labourer', tier: 'entry', pay: 31, poi: ['hardware', 'fuel'], shiftHours: 8, shiftsPerWeek: 5, startHours: [6, 7], casual: true, requires: {}, energyCost: 5, blurb: 'Hard yakka. Pays a bit more.' },
  { id: 'courier', title: 'Courier driver', tier: 'entry', pay: 30, poi: ['post_office'], shiftHours: 7, shiftsPerWeek: 5, startHours: [7, 8], casual: true, requires: { licence: true, car: true }, energyCost: 2, blurb: 'Needs a licence and your own car.' },
  { id: 'chef', title: 'Chef', tier: 'skilled', pay: 38, poi: ['restaurant'], shiftHours: 8, shiftsPerWeek: 5, startHours: [10, 15], casual: false, requires: { qualification: 'tafe-cert3', field: 'Hospitality' }, energyCost: 3.5, blurb: 'TAFE Cert III in Hospitality.' },
  { id: 'electrician', title: 'Electrician', tier: 'skilled', pay: 46, poi: ['hardware'], shiftHours: 8, shiftsPerWeek: 5, startHours: [7], casual: false, requires: { qualification: 'tafe-cert4', field: 'Electrotechnology' }, energyCost: 3, blurb: 'TAFE Cert IV.' },
  { id: 'agedcare', title: 'Aged care worker', tier: 'skilled', pay: 36, poi: ['hospital', 'gp'], shiftHours: 8, shiftsPerWeek: 5, startHours: [7, 15], casual: false, requires: { qualification: 'tafe-cert3', field: 'Individual Support', cleanRecord: true }, energyCost: 3, blurb: 'Needs a clean record.' },
  { id: 'nurse', title: 'Nurse', tier: 'professional', pay: 52, poi: ['hospital', 'hospital_private'], shiftHours: 8, shiftsPerWeek: 5, startHours: [7, 15, 23], casual: false, requires: { qualification: 'bachelor', field: 'Nursing', cleanRecord: true }, energyCost: 3, blurb: 'Bachelor of Nursing.' },
  { id: 'teacher', title: 'Teacher', tier: 'professional', pay: 55, poi: ['school'], shiftHours: 8, shiftsPerWeek: 5, startHours: [8], casual: false, requires: { qualification: 'bachelor', field: 'Teaching', cleanRecord: true }, energyCost: 2.5, blurb: 'Bachelor of Teaching.' },
  { id: 'programmer', title: 'Programmer', tier: 'professional', pay: 68, poi: ['bank', 'shop'], shiftHours: 8, shiftsPerWeek: 5, startHours: [9], casual: false, requires: { qualification: 'bachelor', field: 'IT' }, energyCost: 1.5, blurb: 'Bachelor in IT.' },
  { id: 'engineer', title: 'Engineer', tier: 'professional', pay: 72, poi: ['townhall', 'bank'], shiftHours: 8, shiftsPerWeek: 5, startHours: [8], casual: false, requires: { qualification: 'bachelor', field: 'Engineering' }, energyCost: 2, blurb: 'Bachelor of Engineering.' },
  { id: 'lawyer', title: 'Lawyer', tier: 'senior', pay: 110, poi: ['court', 'bank'], shiftHours: 9, shiftsPerWeek: 5, startHours: [8], casual: false, requires: { qualification: 'master', field: 'Law', cleanRecord: true }, energyCost: 2, blurb: 'Master of Law.' },
  { id: 'doctor', title: 'Doctor', tier: 'senior', pay: 140, poi: ['hospital', 'hospital_private'], shiftHours: 10, shiftsPerWeek: 5, startHours: [7, 19], casual: false, requires: { qualification: 'master', field: 'Medicine', cleanRecord: true }, energyCost: 3, blurb: 'Doctor of Medicine.' },
  { id: 'professor', title: 'Professor', tier: 'expert', pay: 180, poi: ['university'], shiftHours: 8, shiftsPerWeek: 5, startHours: [9], casual: false, requires: { qualification: 'phd' }, energyCost: 1.5, blurb: 'PhD required.' },
];

export const JOB_BY_ID: Record<string, JobDef> = Object.fromEntries(JOBS.map((j) => [j.id, j]));

/** How many strike points within the rolling window get you fired. */
export const STRIKE_WINDOW_DAYS = 28;
export function strikesToFire(def: JobDef): number { return def.casual ? 2 : 3; }
