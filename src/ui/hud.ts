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
}
