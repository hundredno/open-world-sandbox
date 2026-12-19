// Phone apps, shop, backpack and letters.
import { h, ui, fmtMoney } from './dom';
import type { Sim } from '../core/sim';
import type { JobState, Letter } from '../core/state';
import { JOBS, JOB_BY_ID } from '../core/data/jobs';
import { ITEMS, SHOP_STOCK, POCKET_SLOTS, BLACK_MARKET_STOCK, fencePrice } from '../core/data/items';
import { fmtTime, weekdayName, dayIndex } from '../core/clock';
import { GOALS } from '../core/sim';
import type { ChunkData, Poi } from '../world/mapdata/format';
import { CARS, CAR_BY_ID, QUIZ, LICENCE_FEES } from '../core/data/cars';
import type { Gig } from '../core/state';
import { LAWYERS, LEGAL_AID_LIMIT, DEMERIT_LIMIT, type LawyerId } from '../core/justice';

export interface PanelHost {
  sim: Sim;
  findWorkplace(jobId: string): JobState['workplace'] | null;
  mapSnapshot(): { chunks: ChunkData[]; pois: Poi[]; px: number; py: number; heading: number; home: { x: number; y: number }; work: { x: number; y: number } | null; waypoint: { x: number; y: number } | null; route?: number[] | null };
  setWaypoint(x: number, y: number, label: string): void;
  toast(text: string, tone?: 'info' | 'good' | 'bad' | 'warn'): void;
  close(): void;
  openPause(): void;
  refresh(): void;
  buyCarDelivered(modelId: string): { ok: boolean; msg: string };
  locateCar(id: number): void;
  startDrivingTest(): { ok: boolean; msg: string };
  onHold?(): void;
  gigOffers(): Gig[];
  acceptGig(i: number): string;
  cancelGig(): void;
}

let current: HTMLElement | null = null;
export function closePanel() { current?.remove(); current = null; }
export function panelOpen() { return !!current; }

function shell(title: string, body: HTMLElement, host: PanelHost, back?: () => void): HTMLElement {
  closePanel();
  const close = h('button', { class: 'btn small' }, '✕');
  close.onclick = () => host.close();
  const head = h('header', null, back ? (() => { const b = h('button', { class: 'btn small' }, '‹'); b.onclick = back; return b; })() : null, h('b', null, title), close);
  current = h('div', { class: 'phone', id: 'phone' }, head, h('div', { class: 'body' }, body));
  current.addEventListener('pointerdown', (e) => e.stopPropagation());
  ui().append(current);
  return current;
}

// ---------------------------------------------------------------- phone
export function openPhone(host: PanelHost, app?: string) {
  const s = host.sim.s;
  const unread = s.mail.filter((m) => m.collected && !m.lost && !m.read).length;
  const apps: [string, string, string, string][] = [
    ['bank', '🏦', 'Bank', '#1f6f5c'], ['jobs', '💼', 'Jobs', '#7b4fd6'], ['driving', '🚗', 'Driving', '#c0392b'], ['mail', '✉️', unread ? `Mail (${unread})` : 'Mail', '#d6893b'],
    ['map', '🗺️', 'Map', '#2d6cdf'], ['feed', '🐦', 'Chirp', '#1da1f2'], ['gigs', '🧰', 'Odd Jobs', '#2f9e66'], ['goals', '🏆', 'Goals', '#b0891c'], ['help', '❓', 'Help', '#4a5568'], ['settings', '⚙️', 'Settings', '#33414f'],
  ];
  const home = () => {
    const grid = h('div', { class: 'apps' }, ...apps.map(([id, icon, label, bg]) => {
      const b = h('button', { class: 'app' }, h('i', { style: `background:${bg}` }, icon), label);
      b.onclick = () => (id === 'settings' ? host.openPause() : openPhone(host, id));
      return b;
    }));
    shell(`${s.player.name}'s phone`, h('div', null,
      h('div', { class: 'kv', style: 'margin-bottom:14px' },
        h('span', { class: 'muted' }, 'Balance'), h('b', { class: 'v' }, fmtMoney(Math.floor(s.player.money))),
        h('span', { class: 'muted' }, 'Job'), h('span', { class: 'v' }, s.job ? s.job.title : 'Unemployed'),
        h('span', { class: 'muted' }, 'Next rent'), h('span', { class: 'v' }, `${weekdayName(s.home.nextRentAt, true)} ${fmtTime(s.home.nextRentAt)} · ${fmtMoney(s.home.weeklyRent)}`),
      ),
      grid,
    ), host);
  };
  const back = () => openPhone(host);
  switch (app) {
    case 'bank': return bankApp(host, back);
    case 'jobs': return jobsApp(host, back);
    case 'mail': return mailApp(host, back);
    case 'map': return mapApp(host, back);
    case 'goals': return goalsApp(host, back);
    case 'driving': return drivingApp(host, back);
    case 'help': return helpApp(host, back);
    case 'feed': return feedApp(host, back);
    case 'gigs': return gigsApp(host, back);
    default: return home();
  }
}

