// The run-down starting apartment (interior scene) with interactable furniture.
import * as THREE from 'three';
import type { Ground } from './player';

export interface InteriorSpot { id: 'door' | 'bed' | 'fridge' | 'shower' | 'tv' | 'table'; x: number; y: number; r: number; label: string }

export interface Interior {
  scene: THREE.Scene;
  ground: Ground;
  spots: InteriorSpot[];
  spawn: { x: number; y: number; heading: number };
  setTier(tier: number): void;
}

export function buildApartment(): Interior {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0d1117');
  const W = 8, D = 6, H = 2.7;
  const lam = (c: string) => new THREE.MeshLambertMaterial({ color: c });
  const box = (w: number, h: number, d: number, c: string, x: number, y: number, z: number, parent: THREE.Object3D = scene) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), lam(c));
    // map coords: x east, y north -> three (x, up, -y)
    m.position.set(x, z + h / 2, -y);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  // floor + walls (front wall low so the camera can see in)
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D).rotateX(-Math.PI / 2), lam('#7a6a55'));
  floor.position.set(W / 2, 0, -D / 2);
  floor.receiveShadow = true;
  scene.add(floor);
  for (let i = 0; i < 9; i++) box(0.02, 0.005, D, '#6b5c48', 0.45 + i * 0.9, D / 2, 0.001); // floorboard lines
  const wallC = '#a9a28f';
  box(W, H, 0.12, wallC, W / 2, D, 0); // back (north)
  box(0.12, H, D, '#9f9886', 0, D / 2, 0); // west
  box(0.12, H, D, '#9f9886', W, D / 2, 0); // east
  box(W, 0.9, 0.12, '#958e7c', W / 2, 0, 0); // low front wall
  // water stain + peeling patches
  box(1.2, 0.8, 0.02, '#8f866f', 2.2, D - 0.07, 1.4);
  box(0.6, 0.5, 0.02, '#b8b19e', 6.3, D - 0.07, 1.8);
  // window
  box(1.6, 1.0, 0.04, '#9ec3dd', 5, D - 0.05, 1.2);
  // mattress on the floor + crumpled blanket
  box(2.0, 0.22, 1.4, '#d9d4c7', 1.2, 4.9, 0);
  box(1.3, 0.1, 1.3, '#5d6e8c', 1.45, 4.85, 0.22);
  box(0.6, 0.12, 0.4, '#efece4', 0.45, 5.1, 0.22);
  // worn sofa + TV on a milk crate
  box(2.0, 0.45, 0.85, '#7a5a3d', 4.2, 3.2, 0);
  box(2.0, 0.5, 0.25, '#6d4f35', 4.2, 3.55, 0.45);
  box(0.25, 0.3, 0.85, '#6d4f35', 3.3, 3.2, 0.45);
  box(0.25, 0.3, 0.85, '#6d4f35', 5.1, 3.2, 0.45);
  box(0.5, 0.35, 0.4, '#3a6ea5', 4.2, 1.5, 0); // crate
  const tv = box(0.8, 0.5, 0.12, '#222', 4.2, 1.5, 0.35);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.4), new THREE.MeshBasicMaterial({ color: '#2a3c4a' }));
  screen.position.set(0, 0, 0.065);
  screen.rotation.y = 0;
  tv.add(screen);
  // kitchenette (east wall)
  box(0.6, 0.9, 2.4, '#c9c3b5', W - 0.35, 4.2, 0);
  box(0.62, 0.04, 2.42, '#6f6a62', W - 0.35, 4.2, 0.9);
  box(0.7, 1.75, 0.7, '#e8e6e1', W - 0.4, 2.4, 0); // fridge
  box(0.5, 0.05, 0.5, '#333', W - 0.35, 4.8, 0.95); // stove top
  // table + chair
  box(0.9, 0.05, 0.9, '#8a6a48', 6.0, 1.6, 0.72);
  for (const [dx, dy] of [[-0.4, -0.4], [0.4, -0.4], [-0.4, 0.4], [0.4, 0.4]]) box(0.05, 0.72, 0.05, '#6d5238', 6 + dx, 1.6 + dy, 0);
  box(0.45, 0.45, 0.45, '#7d5f43', 6.0, 0.95, 0);
  // shower cubicle (south-west)
  box(1.1, 2.1, 0.04, '#cfe3ec', 1.0, 1.55, 0);
  box(0.04, 2.1, 1.1, '#cfe3ec', 1.55, 1.0, 0);
  box(1.0, 0.06, 1.0, '#e9eef0', 0.95, 0.95, 0);
  box(0.06, 0.3, 0.06, '#aaa', 0.6, 0.6, 1.9);
  // door (front-left of the east side)
  box(0.95, 2.05, 0.06, '#6b4b2f', 7.0, 0.05, 0);
  // lights
  const bulb = new THREE.PointLight(0xffe2b0, 18, 14, 1.6);
  bulb.position.set(W / 2, H - 0.25, -D / 2);
  scene.add(bulb);
  scene.add(new THREE.HemisphereLight(0xcfd8e8, 0x3d3428, 0.9));
  const bulbMesh = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), new THREE.MeshBasicMaterial({ color: '#fff2cc' }));
  bulbMesh.position.copy(bulb.position);
  scene.add(bulbMesh);

  const blockers = [
    [0.2, 4.2, 2.2, 5.6], // mattress
    [3.2, 2.75, 5.2, 3.7], // sofa
    [3.95, 1.3, 4.45, 1.7], // crate
    [W - 0.7, 3.0, W, 5.4], // kitchen bench
    [W - 0.8, 2.05, W, 2.75], // fridge
    [5.55, 1.15, 6.45, 2.05], // table
    [0.45, 0.45, 1.55, 1.55], // shower
  ];
  const ground: Ground = {
    bounds: 100,
    groundAt: () => 0,
    waterAt: () => null,
    isLoadedAt: () => true,
    insideBuilding: () => false,
    collide(x, y, r) {
      x = Math.max(0.12 + r, Math.min(W - 0.12 - r, x));
      y = Math.max(0.12 + r, Math.min(D - 0.12 - r, y));
      for (const [x0, y0, x1, y1] of blockers) {
        const cx = Math.max(x0, Math.min(x1, x)), cy = Math.max(y0, Math.min(y1, y));
        const dx = x - cx, dy = y - cy;
        const d = Math.hypot(dx, dy);
        if (d < r) {
          if (d < 1e-6) { y = y1 + r; continue; }
          x = cx + (dx / d) * r;
          y = cy + (dy / d) * r;
        }
      }
      return [x, y];
    },
  };
  return {
    scene,
    ground,
    spots: [
      { id: 'door', x: 7.0, y: 0.55, r: 1.0, label: 'Go outside' },
      { id: 'bed', x: 1.3, y: 3.9, r: 1.1, label: 'Sleep' },
      { id: 'fridge', x: W - 1.15, y: 2.4, r: 0.9, label: 'Cook & eat' },
      { id: 'shower', x: 1.9, y: 1.0, r: 1.0, label: 'Shower' },
      { id: 'tv', x: 4.2, y: 2.4, r: 0.9, label: 'Watch TV' },
    ],
    spawn: { x: 7.0, y: 1.2, heading: Math.PI / 2 },
    setTier() { /* furniture upgrades come with the housing ladder (M6) */ },
  };
}
