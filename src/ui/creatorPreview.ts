// Rotating 3D preview of the avatar for the character creator (lazy-loaded; pulls in three.js).
import * as THREE from 'three';
import { createAvatar } from '../render/avatar';
import type { Appearance } from '../core/state';

export function mountPreview(box: HTMLElement, a: Appearance) {
  const canvas = document.createElement('canvas');
  box.append(canvas);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
  cam.position.set(0, 1.25, 5.2);
  cam.lookAt(0, 0.95, 0);
  scene.add(new THREE.HemisphereLight(0xdfefff, 0x55503f, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  sun.position.set(2, 4, 3);
  scene.add(sun);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(1.2, 32).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x2a3a4d }));
  scene.add(floor);
  const av = createAvatar(a);
  scene.add(av.root);
  let raf = 0;
  let t = 0;
  let last = performance.now();
  let drag = 0, dragging = false, px = 0;
  canvas.addEventListener('pointerdown', (e) => { dragging = true; px = e.clientX; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => { if (dragging) { drag += (e.clientX - px) * 0.01; px = e.clientX; } });
  canvas.addEventListener('pointerup', () => (dragging = false));
  const resize = () => {
    const w = box.clientWidth, hh = box.clientHeight;
    if (!w || !hh) return;
    renderer.setSize(w, hh, false);
    cam.aspect = w / hh;
    cam.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(box);
  resize();
  av.wave();
  const loop = () => {
    raf = requestAnimationFrame(loop);
    const now = performance.now();
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    t += dt;
    av.root.rotation.y = (dragging ? 0 : t * 0.5) + drag;
    av.animate(dt, 0, 0, false);
    renderer.render(scene, cam);
  };
  loop();
  return {
    update(ap: Appearance) { av.setAppearance(ap); },
    dispose() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      av.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