function bankApp(host: PanelHost, back: () => void) {
  const s = host.sim.s;
  const rows = s.ledger.slice(-40).reverse().map((t) => h('div', { class: 'item', style: 'display:flex;justify-content:space-between' },
    h('div', null, h('div', { class: 't' }, t.label), h('div', { class: 's' }, `Day ${dayIndex(t.t) + 1} ${fmtTime(t.t)}`)),
    h('b', { class: t.amount >= 0 ? 'good' : 'bad' }, `${t.amount >= 0 ? '+' : ''}${fmtMoney(Math.round(t.amount * 100) / 100)}`)));
  shell('Bank', h('div', null,
    h('div', { class: 'kv', style: 'margin-bottom:12px' },
      h('span', null, 'Everyday account'), h('b', { class: 'v' }, fmtMoney(Math.round(s.player.money * 100) / 100)),
      h('span', null, 'Rent'), h('span', { class: 'v' }, `${fmtMoney(s.home.weeklyRent)}/week`),
      h('span', null, 'Arrears'), h('span', { class: `v ${s.home.arrears ? 'bad' : ''}` }, fmtMoney(s.home.arrears)),
      h('span', null, 'Earned / spent'), h('span', { class: 'v' }, `${fmtMoney(Math.round(s.stats.earned))} / ${fmtMoney(Math.round(s.stats.spent))}`),
      h('span', null, 'Fines owing'), h('span', { class: `v ${s.law.finesOwed ? 'bad' : ''}` }, fmtMoney(s.law.finesOwed)),
    ),
    s.law.finesOwed ? (() => {
      const b = h('button', { class: 'btn small primary' }, 'Pay fines');
      b.onclick = () => { const r = host.sim.payFines(); host.toast(r.msg, r.ok ? 'good' : 'warn'); host.refresh(); openPhone(host, 'bank'); };
      const stageText = ['due', 'overdue — reminder', 'ENFORCEMENT — licence suspended', 'WARRANT ISSUED'];
      const open = (s.law.notices ?? []).filter((n) => !n.paid);
      return h('div', { style: 'margin-bottom:12px' },
        h('div', { class: 'list' }, ...open.map((n) => h('div', { class: 'item' }, h('div', { class: 'row' },
          h('div', { class: 'grow' }, h('div', { class: 't' }, n.label), h('div', { class: `s ${n.stage ? 'bad' : ''}` }, `${stageText[n.stage]} · pay by ${weekdayName(n.due, true)} day ${dayIndex(n.due) + 1}`)),
          h('b', null, fmtMoney(Math.round(n.amount))))))),
        b);
    })() : h('span'),
    s.law.warrant ? h('div', { class: 'item', style: 'border-color:#d62828' }, h('div', { class: 't bad' }, `⚠️ Warrant for your arrest: ${s.law.warrant.reason}`), h('div', { class: 's' }, s.law.warrant.reason === 'Unpaid fines' ? 'Pay your fines in full to have it withdrawn, or hand yourself in at a police station.' : 'Hand yourself in at a police station — it goes better than being picked up.')) : h('span'),
    (s.law.communityHours ?? 0) > 0 ? h('div', { class: 'item' }, h('div', { class: 't' }, `🦺 Community service: ${(s.law.communityHours ?? 0).toFixed(1)} h left`), h('div', { class: 's' }, `Report to any court (⚖️) and pick up litter. Finish by day ${dayIndex(s.law.communityDue ?? 0) + 1} or a warrant is issued.`)) : h('span'),
    s.law.court ? h('div', { class: 'item' }, h('div', { class: 't' }, `⚖️ Court hearing: ${weekdayName(s.law.court.hearingAt)} (day ${dayIndex(s.law.court.hearingAt) + 1}) 9:00–13:00`), h('div', { class: 's' }, `${s.law.court.court?.name ?? "Magistrates' Court"}${s.law.court.missed ? ' — MISSED (warrant issued)' : ''}`)) : h('span'),
    h('h3', { class: 'muted', style: 'font-size:13px' }, 'Give to charity'),
    h('div', { class: 'row', style: 'margin-bottom:12px' }, ...[20, 200, 1000].map((amt) => {
      const b = h('button', { class: 'btn small' }, `Donate ${fmtMoney(amt)}`);
      b.onclick = () => { const r = host.sim.donate(amt); host.toast(r.msg, r.ok ? 'good' : 'warn'); host.refresh(); openPhone(host, 'bank'); };
      return b;
    })),
    h('h3', { class: 'muted', style: 'font-size:13px' }, 'Recent transactions'),
    h('div', { class: 'list' }, ...rows),
  ), host, back);
}

