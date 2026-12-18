// Tiny DOM helpers (no framework).
type Attrs = Record<string, unknown> & { class?: string; style?: string; onclick?: (e: MouseEvent) => void };

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs | null = null, ...children: (Node | string | null | undefined | false)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = String(v);
      else if (k === 'style') el.setAttribute('style', String(v));
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
      else if (k === 'html') el.innerHTML = String(v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    }
  }
  for (const c of children) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}

export const ui = () => document.getElementById('ui')!;

export function clear(el: HTMLElement) { while (el.firstChild) el.firstChild.remove(); }

export function fmtMoney(v: number): string {
  const sign = v < 0 ? '−' : '';
  return `${sign}Z$${Math.abs(v).toLocaleString('en-AU', { maximumFractionDigits: v % 1 ? 2 : 0, minimumFractionDigits: 0 })}`;
}

export const REPO_URL = 'https://github.com/hundredno/open-world-sandbox';
export const MAIZE_URL = 'https://maize.live';
