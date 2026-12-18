// On-screen touch controls: left stick, right-side look, action buttons (contextual ones hide).
import { h, ui } from './dom';
import type { Input } from '../input/input';
import type { Action } from '../input/bindings';

export class TouchControls {
  root: HTMLElement;
  private buttons = new Map<string, HTMLElement>();
  private stick = h('div', { class: 'stick' }, h('i'));

  constructor(input: Input) {
    const stickZone = h('div', { class: 'stick-zone' });
    const lookZone = h('div', { class: 'look-zone' });
    this.stick.style.display = 'none';
    let stickId: number | null = null, sx = 0, sy = 0;
    stickZone.addEventListener('pointerdown', (e) => {
      if (stickId !== null) return;
      stickId = e.pointerId; sx = e.clientX; sy = e.clientY;
      stickZone.setPointerCapture(e.pointerId);
      Object.assign(this.stick.style, { display: 'block', left: `${sx}px`, top: `${sy}px` });
      input.touchMove.active = true;
      e.preventDefault();
    });
    stickZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== stickId) return;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      const r = 56, d = Math.min(r, Math.hypot(dx, dy)) / r;
      const a = Math.atan2(dy, dx);
      input.touchMove.x = Math.cos(a) * d;
      input.touchMove.y = -Math.sin(a) * d;
      (this.stick.firstChild as HTMLElement).style.transform = `translate(${Math.cos(a) * d * r}px, ${Math.sin(a) * d * r}px)`;
    });
    const endStick = (e: PointerEvent) => {
      if (e.pointerId !== stickId) return;
      stickId = null;
      input.touchMove = { x: 0, y: 0, active: false };
      this.stick.style.display = 'none';
      (this.stick.firstChild as HTMLElement).style.transform = '';
    };
    stickZone.addEventListener('pointerup', endStick);
    stickZone.addEventListener('pointercancel', endStick);
    let lookId: number | null = null, lx = 0, ly = 0;
    lookZone.addEventListener('pointerdown', (e) => {
      if (lookId !== null) return;
      lookId = e.pointerId; lx = e.clientX; ly = e.clientY;
      lookZone.setPointerCapture(e.pointerId);
    });
    lookZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== lookId) return;
      input.touchLook(e.clientX - lx, e.clientY - ly);
      lx = e.clientX; ly = e.clientY;
    });
    const endLook = (e: PointerEvent) => { if (e.pointerId === lookId) lookId = null; };
    lookZone.addEventListener('pointerup', endLook);
    lookZone.addEventListener('pointercancel', endLook);

    const grid = h('div', { class: 'tbtns' });
    const mk = (id: string, label: string, action: Action, opts: { bad?: boolean; contextual?: boolean; toggle?: boolean } = {}) => {
      const b = h('button', { class: `tbtn ${opts.bad ? 'bad' : ''}`, 'data-act': id }, label);
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        b.setPointerCapture(e.pointerId);
        if (opts.toggle) {
          if (input.held.has(action)) { input.release(action); b.classList.remove('active'); } else { input.press(action); b.classList.add('active'); }
        } else { input.press(action); b.classList.add('active'); }
      });
      const up = () => { if (!opts.toggle) { input.release(action); b.classList.remove('active'); } };
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      if (opts.contextual) b.style.visibility = 'hidden';
      this.buttons.set(id, b);
      grid.append(b);
    };
    mk('bad', 'Bad', 'bad', { bad: true, contextual: true });
    mk('use', 'Use', 'use', { contextual: true });
    mk('aim', 'Aim', 'aim', { contextual: true, toggle: true });
    mk('drop', 'Drop', 'drop', { contextual: true });
    mk('hold', 'Hold', 'hold', { contextual: true });
    mk('interact', 'Act', 'interact', { contextual: true });
    mk('sneak', 'Sneak', 'sneak', { toggle: true });
    mk('backpack', 'Bag', 'backpack');
    mk('jump', 'Jump', 'jump');
    this.root = h('div', { class: 'touch', id: 'touch' }, stickZone, lookZone, this.stick, grid);
    ui().append(this.root);
  }

  /** Show / hide contextual buttons and relabel them for the current situation. */
  setContext(ctx: Partial<Record<'bad' | 'use' | 'aim' | 'drop' | 'hold' | 'interact', string | null>>, pulse: string | null = null) {
    for (const [id, label] of Object.entries(ctx)) {
      const b = this.buttons.get(id);
      if (!b) continue;
      b.style.visibility = label ? 'visible' : 'hidden';
      if (label) b.textContent = label;
      b.classList.toggle('pulse', pulse === id);
    }
  }

  setVisible(v: boolean) { this.root.style.display = v ? '' : 'none'; }

  static wanted(): boolean { return matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0; }
}
