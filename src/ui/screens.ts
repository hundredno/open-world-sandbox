// Title / pause screen (shared), controls, settings, fullscreen and required links.
import { h, ui, REPO_URL, MAIZE_URL } from './dom';
import { BINDINGS, TOUCH_LAYOUT, GAMEPAD_LAYOUT } from '../input/bindings';
import { PRESETS, saveQuality, type DeviceInfo, type QualitySettings, type Tier } from '../boot/quality';
import { ADMIN_CODE } from './admin';

export function linksFooter(): HTMLElement {
  return h('div', null,
    h('div', { class: 'links' },
      h('a', { href: REPO_URL, target: '_blank', rel: 'noopener' }, '⑂ Fork me on GitHub'),
      h('a', { href: MAIZE_URL, target: '_blank', rel: 'noopener' }, 'More games on Maize.Live'),
      __OFFLINE__ ? null : h('a', { href: 'open-world-sandbox.html', download: 'open-world-sandbox.html' }, '⬇ Download for offline play'),
    ),
    h('div', { class: 'credits' }, 'Map data © OpenStreetMap contributors (ODbL) · Elevation: Copernicus GLO-30 · Businesses, universities and brands are fictional.'),
  );
}

export function forkRibbon(): HTMLElement {
  return h('div', { class: 'fork-ribbon' }, h('a', { href: REPO_URL, target: '_blank', rel: 'noopener' }, 'Fork me on GitHub'));
}

export function fullscreenButton(): HTMLElement | null {
  const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
  const supported = document.fullscreenEnabled || !!el.webkitRequestFullscreen;
  if (!supported) {
    const ios = /iPhone|iPod/.test(navigator.userAgent);
    return ios ? h('div', { class: 'muted', style: 'text-align:center;font-size:13px' }, 'Tip: Share → "Add to Home Screen" for full-screen play.') : null;
  }
  const btn = h('button', { class: 'btn' }, document.fullscreenElement ? '⤢ Exit fullscreen' : '⤢ Fullscreen');
  btn.onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
      else el.webkitRequestFullscreen?.();
      try { await (screen.orientation as ScreenOrientation & { unlock?: () => void })?.unlock?.(); } catch { /* ignore */ }
    } catch { /* user gesture / unsupported */ }
    btn.textContent = document.fullscreenElement ? '⤢ Exit fullscreen' : '⤢ Fullscreen';
  };
  return btn;
}

export function controlsPanel(): HTMLElement {
  const rows = BINDINGS.map((b) => h('tr', null,
    h('td', null, h('kbd', { class: b.bad ? 'bad' : '' }, b.label), b.action === 'pause' ? h('kbd', null, 'P') : null),
    h('td', null, b.desc),
  ));
  return h('div', null,
    h('h3', null, 'Keyboard + mouse'),
    h('table', { class: 'controls' }, h('tbody', null,
      ...rows,
      h('tr', null, h('td', null, h('kbd', null, 'W'), h('kbd', null, 'S')), h('td', null, 'Driving: throttle / brake; A D steer; Space handbrake; R get out (slow); Q bail out (fast)')),
    )),
    h('h3', null, 'Touch'),
    h('table', { class: 'controls' }, h('tbody', null, ...TOUCH_LAYOUT.map(([k, d]) => h('tr', null, h('td', null, k), h('td', null, d))))),
    h('h3', null, 'Gamepad'),
    h('p', { class: 'muted', style: 'font-size:14px' }, GAMEPAD_LAYOUT),
  );
}

export function settingsPanel(q: QualitySettings, device: DeviceInfo, onChange: (q: QualitySettings) => void): HTMLElement {
  const tierSel = h('select', null,
    ...(['low', 'medium', 'high'] as Tier[]).map((t) => h('option', { value: t, selected: q.tier === t }, `${t[0].toUpperCase()}${t.slice(1)}${device.recommended === t ? ' (recommended)' : ''}`)),
    h('option', { value: 'custom', selected: q.tier === 'custom' }, 'Custom'),
  );
  const view = h('input', { type: 'range', min: 300, max: 1200, step: 20, value: q.viewDistance });
  const viewLbl = h('span', null, `View distance: ${q.viewDistance} m`);
  const pr = h('input', { type: 'range', min: 0.5, max: 2, step: 0.05, value: q.pixelRatio });
  const prLbl = h('span', null, `Resolution scale cap: ${q.pixelRatio.toFixed(2)}×`);
  const shadows = h('select', null, ...[0, 1024, 2048].map((v) => h('option', { value: v, selected: q.shadows === v }, v ? `${v}px shadows` : 'No shadows')));
  const trees = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: q.treeDensity });
  const dyn = h('input', { type: 'checkbox', checked: q.dynamicResolution });
  const apply = (custom: boolean) => {
    const next: QualitySettings = custom
      ? { ...q, tier: 'custom', viewDistance: +view.value, pixelRatio: +pr.value, shadows: +shadows.value as 0 | 1024 | 2048, treeDensity: +trees.value, dynamicResolution: dyn.checked }
      : { ...PRESETS[tierSel.value as Tier] };
    Object.assign(q, next);
    view.value = String(q.viewDistance); pr.value = String(q.pixelRatio); shadows.value = String(q.shadows); trees.value = String(q.treeDensity); dyn.checked = q.dynamicResolution;
    if (!custom) tierSel.value = q.tier;
    else tierSel.value = 'custom';
    viewLbl.textContent = `View distance: ${q.viewDistance} m`;
    prLbl.textContent = `Resolution scale cap: ${q.pixelRatio.toFixed(2)}×`;
    saveQuality(q);
    onChange(q);
  };
  tierSel.onchange = () => (tierSel.value === 'custom' ? apply(true) : apply(false));
  for (const el of [view, pr, shadows, trees, dyn]) el.addEventListener('change', () => apply(true));
  view.addEventListener('input', () => (viewLbl.textContent = `View distance: ${view.value} m`));
  pr.addEventListener('input', () => (prLbl.textContent = `Resolution scale cap: ${(+pr.value).toFixed(2)}×`));
  return h('div', null,
    h('label', { class: 'field' }, h('span', null, 'Graphics preset'), tierSel),
    h('p', { class: 'muted', style: 'font-size:12px;margin:0' }, `Detected: ${device.renderer.slice(0, 80)} · ${device.cores} cores${device.memory ? ` · ${device.memory} GB` : ''} — ${device.reasons.join(', ')}`),
    h('label', { class: 'field' }, viewLbl, view),
    h('label', { class: 'field' }, prLbl, pr),
    h('label', { class: 'field' }, h('span', null, 'Shadows'), shadows),
    h('label', { class: 'field' }, h('span', null, 'Park tree density'), trees),
    h('label', { class: 'row' }, dyn, h('span', null, 'Dynamic resolution (keeps the frame rate up)')),
  );
}

