// Boot: device probe -> title -> character creator -> city -> game (lazy-loaded 3D chunk).
import './ui/styles.css';
import { probeDevice, loadQuality, type QualitySettings } from './boot/quality';
import { showTitle, linksFooter } from './ui/screens';
import { showCreator, type CreatorResult } from './ui/creator';
import { hasSave, loadGame, importSave } from './game/save';
import { h, ui } from './ui/dom';
import { createNewState, type GameState } from './core/state';
import { loadMapJson } from './world/mapdata/loader';

const device = probeDevice();
const quality: QualitySettings = loadQuality(device);

// version label in an unused corner: "v.<first 4 chars of the deployed commit>"
document.getElementById('version')!.textContent = `v.${__COMMIT__}`;

// mobile: stop pinch / double-tap zoom that the player can't undo; keep layout full-screen
const block = (e: Event) => e.preventDefault();
document.addEventListener('gesturestart', block, { passive: false });
document.addEventListener('gesturechange', block, { passive: false });
document.addEventListener('dblclick', block, { passive: false });
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
let lastTouch = 0;
document.addEventListener('touchend', (e) => {
  const now = Date.now();
  const t = e.target as HTMLElement;
  if (now - lastTouch < 300 && !t.closest('input, select, textarea')) e.preventDefault();
  lastTouch = now;
}, { passive: false });
const setVh = () => document.documentElement.style.setProperty('--vh', `${(window.visualViewport?.height ?? window.innerHeight) / 100}px`);
window.visualViewport?.addEventListener('resize', setVh);
setVh();

// start fetching the 3D game chunk while the player is on the title / creator screens
const gameModule = import('./game/game');

function hideBoot() {
  const boot = document.getElementById('boot');
  if (!boot) return;
  boot.style.opacity = '0';
  setTimeout(() => boot.remove(), 400);
}

function title() {
  const el = showTitle({
    mode: 'title',
    hasSave: hasSave(),
    device,
    quality,
    onNew: () => { el.remove(); showCreator((r) => void newGame(r), title); },
    onContinue: () => { const s = loadGame(); if (s) { el.remove(); void play(s); } },
    onImport: async () => { const s = await importSave(); if (s) { el.remove(); void play(s); } },
  });
  hideBoot();
}

async function newGame(r: CreatorResult) {
  const loading = loadingScreen('Finding your apartment…');
  try {
    const m = await loadMapJson<{ spawn: { x: number; y: number; face: number; c: string; b: number } }>(`${r.city}/manifest.json`);
    const state = createNewState({ name: r.name, appearance: r.appearance, city: r.city, spawn: m.spawn });
    loading.remove();
    await play(state);
  } catch (e) {
    loading.remove();
    fatal(e);
  }
}

function loadingScreen(msg: string) {
  const bar = h('i', { style: 'display:block;height:100%;width:3%;background:var(--accent);border-radius:4px;transition:width .2s' });
  const label = h('div', { class: 'muted', style: 'margin-top:10px' }, msg);
  const el = h('div', { class: 'screen backdrop', id: 'loading', style: 'justify-content:center' },
    h('div', { style: 'width:min(420px,90vw);text-align:center' },
      h('div', { class: 'logo' }, h('h1', { style: 'font-size:32px' }, 'Open World ', h('span', null, 'Sandbox'))),
      h('div', { style: 'height:8px;background:#ffffff18;border-radius:4px;overflow:hidden;margin-top:16px' }, bar),
      label,
      linksFooter(),
    ),
  );
  ui().append(el);
  return Object.assign(el, { set(p: number, m?: string) { bar.style.width = `${Math.round(p * 100)}%`; if (m) label.textContent = m; } });
}

async function play(state: GameState) {
  const loading = loadingScreen('Loading the city…');
  try {
    const { Game } = await gameModule;
    const game = new Game(state, device, quality, () => title());
    await game.start((p, m) => loading.set(p, m));
  } catch (e) {
    fatal(e);
  } finally {
    loading.remove();
  }
}

function fatal(e: unknown) {
  console.error(e);
  ui().append(h('div', { class: 'modal' }, h('div', { class: 'panel' },
    h('h2', null, 'Something went wrong'),
    h('p', null, String((e as Error)?.message ?? e)),
    h('p', { class: 'muted' }, device.webgl2 ? 'Try reloading the page.' : 'Your browser does not support WebGL2, which this game needs.'),
    (() => { const b = h('button', { class: 'btn primary' }, 'Reload'); b.onclick = () => location.reload(); return b; })(),
  )));
}

title();
