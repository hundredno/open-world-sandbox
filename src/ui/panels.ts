// Phone apps, shop, backpack and letters.
import { h, ui, fmtMoney } from './dom';
import type { Sim } from '../core/sim';
import type { JobState, Letter } from '../core/state';
import { JOBS, JOB_BY_ID } from '../core/data/jobs';
import { ITEMS, SHOP_STOCK, POCKET_SLOTS } from '../core/data/items';
import { fmtTime, weekdayName, dayIndex } from '../core/clock';
import { GOALS } from '../core/sim';
import type { ChunkData, Poi } from '../world/mapdata/format';

export interface PanelHost {
  sim: Sim;
  findWorkplace(jobId: string): JobState['workplace'] | null;
  mapSnapshot(): { chunks: ChunkData[]; pois: Poi[]; px: number; py: number; heading: number; home: { x: number; y: number }; work: { x: number; y: number } | null; waypoint: { x: number; y: number } | null };
  setWaypoint(x: number, y: number, label: string): void;
  toast(text: string, tone?: 'info' | 'good' | 'bad' | 'warn'): void;
  close(): void;
  openPause(): void;
  refresh(): void;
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
  const unread = s.mail.filter((m) => m.collected && !m.read).length;
  const apps: [string, string, string, string][] = [
    ['bank', '🏦', 'Bank', '#1f6f5c'], ['jobs', '💼', 'Jobs', '#7b4fd6'], ['mail', '✉️', unread ? `Mail (${unread})` : 'Mail', '#d6893b'],
    ['map', '🗺️', 'Map', '#2d6cdf'], ['goals', '🏆', 'Goals', '#b0891c'], ['help', '❓', 'Help', '#4a5568'], ['settings', '⚙️', 'Settings', '#33414f'],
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
    case 'help': return helpApp(host, back);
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
    ),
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
  const got = s.mail.filter((m) => m.collected).slice().reverse();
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
    ),
    h('p', { class: 'muted' }, 'Full controls are on the pause screen (Esc).'),
  ), host, back);
}

function mapApp(host: PanelHost, back: () => void) {
  const canvas = h('canvas', { style: 'width:100%;aspect-ratio:1;border-radius:12px;background:#0a1118;touch-action:none' }) as HTMLCanvasElement;
  let scale = 0.35; // px per metre
  const legend = h('div', { class: 'row', style: 'font-size:12px;margin-top:8px;gap:12px' },
    h('span', null, '🔺 you'), h('span', null, '🏠 home'), h('span', null, '💼 work'), h('span', null, '🛒 shops'), h('span', null, '📍 waypoint'));
  const zin = h('button', { class: 'btn small' }, '+'), zout = h('button', { class: 'btn small' }, '−');
  shell('Map', h('div', null, canvas, h('div', { class: 'row', style: 'margin-top:8px' }, zout, zin, h('span', { class: 'muted', style: 'font-size:12px' }, 'Tap a shop icon to set a waypoint.')), legend), host, back);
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
    g.font = `${14 * devicePixelRatio}px system-ui`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const icon = (txt: string, x: number, y: number) => g.fillText(txt, X(x), Y(y));
    for (const p of snap.pois) if (SHOP_STOCK[p.k]) icon('🛒', p.x, p.y);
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
    if (best) { host.setWaypoint(best.x, best.y, SHOP_STOCK[best.k].title); snap.waypoint = { x: best.x, y: best.y }; draw(); host.toast(`Waypoint: ${SHOP_STOCK[best.k].title}`, 'info'); }
  });
  requestAnimationFrame(draw);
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
