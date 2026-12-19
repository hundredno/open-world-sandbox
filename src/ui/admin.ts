// Admin mode panel (unlocked by typing the code on the Esc screen). Testing tools only.
import { h, fmtMoney } from './dom';
import { JOBS } from '../core/data/jobs';
import { HOUSING } from '../core/data/housing';
import { REP_TIERS, repTier } from '../core/law';
import { ITEMS } from '../core/data/items';
import type { GameState } from '../core/state';

export const ADMIN_CODE = 'iam100yearsold';

export interface AdminApi {
  state: GameState;
  flying: boolean;
  setFlying(v: boolean): void;
  destinations(): { label: string; x: number; y: number }[];
  teleport(x: number, y: number): void;
  addMoney(n: number): void;
  grantProperty(tier: number, moveIn: boolean): string;
  moveInto(id: number): void;
  setReputation(score: number, fame: number): void;
  setWanted(level: number): void;
  lawTool(what: 'fine' | 'warrant' | 'charge' | 'community' | 'demerits'): string;
  spawnDeed(kind: string): string;
  postieNow(): string;
  clearRecord(): void;
  fillNeeds(): void;
  setGod(v: boolean): void;
  setHour(h: number): void;
  skipDays(n: number): void;
  setTimeScale(v: number): void;
  timeScale: number;
  giveJob(id: string): string;
  giveQualification(id: string, field?: string): void;
  giveLicence(): void;
  giveItem(id: string): string;
  crowdTarget: number;
  setCrowd(n: number): void;
  debug(): Record<string, string | number>;
  toast(t: string): void;
}