function jobsApp(host: PanelHost, back: () => void) {
  const sim = host.sim, s = sim.s;
  const body = h('div', null);
  if (s.job) {
    const j = s.job;
    const next = sim.nextShift();
    const upcoming = j.roster.filter((x) => x.status === 'pending' || x.status === 'clocked').slice(0, 6);
    const quit = h('button', { class: 'btn small' }, 'Quit job');
    quit.onclick = () => { host.toast(sim.quitJob(), 'info'); host.refresh(); openPhone(host, 'jobs'); };
    const sick = h('button', { class: 'btn small' }, `Call in sick (${j.sickDays} left)`);
    sick.onclick = () => { const r = sim.callInSick(); host.toast(r.msg, r.ok ? 'info' : 'warn'); openPhone(host, 'jobs'); };
    const nav = h('button', { class: 'btn small' }, 'Route to work');
    nav.onclick = () => { host.setWaypoint(j.workplace.x, j.workplace.y, j.workplace.label); host.close(); };
    const pts = sim.strikePoints();
    body.append(h('div', { class: 'item' },
      h('div', { class: 't' }, `${j.title} · ${fmtMoney(j.pay)}/hr`),
      h('div', { class: 's' }, `${j.workplace.label} · performance ${Math.round(j.performance)}% · strikes ${pts}/${j.casual ? 2 : 3} (4-week window)`),
      h('div', { class: 's' }, next ? `Next shift: ${weekdayName(next.start)} ${fmtTime(next.start)}–${fmtTime(next.end)}` : 'No shifts'),
      h('div', { class: 'row', style: 'margin-top:8px' }, nav, sick, quit),
    ), h('h3', { class: 'muted', style: 'font-size:13px' }, 'Roster'),
      h('div', { class: 'list' }, ...upcoming.map((x) => h('div', { class: 'item s' }, `${weekdayName(x.start)} ${fmtTime(x.start)}–${fmtTime(x.end)} ${x.status === 'sick' ? '(sick)' : ''}`))),
      ...(j.strikes.length ? [h('h3', { class: 'muted', style: 'font-size:13px' }, 'Record')] : []),
      ...j.strikes.slice(-4).map((st) => h('div', { class: 'item s bad' }, `${st.reason} (+${st.points})`)));
  }
  body.append(h('h3', { class: 'muted', style: 'font-size:13px' }, 'Job listings'));
  const list = h('div', { class: 'list' });
  for (const def of JOBS) {
    const req = sim.meetsRequirements(def);
    const apply = h('button', { class: `btn small ${req.ok ? 'primary' : ''}`, disabled: !req.ok || !!s.job }, s.job ? 'Quit first' : req.ok ? 'Apply' : 'Locked');
    apply.onclick = () => {
      const wp = host.findWorkplace(def.id);
      if (!wp) { host.toast('No workplace for that job nearby.', 'warn'); return; }
      const r = sim.applyJob(def.id, wp);
      host.toast(r.msg, r.ok ? 'good' : 'warn');
      host.refresh();
      openPhone(host, 'jobs');
    };
    list.append(h('div', { class: 'item' },
      h('div', { class: 'row' }, h('div', { class: 'grow' }, h('div', { class: 't' }, `${def.title} · ${fmtMoney(def.pay)}/hr`), h('div', { class: 's' }, req.ok ? def.blurb : req.why!)), apply)));
  }
  body.append(list, h('p', { class: 'muted', style: 'font-size:12px' }, 'Higher-paying jobs need a TAFE or university qualification. Miss shifts and your boss will warn you, then fire you.'));
  shell('Jobs', body, host, back);
}

function mailApp(host: PanelHost, back: () => void) {
  const s = host.sim.s;
  const got = s.mail.filter((m) => m.collected && !m.lost).slice().reverse();
  const waiting = host.sim.letterbox().length;
  shell('Mail', h('div', null,
    waiting ? h('p', { class: 'muted' }, `📬 ${waiting} letter(s) waiting in your letterbox at home.`) : null,
    got.length ? h('div', { class: 'list' }, ...got.map((m) => {
      const it = h('div', { class: `item ${m.read ? '' : 'unread'}`, style: 'cursor:pointer' }, h('div', { class: 't' }, m.subject), h('div', { class: 's' }, `${m.from} · Day ${dayIndex(m.deliverAt) + 1}`));
      it.onclick = () => { m.read = true; showLetter(m, host, () => openPhone(host, 'mail')); };
      return it;
    })) : h('p', { class: 'muted' }, 'No letters yet. Check your letterbox at home with R.'),
  ), host, back);
}

export function showLetter(m: Letter, host: PanelHost, back?: () => void) {
  shell(m.subject, h('div', null,
    h('p', { class: 'muted' }, `From: ${m.from}`),
    h('div', { class: 'item', style: 'white-space:pre-wrap;line-height:1.5' }, m.body),
  ), host, back);
}

function goalsApp(host: PanelHost, back: () => void) {
  const s = host.sim.s;
  shell('Life goals', h('div', { class: 'list' }, ...Object.entries(GOALS).map(([id, text]) =>
    h('div', { class: 'item' }, h('div', { class: 't' }, `${s.goals[id] ? '✅' : '⬜'} ${text}`), s.goals[id] ? h('div', { class: 's' }, `Day ${dayIndex(s.goals[id]) + 1}`) : null))), host, back);
}

