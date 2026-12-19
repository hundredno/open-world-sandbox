// Single source of truth for controls: read by the input system, on-screen prompts, the Esc
// controls screen, and the playtest bots.

export type Action =
  | 'forward' | 'back' | 'left' | 'right'
  | 'sneak' | 'jump' | 'backpack' | 'use' | 'aim' | 'drop' | 'bad' | 'hold' | 'interact'
  | 'phone' | 'map' | 'pause' | 'handbrake';

export interface Binding {
  action: Action;
  keys: string[]; // KeyboardEvent.code values, or 'Mouse0' / 'Mouse2'
  label: string; // key caps for UI
  desc: string;
  gamepad?: string;
  bad?: boolean;
}

export const BINDINGS: Binding[] = [
  { action: 'forward', keys: ['KeyW', 'ArrowUp'], label: 'W', desc: 'Move forward (double-tap and hold to sprint)' },
  { action: 'left', keys: ['KeyA', 'ArrowLeft'], label: 'A', desc: 'Move left' },
  { action: 'back', keys: ['KeyS', 'ArrowDown'], label: 'S', desc: 'Move back' },
  { action: 'right', keys: ['KeyD', 'ArrowRight'], label: 'D', desc: 'Move right' },
  { action: 'sneak', keys: ['ShiftLeft', 'ShiftRight'], label: 'Shift', desc: 'Sneak (hold) — quieter, smaller awareness cones. At a hiding spot: hide / leave', gamepad: 'B' },
  { action: 'jump', keys: ['Space'], label: 'Space', desc: 'Jump (handbrake when driving)', gamepad: 'A' },
  { action: 'backpack', keys: ['KeyE'], label: 'E', desc: 'Open / close backpack (pockets only if you have no backpack)', gamepad: 'Y' },
  { action: 'use', keys: ['Mouse0'], label: 'Left click', desc: 'Empty hand: punch (where you look). Holding an item: use it. Holding a gun / taser while aiming: fire', gamepad: 'RT' },
  { action: 'aim', keys: ['Mouse2'], label: 'Right click', desc: 'Aim (hold): over-the-shoulder zoom. With a gun or taser people put their hands up', gamepad: 'LT' },
  { action: 'drop', keys: ['KeyQ'], label: 'Q', desc: 'Drop / bin rubbish (littering if no bin nearby). Hold: abandon current activity. In a car at speed: bail out through the window', gamepad: 'LB' },
  { action: 'bad', keys: ['KeyV'], label: 'V', desc: 'Bad action (optional, only near something bad to do): steal wallet, punch, shoplift… Hold for a choice', gamepad: 'D-pad ↓', bad: true },
  { action: 'hold', keys: ['KeyF'], label: 'F', desc: 'Hold: pick up the nearby item or take one from your backpack; press again to stow', gamepad: 'RB' },
  { action: 'interact', keys: ['KeyR'], label: 'R', desc: 'Interact: talk, doors, enter / exit car (low speed), shops, letterbox, sleep…', gamepad: 'X' },
  { action: 'phone', keys: ['Tab'], label: 'Tab', desc: 'Phone (extra key)', gamepad: 'Back' },
  { action: 'map', keys: ['KeyM'], label: 'M', desc: 'Map (extra key)' },
  { action: 'pause', keys: ['Escape', 'KeyP'], label: 'Esc', desc: 'Pause → title screen (controls, settings, fullscreen)', gamepad: 'Start' },
];

export const KEY_LABEL: Record<Action, string> = Object.fromEntries(BINDINGS.map((b) => [b.action, b.label])) as Record<Action, string>;
KEY_LABEL.handbrake = 'Space';

export function actionForCode(code: string): Action | null {
  for (const b of BINDINGS) if (b.keys.includes(code)) return b.action;
  return null;
}

export const TOUCH_LAYOUT = [
  ['Left stick', 'Move (push fully to sprint)'],
  ['Drag right side', 'Look around'],
  ['Jump · Sneak · Bag', 'Always shown'],
  ['Use · Aim · Hold · Interact · Drop', 'Appear when relevant (long-press Drop = abandon)'],
  ['Red button', 'Bad action — only near something bad to do'],
  ['☰', 'Pause (controls, settings, fullscreen)'],
];

export const GAMEPAD_LAYOUT = 'Left stick move · Right stick look · A jump · B sneak/hide · X interact · Y backpack · RT use · LT aim · RB hold · LB drop (hold = abandon) · D-pad ↓ bad action · Start pause';
