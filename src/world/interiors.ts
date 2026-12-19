// Walk-in interiors: shops (by kind), shopping centres, office lobbies + office floors, houses.
// Interior coordinates: map-style (x east, y north) in a local room; door on the south wall (y = 0).
import * as THREE from 'three';
import { createAvatar, type Avatar } from '../render/avatar';
import type { Appearance } from '../core/state';
import type { Ground } from '../game/player';
import { SHELF_STOCK, SHOP_STOCK, ITEMS } from '../core/data/items';
import { hash01, Rng } from '../core/rng';
import { DrivenCar } from '../game/vehicles';
import { CARS, CAR_COLORS } from '../core/data/cars';

export type SpotKind = 'exit' | 'counter' | 'checkout' | 'shelf' | 'bed' | 'fridge' | 'shower' | 'tv' | 'lift' | 'reception' | 'valuable' | 'shopfront' | 'desk' | 'knock' | 'teller' | 'vault' | 'fence' | 'hospbed' | 'nurse';

export interface InteriorSpot {
  id: string;
  kind: SpotKind;
  x: number;
  y: number;
  r: number;
  label: string;
  item?: string; // shelf item / valuable item id
  shop?: string; // shop kind for counters / shopfronts
  bad?: boolean; // shown as a red V action
  used?: boolean;
}

export interface InteriorNpc { avatar: Avatar; x: number; y: number; heading: number; role: 'staff' | 'guard' | 'resident' | 'shopper' | 'worker'; name: string }

export interface Interior {
  kind: 'apartment' | 'shop' | 'mall' | 'lobby' | 'office' | 'house' | 'bank' | 'blackmarket' | 'hospital';
  title: string;
  scene: THREE.Scene;
  ground: Ground;
  spots: InteriorSpot[];
  spawn: { x: number; y: number; heading: number };
  npcs: InteriorNpc[];
  /** staff-only / private areas (trespassing if you linger) */
  restricted: { x0: number; y0: number; x1: number; y1: number; label: string }[];
  cameras: boolean; // CCTV: raises shoplifting detection
  occupied: boolean; // someone lives/works here right now
  dispose(): void;
}

export const BRANDS: Record<string, { name: string; color: string; uniform: string }> = {
  supermarket: { name: 'FreshWay', color: '#2f8f4e', uniform: '#2f8f4e' },
  convenience: { name: 'QuickStop', color: '#e67e22', uniform: '#e67e22' },
  fuel: { name: 'Servo 24', color: '#d4ac0d', uniform: '#c0392b' },
  fast_food: { name: 'Burger Barn', color: '#c0392b', uniform: '#c0392b' },
  cafe: { name: 'Bean There', color: '#6b4a2b', uniform: '#3b2a1e' },
  bakery: { name: 'Daily Crumb', color: '#b5651d', uniform: '#f5f5f5' },
  restaurant: { name: 'Trattoria Bella', color: '#7b1e1e', uniform: '#1f2933' },
  pub: { name: 'The Rusty Anchor', color: '#1f4d2e', uniform: '#1f2933' },
  pharmacy: { name: 'CarePlus Chemist', color: '#1e8f6e', uniform: '#f5f5f5' },
  clothes: { name: 'Thread & Co', color: '#7b4fd6', uniform: '#1f2933' },
  sports: { name: 'ActiveGear', color: '#2d6cdf', uniform: '#2d6cdf' },
  department_store: { name: 'Grand Emporium', color: '#34495e', uniform: '#1f2933' },
  mall: { name: 'Central Plaza', color: '#34495e', uniform: '#1f2933' },
  car_dealer: { name: 'Westside Motors', color: '#b03a2e', uniform: '#1f2933' },
  bank: { name: 'Southern Cross Bank', color: '#0b4f8a', uniform: '#0b4f8a' },
};

const SKINS = ['#f6d7c3', '#eac3a3', '#d9a87f', '#c08a5e', '#9c6a44', '#7a4e2f', '#5a3822'];
const HAIRC = ['#1b1611', '#3b2a1e', '#6b4a2b', '#a0703f', '#d8b36a', '#9aa0a6'];
const CLOTH = ['#2d6cdf', '#d64545', '#2f9e66', '#f0b429', '#7b4fd6', '#1f2933', '#f5f5f5', '#e26d2e', '#11999e', '#8a5a44', '#c2c8cf'];

function randomPerson(rng: Rng, top?: string, bottom?: string): Appearance {
  return {
    body: rng.pick(['slim', 'average', 'average', 'broad'] as const), height: 0.93 + rng.next() * 0.13,
    skin: rng.pick(SKINS), hairStyle: rng.pick(['short', 'long', 'bun', 'curly', 'bald', 'mohawk'] as const), hairColor: rng.pick(HAIRC),
    top: top ?? rng.pick(CLOTH), bottom: bottom ?? rng.pick(['#1f2933', '#334e68', '#4a3b2f', '#6b7280', '#c2b280']), shoes: rng.pick(['#111', '#f5f5f5', '#6b4a2b']),
  };
}