function helpApp(host: PanelHost, back: () => void) {
  shell('Help', h('div', null,
    h('p', null, 'You start with 1,000 dollarz in a run-down apartment. Rent comes out every Monday at 9:00.'),
    h('ul', null,
      h('li', null, 'Get a job in the Jobs app, then turn up to your shifts (press R at the workplace).'),
      h('li', null, 'Eat, sleep and shower at home (R near the fridge, bed, shower).'),
      h('li', null, 'Shops are marked with icons. Press R at the door to buy things.'),
      h('li', null, 'Check your letterbox (R at your front door) — important letters come by post.'),
      h('li', null, 'Missing shifts: first a call from the boss, then a written warning, then you\'re fired.'),
      h('li', null, 'Cars: get a licence in the Driving app (knowledge test, then a driving test). Buy a car at a car yard (🚗 on the map) or from the classifieds. Press R next to your car to get in.'),
      h('li', null, 'V does something bad, only when there\'s something bad to do nearby — e.g. steal a parked car, break into a house, pocket an item in a shop, rob a bank teller (with a weapon), take a knocked-out officer\'s gear.'),
      h('li', null, 'Left click with an empty hand punches. Hold a weapon (F), aim with right click, and left click to fire. Assault, police assault, armed robbery and murder are all crimes.'),
      h('li', null, 'Everyone goes home at night. Walking alone after dark you may meet a hooded stranger — what happens depends on whether you\'ve done crimes.'),
      h('li', null, 'If the stranger likes the look of you, follow him — he leads you through the streets to the city\'s black market (or press R beside him to walk the rest of the way together).'),
      h('li', null, 'Map: tap anywhere to mark it. A yellow line along the streets leads you there — in the world and on the map.'),
      h('li', null, 'People talk. What you do — good or bad — gets around, and gets exaggerated. Listen to passers-by, and check the Chirp app.'),
      h('li', null, 'Good deeds: return lost wallets, help people who trip, give tourists directions, pick up litter, volunteer at a soup kitchen (places of worship, 10:00–15:00), donate in the Bank app. Odd Jobs app: small paid gigs.'),
      h('li', null, 'Speed cameras (grey poles, yellow band) on main roads: the fine and demerit points come by post. Too many points and your licence is suspended.'),
      h('li', null, 'Unpaid fines: reminder → licence suspended → warrant. The postie brings your mail in the morning (punching them loses it… for now).'),
      h('li', null, 'Charged with something serious? Go to court on the day (⚖️). Pick a lawyer, plead guilty or not guilty. Miss it and there’s a warrant. Wanted? Hand yourself in at a police station (🚓).'),
    ),
    h('p', { class: 'muted' }, 'Full controls are on the pause screen (Esc).'),
  ), host, back);
}

function mapApp(host: PanelHost, back: () => void) {
  const canvas = h('canvas', { style: 'width:100%;aspect-ratio:1;border-radius:12px;background:#0a1118;touch-action:none' }) as HTMLCanvasElement;
  let scale = 0.35; // px per metre
  const legend = h('div', { class: 'row', style: 'font-size:12px;margin-top:8px;gap:12px' },
    h('span', null, '🔺 you'), h('span', null, '🏠 home'), h('span', null, '💼 work'), h('span', null, '🛒 shops'), h('span', null, '🚗 car yards'), h('span', null, '📍 waypoint'));
  const zin = h('button', { class: 'btn small' }, '+'), zout = h('button', { class: 'btn small' }, '−');
  shell('Map', h('div', null, canvas, h('div', { class: 'row', style: 'margin-top:8px' }, zout, zin, h('span', { class: 'muted', style: 'font-size:12px' }, 'Tap anywhere (or a shop icon) to mark it — a yellow line leads you there.')), legend), host, back);
  const snap = host.mapSnapshot();
  const draw = () => {
    const W = (canvas.width = canvas.clientWidth * devicePixelRatio), H = (canvas.height = canvas.clientWidth * devicePixelRatio);
    const g = canvas.getContext('2d')!;
    const k = scale * devicePixelRatio;
    const X = (x: number) => W / 2 + (x - snap.px) * k, Y = (y: number) => H / 2 - (y - snap.py) * k;
    g.fillStyle = '#0f1a14'; g.fillRect(0, 0, W, H);
    for (const c of snap.chunks) {
      g.fillStyle = '#244a5c';
      const cell = 4;
      for (const r of c.water) g.fillRect(X(r.x0), Y(r.y1), (r.x1 - r.x0) * k + 1, (r.y1 - r.y0) * k + 1);
      void cell;
      g.fillStyle = '#2f4a33';
      for (const a of c.areas) {
        if (a.cls > 2) continue;
        g.beginPath();
        for (let i = 0; i < a.pts.length; i += 2) (i ? g.lineTo : g.moveTo).call(g, X(a.pts[i]), Y(a.pts[i + 1]));
        g.fill();
      }
      g.fillStyle = '#39424c';
      for (const b of c.buildings) {
        g.beginPath();
        for (let i = 0; i < b.pts.length; i += 2) (i ? g.lineTo : g.moveTo).call(g, X(b.pts[i]), Y(b.pts[i + 1]));
        g.fill();
      }
      for (const r of c.roads) {
        if (r.cls > 7) continue;
        g.strokeStyle = r.cls <= 2 ? '#e0c068' : '#9aa5b1';
        g.lineWidth = Math.max(1, (r.cls <= 2 ? 3 : r.cls <= 5 ? 2 : 1) * devicePixelRatio);
        g.beginPath();
        for (let i = 0; i < r.pts.length; i += 2) (i ? g.lineTo : g.moveTo).call(g, X(r.pts[i]), Y(r.pts[i + 1]));
        g.stroke();
      }
    }
    if (snap.route && snap.route.length >= 4) {
      g.strokeStyle = '#ffd400';
      g.lineWidth = 4 * devicePixelRatio;
      g.lineJoin = 'round'; g.lineCap = 'round';
      g.beginPath();
      for (let i = 0; i < snap.route.length; i += 2) (i ? g.lineTo : g.moveTo).call(g, X(snap.route[i]), Y(snap.route[i + 1]));
      g.stroke();
    }
    g.font = `${14 * devicePixelRatio}px system-ui`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const icon = (txt: string, x: number, y: number) => g.fillText(txt, X(x), Y(y));
    for (const p of snap.pois) if (SHOP_STOCK[p.k]) icon('🛒', p.x, p.y); else if (p.k === 'car_dealer') icon('🚗', p.x, p.y);
    icon('🏠', snap.home.x, snap.home.y);
    if (snap.work) icon('💼', snap.work.x, snap.work.y);
    if (snap.waypoint) icon('📍', snap.waypoint.x, snap.waypoint.y);
    g.save();
    g.translate(W / 2, H / 2);
    g.rotate(-snap.heading + Math.PI / 2);
    g.fillStyle = '#ffd166';
    g.beginPath(); g.moveTo(0, -10 * devicePixelRatio); g.lineTo(7 * devicePixelRatio, 8 * devicePixelRatio); g.lineTo(-7 * devicePixelRatio, 8 * devicePixelRatio); g.fill();
    g.restore();
  };
  zin.onclick = () => { scale = Math.min(2, scale * 1.5); draw(); };
  zout.onclick = () => { scale = Math.max(0.08, scale / 1.5); draw(); };
  canvas.addEventListener('click', (e) => {
    const rect = canvas.getBoundingClientRect();
    const mx = (e.clientX - rect.left) * devicePixelRatio, my = (e.clientY - rect.top) * devicePixelRatio;
    const k = scale * devicePixelRatio;
    const wx = snap.px + (mx - canvas.width / 2) / k, wy = snap.py - (my - canvas.height / 2) / k;
    let best: Poi | null = null, bd = 18 / k;
    for (const p of snap.pois) {
      if (!SHOP_STOCK[p.k]) continue;
      const d = Math.hypot(p.x - wx, p.y - wy);
      if (d < bd) { bd = d; best = p; }
    }
    if (best) { host.setWaypoint(best.x, best.y, SHOP_STOCK[best.k].title); host.toast(`Waypoint: ${SHOP_STOCK[best.k].title} — follow the yellow line`, 'info'); }
    else { host.setWaypoint(wx, wy, 'Map marker'); host.toast('Marker set — follow the yellow line', 'info'); }
    const fresh = host.mapSnapshot();
    snap.waypoint = fresh.waypoint; snap.route = fresh.route;
    draw();
  });
  requestAnimationFrame(draw);
}