export interface TitleOptions {
  mode: 'title' | 'pause';
  hasSave: boolean;
  device: DeviceInfo;
  quality: QualitySettings;
  onNew?: () => void;
  onContinue?: () => void;
  onResume?: () => void;
  onSave?: () => void;
  onImport?: () => void;
  onExport?: () => void;
  onQuit?: () => void;
  onQuality?: (q: QualitySettings) => void;
  /** Esc-screen admin mode: typing the code unlocks the Admin tab */
  admin?: { active: boolean; onUnlock: () => void; panel: (rerender: () => void) => HTMLElement };
}

/** The title screen; in-game it doubles as the Esc pause screen. */
export function showTitle(o: TitleOptions): HTMLElement {
  const root = h('div', { class: `screen ${o.mode === 'title' ? 'backdrop' : 'dim'}`, id: 'title' });
  const body = h('div', { class: 'inner' });
  let tab: 'menu' | 'controls' | 'settings' | 'admin' = 'menu';
  const unlock = () => {
    if (!o.admin || o.admin.active) return;
    o.admin.active = true;
    o.admin.onUnlock();
    tab = 'admin';
    render();
  };
  if (o.mode === 'pause' && o.admin) {
    let buf = '';
    const onKey = (e: KeyboardEvent) => {
      if (!root.isConnected) { window.removeEventListener('keydown', onKey); return; }
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.key.length !== 1) return;
      buf = (buf + e.key.toLowerCase()).slice(-ADMIN_CODE.length);
      if (buf === ADMIN_CODE) unlock();
    };
    window.addEventListener('keydown', onKey);
  }
  const codeField = () => {
    if (!o.admin || o.admin.active) return null;
    const inp = h('input', { type: 'text', placeholder: 'Code', autocomplete: 'off', style: 'max-width:200px' });
    inp.addEventListener('input', () => { if (inp.value.trim().toLowerCase() === ADMIN_CODE) unlock(); });
    return h('label', { class: 'field' }, h('span', null, 'Code'), inp);
  };
  const render = () => {
    body.replaceChildren(
      h('div', { class: 'logo' },
        h('h1', null, 'Open World ', h('span', null, 'Sandbox')),
        h('p', null, o.mode === 'pause' ? 'Paused' : 'Live any life in a real Australian city.'),
      ),
      h('div', { class: 'tabs', style: 'justify-content:center' },
        ...(['menu', 'controls', 'settings', 'admin'] as const).filter((t) => t !== 'admin' || o.admin?.active).map((t) => {
          const b = h('button', { class: `btn small ${tab === t ? 'active' : ''}` }, t === 'menu' ? (o.mode === 'pause' ? 'Menu' : 'Play') : t === 'controls' ? 'Controls' : t === 'admin' ? '🛠 Admin' : 'Settings');
          b.onclick = () => { tab = t; render(); };
          return b;
        }),
      ),
      tab === 'menu' ? menu()
        : tab === 'controls' ? h('div', { class: 'panel' }, controlsPanel())
        : tab === 'admin' && o.admin ? h('div', { class: 'panel' }, o.admin.panel(render))
        : h('div', { class: 'panel' }, settingsPanel(o.quality, o.device, (q) => o.onQuality?.(q)), o.mode === 'pause' ? codeField() : null),
      linksFooter(),
    );
  };
  const btn = (label: string, fn: (() => void) | undefined, primary = false, disabled = false) => {
    const b = h('button', { class: `btn ${primary ? 'primary' : ''}`, disabled }, label);
    if (fn) b.onclick = fn;
    return b;
  };
  const menu = () => h('div', { class: 'menu' },
    o.mode === 'pause' ? btn('▶ Resume', o.onResume, true) : null,
    o.mode === 'title' ? btn('New life', o.onNew, !o.hasSave) : null,
    o.mode === 'title' && o.hasSave ? btn('Continue', o.onContinue, true) : null,
    o.mode === 'pause' ? btn('Save game', o.onSave) : null,
    o.mode === 'pause' ? btn('Export save file', o.onExport) : null,
    o.mode === 'title' ? btn('Import save file', o.onImport) : null,
    fullscreenButton(),
    o.mode === 'pause' ? btn('Quit to title', o.onQuit) : null,
    o.mode === 'pause' ? h('p', { class: 'muted', style: 'text-align:center;font-size:13px;margin:4px 0 0' }, 'Controls are listed under the Controls tab.') : null,
  );
  render();
  root.append(o.mode === 'title' ? forkRibbon() : forkRibbon(), body);
  ui().append(root);
  return root;
}
