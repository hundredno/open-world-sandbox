// Game orchestrator: renderer (two passes: far scene, then near scene), world streaming, player,
// camera, interiors, interactions, simulation clock, HUD/phone/touch, pause, saving.
import * as THREE from 'three';
import { World } from '../world/world';
import { createAvatar } from '../render/avatar';
import { Sky } from '../render/sky';
import { Player, type Ground } from './player';
import { CameraRig } from './cameraRig';
import { buildApartment, type Interior } from './interior';
import { Input, type InputEvent } from '../input/input';
import { KEY_LABEL } from '../input/bindings';
import { Hud, type Prompt } from '../ui/hud';
import { TouchControls } from '../ui/touch';
import { openPhone, openShop, openBackpack, closePanel, panelOpen, showLetter, type PanelHost } from '../ui/panels';
import { showTitle } from '../ui/screens';
import { h, ui } from '../ui/dom';
import { Sim, type SimEvent, type Activity } from '../core/sim';
import type { GameState, JobState } from '../core/state';
import { GAME_MIN_PER_REAL_SEC, fmtTime } from '../core/clock';
import { SHOP_STOCK } from '../core/data/items';
import { JOB_BY_ID } from '../core/data/jobs';
import { saveGame, exportSave } from './save';
import { adjustForFps, saveQuality, type DeviceInfo, type QualitySettings } from '../boot/quality';
import type { Poi } from '../world/mapdata/format';
import { pointInPoly } from '../world/chunkMesh';

interface Spot {
  kind: 'home' | 'letterbox' | 'shop' | 'work' | 'interior';
  x: number;
  y: number;
  r: number;
  label: string;
  poi?: Poi;
  interiorId?: string;
}

const ICONS: Record<string, string> = {
  home: '🏠', letterbox: '📬', work: '💼', fast_food: '🍔', cafe: '☕', bakery: '🥐', restaurant: '🍝', pub: '🍺', supermarket: '🛒',
  convenience: '🏪', fuel: '⛽', pharmacy: '💊', clothes: '👕', department_store: '🏬', sports: '🎒', mall: '🛍️', waypoint: '📍',
};

export class Game {
  private renderer: THREE.WebGLRenderer;
  private nearScene = new THREE.Scene();
  private farScene = new THREE.Scene();
  private nearCam: THREE.PerspectiveCamera;
  private farCam: THREE.PerspectiveCamera;
  private nearFog: THREE.Fog;
  private farFog: THREE.Fog;
  world: World;
  private sky: Sky;
  private interior: Interior;
  player!: Player;
  private rig: CameraRig;
  input: Input;
  sim: Sim;
  private hud!: Hud;
  private touch: TouchControls | null = null;
  private inside = false;
  private paused = false;
  private pauseEl: HTMLElement | null = null;
  private running = false;
  private last = 0;
  private simAcc = 0;
  private hudT = 0;
  private saveT = 0;
  private fpsFrames = 0;
  private fpsT = 0;
  private fps = 60;
  private resScale = 1;
  private sampleDone = false;
  private spots: Spot[] = [];
  private spotsT = 0;
  private doorCache = new Map<Poi, { x: number; y: number } | null>();
  private markers = new Map<string, THREE.Sprite>();
  private iconTex = new Map<string, THREE.Texture>();
  private waypoint: { x: number; y: number; label: string; mesh: THREE.Mesh } | null = null;
  private letterbox!: THREE.Mesh;
  private lastMailCount = 0;
  private busy = false;
  timeScale = 1;
  private ground: Ground;

