// Character creator (name + looks, live 3D preview) and city picker.
import { h, ui } from './dom';
import { CITIES, START_CITIES, type CityId } from '../core/data/cities';
import type { Appearance, BodyType, HairStyle } from '../core/state';
import { linksFooter } from './screens';

const SKINS = ['#f6d7c3', '#eac3a3', '#d9a87f', '#c08a5e', '#9c6a44', '#7a4e2f', '#5a3822', '#3f2717'];
const HAIR = ['#1b1611', '#3b2a1e', '#6b4a2b', '#a0703f', '#d8b36a', '#e9d8a6', '#8c2f1f', '#9aa0a6', '#f2f2f2', '#3d5bd6', '#d14a8b'];
const CLOTH = ['#2d6cdf', '#d64545', '#2f9e66', '#f0b429', '#7b4fd6', '#1f2933', '#f5f5f5', '#e26d2e', '#11999e', '#8a5a44', '#c2c8cf', '#ff7aa2'];
const STYLES: HairStyle[] = ['short', 'long', 'bun', 'curly', 'mohawk', 'bald'];
const BODIES: BodyType[] = ['slim', 'average', 'broad'];

export interface CreatorResult { name: string; appearance: Appearance; city: CityId }

function randomAppearance(): Appearance {
  const r = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
  return { body: r(BODIES), height: 0.94 + Math.random() * 0.12, skin: r(SKINS), hairStyle: r(STYLES), hairColor: r(HAIR), top: r(CLOTH), bottom: r(['#1f2933', '#334e68', '#4a3b2f', '#6b7280', '#2b3a55']), shoes: r(['#111111', '#f5f5f5', '#6b4a2b', '#c0392b']) };
}