function tileTexture(a: string, b: string, line: string, cells = 4): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const s = 128 / cells;
  for (let i = 0; i < cells; i++) for (let j = 0; j < cells; j++) { g.fillStyle = (i + j) % 2 ? a : b; g.fillRect(i * s, j * s, s, s); }
  g.strokeStyle = line;
  g.lineWidth = 2;
  for (let i = 0; i <= cells; i++) { g.beginPath(); g.moveTo(i * s, 0); g.lineTo(i * s, 128); g.stroke(); g.beginPath(); g.moveTo(0, i * s); g.lineTo(128, i * s); g.stroke(); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function textTexture(lines: string[], bg: string, fg: string, w = 512, hgt = 256): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w; c.height = hgt;
  const g = c.getContext('2d')!;
  g.fillStyle = bg; g.fillRect(0, 0, w, hgt);
  g.fillStyle = fg;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const size = lines.length === 1 ? hgt * 0.5 : hgt / (lines.length + 1.2);
  g.font = `700 ${size}px system-ui, sans-serif`;
  lines.forEach((l, i) => g.fillText(l, w / 2, lines.length === 1 ? hgt / 2 : (i + 1) * (hgt / (lines.length + 0.6)), w * 0.92));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Room construction kit. */
class Kit {
  scene = new THREE.Scene();
  blockers: number[][] = [];
  spots: InteriorSpot[] = [];
  npcs: InteriorNpc[] = [];
  restricted: Interior['restricted'] = [];
  private disposables: { dispose(): void }[] = [];
  private mats = new Map<string, THREE.MeshLambertMaterial>();
  private products: { x: number; y: number; z: number; w: number; h: number; d: number; c: THREE.Color }[] = [];
  rng: Rng;

  constructor(public W: number, public D: number, public H: number, opts: { floor: [string, string, string, number]; wall: string; seed: number; dark?: boolean }) {
    this.rng = new Rng(opts.seed);
    this.scene.background = new THREE.Color('#0d1117');
    const tex = tileTexture(...opts.floor);
    tex.repeat.set(W / 4, D / 4);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map: tex }));
    floor.position.set(W / 2, 0, -D / 2);
    floor.receiveShadow = true;
    this.scene.add(floor);
    this.disposables.push(tex, floor.geometry, floor.material as THREE.Material);
    this.box(W, H, 0.15, opts.wall, W / 2, D, 0); // north
    this.box(0.15, H, D, opts.wall, 0, D / 2, 0); // west
    this.box(0.15, H, D, opts.wall, W, D / 2, 0); // east
    // south wall: low so the camera can see in, with a doorway in the middle
    this.box(W / 2 - 1.2, 1.0, 0.15, opts.wall, (W / 2 - 1.2) / 2, 0, 0);
    this.box(W / 2 - 1.2, 1.0, 0.15, opts.wall, W - (W / 2 - 1.2) / 2, 0, 0);
    this.box(2.4, 0.05, 0.4, '#444', W / 2, 0, 0); // door mat / threshold
    // ceiling lights
    for (let x = 3; x < W; x += 5) for (let y = 3; y < D; y += 5) this.box(1.4, 0.06, 0.5, '#fbf7ea', x, y, H - 0.1);
    this.scene.add(new THREE.HemisphereLight(0xf4f6ff, 0x4a4038, opts.dark ? 0.55 : 1.15));
    const p = new THREE.PointLight(0xfff1d6, opts.dark ? 10 : 30, Math.max(W, D) * 1.6, 1.4);
    p.position.set(W / 2, H - 0.3, -D / 2);
    this.scene.add(p);
    this.spots.push({ id: 'exit', kind: 'exit', x: W / 2, y: 0.9, r: 1.3, label: 'Leave' });
  }

  mat(color: string): THREE.MeshLambertMaterial {
    let m = this.mats.get(color);
    if (!m) { m = new THREE.MeshLambertMaterial({ color }); this.mats.set(color, m); this.disposables.push(m); }
    return m;
  }

  /** Box: size (w east, h up, d north), centre (x, y) map-style, bottom z. */
  box(w: number, h: number, d: number, color: string, x: number, y: number, z: number, block = false, rotY = 0): THREE.Mesh {
    const g = new THREE.BoxGeometry(w, h, d);
    this.disposables.push(g);
    const m = new THREE.Mesh(g, this.mat(color));
    m.position.set(x, z + h / 2, -y);
    m.rotation.y = rotY;
    m.castShadow = true;
    m.receiveShadow = true;
    this.scene.add(m);
    if (block) this.blockers.push([x - w / 2, y - d / 2, x + w / 2, y + d / 2]);
    return m;
  }

  sign(lines: string[], bg: string, fg: string, x: number, y: number, z: number, w: number, h: number, faceSouth = true) {
    const t = textTexture(lines, bg, fg);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: t }));
    m.position.set(x, z, -y);
    if (!faceSouth) m.rotation.y = Math.PI;
    this.scene.add(m);
    this.disposables.push(t, m.geometry, m.material as THREE.Material);
  }

  /** Shelf unit along x with stocked products; returns the shelf's centre. */
  shelf(x: number, y: number, len: number, depth: number, height: number, levels: number) {
    this.box(len, height, depth, '#c8ccd0', x, y, 0, true);
    for (let l = 1; l <= levels; l++) {
      const z = (l / (levels + 0.4)) * height;
      for (let px = x - len / 2 + 0.2; px < x + len / 2 - 0.15; px += 0.18 + this.rng.next() * 0.1) {
        for (const side of [-1, 1]) {
          const h = 0.12 + this.rng.next() * 0.22;
          this.products.push({ x: px, y: y + side * (depth / 2 + 0.06), z, w: 0.14, h, d: 0.12, c: new THREE.Color().setHSL(this.rng.next(), 0.55 + this.rng.next() * 0.3, 0.45 + this.rng.next() * 0.2) });
        }
      }
    }
  }

  flushProducts() {
    if (!this.products.length) return;
    const g = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    const m = new THREE.InstancedMesh(g, new THREE.MeshLambertMaterial(), this.products.length);
    const mx = new THREE.Matrix4();
    this.products.forEach((p, i) => {
      mx.makeScale(p.w, p.h, p.d).setPosition(p.x, p.z, -p.y);
      m.setMatrixAt(i, mx);
      m.setColorAt(i, p.c);
    });
    this.scene.add(m);
    this.disposables.push(g, m.material as THREE.Material);
  }

  person(ap: Appearance, x: number, y: number, heading: number, role: InteriorNpc['role'], name: string, sleeves: 'short' | 'long' = 'short') {
    const av = createAvatar(ap, { sleeves });
    av.root.position.set(x, 0, -y);
    av.root.rotation.y = Math.atan2(Math.cos(heading), -Math.sin(heading));
    this.scene.add(av.root);
    this.npcs.push({ avatar: av, x, y, heading, role, name });
    this.disposables.push(av);
    this.blockers.push([x - 0.3, y - 0.3, x + 0.3, y + 0.3]);
    return av;
  }

  ground(): Ground {
    const { W, D, blockers } = this;
    return {
      bounds: 1000,
      groundAt: () => 0,
      waterAt: () => null,
      isLoadedAt: () => true,
      insideBuilding: () => false,
      collide(x, y, r) {
        x = Math.max(0.12 + r, Math.min(W - 0.12 - r, x));
        y = Math.max(-0.5, Math.min(D - 0.12 - r, y));
        for (const [x0, y0, x1, y1] of blockers) {
          const cx = Math.max(x0, Math.min(x1, x)), cy = Math.max(y0, Math.min(y1, y));
          const dx = x - cx, dy = y - cy;
          const d = Math.hypot(dx, dy);
          if (d < r) {
            if (d < 1e-6) { y = y0 - r; continue; }
            x = cx + (dx / d) * r;
            y = cy + (dy / d) * r;
          }
        }
        return [x, y];
      },
    };
  }

  build(kind: Interior['kind'], title: string, extra: Partial<Interior> = {}): Interior {
    this.flushProducts();
    const disposables = this.disposables;
    return {
      kind, title, scene: this.scene, ground: this.ground(), spots: this.spots, npcs: this.npcs, restricted: this.restricted,
      spawn: { x: this.W / 2, y: 1.3, heading: Math.PI / 2 }, cameras: false, occupied: true,
      dispose() { for (const d of disposables) d.dispose(); },
      ...extra,
    };
  }
}