// ---------------------------------------------------------------- driving: licence + cars
const STAGE: Record<string, string> = { none: 'No licence', learner: 'Learner permit (L plates)', provisional: 'Provisional licence (P plates)', full: 'Full licence' };

function drivingApp(host: PanelHost, back: () => void) {
  const sim = host.sim, s = sim.s;
  const stage = s.player.licenceStage;
  const body = h('div', null,
    h('div', { class: 'item' },
      h('div', { class: 't' }, `🪪 ${STAGE[stage]}`),
      h('div', { class: 's' }, stage === 'none' ? `Step 1: pass the learner knowledge test (${LICENCE_FEES.knowledge} dollarz). Step 2: pass a driving test (${LICENCE_FEES.driving} dollarz).` : stage === 'learner' ? `Step 2: book a driving test (${LICENCE_FEES.driving} dollarz). The examiner meets you with a test car nearby.`
        : !sim.licenceValid ? `SUSPENDED until day ${dayIndex(s.player.suspendedUntil ?? 0) + 1} (${s.player.suspendReason}). Driving while suspended is an offence.`
        : `Demerit points: ${sim.demeritTotal()} of ${stage === 'full' ? DEMERIT_LIMIT.full : DEMERIT_LIMIT.provisional}. ${stage === 'provisional' ? 'P plates come off after 28 days without a suspension. ' : ''}Fixed speed cameras (grey poles with a yellow band) watch the main roads.`),
      h('div', { class: 'row', style: 'margin-top:8px' },
        stage === 'none' ? (() => { const b = h('button', { class: 'btn small primary' }, 'Take the knowledge test'); b.onclick = () => knowledgeTest(host); return b; })() : null,
        stage === 'learner' ? (() => { const b = h('button', { class: 'btn small primary' }, 'Book a driving test'); b.onclick = () => { const r = host.startDrivingTest(); host.toast(r.msg, r.ok ? 'good' : 'warn'); host.refresh(); }; return b; })() : null,
      ),
    ),
    h('h3', { class: 'muted', style: 'font-size:13px' }, 'My cars'),
    s.vehicles.length ? h('div', { class: 'list' }, ...s.vehicles.map((v) => {
      const b = h('button', { class: 'btn small' }, 'Find');
      b.onclick = () => host.locateCar(v.id);
      return h('div', { class: 'item' }, h('div', { class: 'row' }, h('div', { class: 'grow' }, h('div', { class: 't' }, `${CAR_BY_ID[v.model]?.name ?? v.model}${v.stolen ? ' (stolen!)' : ''}`), h('div', { class: 's' }, `${v.plate} · condition ${Math.round(v.health)}%`)), b));
    })) : h('p', { class: 'muted' }, 'No car yet. Buy one at a car yard (look for 🚗 dealers on the map) or from the classifieds below.'),
    h('h3', { class: 'muted', style: 'font-size:13px' }, 'Classifieds — used cars, delivered to your street'),
    h('div', { class: 'list' }, ...CARS.filter((c) => c.price <= 18000).map((c) => carRow(host, c.id, () => host.buyCarDelivered(c.id)))),
    h('p', { class: 'muted', style: 'font-size:12px' }, 'New cars (SUVs, sports coupes, luxury) are sold at car yards.'),
  );
  shell('Driving', body, host, back);
}