export function showCreator(onDone: (r: CreatorResult) => void, onBack: () => void) {
  const ap = randomAppearance();
  let name = '';
  let city: CityId | null = null;
  const root = h('div', { class: 'screen backdrop', id: 'creator' });
  const inner = h('div', { class: 'inner', style: 'width:min(980px,100%)' });
  root.append(inner);
  ui().append(root);

  let preview: { update(a: Appearance): void; dispose(): void } | null = null;
  const previewBox = h('div', { class: 'preview' }, h('div', { class: 'muted', style: 'position:absolute;inset:0;display:grid;place-items:center' }, 'Loading preview…'));
  void import('./creatorPreview').then((m) => {
    if (!root.isConnected) return;
    previewBox.replaceChildren();
    preview = m.mountPreview(previewBox, ap);
  });
  const refresh = () => preview?.update(ap);

  const swatches = (list: string[], key: keyof Appearance) => {
    const wrap = h('div', { class: 'swatches' });
    for (const c of list) {
      const s = h('button', { class: `swatch ${ap[key] === c ? 'sel' : ''}`, style: `background:${c}`, 'aria-label': c });
      s.onclick = () => { (ap as unknown as Record<string, unknown>)[key] = c; wrap.querySelectorAll('.swatch').forEach((x) => x.classList.remove('sel')); s.classList.add('sel'); refresh(); };
      wrap.append(s);
    }
    return wrap;
  };
  const chips = <T extends string>(list: T[], get: () => T, set: (v: T) => void) => {
    const wrap = h('div', { class: 'chips' });
    for (const v of list) {
      const c = h('button', { class: `chip ${get() === v ? 'sel' : ''}` }, v[0].toUpperCase() + v.slice(1));
      c.onclick = () => { set(v); wrap.querySelectorAll('.chip').forEach((x) => x.classList.remove('sel')); c.classList.add('sel'); refresh(); };
      wrap.append(c);
    }
    return wrap;
  };

  const step1 = () => {
    const nameInput = h('input', { type: 'text', maxlength: 24, placeholder: 'Type your name', value: name, autocomplete: 'off' });
    nameInput.oninput = () => (name = nameInput.value);
    const height = h('input', { type: 'range', min: 0.9, max: 1.1, step: 0.01, value: ap.height });
    height.oninput = () => { ap.height = +height.value; refresh(); };
    const next = h('button', { class: 'btn primary' }, 'Next: choose your city →');
    next.onclick = () => {
      if (!name.trim()) { nameInput.focus(); nameInput.style.borderColor = '#ff6b6b'; return; }
      step2();
    };
    const back = h('button', { class: 'btn' }, '← Back');
    back.onclick = () => { preview?.dispose(); root.remove(); onBack(); };
    const rnd = h('button', { class: 'btn small' }, '🎲 Randomise looks');
    rnd.onclick = () => { Object.assign(ap, randomAppearance()); step1(); refresh(); };
    inner.replaceChildren(
      h('div', { class: 'logo' }, h('h1', { style: 'font-size:clamp(26px,5vw,40px)' }, 'Who do you want to be?'), h('p', null, 'Your name and what you look like. You can buy new clothes later.')),
      h('div', { class: 'creator' },
        previewBox,
        h('div', { class: 'panel' },
          h('label', { class: 'field' }, h('span', null, 'Name'), nameInput),
          h('div', { class: 'row' }, h('h3', { class: 'grow', style: 'margin:8px 0' }, 'Looks'), rnd),
          h('label', { class: 'field' }, h('span', null, 'Body'), chips(BODIES, () => ap.body, (v) => (ap.body = v))),
          h('label', { class: 'field' }, h('span', null, 'Height'), height),
          h('label', { class: 'field' }, h('span', null, 'Skin tone'), swatches(SKINS, 'skin')),
          h('label', { class: 'field' }, h('span', null, 'Hair'), chips(STYLES, () => ap.hairStyle, (v) => (ap.hairStyle = v))),
          h('label', { class: 'field' }, h('span', null, 'Hair colour'), swatches(HAIR, 'hairColor')),
          h('label', { class: 'field' }, h('span', null, 'Top'), swatches(CLOTH, 'top')),
          h('label', { class: 'field' }, h('span', null, 'Pants'), swatches(['#1f2933', '#334e68', '#4a3b2f', '#6b7280', '#2b3a55', '#c2b280', '#f5f5f5', '#7b1e1e'], 'bottom')),
          h('label', { class: 'field' }, h('span', null, 'Shoes'), swatches(['#111111', '#f5f5f5', '#6b4a2b', '#c0392b', '#2d6cdf'], 'shoes')),
        ),
      ),
      h('div', { class: 'row', style: 'justify-content:space-between;margin-top:14px' }, back, next),
      linksFooter(),
    );
    if (!name) setTimeout(() => nameInput.focus(), 50);
  };

  const step2 = () => {
    const cards = START_CITIES.map((id) => {
      const c = CITIES[id];
      const card = h('button', { class: `city-card ${city === id ? 'sel' : ''}` },
        h('h3', null, c.name),
        h('p', null, c.blurb),
        h('p', null, c.flavour.join(' · ')),
        h('p', { style: 'margin-top:8px;color:var(--text)' }, 'Universities:'),
        h('ul', null, ...c.universities.map((u) => h('li', null, h('span', { class: 'stars' }, '★'.repeat(u.stars)), ' ', u.name, h('br'), h('span', { class: 'muted' }, u.fields.join(', '))))),
        h('p', null, `Rent from ${Math.round((250 * c.priceMultiplier) / 5) * 5} dollarz/week · Countryside: ${c.rural}`),
      );
      card.onclick = () => { city = id; step2(); };
      return card;
    });
    const go = h('button', { class: 'btn primary', disabled: !city }, city ? `Start life in ${CITIES[city].name} →` : 'Pick a city');
    go.onclick = () => { if (!city) return; preview?.dispose(); root.remove(); onDone({ name: name.trim(), appearance: { ...ap }, city }); };
    const back = h('button', { class: 'btn' }, '← Looks');
    back.onclick = () => step1();
    inner.replaceChildren(
      h('div', { class: 'logo' }, h('h1', { style: 'font-size:clamp(26px,5vw,40px)' }, `Where does ${name}'s story start?`), h('p', null, 'You start in a run-down apartment with 1,000 dollarz and some basic furniture. Your city decides which universities you can go to.')),
      h('div', { class: 'cities' }, ...cards),
      h('div', { class: 'row', style: 'justify-content:space-between;margin-top:14px' }, back, go),
      h('p', { class: 'muted', style: 'text-align:center;font-size:13px' }, 'Canberra unlocks later — only after you win a seat in parliament.'),
    );
  };
  step1();
}