// ---------------------------------------------------------------- car yard showroom
function buildCarYard(seed: number): Interior {
  const W = 26, D = 18;
  const k = new Kit(W, D, 5.5, { floor: ['#f1f1ef', '#e6e6e2', '#d0d0cb', 8], wall: '#eef0f2', seed });
  k.sign(['Westside Motors'], '#b03a2e', '#fff', W / 2, D - 0.09, 4.2, 9, 1.2);
  const show = [CARS[1], CARS[3], CARS[5], CARS[6]];
  show.forEach((m, i) => {
    const x = 5 + (i % 2) * 14, y = 6 + Math.floor(i / 2) * 6.5;
    const car = new DrivenCar(m, CAR_COLORS[(seed + i * 3) % CAR_COLORS.length], x, y, 0, Math.PI * (0.15 + i * 0.5), null);
    k.scene.add(car.group);
    k.blockers.push([x - 2.6, y - 2.6, x + 2.6, y + 2.6]);
    k.sign([`${m.name}`, `${m.price.toLocaleString()} dollarz`], '#1f2933', '#ffd166', x, y - 3.2, 1.2, 2.6, 0.8);
  });
  k.box(3.2, 1.0, 1.2, '#2f3640', W / 2, 3.2, 0, true);
  k.person(randomPerson(k.rng, '#f5f5f5', '#1f2933'), W / 2, 4.2, -Math.PI / 2, 'staff', 'Sales consultant', 'long');
  k.spots.push({ id: 'counter', kind: 'counter', x: W / 2, y: 2.3, r: 1.3, label: 'Talk to the salesperson (buy a car)', shop: 'car_dealer' });
  return k.build('shop', 'Westside Motors', { cameras: true });
}