function carRow(host: PanelHost, id: string, buy: () => { ok: boolean; msg: string }) {
  const c = CAR_BY_ID[id];
  const b = h('button', { class: 'btn small primary', disabled: !host.sim.canAfford(c.price) }, `Buy ${fmtMoney(c.price)}`);
  b.onclick = () => { const r = buy(); host.toast(r.msg, r.ok ? 'good' : 'warn'); host.refresh(); if (r.ok) host.close(); };
  return h('div', { class: 'item' }, h('div', { class: 'row' }, h('div', { class: 'grow' }, h('div', { class: 't' }, `🚗 ${c.name}`), h('div', { class: 's' }, `${c.blurb} Top speed ${Math.round(c.topSpeed * 3.6)} km/h.`)), b));
}

function knowledgeTest(host: PanelHost) {
  const qs = host.sim.knowledgeQuestions(3);
  const answers: number[] = qs.map(() => -1);
  const render = () => {
    const submit = h('button', { class: 'btn primary', disabled: answers.includes(-1) }, `Submit (${LICENCE_FEES.knowledge} dollarz)`);
    submit.onclick = () => {
      const r = host.sim.takeKnowledgeTest(qs, answers);
      host.toast(r.msg, r.ok ? 'good' : 'warn');
      host.refresh();
      openPhone(host, 'driving');
    };
    shell('Learner knowledge test', h('div', null,
      ...qs.map((qi, n) => h('div', { class: 'item', style: 'margin-bottom:8px' },
        h('div', { class: 't' }, `${n + 1}. ${QUIZ[qi].q}`),
        h('div', { class: 'chips', style: 'margin-top:6px' }, ...QUIZ[qi].options.map((o, oi) => {
          const c = h('button', { class: `chip ${answers[n] === oi ? 'sel' : ''}` }, o);
          c.onclick = () => { answers[n] = oi; render(); };
          return c;
        })))),
      submit,
    ), host, () => openPhone(host, 'driving'));
  };
  render();
}

/** Car yard counter: every model, delivered out the front. */
export function openCarYard(host: PanelHost, buy: (modelId: string) => { ok: boolean; msg: string }) {
  shell('Westside Motors — car yard', h('div', null,
    h('p', { class: 'muted' }, `You have ${fmtMoney(Math.floor(host.sim.s.player.money))}. ${host.sim.s.player.licence ? '' : 'You can buy without a licence, but driving unlicensed is an offence.'}`),
    h('div', { class: 'list' }, ...CARS.map((c) => carRow(host, c.id, () => buy(c.id)))),
  ), host);
}

// ---------------------------------------------------------------- black market
export function openFence(host: PanelHost) {
  const sim = host.sim, inv = sim.s.inventory;
  const render = () => {
    const carried = [...inv.pockets, ...(inv.backpack?.items ?? [])];
    shell('The fence', h('div', null,
      h('p', { class: 'muted' }, `"No questions asked." You have ${fmtMoney(Math.floor(sim.s.player.money))}.`),
      h('h3', { class: 'muted', style: 'font-size:13px' }, 'Sell'),
      carried.length ? h('div', { class: 'list' }, ...carried.map((i) => {
        const it = ITEMS[i.id];
        const b = h('button', { class: 'btn small primary' }, `Sell ${fmtMoney(fencePrice(i.id))}`);
        b.onclick = () => { const r = sim.sellToFence(i.id); host.toast(r.msg, r.ok ? 'good' : 'warn'); host.refresh(); render(); };
        return h('div', { class: 'item' }, h('div', { class: 'row' }, h('div', { class: 'grow' }, h('div', { class: 't' }, `${it?.icon ?? '📦'} ${it?.name ?? i.id} ×${i.n}`)), b));
      })) : h('p', { class: 'muted' }, 'You have nothing to sell. Stolen goods (TVs, laptops, jewellery, phones) fetch the best prices.'),
      h('h3', { class: 'muted', style: 'font-size:13px' }, 'Buy (illegal)'),
      h('div', { class: 'list' }, ...BLACK_MARKET_STOCK.map((id) => {
        const it = ITEMS[id];
        const b = h('button', { class: 'btn small', disabled: !sim.canAfford(it.price) }, `Buy ${fmtMoney(it.price)}`);
        b.onclick = () => { const r = sim.buyIllegal(id); host.toast(r.msg, r.ok ? 'warn' : 'warn'); host.refresh(); render(); };
        const what = it.weapon === 'gun' ? 'Hold it (F), aim (right click) and people put their hands up. Shooting people is armed assault — or murder.' : it.weapon === 'taser' ? 'Knocks someone out for a while at close range.' : it.tool === 'lockpick' ? 'Needed to crack bank vaults.' : 'Hides your face (cosmetic for now).';
        return h('div', { class: 'item' }, h('div', { class: 'row' }, h('div', { class: 'grow' }, h('div', { class: 't' }, `${it.icon} ${it.name}`), h('div', { class: 's' }, what)), b));
      })),
      h('p', { class: 'muted', style: 'font-size:12px' }, 'Carrying a gun or taser is illegal — the police take them and add it to your record if they arrest you.'),
    ), host);
  };
  render();
}