  constructor(public state: GameState, private device: DeviceInfo, private quality: QualitySettings, private onQuit: () => void) {
    const canvas = document.getElementById('game') as HTMLCanvasElement;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: quality.antialias, powerPreference: 'high-performance', stencil: false, alpha: false });
    this.renderer.setClearColor(0x0f1720, 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.autoClear = false;
    this.renderer.shadowMap.enabled = quality.shadows > 0;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.nearCam = new THREE.PerspectiveCamera(60, 1, 0.15, quality.viewDistance * 1.25);
    this.farCam = new THREE.PerspectiveCamera(60, 1, 20, 40000);
    this.nearFog = new THREE.Fog(0xbcd6ee, quality.viewDistance * 0.55, quality.viewDistance * 1.0);
    this.farFog = new THREE.Fog(0xbcd6ee, quality.viewDistance * 0.9, 16000);
    this.nearScene.fog = this.nearFog;
    this.farScene.fog = this.farFog;
    this.world = new World(quality);
    this.sky = new Sky(this.nearScene, this.farScene, quality.shadows);
    this.interior = buildApartment();
    this.rig = new CameraRig(this.nearCam);
    this.input = new Input(canvas);
    this.sim = new Sim(state);
    const w = this.world;
    this.ground = {
      get bounds() { return w.half - 20; },
      groundAt: (x, y, z) => w.groundAt(x, y, z),
      collide: (x, y, r, z) => w.collide(x, y, r, z),
      insideBuilding: (x, y) => w.insideBuilding(x, y),
      waterAt: (x, y) => w.waterAt(x, y),
      isLoadedAt: (x, y) => w.isLoadedAt(x, y),
    };
    canvas.addEventListener('click', () => { if (!this.paused && !panelOpen() && !this.busy) this.input.lock(); });
    this.input.onPointerLost = () => { if (!this.paused && !panelOpen()) this.pause(); };
    window.addEventListener('resize', this.onResize);
    window.visualViewport?.addEventListener('resize', this.onResize);
    window.addEventListener('orientationchange', () => setTimeout(this.onResize, 250));
    document.addEventListener('visibilitychange', () => { if (document.hidden) { saveGame(this.state); if (this.running && !this.paused) this.pause(); } });
  }

  // ---------------------------------------------------------------- start
  async start(progress: (p: number, msg: string) => void) {
    progress(0.05, 'Loading the city…');
    await this.world.load(this.state.player.city, (p) => progress(0.05 + p * 0.3, 'Loading the city…'));
    this.nearScene.add(this.world.near);
    this.farScene.add(this.world.far);
    const avatar = createAvatar(this.state.player.appearance);
    this.player = new Player(avatar);
    const home = this.state.home.door;
    progress(0.4, 'Building streets…');
    await this.world.preload(home.x, home.y, Math.min(320, this.quality.viewDistance), (p) => progress(0.4 + p * 0.5, 'Building streets…'));
    // letterbox next to the front door
    this.letterbox = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.1, 0.35), new THREE.MeshLambertMaterial({ color: '#b23a2e' }));
    const lb = this.letterboxPos();
    this.letterbox.position.set(lb.x, this.world.heightAt(lb.x, lb.y) + 0.55, -lb.y);
    this.nearScene.add(this.letterbox);
    if (this.state.player.inside === 'home') this.enterInterior(false);
    else {
      const p = this.state.player.pos;
      this.nearScene.add(avatar.root);
      const ok = this.world.isLoadedAt(p.x, p.y) && !this.world.insideBuilding(p.x, p.y);
      const o = ok ? p : this.outsideDoor();
      this.player.place(o.x, o.y, this.world.groundAt(o.x, o.y, this.world.heightAt(o.x, o.y) + 1), p.yaw);
      this.rig.yaw = this.player.heading;
    }
    this.lastMailCount = this.sim.letterbox().length;
    progress(0.95, 'Ready');
    this.hud = new Hud({ onPhone: () => this.togglePhone(), onBackpack: () => this.toggleBackpack(), onPause: () => this.pause() });
    if (TouchControls.wanted()) this.touch = new TouchControls(this.input);
    this.onResize();
    this.running = true;
    this.last = performance.now();
    requestAnimationFrame(this.frame);
    this.installDebug();
    if (!this.state.flags.introShown) {
      this.state.flags.introShown = true;
      setTimeout(() => this.hud.toast(`Welcome to ${this.world.manifest.name}, ${this.state.player.name}. Rent is due Monday next week — find a job on your phone (Tab / 📱).`, 'info', 9000), 600);
      setTimeout(() => this.hud.toast(TouchControls.wanted() ? 'Use the left stick to move and drag on the right to look.' : 'Click the game to look around with the mouse. WASD to move, R to interact, Esc for controls.', 'info', 9000), 1400);
    }
  }

  private outsideDoor() {
    const d = this.state.home.door;
    return { x: d.x + Math.cos(d.face) * 1.4, y: d.y + Math.sin(d.face) * 1.4 };
  }
  private letterboxPos() {
    const d = this.state.home.door;
    return { x: d.x + Math.cos(d.face) * 1.5 + Math.cos(d.face + Math.PI / 2) * 1.6, y: d.y + Math.sin(d.face) * 1.5 + Math.sin(d.face + Math.PI / 2) * 1.6 };
  }

  // ---------------------------------------------------------------- loop
  private frame = (now: number) => {
    if (!this.running) return;
    requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.input.update();
    const events = this.input.consumeEvents();
    const [lx, ly] = this.input.consumeLook();
    if (!this.paused && !panelOpen() && !this.busy) this.rig.look(lx, ly);
    for (const e of events) this.onInput(e);
    const active = !this.paused && !panelOpen() && !this.busy;
    this.input.enabled = active;
    if (!this.paused) {
      const ground = this.inside ? this.interior.ground : this.ground;
      if (active || this.busy) this.player.update(dt, this.input, this.rig.yaw, ground);
      if (!this.inside) this.world.update(this.player.x, this.player.y, this.world.pendingBuilds > 20 ? 10 : 5);
      this.advanceSim(dt);
    }
    const p = this.player;
    this.rig.update(dt, p.x, p.y, p.z, this.inside ? null : this.world, this.input.isHeld('aim'), this.inside);
    this.sky.update(this.state.time, this.nearCam.position, this.nearFog, this.farFog);
    this.spotsT -= dt;
    if (this.spotsT <= 0) { this.spotsT = 0.5; this.refreshSpots(); }
    this.updatePrompts();
    this.hudT -= dt;
    if (this.hudT <= 0) { this.hudT = 0.25; this.hud.update(this.state, this.whereText()); }
    this.saveT += dt;
    if (this.saveT > 60) { this.saveT = 0; this.persist(); }
    this.render(dt);
  };

  private render(dt: number) {
    const r = this.renderer;
    r.clear();
    if (this.inside) {
      r.render(this.interior.scene, this.nearCam);
    } else {
      this.farCam.position.copy(this.nearCam.position);
      this.farCam.quaternion.copy(this.nearCam.quaternion);
      r.render(this.farScene, this.farCam);
      r.clearDepth();
      r.render(this.nearScene, this.nearCam);
    }
    // FPS + dynamic resolution
    this.fpsFrames++;
    this.fpsT += dt;
    if (this.fpsT >= 1) {
      this.fps = this.fpsFrames / this.fpsT;
      this.fpsFrames = 0;
      this.fpsT = 0;
      if (this.quality.dynamicResolution && !this.paused) {
        const before = this.resScale;
        if (this.fps < 45) this.resScale = Math.max(0.55, this.resScale * 0.88);
        else if (this.fps > 58) this.resScale = Math.min(1, this.resScale * 1.05);
        if (Math.abs(before - this.resScale) > 0.01) this.applyPixelRatio();
      }
      if (!this.sampleDone && performance.now() > 6000 && this.world.pendingBuilds === 0) {
        this.sampleDone = true;
        const next = adjustForFps(this.quality, this.fps);
        if (next) {
          Object.assign(this.quality, next);
          saveQuality(this.quality);
          this.applyQuality();
          this.hud.toast(`Graphics lowered to ${next.tier} for a smoother frame rate (change in Settings).`, 'info');
        }
      }
    }
  }

  private applyPixelRatio() {
    const pr = Math.min(window.devicePixelRatio || 1, this.quality.pixelRatio) * this.resScale;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
  }

  private onResize = () => {
    const w = window.innerWidth, hh = window.innerHeight;
    this.applyPixelRatio();
    this.nearCam.aspect = this.farCam.aspect = w / hh;
    this.nearCam.fov = this.farCam.fov = w < hh ? 72 : 60;
    this.nearCam.updateProjectionMatrix();
    this.farCam.updateProjectionMatrix();
  };

  applyQuality() {
    this.world.quality = this.quality;
    this.nearCam.far = this.quality.viewDistance * 1.25;
    this.nearFog.near = this.quality.viewDistance * 0.55;
    this.nearFog.far = this.quality.viewDistance;
    this.farFog.near = this.quality.viewDistance * 0.9;
    this.renderer.shadowMap.enabled = this.quality.shadows > 0;
    this.applyPixelRatio();
    this.onResize();
  }

  // ---------------------------------------------------------------- sim
  private advanceSim(dt: number) {
    if (this.busy) return;
    this.simAcc += dt * GAME_MIN_PER_REAL_SEC * this.timeScale;
    if (this.simAcc < 0.25) return;
    const p = this.player;
    const activity: Activity = p.sprinting && p.speed > 3 ? 'sprint' : p.speed > 0.4 ? 'walk' : 'idle';
    const ev = this.sim.advance(this.simAcc, activity);
    this.simAcc = 0;
    this.handleSimEvents(ev);
    const n = this.sim.letterbox().length;
    if (n > this.lastMailCount) this.hud.toast(`📬 ${n} letter${n > 1 ? 's' : ''} in your letterbox at home.`, 'info');
    this.lastMailCount = n;
  }

  private handleSimEvents(ev: SimEvent[]) {
    for (const e of ev) {
      if (e.type === 'toast') this.hud.toast(e.text, e.tone);
      else if (e.type === 'goal') this.hud.toast(`🏆 ${e.text}`, 'good', 6000);
      else if (e.type === 'fired') this.removeMarker('work');
      else if (e.type === 'collapse') void this.collapse();
    }
  }

  private async collapse() {
    if (this.busy) return;
    this.busy = true;
    this.hud.toast('You collapsed from exhaustion…', 'bad');
    await this.hud.fade(true);
    this.handleSimEvents(this.sim.advance(150, 'sleep'));
    await this.hud.fade(false);
    this.busy = false;
    this.hud.toast('You wake up on the footpath. People stared. Get some proper sleep at home.', 'warn', 7000);
  }

  // ---------------------------------------------------------------- input
  private onInput(e: InputEvent) {
    switch (e) {
      case 'pause': if (panelOpen()) this.closePanels(); else if (this.paused) this.resume(); else this.pause(); return;
      case 'phone': case 'map': if (this.paused) return; this.togglePhone(e === 'map' ? 'map' : undefined); return;
      case 'backpack': if (this.paused) return; this.toggleBackpack(); return;
    }
    if (this.paused || panelOpen() || this.busy) return;
    switch (e) {
      case 'interact': void this.interact(); break;
      case 'use': this.useHeld(); break;
      case 'throw': this.hud.toast('You toss it. (Throwing comes later.)', 'info'); break;
      case 'drop': this.drop(); break;
      case 'abandon': this.hud.toast('Nothing to abandon right now.', 'info'); break;
      case 'hold': this.cycleHold(); break;
      case 'bad': case 'badMenu': break; // contextual bad actions arrive with the law system (M5)
    }
  }

  private useHeld() {
    const id = this.state.inventory.held;
    if (!id) return;
    const r = this.sim.useItem(id);
    if (r.ok) {
      this.hud.toast('Done.', 'good', 1500);
      if (r.rubbish) this.state.flags.rubbish = true;
    }
  }

  private drop() {
    if (this.state.flags.rubbish) {
      this.state.flags.rubbish = false;
      const nearBin = this.inside || this.spots.some((s) => (s.kind === 'shop' || s.kind === 'home' || s.kind === 'work') && Math.hypot(s.x - this.player.x, s.y - this.player.y) < 8);
      if (nearBin) this.hud.toast('Rubbish in the bin. 👍', 'good', 2000);
      else { this.state.stats.littered++; this.hud.toast('You dropped your rubbish on the ground. Someone tutted at you.', 'warn'); }
      return;
    }
    const id = this.state.inventory.held;
    if (id) {
      this.sim.removeItem(id);
      this.state.inventory.held = null;
      this.hud.toast('Dropped it.', 'info', 1500);
    }
  }

  private cycleHold() {
    const inv = this.state.inventory;
    const all = [...inv.pockets, ...(inv.backpack?.items ?? [])].map((i) => i.id);
    if (!all.length) { this.hud.toast('Nothing to hold. Buy something at a shop.', 'info', 2000); return; }
    const i = inv.held ? all.indexOf(inv.held) : -1;
    inv.held = i + 1 < all.length ? all[i + 1] : null;
    this.hud.toast(inv.held ? `Holding: ${inv.held}` : 'Hands free.', 'info', 1500);
  }

  // ---------------------------------------------------------------- spots & prompts
  private refreshSpots() {
    const p = this.player;
    const spots: Spot[] = [];
    if (this.inside) {
      for (const s of this.interior.spots) spots.push({ kind: 'interior', x: s.x, y: s.y, r: s.r, label: s.label, interiorId: s.id });
      this.spots = spots;
      return;
    }
    const door = this.outsideDoor();
    spots.push({ kind: 'home', x: door.x, y: door.y, r: 2.2, label: 'Enter home' });
    const lb = this.letterboxPos();
    spots.push({ kind: 'letterbox', x: lb.x, y: lb.y, r: 1.6, label: 'Check letterbox' });
    this.fixWorkplaceDoor();
    const job = this.state.job;
    if (job) spots.push({ kind: 'work', x: job.workplace.x, y: job.workplace.y, r: 3, label: `Work — ${job.workplace.label}` });
    // shops within 160 m
    for (const poi of this.world.manifest.pois) {
      if (!SHOP_STOCK[poi.k]) continue;
      if (Math.abs(poi.x - p.x) > 160 || Math.abs(poi.y - p.y) > 160) continue;
      const d = this.poiDoor(poi);
      if (!d) continue;
      spots.push({ kind: 'shop', x: d.x, y: d.y, r: 2.6, label: SHOP_STOCK[poi.k].title, poi });
    }
    this.spots = spots;
    this.refreshMarkers();
  }

  /** A walkable point just outside the POI's real building, facing the street. */
  poiDoor(poi: Poi): { x: number; y: number } | null {
    if (this.doorCache.has(poi)) return this.doorCache.get(poi)!;
    if (!this.world.isLoadedAt(poi.x, poi.y)) return null;
    let res: { x: number; y: number } | null = { x: poi.x, y: poi.y };
    const chunk = this.world.loadedData().find((c) => `${c.cx}_${c.cy}` === poi.c);
    const b = poi.b != null ? chunk?.buildings[poi.b] : undefined;
    if (b) {
      let best = Infinity, bx = poi.x, by = poi.y, nx = 0, ny = 0;
      const n = b.pts.length / 2;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const ax = b.pts[i * 2], ay = b.pts[i * 2 + 1], cx = b.pts[j * 2], cy = b.pts[j * 2 + 1];
        const dx = cx - ax, dy = cy - ay, l2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((poi.x - ax) * dx + (poi.y - ay) * dy) / l2));
        const px = ax + t * dx, py = ay + t * dy;
        // prefer edges that face a street: test a point 6 m outside for being free of buildings
        const len = Math.sqrt(l2);
        const ox = dy / len, oy = -dx / len;
        const free = !this.world.insideBuilding(px + ox * 4, py + oy * 4);
        const d = Math.hypot(px - poi.x, py - poi.y) + (free ? 0 : 60);
        if (d < best) { best = d; bx = px; by = py; nx = ox; ny = oy; }
      }
      res = { x: bx + nx * 1.3, y: by + ny * 1.3 };
      if (this.world.insideBuilding(res.x, res.y)) res = null;
    } else if (this.world.insideBuilding(poi.x, poi.y)) res = null;
    this.doorCache.set(poi, res);
    return res;
  }

  private nearestSpot(): Spot | null {
    const p = this.player;
    let best: Spot | null = null, bd = Infinity;
    for (const s of this.spots) {
      const d = Math.hypot(s.x - p.x, s.y - p.y);
      if (d <= s.r && d < bd) { bd = d; best = s; }
    }
    return best;
  }

  private updatePrompts() {
    if (this.paused || panelOpen() || this.busy) { this.hud?.setPrompts([]); this.touch?.setContext({ interact: null, use: null, drop: null, hold: null, bad: null, aim: null }); return; }
    const list: Prompt[] = [];
    const s = this.nearestSpot();
    if (s) {
      let label = s.label;
      if (s.kind === 'letterbox') { const n = this.sim.letterbox().length; label = n ? `Check letterbox (${n} new)` : 'Check letterbox (empty)'; }
      if (s.kind === 'work') { const sh = this.sim.currentShiftWindow(); const nx = this.sim.nextShift(); label = sh ? (sh.status === 'clocked' ? 'Work your shift' : 'Clock in') : nx ? `Work (next shift ${fmtTime(nx.start)})` : 'Work'; }
      list.push({ key: KEY_LABEL.interact, text: label });
    }
    const held = this.state.inventory.held;
    if (held) list.push({ key: KEY_LABEL.use, text: `Use ${held}` });
    if (this.state.flags.rubbish) list.push({ key: KEY_LABEL.drop, text: 'Drop rubbish (bin nearby?)' });
    if (this.waypoint && !this.inside) {
      const d = Math.hypot(this.waypoint.x - this.player.x, this.waypoint.y - this.player.y);
      if (d < 12) { this.nearScene.remove(this.waypoint.mesh); this.waypoint = null; this.removeMarker('waypoint'); }
      else list.push({ key: '📍', text: `${this.waypoint.label} · ${Math.round(d)} m` });
    }
    this.hud.setPrompts(list);
    this.touch?.setContext({
      interact: s ? 'Act' : null,
      use: held ? 'Use' : null,
      drop: this.state.flags.rubbish || held ? 'Drop' : null,
      hold: this.sim.invCount() ? 'Hold' : null,
      aim: held ? 'Aim' : null,
      bad: null,
    });
  }

  private async interact() {
    const s = this.nearestSpot();
    if (!s) return;
    if (s.kind === 'home') return this.enterInterior(true);
    if (s.kind === 'letterbox') {
      const got = this.sim.collectMail();
      if (!got.length) { this.hud.toast('The letterbox is empty.', 'info', 2000); return; }
      this.hud.toast(`You collect ${got.length} letter${got.length > 1 ? 's' : ''}.`, 'info');
      this.lastMailCount = 0;
      got[0].read = true;
      this.openPanel(() => showLetter(got[0], this.panelHost(), () => openPhone(this.panelHost(), 'mail')));
      return;
    }
    if (s.kind === 'shop' && s.poi) {
      const kind = s.poi.k;
      this.openPanel(() => openShop(this.panelHost(), kind, (id) => {
        if (id === 'outfit') {
          const cols = ['#2d6cdf', '#d64545', '#2f9e66', '#f0b429', '#7b4fd6', '#1f2933', '#f5f5f5', '#e26d2e', '#11999e', '#ff7aa2'];
          const ap = this.state.player.appearance;
          ap.top = cols[Math.floor(Math.random() * cols.length)];
          ap.bottom = ['#1f2933', '#334e68', '#4a3b2f', '#c2b280', '#2b3a55'][Math.floor(Math.random() * 5)];
          this.player.avatar.setAppearance(ap);
        }
      }));
      return;
    }
    if (s.kind === 'work') return this.workFlow();
    if (s.kind === 'interior') {
      switch (s.interiorId) {
        case 'door': return this.exitInterior();
        case 'bed': return this.timeSkip(() => this.sim.sleep(), (before) => `You slept ${Math.round((this.state.time - before) / 60)} h. It's ${fmtTime(this.state.time)}.`);
        case 'fridge': { const r = this.sim.eatAtHome(); this.hud.toast(r.msg, r.ok ? 'good' : 'warn'); return; }
        case 'shower': return this.timeSkip(() => this.sim.shower(), () => 'Fresh and clean. 🚿');
        case 'tv': return this.timeSkip(() => this.sim.watchTv(1), () => 'You watched an hour of TV. Fun +10.');
      }
    }
  }

  private async timeSkip(fn: () => SimEvent[], msg: (before: number) => string) {
    this.busy = true;
    const before = this.state.time;
    await this.hud.fade(true);
    this.handleSimEvents(fn());
    await this.hud.fade(false);
    this.busy = false;
    this.hud.toast(msg(before), 'good');
  }

  private async workFlow() {
    const r = this.sim.clockIn();
    if (!r.ok) { this.hud.toast(r.msg, 'info'); return; }
    const sh = r.shift!;
    const modal = h('div', { class: 'modal', id: 'work-modal' });
    const go = h('button', { class: 'btn primary' }, `Work until ${fmtTime(sh.end)}`);
    const later = h('button', { class: 'btn' }, 'Not yet');
    modal.append(h('div', { class: 'panel' }, h('h2', null, `${this.state.job!.title}`), h('p', null, 'You\'re clocked in. Work your shift now? Time will skip to the end of the shift.'), h('div', { class: 'row' }, go, later)));
    ui().append(modal);
    this.busy = true;
    this.input.unlock();
    await new Promise<void>((resolve) => {
      later.onclick = () => { modal.remove(); this.busy = false; resolve(); };
      go.onclick = async () => {
        modal.remove();
        await this.hud.fade(true);
        this.handleSimEvents(this.sim.workShift());
        await this.hud.fade(false);
        this.busy = false;
        resolve();
      };
    });
  }

  // ---------------------------------------------------------------- interiors
  private async enterInterior(fade: boolean) {
    if (fade) { this.busy = true; await this.hud.fade(true); }
    this.inside = true;
    this.state.player.inside = 'home';
    this.nearScene.remove(this.player.avatar.root);
    this.interior.scene.add(this.player.avatar.root);
    const sp = this.interior.spawn;
    this.player.place(sp.x, sp.y, 0, sp.heading);
    this.rig.yaw = sp.heading;
    this.rig.pitch = 0.55;
    this.refreshSpots();
    if (fade) { await this.hud.fade(false); this.busy = false; }
  }

  private async exitInterior() {
    this.busy = true;
    await this.hud.fade(true);
    this.inside = false;
    this.state.player.inside = null;
    this.interior.scene.remove(this.player.avatar.root);
    this.nearScene.add(this.player.avatar.root);
    const o = this.outsideDoor();
    this.player.place(o.x, o.y, this.world.groundAt(o.x, o.y, this.world.heightAt(o.x, o.y) + 1), this.state.home.door.face);
    this.rig.yaw = this.state.home.door.face;
    this.rig.pitch = 0.3;
    this.refreshSpots();
    await this.hud.fade(false);
    this.busy = false;
  }

  // ---------------------------------------------------------------- markers
  private icon(kind: string): THREE.Texture {
    let t = this.iconTex.get(kind);
    if (!t) {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const g = c.getContext('2d')!;
      g.fillStyle = kind === 'work' ? '#7b4fd6' : kind === 'home' ? '#1f6f5c' : kind === 'waypoint' ? '#c0392b' : '#1d2a38';
      g.beginPath(); g.arc(32, 32, 28, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#ffffffcc'; g.lineWidth = 3; g.stroke();
      g.font = '32px system-ui, "Apple Color Emoji", "Segoe UI Emoji"';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(ICONS[kind] ?? '•', 32, 35);
      t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      this.iconTex.set(kind, t);
    }
    return t;
  }

  private setMarker(key: string, kind: string, x: number, y: number, z: number, size = 1.6) {
    let m = this.markers.get(key);
    if (!m) {
      m = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.icon(kind), depthTest: true, fog: false, transparent: true }));
      m.scale.setScalar(size);
      this.markers.set(key, m);
      this.nearScene.add(m);
    }
    m.position.set(x, z, -y);
  }

  private removeMarker(key: string) {
    const m = this.markers.get(key);
    if (m) { this.nearScene.remove(m); this.markers.delete(key); }
  }

  private refreshMarkers() {
    const keep = new Set<string>();
    const p = this.player;
    for (const s of this.spots) {
      if (s.kind === 'letterbox') continue;
      const key = s.kind === 'shop' ? `shop:${s.poi!.x},${s.poi!.y}` : s.kind;
      const kind = s.kind === 'shop' ? s.poi!.k : s.kind;
      const d = Math.hypot(s.x - p.x, s.y - p.y);
      if ((s.kind === 'shop' && d > 90) || d < 7) continue;
      keep.add(key);
      this.setMarker(key, kind, s.x, s.y, this.world.heightAt(s.x, s.y) + 3.2 + (s.kind === 'shop' ? 0 : 1.5), s.kind === 'shop' ? 1.5 : 2.2);
    }
    if (this.waypoint) { keep.add('waypoint'); this.setMarker('waypoint', 'waypoint', this.waypoint.x, this.waypoint.y, this.world.heightAt(this.waypoint.x, this.waypoint.y) + 6, 3); }
    for (const k of [...this.markers.keys()]) if (!keep.has(k)) this.removeMarker(k);
  }

  setWaypoint(x: number, y: number, label: string) {
    if (this.waypoint) this.nearScene.remove(this.waypoint.mesh);
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 60, 8, 1, true), new THREE.MeshBasicMaterial({ color: '#ffd166', transparent: true, opacity: 0.35, depthWrite: false, fog: false }));
    mesh.position.set(x, this.world.farHeightAt(x, y) + 30, -y);
    this.nearScene.add(mesh);
    this.waypoint = { x, y, label, mesh };
    this.refreshMarkers();
  }

  // ---------------------------------------------------------------- panels / pause
  private panelHost(): PanelHost {
    return {
      sim: this.sim,
      findWorkplace: (id) => this.findWorkplace(id),
      mapSnapshot: () => ({
        chunks: this.world.loadedData(),
        pois: this.world.manifest.pois.filter((q) => Math.abs(q.x - this.player.x) < 1500 && Math.abs(q.y - this.player.y) < 1500),
        px: this.inside ? this.state.home.door.x : this.player.x,
        py: this.inside ? this.state.home.door.y : this.player.y,
        heading: this.inside ? this.state.home.door.face : this.player.heading,
        home: this.state.home.door,
        work: this.state.job ? this.state.job.workplace : null,
        waypoint: this.waypoint,
      }),
      setWaypoint: (x, y, l) => this.setWaypoint(x, y, l),
      toast: (t, tone) => this.hud.toast(t, tone),
      close: () => this.closePanels(),
      openPause: () => { this.closePanels(); this.pause(); },
      refresh: () => { this.hud.update(this.state, this.whereText()); this.refreshSpots(); },
    };
  }

  findWorkplace(jobId: string): JobState['workplace'] | null {
    const def = JOB_BY_ID[jobId];
    if (!def) return null;
    const home = this.state.home.door;
    const cands = this.world.manifest.pois.filter((q) => def.poi.includes(q.k));
    if (!cands.length) return null;
    // nearest few to home, then pick one deterministically
    cands.sort((a, b) => Math.hypot(a.x - home.x, a.y - home.y) - Math.hypot(b.x - home.x, b.y - home.y));
    const pick = cands[Math.min(cands.length - 1, Math.floor(this.sim.rng.next() * Math.min(4, cands.length)))];
    const label = SHOP_STOCK[pick.k]?.title ?? pick.k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
    // walkable entrance (approximate until the chunk loads; refreshed when near)
    let x = pick.x, y = pick.y;
    if (this.world.isLoadedAt(x, y)) { const d = this.poiDoor(pick); if (d) { x = d.x; y = d.y; } }
    return { x, y, kind: pick.k, label: `${label} (${this.world.streetName(pick.x, pick.y) ?? this.world.suburbName(pick.x, pick.y) ?? 'nearby'})` };
  }

  private openPanel(fn: () => void) {
    this.input.unlock();
    fn();
  }

  togglePhone(app?: string) {
    if (panelOpen()) { this.closePanels(); return; }
    this.openPanel(() => openPhone(this.panelHost(), app));
  }

  toggleBackpack() {
    if (panelOpen()) { this.closePanels(); return; }
    this.openPanel(() => openBackpack(this.panelHost(), () => {}));
  }

  closePanels() {
    closePanel();
  }

  /** A workplace picked before its chunk loaded points at the POI inside the building; snap it to the door. */
  private fixWorkplaceDoor() {
    const j = this.state.job;
    if (!j || !this.world.isLoadedAt(j.workplace.x, j.workplace.y) || !this.world.insideBuilding(j.workplace.x, j.workplace.y)) return;
    const poi = this.world.manifest.pois.find((q) => q.k === j.workplace.kind && Math.abs(q.x - j.workplace.x) < 1 && Math.abs(q.y - j.workplace.y) < 1);
    const d = poi ? this.poiDoor(poi) : null;
    if (d) { j.workplace.x = d.x; j.workplace.y = d.y; }
  }

  pause() {
    if (this.paused) return;
    this.paused = true;
    closePanel();
    this.input.unlock();
    this.persist();
    this.hud.setVisible(false);
    this.touch?.setVisible(false);
    this.pauseEl = showTitle({
      mode: 'pause', hasSave: true, device: this.device, quality: this.quality,
      onResume: () => this.resume(),
      onSave: () => { const ok = this.persist(); this.hud.toast(ok ? 'Game saved.' : 'Could not save (storage blocked).', ok ? 'good' : 'bad'); },
      onExport: () => exportSave(this.state),
      onQuit: () => { this.persist(); this.stop(); this.onQuit(); },
      onQuality: () => this.applyQuality(),
    });
  }

  resume() {
    this.pauseEl?.remove();
    this.pauseEl = null;
    this.paused = false;
    this.hud.setVisible(true);
    this.touch?.setVisible(true);
    this.input.lock();
    this.last = performance.now();
  }

  persist(): boolean {
    const p = this.player;
    if (p && !this.inside) this.state.player.pos = { x: p.x, y: p.y, z: p.z, yaw: p.heading };
    return saveGame(this.state);
  }

  stop() {
    this.running = false;
    this.world.dispose();
    this.renderer.dispose();
    for (const id of ['hud', 'touch', 'phone', 'title']) document.getElementById(id)?.remove();
    document.querySelector('.fade')?.remove();
    window.removeEventListener('resize', this.onResize);
  }

  private whereText(): string {
    if (this.inside) return '🏠 Home';
    const st = this.world.streetName(this.player.x, this.player.y);
    const sub = this.world.suburbName(this.player.x, this.player.y);
    return [st, sub, this.world.manifest.name].filter(Boolean).join(' · ');
  }

  // ---------------------------------------------------------------- debug / playtest API
  private installDebug() {
    const self = this;
    (window as unknown as { __game: unknown }).__game = {
      get state() { return self.state; },
      get sim() { return self.sim; },
      get player() { return { x: self.player.x, y: self.player.y, z: self.player.z, heading: self.player.heading, inside: self.inside, speed: self.player.speed, grounded: self.player.grounded, swimming: self.player.swimming }; },
      get camYaw() { return self.rig.yaw; },
      set camYaw(v: number) { self.rig.yaw = v; },
      get fps() { return self.fps; },
      get pending() { return self.world.pendingBuilds; },
      get loaded() { return self.world.loadedCount; },
      get spots() { return self.spots.map((s) => ({ kind: s.kind, x: s.x, y: s.y, label: s.label, id: s.interiorId })); },
      get prompts() { return [...document.querySelectorAll('.prompt')].map((e) => e.textContent); },
      get paused() { return self.paused; },
      get busy() { return self.busy; },
      get panel() { return panelOpen(); },
      teleport(x: number, y: number) { if (self.inside) return false; self.player.place(x, y, self.world.groundAt(x, y, self.world.heightAt(x, y) + 1), self.player.heading); return true; },
      setTimeScale(v: number) { self.timeScale = v; },
      advance(min: number) { self.handleSimEvents(self.sim.advance(min, 'idle')); },
      pois(kinds: string[]) { return self.world.manifest.pois.filter((q) => kinds.includes(q.k)); },
      door(poi: Poi) { return self.poiDoor(poi); },
      groundAt(x: number, y: number) { return self.world.heightAt(x, y); },
      insideBuilding(x: number, y: number) { return self.world.insideBuilding(x, y); },
      waypoint: () => self.waypoint && { x: self.waypoint.x, y: self.waypoint.y },
      inPoly: pointInPoly,
      manifest: () => ({ name: self.world.manifest.name, spawn: self.world.manifest.spawn, landmarks: self.world.manifest.landmarks }),
    };
  }
}