// ---------------------------------------------------------------- shops
export function buildShop(kind: string, seed: number): Interior {
  if (kind === 'car_dealer') return buildCarYard(seed);
  const brand = BRANDS[kind] ?? { name: SHOP_STOCK[kind]?.title ?? 'Shop', color: '#455a64', uniform: '#455a64' };
  const big = kind === 'supermarket';
  const W = big ? 22 : kind === 'restaurant' || kind === 'pub' ? 14 : 12, D = big ? 18 : 10;
  const food = ['fast_food', 'cafe', 'bakery', 'restaurant', 'pub'].includes(kind);
  const k = new Kit(W, D, big ? 4.2 : 3.4, { floor: big ? ['#e9e6df', '#dcd8cf', '#c9c4ba', 8] : food ? ['#7a5a3c', '#6d4f34', '#5a4128', 6] : ['#e2ded5', '#d6d1c7', '#c0bbb0', 6], wall: big ? '#eceae4' : '#e7e1d6', seed });
  const staff = randomPerson(k.rng, brand.uniform, '#1f2933');
  k.sign([brand.name], brand.color, '#ffffff', W / 2, D - 0.09, k.H - 0.8, Math.min(8, W * 0.5), 1.1);
  if (food) {
    // counter at the back with a menu board; tables in front
    k.box(W * 0.55, 1.05, 0.9, '#3d3f44', W / 2, D - 2.6, 0, true);
    k.box(W * 0.55, 0.06, 1.0, brand.color, W / 2, D - 2.6, 1.05);
    k.box(W * 0.5, 1.6, 0.6, '#b9bcc0', W / 2, D - 0.5, 0, true); // kitchen back bench
    k.person(staff, W / 2, D - 1.7, -Math.PI / 2, 'staff', 'Server');
    const stock = SHOP_STOCK[kind]?.items ?? [];
    k.sign(stock.slice(0, 4).map((id) => `${ITEMS[id].name}  ${ITEMS[id].price.toFixed(2)}`), '#1d1d1d', '#ffe9a8', W / 2, D - 0.1, k.H - 1.8, W * 0.5, 1.2);
    k.spots.push({ id: 'counter', kind: 'counter', x: W / 2, y: D - 3.6, r: 1.6, label: `Order at ${brand.name}`, shop: kind });
    k.restricted.push({ x0: W * 0.2, y0: D - 2.1, x1: W * 0.8, y1: D, label: 'Staff only — behind the counter' });
    for (let i = 0; i < (kind === 'restaurant' || kind === 'pub' ? 6 : 4); i++) {
      const tx = 2.2 + (i % 3) * ((W - 4.4) / 2), ty = 2.2 + Math.floor(i / 3) * 2.6;
      k.box(1.0, 0.05, 1.0, '#8a6a48', tx, ty, 0.74, true);
      k.box(0.08, 0.74, 0.08, '#4a3b2f', tx, ty, 0);
      for (const dx of [-0.85, 0.85]) k.box(0.45, 0.45, 0.45, '#5d4a3a', tx + dx, ty, 0);
      if (k.rng.chance(0.45)) k.person(randomPerson(k.rng), tx + 0.85, ty, Math.PI, 'shopper', 'Customer');
    }
    if (kind === 'pub') { k.box(W * 0.3, 1.1, 0.6, '#5a3d24', 2.2, D / 2, 0, true); k.sign(['TAB · Pokies-free zone'], '#1f4d2e', '#fff', 0.09, D / 2, 2.2, 3, 0.6); }
  } else {
    // shelves + checkout near the door
    const rows: number = big ? 5 : kind === 'clothes' || kind === 'department_store' ? 3 : 2;
    const shelfLen = W - (big ? 8 : 5);
    const stock = SHELF_STOCK[kind] ?? ['snack', 'water'];
    for (let r = 0; r < rows; r++) {
      const y = rows === 1 ? D / 2 : 4.2 + (r * (D - 6.2)) / (rows - 1);
      if (kind === 'clothes' || kind === 'department_store') {
        k.box(shelfLen, 0.05, 0.05, '#9aa0a6', W / 2 + 1.5, y, 1.5, false);
        for (let x = W / 2 + 1.5 - shelfLen / 2 + 0.3; x < W / 2 + 1.5 + shelfLen / 2; x += 0.35) k.box(0.05, 0.75, 0.45, k.rng.pick(CLOTH), x, y, 0.7);
        k.blockers.push([W / 2 + 1.5 - shelfLen / 2, y - 0.35, W / 2 + 1.5 + shelfLen / 2, y + 0.35]);
      } else k.shelf(W / 2 + 1.5, y, shelfLen, 0.6, big ? 2.0 : 1.6, big ? 4 : 3);
      for (let s = 0; s < 3; s++) {
        const item = stock[(r * 3 + s) % stock.length];
        const sx = W / 2 + 1.5 - shelfLen / 2 + ((s + 0.5) * shelfLen) / 3;
        k.spots.push({ id: `shelf${r}_${s}`, kind: 'shelf', x: sx, y: y - 0.95, r: 0.9, label: `${ITEMS[item].icon} ${ITEMS[item].name}`, item, shop: kind });
      }
      if (k.rng.chance(big ? 0.7 : 0.4)) k.person(randomPerson(k.rng), W / 2 + 1.5 + (k.rng.next() - 0.5) * shelfLen * 0.8, y - 1.1, Math.PI / 2, 'shopper', 'Shopper');
    }
    // checkout by the entrance (west side)
    for (let c = 0; c < (big ? 3 : 1); c++) {
      const cx = 1.8, cy = 2.0 + c * 3;
      k.box(1.0, 0.95, 2.2, '#3d3f44', cx, cy, 0, true);
      k.box(1.05, 0.05, 2.25, brand.color, cx, cy, 0.95);
      if (c === 0) k.person(staff, cx - 0.9, cy, 0, 'staff', 'Cashier');
      k.spots.push({ id: `checkout${c}`, kind: 'checkout', x: cx + 1.1, y: cy, r: 1.3, label: 'Checkout', shop: kind });
    }
    k.restricted.push({ x0: 0, y0: 0.8, x1: 1.25, y1: 9, label: 'Staff only — behind the registers' });
    if (big) {
      // fridges along the back wall
      for (let x = 2.5; x < W - 2; x += 2.2) { k.box(2.0, 2.1, 0.8, '#dfe8ee', x, D - 0.6, 0, true); k.box(1.8, 1.7, 0.02, '#9fd3f0', x, D - 1.01, 0.25); }
    }
    if (kind === 'clothes' || kind === 'department_store') {
      for (const x of [W - 2, W - 3.6]) k.box(1.2, 2.2, 0.08, '#6b4a2f', x, D - 1.5, 0);
      k.sign(['Change rooms'], '#222', '#fff', W - 2.8, D - 1.45, 2.4, 2, 0.4);
    }
  }
  return k.build('shop', brand.name, { cameras: big || kind === 'pharmacy' || kind === 'fuel' || kind === 'department_store' });
}