// ---------------------------------------------------------------- shop
export function openShop(host: PanelHost, kind: string, onBought: (itemId: string) => void) {
  const stock = SHOP_STOCK[kind];
  if (!stock) return;
  const sim = host.sim;
  const render = () => {
    shell(stock.title, h('div', null,
      h('p', { class: 'muted' }, `You have ${fmtMoney(Math.floor(sim.s.player.money))}. Carrying ${sim.invCount()}/${sim.invCapacity()}.`),
      h('div', { class: 'list' }, ...stock.items.map((id) => {
        const it = ITEMS[id];
        const price = sim.priceOf(id);
        const buy = h('button', { class: 'btn small primary', disabled: !sim.canAfford(price) }, `Buy ${fmtMoney(price)}`);
        buy.onclick = () => {
          const r = sim.buy(id);
          host.toast(r.msg, r.ok ? 'good' : 'warn');
          if (r.ok) onBought(id);
          host.refresh();
          render();
        };
        const what = it.effect ? Object.entries(it.effect).map(([k, v]) => `${k} ${v! > 0 ? '+' : ''}${v}`).join(', ') : it.fridgeMeals ? `+${it.fridgeMeals} meals at home` : it.backpackSlots ? `+${it.backpackSlots} inventory slots` : it.outfit ? 'Random new outfit colours' : '';
        return h('div', { class: 'item' }, h('div', { class: 'row' }, h('div', { class: 'grow' }, h('div', { class: 't' }, `${it.icon} ${it.name}`), h('div', { class: 's' }, `${what}${it.eatNow ? ' · eat here' : it.carry ? ' · take away' : ''}`)), buy));
      })),
    ), host);
  };
  render();
}

// ---------------------------------------------------------------- backpack
export function openBackpack(host: PanelHost, onHold: (id: string | null) => void) {
  const sim = host.sim, inv = sim.s.inventory;
  const render = () => {
    const row = (id: string, n: number) => {
      const it = ITEMS[id];
      const hold = h('button', { class: 'btn small' }, inv.held === id ? 'Holding' : 'Hold (F)');
      hold.onclick = () => { inv.held = inv.held === id ? null : id; onHold(inv.held); render(); };
      const use = h('button', { class: 'btn small primary', disabled: !it.effect }, 'Use');
      use.onclick = () => { const r = sim.useItem(id); if (r.ok) host.toast(`Used ${it.name}.${r.rubbish ? ' Bin the rubbish (Q near a bin).' : ''}`, 'good'); if (r.rubbish) sim.s.flags.rubbish = true; host.refresh(); render(); };
      return h('div', { class: 'item' }, h('div', { class: 'row' }, h('div', { class: 'grow' }, h('div', { class: 't' }, `${it.icon} ${it.name} ×${n}`)), hold, use));
    };
    shell(inv.backpack ? `Backpack (${sim.invCount()}/${sim.invCapacity()})` : `Pockets (${sim.invCount()}/${POCKET_SLOTS})`, h('div', null,
      inv.backpack ? null : h('p', { class: 'muted' }, 'No backpack — just your pockets. Buy one at a clothing, department or sports store.'),
      h('h3', { class: 'muted', style: 'font-size:13px' }, 'Pockets'),
      inv.pockets.length ? h('div', { class: 'list' }, ...inv.pockets.map((i) => row(i.id, i.n))) : h('p', { class: 'muted' }, 'Empty.'),
      inv.backpack ? h('h3', { class: 'muted', style: 'font-size:13px' }, 'Backpack') : null,
      inv.backpack ? (inv.backpack.items.length ? h('div', { class: 'list' }, ...inv.backpack.items.map((i) => row(i.id, i.n))) : h('p', { class: 'muted' }, 'Empty.')) : null,
      h('p', { class: 'muted', style: 'font-size:12px' }, `At home: ${sim.s.home.fridgeMeals} meals in the fridge.`),
    ), host);
  };
  render();
}

export { JOB_BY_ID };

// ---------------------------------------------------------------- Chirp (what the city is saying)
function feedApp(host: PanelHost, back: () => void) {
  const feed = host.sim.s.people?.feed ?? [];
  const now = host.sim.s.time;
  const ago = (t: number) => { const m = Math.max(0, now - t); return m < 60 ? `${Math.round(m)}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`; };
  shell('Chirp', h('div', null,
    h('p', { class: 'muted', style: 'font-size:12px;margin-top:0' }, 'Local posts. People talk — about anything, and maybe about you.'),
    feed.length ? h('div', null, ...feed.map((p) => h('div', { class: 'feed-post' }, h('b', null, p.who), ' ', h('span', { class: 'muted' }, `· ${ago(p.t)}`), h('div', null, p.text))))
      : h('p', { class: 'muted' }, 'Nothing much happening. Quiet day in the city.'),
  ), host, back);
}

