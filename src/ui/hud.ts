// In-game HUD: money, clock, needs, location, context prompts, toasts, screen fades.
import { h, ui, fmtMoney } from './dom';
import type { GameState } from '../core/state';
import { fmtDayTime } from '../core/clock';

export interface Prompt { key: string; text: string; bad?: boolean; disabled?: boolean }

export class Hud {
  root: HTMLElement;
  private money = h('div', { class: 'money' });
  private clock = h('div', { class: 'clock' });
  private where = h('div', { class: 'where' });
  private needs = h('div', { class: 'needs' });
  private bars: Record<string, HTMLElement> = {};
  private prompts = h('div', { class: 'prompt-wrap' });
  private toasts = h('div', { class: 'toasts' });
  private fadeEl = h('div', { class: 'fade' });
  private wanted = h('div', { class: 'wanted', style: 'display:none' });
  private speedo = h('div', { class: 'speedo', style: 'display:none' });
  private crosshair = h('div', { class: 'crosshair', style: 'display:none' }, '+');
  private lastPrompts = '';

  constructor(cb: { onPhone: () => void; onBackpack: () => void; onPause: () => void }) {
    for (const [k, label] of [['hunger', 'Food'], ['energy', 'Energy'], ['hygiene', 'Hygiene'], ['fun', 'Fun'], ['health', 'Health']] as const) {
      const bar = h('div', { class: 'bar' }, h('i'));
      this.bars[k] = bar;
      this.needs.append(h('span', null, label), bar);
    }
    const btn = (icon: string, title: string, fn: () => void) => {
      const b = h('button', { class: 'icon-btn', title, 'aria-label': title }, icon);
      b.onclick = (e) => { e.stopPropagation(); fn(); };
      return b;
    };
    this.root = h('div', { class: 'hud', id: 'hud' },
      h('div', { class: 'hud-top' },
        h('div', { class: 'chip-box', style: 'display:grid;gap:4px;min-width:150px' }, this.money, this.clock, this.needs),
        h('div', null),
      ),
      this.wanted,
      this.speedo,
      this.crosshair,
      h('div', { class: 'hud-buttons' }, btn('📱', 'Phone (Tab)', cb.onPhone), btn('🎒', 'Backpack (E)', cb.onBackpack), btn('☰', 'Pause (Esc)', cb.onPause)),
      h('div', { class: 'chip-box', style: 'position:absolute;left:calc(8px + var(--safe-l));bottom:calc(22px + var(--safe-b));pointer-events:none' }, this.where),
      this.prompts,
      this.toasts,
    );
    ui().append(this.root, this.fadeEl);
  }

  update(s: GameState, where: string) {
    const m = s.player.money;
    this.money.textContent = fmtMoney(Math.floor(m));
    this.money.classList.toggle('neg', m < 0);
    this.clock.textContent = fmtDayTime(s.time);
    this.where.textContent = where;
    const vals: Record<string, number> = { ...s.player.needs, health: s.player.health };
    for (const [k, bar] of Object.entries(this.bars)) {
      const v = vals[k];
      (bar.firstChild as HTMLElement).style.width = `${v}%`;
      bar.classList.toggle('warn', v < 35 && v >= 15);
      bar.classList.toggle('crit', v < 15);
    }
  }

  setPrompts(list: Prompt[]) {
    const key = JSON.stringify(list);
    if (key === this.lastPrompts) return;
    this.lastPrompts = key;
    this.prompts.replaceChildren(...list.map((p) => h('div', { class: `prompt ${p.bad ? 'bad' : ''} ${p.disabled ? 'disabled' : ''}` }, h('kbd', { class: p.bad ? 'bad' : '' }, p.key), ' ', p.text)));
  }

  toast(text: string, tone: 'info' | 'good' | 'bad' | 'warn' = 'info', ms = 4200) {
    const t = h('div', { class: `toast ${tone}` }, text);
    this.toasts.append(t);
    while (this.toasts.children.length > 4) this.toasts.firstChild!.remove();
    setTimeout(() => t.remove(), ms);
  }

  async fade(on: boolean) {
    this.fadeEl.classList.toggle('on', on);
    await new Promise((r) => setTimeout(r, 420));
  }

  setVisible(v: boolean) { this.root.style.display = v ? '' : 'none'; }

  setCrosshair(on: boolean) { this.crosshair.style.display = on ? '' : 'none'; }

  /** Speed camera flash. */
  flash() {
    const f = h('div', { class: 'flash' });
    ui().append(f);
    setTimeout(() => f.remove(), 700);
  }

  /** A speech bubble at screen position (x, y) in CSS pixels; returns a handle to move/remove it. */
  bubble(text: string, tone: 'good' | 'bad' | 'funny' | 'info' = 'info'): { el: HTMLElement; move(x: number, y: number, visible: boolean): void; remove(): void } {
    const el = h('div', { class: `bubble ${tone}` }, text);
    this.root.append(el);
    return {
      el,
      move(x, y, visible) { el.style.display = visible ? '' : 'none'; el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -100%)`; },
      remove() { el.remove(); },
    };
  }

  setDriving(d: { kmh: number; limit: number | null; licence: string; test: string | null } | null) {
    if (!d) { this.speedo.style.display = 'none'; return; }
    this.speedo.style.display = '';
    const over = d.limit != null && d.kmh > d.limit + 2;
    this.speedo.innerHTML = '';
    this.speedo.append(
      h('b', { class: over ? 'bad' : '' }, `${Math.round(d.kmh)}`), h('span', null, ' km/h'),
      d.limit != null ? h('span', { class: 'limit' }, String(d.limit)) : '',
      d.licence === 'none' || d.licence === 'learner' ? h('span', { class: 'muted', style: 'margin-left:8px;font-size:12px' }, d.licence === 'learner' ? 'L' : 'no licence')
        : d.licence === 'suspended' ? h('span', { class: 'pplate', style: 'background:#333' }, 'SUSPENDED')
        : d.licence === 'full' ? '' : h('span', { class: 'pplate' }, 'P'),
      d.test ? h('div', { style: 'font-size:12px;margin-top:4px;color:#ffd166' }, d.test) : '',
    );
  }

  setWanted(level: number, status: string, eta: number) {
    if (level <= 0 && status === 'idle') { this.wanted.style.display = 'none'; return; }
    this.wanted.style.display = '';
    const stars = '★'.repeat(Math.max(1, level)) + '☆'.repeat(Math.max(0, 3 - level));
    const what = status === 'dispatched' ? `police on the way (~${eta}s)` : status === 'chasing' ? 'POLICE CHASING — run & break line of sight!' : status === 'searching' ? 'police searching the area' : 'wanted';
    this.wanted.textContent = `🚨 ${stars} ${what}`;
    this.wanted.classList.toggle('hot', status === 'chasing');
  }
}