// ---------------------------------------------------------------- shopping centre
export function buildMall(seed: number): Interior {
  const W = 44, D = 26;
  const k = new Kit(W, D, 7, { floor: ['#ecebe7', '#e2e0da', '#cfccc4', 10], wall: '#e9e6df', seed });
  k.sign(['Central Plaza'], '#34495e', '#ffffff', W / 2, D - 0.09, 5.6, 10, 1.4);
  const shops = ['supermarket', 'clothes', 'fast_food', 'pharmacy', 'department_store', 'sports', 'cafe', 'bakery'];
  shops.forEach((kind, i) => {
    const north = i < 4;
    const x = 6 + (i % 4) * 10.5, y = north ? D - 4 : 7.5;
    const b = BRANDS[kind];
    k.box(9, 4.2, 0.3, '#d9d5cc', x, north ? D - 0.2 : 4.2, 0); // shopfront wall section
    k.box(8.4, 3.2, 0.05, '#cfe6f3', x, north ? D - 0.4 : 4.45, 0.2);
    k.sign([b.name], b.color, '#fff', x, north ? D - 0.45 : 4.5, 3.75, 5, 0.7, true);
    k.spots.push({ id: `front${i}`, kind: 'shopfront', x, y: north ? D - 2.0 : 6.0, r: 1.8, label: `${b.name} (${SHOP_STOCK[kind]?.title ?? kind})`, shop: kind });
    void y;
  });
  // food court + planters + escalator
  for (let i = 0; i < 6; i++) {
    const tx = 8 + i * 5.5, ty = D / 2;
    k.box(1.1, 0.05, 1.1, '#f4f4f2', tx, ty, 0.74, true);
    k.box(0.08, 0.74, 0.08, '#888', tx, ty, 0);
    if (k.rng.chance(0.6)) k.person(randomPerson(k.rng), tx + 0.9, ty, Math.PI, 'shopper', 'Shopper');
  }
  for (const x of [3, W - 3]) { k.box(2, 0.8, 2, '#8a8f86', x, D / 2, 0, true); k.box(1.6, 1.6, 1.6, '#4f7f3a', x, D / 2, 0.8); }
  k.box(2.2, 3.5, 8, '#b0b4b8', W / 2, D / 2 + 4, 0, true);
  k.person(randomPerson(k.rng, '#1f2933', '#1f2933'), W / 2 + 4, 3, Math.PI / 2, 'guard', 'Security', 'long');
  for (let i = 0; i < 6; i++) k.person(randomPerson(k.rng), 5 + k.rng.next() * (W - 10), 9 + k.rng.next() * 8, k.rng.next() * 6.28, 'shopper', 'Shopper');
  return k.build('mall', 'Central Plaza', { cameras: true });
}