// ---------------------------------------------------------------- Odd Jobs (gigs)
function gigsApp(host: PanelHost, back: () => void) {
  const g = host.sim.s.gig;
  const body = h('div', null, h('p', { class: 'muted', style: 'font-size:12px;margin-top:0' }, 'Small jobs from people nearby. No boss, no roster. Follow the yellow line.'));
  if (g) {
    const cancel = h('button', { class: 'btn small' }, 'Give up');
    cancel.onclick = () => { host.cancelGig(); host.toast('Odd job cancelled.', 'info'); openPhone(host, 'gigs'); };
    body.append(h('div', { class: 'item' }, h('div', { class: 't' }, `In progress: ${g.title} — ${fmtMoney(g.pay)}`),
      h('div', { class: 's' }, g.pickup && !g.picked ? `Collect from ${g.pickup.label}, then deliver to ${g.dropoff.label}.` : `Go to ${g.dropoff.label}.`), h('div', { class: 'row', style: 'margin-top:6px' }, cancel)));
  } else {
    const offers = host.gigOffers();
    if (!offers.length) body.append(h('p', { class: 'muted' }, 'No odd jobs around here right now. Try a busier area.'));
    body.append(h('div', { class: 'list' }, ...offers.map((o, i) => {
      const b = h('button', { class: 'btn small primary' }, 'Accept');
      b.onclick = () => { host.toast(host.acceptGig(i), 'good'); host.close(); };
      return h('div', { class: 'item' }, h('div', { class: 'row' }, h('div', { class: 'grow' }, h('div', { class: 't' }, `${o.title} — ${fmtMoney(o.pay)}`), h('div', { class: 's' }, o.pickup ? `${o.pickup.label} → ${o.dropoff.label}` : o.dropoff.label)), b));
    })));
  }
  shell('Odd Jobs', body, host, back);
}

// ---------------------------------------------------------------- court
export interface CourtInfo { charges: string[]; court: string; custody: boolean; money: number; lawDegree: boolean }

/** Your day in court: pick a lawyer, enter a plea, hear the verdict. */
export function openCourt(host: PanelHost, info: CourtInfo, hear: (lawyer: LawyerId, plea: 'guilty' | 'not_guilty') => { ok: boolean; msg: string }) {
  let lawyer: LawyerId = info.money < LEGAL_AID_LIMIT ? 'legal_aid' : 'budget';
  const list = h('div', { class: 'list' });
  const draw = () => list.replaceChildren(...LAWYERS.map((l) => {
    const eligible = l.id === 'legal_aid' ? info.money < LEGAL_AID_LIMIT : l.fee <= info.money;
    const r = h('input', { type: 'radio', name: 'lawyer', checked: lawyer === l.id, disabled: !eligible });
    r.onchange = () => { lawyer = l.id; };
    const blurb = l.id === 'self' && info.lawDegree ? 'You have a Law degree — you know what you’re doing.' : l.blurb;
    return h('label', { class: 'item', style: `display:flex;gap:10px;align-items:flex-start;${eligible ? '' : 'opacity:.5'}` }, r,
      h('div', null, h('div', { class: 't' }, `${l.name}${l.fee ? ` — ${fmtMoney(l.fee)}` : ' — free'}`), h('div', { class: 's' }, eligible ? blurb : l.id === 'legal_aid' ? `Only if you have under ${fmtMoney(LEGAL_AID_LIMIT)}.` : 'You can’t afford them.')));
  }));
  draw();
  const verdict = h('div', null);
  const plead = (plea: 'guilty' | 'not_guilty') => {
    const r = hear(lawyer, plea);
    if (!r.ok) { host.toast(r.msg, 'warn'); return; }
    const done = h('button', { class: 'btn primary' }, info.custody ? 'Leave court' : 'Leave court');
    done.onclick = () => host.close();
    verdict.replaceChildren(h('div', { class: 'item', style: 'margin-top:10px' }, h('div', { class: 't' }, '⚖️ The magistrate:'), h('p', null, r.msg)), done);
    guilty.disabled = notGuilty.disabled = true;
    host.refresh();
  };
  const guilty = h('button', { class: 'btn' }, 'Plead guilty (25% off the sentence)');
  guilty.onclick = () => plead('guilty');
  const notGuilty = h('button', { class: 'btn primary' }, 'Plead not guilty (trial)');
  notGuilty.onclick = () => plead('not_guilty');
  shell(`⚖️ ${info.court}`, h('div', null,
    h('p', null, `${info.custody ? 'Brought up from the cells. ' : ''}You are charged with: `, h('b', null, info.charges.join(', ')), '.'),
    h('h3', { class: 'muted', style: 'font-size:13px' }, 'Who represents you?'),
    list,
    h('div', { class: 'row', style: 'margin-top:12px;flex-wrap:wrap' }, guilty, notGuilty),
    h('p', { class: 'muted', style: 'font-size:12px' }, 'Guilty: certain conviction, lighter sentence. Not guilty: a trial — a good lawyer may get you off, but if convicted there’s no discount. A good reputation counts as character references.'),
    verdict,
  ), host);
}