export function adminPanel(api: AdminApi, rerender: () => void): HTMLElement {
  const s = api.state;
  const btn = (label: string, fn: () => void, primary = false) => {
    const b = h('button', { class: `btn small ${primary ? 'primary' : ''}` }, label);
    b.onclick = () => { fn(); rerender(); };
    return b;
  };
  const section = (title: string, ...kids: (HTMLElement | string | null)[]) => h('div', { class: 'item', style: 'margin-bottom:10px' }, h('div', { class: 't', style: 'margin-bottom:6px' }, title), ...kids);

  // teleport
  const dests = api.destinations();
  const destSel = h('select', null, ...dests.map((d, i) => h('option', { value: i }, d.label)));
  const tx = h('input', { type: 'text', placeholder: 'x (m east)', style: 'width:110px' });
  const ty = h('input', { type: 'text', placeholder: 'y (m north)', style: 'width:110px' });
  // reputation
  const rep = h('input', { type: 'range', min: -100, max: 100, step: 1, value: s.reputation.score });
  const fame = h('input', { type: 'range', min: 0, max: 100, step: 1, value: s.reputation.fame });
  const repLbl = h('span', null, `Reputation ${s.reputation.score} · fame ${s.reputation.fame} → ${repTier(s.reputation.score, s.reputation.fame)}`);
  const repUpd = () => { repLbl.textContent = `Reputation ${rep.value} · fame ${fame.value} → ${repTier(+rep.value, +fame.value)}`; };
  rep.oninput = repUpd; fame.oninput = repUpd;
  rep.onchange = fame.onchange = () => api.setReputation(+rep.value, +fame.value);
  // property
  const tierSel = h('select', null, ...HOUSING.map((t) => h('option', { value: t.tier }, `${t.tier}. ${t.name}`)));
  const moveIn = h('input', { type: 'checkbox', checked: true });
  // career
  const jobSel = h('select', null, ...JOBS.map((j) => h('option', { value: j.id }, `${j.title} (${j.pay}/hr)`)));
  const quals = [['tafe-cert3', 'Hospitality'], ['tafe-cert3', 'Individual Support'], ['tafe-cert4', 'Electrotechnology'], ['bachelor', 'Nursing'], ['bachelor', 'Teaching'], ['bachelor', 'IT'], ['bachelor', 'Engineering'], ['master', 'Law'], ['master', 'Medicine'], ['phd', 'Science']];
  const qualSel = h('select', null, ...quals.map(([q, f], i) => h('option', { value: i }, `${q} · ${f}`)));
  const itemSel = h('select', null, ...Object.values(ITEMS).map((it) => h('option', { value: it.id }, `${it.icon} ${it.name}${it.illegal ? ' (illegal)' : ''}`)));
  const crowd = h('input', { type: 'range', min: 0, max: 80, step: 2, value: api.crowdTarget });
  crowd.onchange = () => api.setCrowd(+crowd.value);
  const hour = h('input', { type: 'range', min: 0, max: 23.5, step: 0.5, value: 12 });
  hour.onchange = () => api.setHour(+hour.value);
  const dbg = api.debug();

  return h('div', null,
    h('p', { class: 'muted', style: 'font-size:13px;margin-top:0' }, 'Admin mode — testing tools. Changes apply immediately to this save.'),
    section('Status', h('div', { class: 'kv', style: 'font-size:13px' }, ...Object.entries(dbg).flatMap(([k, v]) => [h('span', { class: 'muted' }, k), h('span', { class: 'v' }, String(v))]))),
    section('Movement',
      h('div', { class: 'row' }, btn(api.flying ? '🛬 Stop flying' : '🕊️ Fly (WASD, Space up, Shift down, double-tap W fast)', () => api.setFlying(!api.flying), true)),
      h('div', { class: 'row', style: 'margin-top:8px' }, destSel, btn('Teleport', () => { const d = dests[+destSel.value]; if (d) api.teleport(d.x, d.y); })),
      h('div', { class: 'row', style: 'margin-top:8px' }, tx, ty, btn('Go to x,y', () => { const x = parseFloat(tx.value), y = parseFloat(ty.value); if (Number.isFinite(x) && Number.isFinite(y)) api.teleport(x, y); })),
    ),
    section(`Money — ${fmtMoney(Math.floor(s.player.money))}`,
      h('div', { class: 'row' }, ...[1000, 10000, 100000, 1000000].map((n) => btn(`+${n.toLocaleString()}`, () => api.addMoney(n))), btn('Zero', () => api.addMoney(-s.player.money))),
    ),
    section('Property',
      h('div', { class: 'row' }, tierSel, h('label', { class: 'row' }, moveIn, h('span', null, 'move in')), btn('Grant nearby', () => api.toast(api.grantProperty(+tierSel.value, moveIn.checked)), true)),
      ...s.properties.map((p) => h('div', { class: 'row', style: 'margin-top:6px;font-size:13px' }, h('span', { class: 'grow' }, `#${p.id} ${p.name} (${fmtMoney(p.value)})${s.home.building.c === p.c && s.home.building.b === p.b ? ' · home' : ''}`), btn('Move in', () => api.moveInto(p.id)), btn('Go', () => api.teleport(p.x, p.y)))),
    ),
    section('Reputation (hidden in normal play)', h('label', { class: 'field' }, repLbl, rep), h('label', { class: 'field' }, h('span', null, 'Fame'), fame), h('div', { class: 'muted', style: 'font-size:12px' }, REP_TIERS.join(' · '))),
    section(`Law — wanted ${s.law.wanted}, fines ${fmtMoney(s.law.finesOwed)}, record ${s.law.record.length}`,
      h('div', { class: 'row' }, ...[0, 1, 2, 3].map((n) => btn(n ? `Wanted ${n} (call police)` : 'Clear wanted', () => api.setWanted(n))), btn('Clear record + fines', () => api.clearRecord())),
      h('div', { class: 'row', style: 'margin-top:6px' }, btn('Fine notice (400)', () => api.toast(api.lawTool('fine'))), btn('+4 demerits', () => api.toast(api.lawTool('demerits'))), btn('Issue warrant', () => api.toast(api.lawTool('warrant'))), btn('Charge me (court now)', () => api.toast(api.lawTool('charge'))), btn('2 h community service', () => api.toast(api.lawTool('community'))), btn('Postie now', () => api.toast(api.postieNow()))),
    ),
    section('Good deeds (spawn near you)',
      h('div', { class: 'row' }, ...['wallet', 'litter', 'trip', 'tourist'].map((k) => btn(k, () => api.toast(api.spawnDeed(k))))),
    ),
    section('Items — get anything in the game',
      h('div', { class: 'row' }, itemSel, btn('Give item', () => api.toast(api.giveItem(itemSel.value)), true)),
      h('div', { class: 'row', style: 'margin-top:6px' }, ...['handgun', 'taser', 'lockpick', 'backpack_l', 'groceries', 'firstaid'].map((id) => btn(`${ITEMS[id].icon} ${ITEMS[id].name.split(' (')[0]}`, () => api.toast(api.giveItem(id))))),
    ),
    section('Body',
      h('div', { class: 'row' }, btn('Fill needs + health', () => api.fillNeeds()), btn(s.flags.god ? 'God mode: ON' : 'God mode: off', () => api.setGod(!s.flags.god))),
    ),
    section('Time',
      h('label', { class: 'field' }, h('span', null, 'Set hour (today)'), hour),
      h('div', { class: 'row' }, btn('+1 day', () => api.skipDays(1)), btn('+1 week', () => api.skipDays(7)), ...[1, 10, 60].map((v) => btn(`${v}× speed${api.timeScale === v ? ' ✓' : ''}`, () => api.setTimeScale(v)))),
    ),
    section('Career',
      h('div', { class: 'row' }, jobSel, btn('Give job', () => api.toast(api.giveJob(jobSel.value)))),
      h('div', { class: 'row', style: 'margin-top:6px' }, qualSel, btn('Give qualification', () => { const [q, f] = quals[+qualSel.value]; api.giveQualification(q, f); })),
      h('div', { class: 'row', style: 'margin-top:6px' }, btn(s.player.licence ? 'Licence ✓' : 'Give driver licence', () => api.giveLicence())),
    ),
    section('World', h('label', { class: 'field' }, h('span', null, `Pedestrians (now ${api.crowdTarget})`), crowd)),
  );
}