// ---------------------------------------------------------------- offices
export function buildLobby(seed: number, floors: number): Interior {
  const W = 20, D = 15;
  const k = new Kit(W, D, 6, { floor: ['#d9d6cf', '#cfcbc2', '#bdb8ad', 4], wall: '#e4e1da', seed });
  k.box(5, 1.1, 1, '#2f3640', W / 2, 6.5, 0, true);
  k.box(5.1, 0.06, 1.1, '#c8a45a', W / 2, 6.5, 1.1);
  k.person(randomPerson(k.rng, '#1f2933'), W / 2, 7.4, -Math.PI / 2, 'staff', 'Receptionist', 'long');
  k.spots.push({ id: 'reception', kind: 'reception', x: W / 2, y: 5.2, r: 1.5, label: 'Reception' });
  for (const x of [W / 2 - 3, W / 2, W / 2 + 3]) {
    k.box(1.8, 2.6, 0.2, '#9aa3ab', x, D - 0.2, 0);
    k.box(0.05, 2.4, 0.05, '#5c656e', x, D - 0.32, 0.05);
  }
  k.spots.push({ id: 'lift', kind: 'lift', x: W / 2, y: D - 1.6, r: 2.4, label: `Lifts (Levels 1–${floors})` });
  k.restricted.push({ x0: W / 2 - 5, y0: D - 3, x1: W / 2 + 5, y1: D, label: 'Lift lobby — staff and visitors with a pass' });
  k.person(randomPerson(k.rng, '#1f2933', '#1f2933'), W / 2 + 5, D - 3.5, Math.PI, 'guard', 'Security', 'long');
  for (const x of [3, W - 3]) { k.box(2.6, 0.45, 0.9, '#3b3b3b', x, 3, 0, true); k.box(0.8, 1.4, 0.8, '#4f7f3a', x, 6, 0, true); }
  k.sign(['Welcome'], '#2f3640', '#e8d9b0', W / 2, D - 0.09, 4.4, 5, 0.8);
  return k.build('lobby', 'Office tower lobby', { cameras: true });
}

export function buildOfficeFloor(seed: number, level: number): Interior {
  const W = 24, D = 16;
  const k = new Kit(W, D, 3.2, { floor: ['#6b7280', '#646b78', '#5d636e', 8], wall: '#e9e6df', seed });
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) {
    const x = 4 + c * 5, y = 4 + r * 3.8;
    k.box(3.2, 0.05, 1.4, '#e8e4dc', x, y, 0.74, true);
    k.box(0.6, 0.38, 0.05, '#1d1d1d', x - 0.8, y + 0.3, 0.8);
    k.box(0.6, 0.38, 0.05, '#1d1d1d', x + 0.8, y + 0.3, 0.8);
    if (k.rng.chance(0.55)) k.person(randomPerson(k.rng), x + (k.rng.chance(0.5) ? -0.8 : 0.8), y - 0.9, Math.PI / 2, 'worker', 'Office worker', 'long');
    k.spots.push({ id: `desk${r}_${c}`, kind: 'desk', x, y: y - 1.1, r: 0.9, label: 'Desk', item: 'hot_laptop', bad: true });
  }
  k.box(6, 3.1, 0.1, '#bcd3e0', W - 4, D - 4, 0);
  k.sign([`Level ${level}`], '#2f3640', '#fff', W / 2, D - 0.09, 2.4, 3, 0.6);
  k.spots.find((s) => s.kind === 'exit')!.label = 'Take the lift down';
  k.restricted.push({ x0: 0, y0: 1.8, x1: W, y1: D, label: 'Private office floor' });
  return k.build('office', `Level ${level} offices`, { cameras: true });
}

// ---------------------------------------------------------------- houses
export function buildHouse(seed: number, occupied: boolean, opts: { apartment: boolean; tier?: number; own?: boolean } = { apartment: false }): Interior {
  const W = opts.apartment ? 11 : 14, D = opts.apartment ? 9 : 11;
  const rng = new Rng(seed);
  const wall = rng.pick(['#e8e2d4', '#dfe4e8', '#efe7da', '#d9e3d1']);
  const k = new Kit(W, D, 2.8, { floor: rng.chance(0.5) ? ['#a07850', '#94704a', '#7a5c3c', 6] : ['#c9c0b0', '#bdb3a2', '#a39a8a', 6], wall, seed, dark: true });
  // interior partition walls
  k.box(0.12, 2.8, D * 0.55, wall, W * 0.55, D - (D * 0.55) / 2, 0, true);
  k.box(W * 0.3, 2.8, 0.12, wall, W * 0.55 + W * 0.15, D * 0.45, 0, true);
  // living room: sofa, TV, rug, coffee table
  k.box(3, 0.02, 2, rng.pick(['#7a3e3e', '#3e5a7a', '#5a6b3e']), 3, 3, 0.01);
  k.box(2.4, 0.45, 0.9, '#55606e', 3, 1.6, 0, true);
  k.box(2.4, 0.5, 0.25, '#4a5462', 3, 1.2, 0.45);
  k.box(1.6, 0.9, 0.35, '#3a3a3a', 3, 4.6, 0, true);
  k.box(1.5, 0.85, 0.06, '#111', 3, 4.6, 0.9);
  k.spots.push({ id: 'tv', kind: 'valuable', x: 3, y: 3.8, r: 1.0, label: 'Steal the TV', item: 'hot_tv', bad: true });
  // kitchen
  k.box(W * 0.4, 0.92, 0.65, '#d6d0c4', W * 0.22, D - 0.5, 0, true);
  k.box(0.8, 1.8, 0.7, '#e8e8e4', 0.6, D - 1.6, 0, true);
  k.box(1.4, 0.75, 1.0, '#8a6a48', W * 0.25, D - 2.8, 0, true);
  k.spots.push({ id: 'cash', kind: 'valuable', x: W * 0.25, y: D - 3.6, r: 0.9, label: 'Grab the cash tin', item: 'hot_cash', bad: true });
  // bedroom: bed, wardrobe, jewellery box; study desk + laptop
  k.box(2.0, 0.55, 2.2, '#e8e4dc', W * 0.8, D - 1.5, 0, true);
  k.box(2.0, 0.12, 1.6, rng.pick(['#5d6e8c', '#8c5d6e', '#6e8c5d']), W * 0.8, D - 1.8, 0.55);
  k.box(1.6, 2.1, 0.6, '#8a6a48', W - 0.5, D * 0.65, 0, true);
  k.box(0.4, 0.2, 0.3, '#c8a45a', W * 0.68, D - 0.4, 0.8);
  k.box(0.6, 0.8, 0.4, '#6b4a2f', W * 0.68, D - 0.4, 0, true);
  k.spots.push({ id: 'jewellery', kind: 'valuable', x: W * 0.68, y: D - 1.2, r: 0.9, label: 'Steal the jewellery', item: 'hot_jewellery', bad: true });
  k.box(1.4, 0.05, 0.7, '#8a6a48', W - 1.4, 2.2, 0.74, true);
  k.box(0.5, 0.03, 0.35, '#2b2b2b', W - 1.4, 2.2, 0.79);
  k.spots.push({ id: 'laptop', kind: 'valuable', x: W - 2.4, y: 2.2, r: 0.9, label: 'Steal the laptop', item: 'hot_laptop', bad: true });
  if (occupied) k.person(randomPerson(rng), 3.2, 2.3, -Math.PI / 2, 'resident', 'Resident');
  k.restricted.push({ x0: 0, y0: 0, x1: W, y1: D, label: 'Someone else\'s home' });
  if (opts.own) {
    k.spots = k.spots.filter((s) => s.kind !== 'valuable');
    k.spots.push(
      { id: 'tv', kind: 'tv', x: 3, y: 3.8, r: 1.0, label: 'Watch TV' },
      { id: 'bed', kind: 'bed', x: W * 0.8, y: D - 3.0, r: 1.1, label: 'Sleep' },
      { id: 'fridge', kind: 'fridge', x: 1.5, y: D - 1.6, r: 1.0, label: 'Cook & eat' },
      { id: 'shower', kind: 'shower', x: W * 0.4, y: D - 1.2, r: 1.0, label: 'Shower' },
    );
    k.restricted = [];
  }
  void hash01;
  return k.build('house', opts.own ? 'Your home' : opts.apartment ? 'Apartment' : 'House', { occupied, cameras: false });
}

// ---------------------------------------------------------------- bank
export function buildBank(seed: number): Interior {
  const W = 20, D = 14;
  const k = new Kit(W, D, 4.2, { floor: ['#d8d2c4', '#cfc8b8', '#b9b19f', 6], wall: '#ece6d8', seed });
  k.sign(['Southern Cross Bank'], '#0b4f8a', '#ffffff', W / 2, D - 0.09, 3.3, 8, 1.0);
  // teller counter with glass screens
  k.box(W - 6, 1.1, 0.8, '#5b4636', W / 2, 7.5, 0, true);
  k.box(W - 6, 1.2, 0.04, '#cfe6f3', W / 2, 7.15, 1.1);
  for (let i = 0; i < 3; i++) {
    const x = 6 + i * 4;
    k.person(randomPerson(k.rng, '#0b4f8a', '#1f2933'), x, 8.5, -Math.PI / 2, 'staff', 'Teller', 'long');
    k.spots.push({ id: `teller${i}`, kind: 'teller', x, y: 6.4, r: 1.3, label: 'Teller (banking)', shop: 'bank' });
  }
  k.restricted.push({ x0: 3, y0: 7.9, x1: W - 3, y1: D, label: 'Staff only — behind the counter' });
  // vault door at the back
  k.box(3.2, 3.0, 0.6, '#7f8c8d', W - 3, D - 0.4, 0);
  const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.08, 6, 16), new THREE.MeshLambertMaterial({ color: '#c8a45a' }));
  wheel.position.set(W - 3, 1.6, -(D - 0.75));
  k.scene.add(wheel);
  k.spots.push({ id: 'vault', kind: 'vault', x: W - 3, y: D - 1.6, r: 1.4, label: 'Bank vault', bad: true });
  k.person(randomPerson(k.rng, '#1f2933', '#1f2933'), 2.4, 3, 0, 'guard', 'Security guard', 'long');
  for (let i = 0; i < 3; i++) k.person(randomPerson(k.rng), 5 + i * 4.5, 4.8 + k.rng.next(), Math.PI / 2, 'shopper', 'Customer');
  for (const x of [2.5, W - 2.5]) k.box(0.8, 1.4, 0.8, '#4f7f3a', x, 6, 0, true);
  return k.build('bank', 'Southern Cross Bank', { cameras: true });
}

// ---------------------------------------------------------------- black market
export function buildBlackMarket(seed: number): Interior {
  const W = 14, D = 11;
  const k = new Kit(W, D, 3.6, { floor: ['#3b3a38', '#353432', '#2a2928', 4], wall: '#4a4744', seed, dark: true });
  for (let i = 0; i < 9; i++) {
    const x = 1.5 + k.rng.next() * (W - 3), y = 5 + k.rng.next() * (D - 6.5);
    k.box(1 + k.rng.next(), 0.8 + k.rng.next() * 0.8, 1 + k.rng.next(), k.rng.pick(['#6b4a2f', '#7a5a3c', '#5a5d4a']), x, y, 0, true);
  }
  k.box(3.2, 0.8, 1.2, '#4a3b2f', W / 2, 4.2, 0, true);
  // goods on the table
  for (let i = 0; i < 6; i++) k.box(0.3, 0.12, 0.2, k.rng.pick(['#1b1b1b', '#f4d03f', '#b0b4b8', '#2c3e50']), W / 2 - 1.2 + i * 0.45, 4.2, 0.8);
  const hood = { ...randomPerson(k.rng, '#26282b', '#1f2933'), hairStyle: 'hood' as never, hairColor: '#26282b' };
  k.person(hood, W / 2, 5.2, -Math.PI / 2, 'staff', 'The fence', 'long');
  k.person({ ...randomPerson(k.rng, '#3a3d42', '#1f2933'), hairStyle: 'hood' as never, hairColor: '#3a3d42' }, W - 2.5, 7.5, Math.PI, 'guard', 'Muscle', 'long');
  k.spots.push({ id: 'fence', kind: 'fence', x: W / 2, y: 3.1, r: 1.5, label: 'Talk to the fence (sell / buy)' });
  return k.build('blackmarket', 'Black market', { cameras: false });
}

// ---------------------------------------------------------------- hospital ward
export function buildHospital(seed: number): Interior {
  const W = 18, D = 12;
  const k = new Kit(W, D, 3.2, { floor: ['#e9eef0', '#dde4e7', '#c9d2d6', 8], wall: '#eef3f4', seed });
  k.sign(['Ward 4B'], '#1e8f6e', '#ffffff', W / 2, D - 0.09, 2.6, 3, 0.6);
  for (let i = 0; i < 4; i++) {
    const x = 2.5 + i * 4.2;
    k.box(1.0, 0.6, 2.1, '#f5f5f5', x, D - 1.6, 0, true);
    k.box(1.0, 0.12, 0.5, '#bcd6e8', x, D - 0.8, 0.6);
    if (i > 0) k.person(randomPerson(k.rng, '#a7c7e7', '#a7c7e7'), x, D - 1.7, -Math.PI / 2, 'shopper', 'Patient');
  }
  k.spots.push({ id: 'bed', kind: 'hospbed', x: 2.5, y: D - 3.1, r: 1.2, label: 'Rest in bed (skip a day)' });
  k.box(3.2, 1.05, 1.0, '#e0e6e8', W - 3, 3.2, 0, true);
  k.person(randomPerson(k.rng, '#2f9e9e', '#2f9e9e'), W - 3, 4.1, -Math.PI / 2, 'staff', 'Nurse');
  k.person(randomPerson(k.rng, '#f5f5f5', '#334e68'), W - 5.5, 5.5, Math.PI, 'staff', 'Doctor', 'long');
  k.spots.push({ id: 'nurse', kind: 'nurse', x: W - 3, y: 2.0, r: 1.4, label: 'Nurse station (discharge)' });
  return k.build('hospital', 'Public hospital', { cameras: false, spawn: { x: 2.5, y: D - 3.4, heading: -Math.PI / 2 } });
}
