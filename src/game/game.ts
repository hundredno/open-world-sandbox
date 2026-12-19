// Game orchestrator: renderer (two passes: far scene, then near scene), world streaming, player,
// camera, crowds, walk-in interiors, crime + police, simulation clock, HUD/phone/touch, pause,
// admin mode, saving.
import * as THREE from 'three';
import { World } from '../world/world';
import { createAvatar } from '../render/avatar';
import { Sky } from '../render/sky';
import { Player, type Ground } from './player';
import { CameraRig } from './cameraRig';
import { buildApartment } from './interior';
import { buildShop, buildMall, buildLobby, buildOfficeFloor, buildHouse, buildBank, buildBlackMarket, buildHospital, BRANDS, type Interior, type InteriorSpot } from '../world/interiors';
import { streetLife } from '../core/law';
import { decodeRoutes, route as streetRoute, polylineLength, snap, type RouteGraph } from '../world/router';
import { loadMapFile } from '../world/mapdata/loader';
import { createAvatar as createNpc, type Avatar } from '../render/avatar';
import { Crowd } from './crowd';
import { Police } from './police';
import { CarFleet, Traffic, DrivenCar, parkedLook, type DriveWorld } from './vehicles';
import { World as WorldClass } from '../world/world';
import { CAR_BY_ID, CARS, QUIZ as QUIZ_DATA } from '../core/data/cars';
import type { Vehicle } from '../core/state';
import { Input, type InputEvent } from '../input/input';
import { KEY_LABEL } from '../input/bindings';
import { Hud, type Prompt } from '../ui/hud';
import { TouchControls } from '../ui/touch';
import { openPhone, openShop, openBackpack, closePanel, panelOpen, showLetter, openCarYard, openFence, openCourt, type PanelHost } from '../ui/panels';
import type { LawyerId } from '../core/justice';
import { Chatter } from './chatter';
import { Deeds } from './deeds';
import { Postie } from './postie';
import { showTitle } from '../ui/screens';
import { adminPanel, type AdminApi } from '../ui/admin';
import { h, ui } from '../ui/dom';
import { Sim, type SimEvent, type Activity } from '../core/sim';
import type { GameState, JobState } from '../core/state';
import { GAME_MIN_PER_REAL_SEC, fmtTime, hourOfDay, DAY, dayIndex, weekdayName } from '../core/clock';
import { SHOP_STOCK, ITEMS } from '../core/data/items';
import { JOB_BY_ID } from '../core/data/jobs';
import { HOUSING_BY_TIER } from '../core/data/housing';
import { OFFENCES, occupiedChance, reportChance, shopOpen } from '../core/law';
import { saveGame, exportSave } from './save';
import { adjustForFps, saveQuality, type DeviceInfo, type QualitySettings } from '../boot/quality';
import type { Poi } from '../world/mapdata/format';
import type { Entrance } from '../world/chunkMesh';
import { pointInPoly } from '../world/chunkMesh';

interface Spot {
  kind: 'home' | 'letterbox' | 'work' | 'entrance' | 'interior' | 'car' | 'parked' | 'testcar' | 'court' | 'police' | 'deed' | 'gig' | 'volunteer';
  x: number;
  y: number;
  r: number;
  label: string;
  bad?: string; // V action label
  hold?: string; // F action label
  disabled?: boolean;
  entrance?: Entrance;
  ispot?: InteriorSpot;
  vehicle?: Vehicle;
  parked?: number[];
  /** custom R action (good deeds, gigs, volunteering) */
  act?: () => void;
  /** custom V action */
  badAct?: () => void;
}

interface DrivingTest { car: DrivenCar; checkpoints: { x: number; y: number }[]; idx: number; timeLeft: number; speeding: number; startHealth: number; started: boolean }

interface Inside {
  interior: Interior;
  type: Interior['kind'];
  outside: { x: number; y: number; face: number };
  entranceKey?: string;
  shopKind?: string;
  owned: boolean;
  brokeIn: boolean;
  staffed: boolean;
  floors: number;
  trespassT: number;
  warned: boolean;
  reported: boolean;
  noticeT: number;
  cached?: boolean;
}

const ICONS: Record<string, string> = {
  home: '🏠', letterbox: '📬', work: '💼', fast_food: '🍔', cafe: '☕', bakery: '🥐', restaurant: '🍝', pub: '🍺', supermarket: '🛒',
  convenience: '🏪', fuel: '⛽', pharmacy: '💊', clothes: '👕', department_store: '🏬', sports: '🎒', mall: '🛍️', car_dealer: '🚗', blackmarket: '🕶️', bank: '🏦', court: '⚖️', police: '🚓', waypoint: '📍', office: '🏢',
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
  private apartment: Interior;
  private inside: Inside | null = null;
  player!: Player;
  private rig: CameraRig;
  input: Input;
  sim: Sim;
  crowd!: Crowd;
  police!: Police;
  private hud!: Hud;
  private touch: TouchControls | null = null;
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
  flying = false;
  timeScale = 1;
  private ground: Ground;
  private policeWorld;
  private driveWorld: DriveWorld;
  private parkedFleet!: CarFleet;
  private ownedFleet!: CarFleet;
  private trafficFleet!: CarFleet;
  traffic!: Traffic;
  driving: DrivenCar | null = null;
  private runaway: DrivenCar[] = [];
  private parkedSeen = -1;
  private ownedDirty = true;
  private test: DrivingTest | null = null;
  private bailWarn = 0;
  private slowmo = 0;
  private recklessT = 0;
  private warnedUnlicensed = false;
  private blackMarket: Poi | null = null;
  private chatter!: Chatter;
  private deeds!: Deeds;
  private postie!: Postie;
  private gigT = 0;
  private shady: { av: Avatar; x: number; y: number; heading: number; hp: number; state: 'approach' | 'leave' | 'down' | 'lead'; t: number; path: number[]; pi: number; waitT: number } | null = null;
  private routeGraph: RouteGraph | null = null;
  private trackT = 0;
  private volunteered = 0;
  private camT = 0;
  private camSeen = new Map<string, number>();
  private routePts: number[] | null = null;
  private routeMesh: THREE.Mesh | null = null;
  private routeT = 0;
  private routeFrom = { x: 0, y: 0 };
  private menacing = false;
  private assaultedPolice = false;
  private discharge = 0;
  private npcDown = new Map<InteriorSpot | object, number>();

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
    this.apartment = adaptApartment();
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
    this.driveWorld = {
      get bounds() { return w.half - 20; },
      groundAt: (x, y, z) => w.groundAt(x, y, z),
      heightAt: (x, y) => w.heightAt(x, y),
      collide: (x, y, r, z) => w.collide(x, y, r, z),
      insideBuilding: (x, y) => w.insideBuilding(x, y),
      waterAt: (x, y) => w.waterAt(x, y),
      isLoadedAt: (x, y) => w.isLoadedAt(x, y),
    };
    this.policeWorld = {
      get bounds() { return w.half - 20; },
      heightAt: (x: number, y: number) => w.heightAt(x, y),
      waterAt: (x: number, y: number) => w.waterAt(x, y),
      isLoadedAt: (x: number, y: number) => w.isLoadedAt(x, y),
      groundAt: (x: number, y: number, z: number) => w.groundAt(x, y, z),
      collide: (x: number, y: number, r: number, z: number) => w.collide(x, y, r, z),
      insideBuilding: (x: number, y: number) => w.insideBuilding(x, y),
      rayBlocked: (a: number, b: number, c: number, d: number, z: number) => w.rayBlocked(a, b, c, d, z),
      walkwaysNear: (x: number, y: number, r: number) => w.walkwaysNear(x, y, r),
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
    const max = this.quality.tier === 'low' ? 14 : this.quality.tier === 'high' ? 56 : 32;
    this.crowd = new Crowd(this.nearScene, max);
    this.crowd.target = max;
    for (const k of Object.keys(this.state.flags)) if (k.startsWith('parked:') && this.state.flags[k]) this.world.removedParked.add(k.slice(7));
    this.parkedFleet = new CarFleet(this.world.near, 4000);
    this.ownedFleet = new CarFleet(this.world.near, 40);
    this.trafficFleet = new CarFleet(this.world.near, 48);
    this.traffic = new Traffic(this.trafficFleet);
    this.traffic.target = this.quality.tier === 'low' ? 6 : this.quality.tier === 'high' ? 22 : 12;
    this.police = new Police(this.nearScene);
    this.police.onArrest = () => void this.arrest();
    this.police.onLost = () => this.lostPolice();
    this.police.onArrive = () => this.hud.toast('🚓 The police have arrived.', 'bad');
    this.letterbox = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.1, 0.35), new THREE.MeshLambertMaterial({ color: '#b23a2e' }));
    this.placeLetterbox();
    this.nearScene.add(this.letterbox);
    this.hud = new Hud({ onPhone: () => this.togglePhone(), onBackpack: () => this.toggleBackpack(), onPause: () => this.pause() });
    this.chatter = new Chatter(this.hud, this.crowd, this.sim);
    this.deeds = new Deeds({
      scene: this.nearScene,
      world: this.world,
      crowd: this.crowd,
      sim: this.sim,
      state: this.state,
      player: () => ({ x: this.player.x, y: this.player.y, heading: this.player.heading }),
      camYaw: () => this.rig.yaw,
      toast: (t, tone, ms) => this.hud.toast(t, tone, ms),
      say: (t, tone, at, sec) => this.chatter.say(t, tone, at, sec),
      offence: (id, w, b, d) => this.offence(id, w, b, d),
      witnesses: (x, y, r) => this.crowd.witnesses(x, y, r, this.world).length,
      setWaypoint: (x, y, l) => this.setWaypoint(x, y, l),
      clearWaypoint: (l) => this.clearWaypoint(l),
      skipTime: (m, a, t) => this.skipTime(m, a, t),
      canSpawn: () => !this.inside && !this.driving && !this.busy && !this.police.active && !this.flying && !this.shady,
      poiDoor: (q) => this.poiDoor(q),
      spawnWalker: () => this.crowd.spawnNear(this.world, this.player.x, this.player.y),
    });
    this.postie = new Postie({
      scene: this.nearScene,
      sim: this.sim,
      state: this.state,
      graph: () => { this.ensureRoutes(); return this.routeGraph; },
      heightAt: (x, y) => this.world.heightAt(x, y),
      letterbox: () => this.letterboxPos(),
      player: () => ({ ...this.here(), inside: !!this.inside }),
      toast: (t, tone, ms) => this.hud.toast(t, tone, ms),
      say: (t, tone, at, sec) => this.chatter.say(t, tone, at, sec),
    });
    if (this.state.player.inside === 'home') await this.enterHome(false);
    else {
      const p = this.state.player.pos;
      this.nearScene.add(avatar.root);
      const ok = this.world.isLoadedAt(p.x, p.y) && !this.world.insideBuilding(p.x, p.y);
      const o = ok ? p : this.outsideDoor();
      this.player.place(o.x, o.y, this.world.groundAt(o.x, o.y, this.world.heightAt(o.x, o.y) + 1), p.yaw);
      this.rig.yaw = this.player.heading;
    }
    this.lastMailCount = this.sim.letterbox().length;
    if (this.state.law.wanted > 0) this.police.dispatch(this.state.law.wanted);
    this.blackMarket = pickBlackMarket(this.world.manifest.pois);
    // street graph for route lines: fetched when first needed (or once the city has settled) so it never slows the first load
    setTimeout(() => this.ensureRoutes(), 10000);
    this.police.onTase = () => void this.tased();
    if (this.state.hospital) await this.admitToHospital(false);
    progress(0.95, 'Ready');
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
  private placeLetterbox() {
    const lb = this.letterboxPos();
    this.letterbox.position.set(lb.x, this.world.heightAt(lb.x, lb.y) + 0.55, -lb.y);
  }

  // ---------------------------------------------------------------- loop
  private frame = (now: number) => {
    if (!this.running) return;
    requestAnimationFrame(this.frame);
    let dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    if (this.slowmo > 0) { this.slowmo -= dt; dt *= 0.3; }
    this.input.update();
    const events = this.input.consumeEvents();
    const [lx, ly] = this.input.consumeLook();
    if (!this.paused && !panelOpen() && !this.busy) this.rig.look(lx, ly);
    for (const e of events) this.onInput(e);
    const active = !this.paused && !panelOpen() && !this.busy;
    this.input.enabled = active;
    const p = this.player;
    if (!this.paused) {
      if (this.flying && !this.inside) this.fly(dt);
      else if (this.driving && !this.inside) this.drive(dt);
      else {
        const ground = this.inside ? this.inside.interior.ground : this.ground;
        if (active || this.busy) p.update(dt, this.input, this.rig.yaw, ground);
      }
      if (!this.inside) {
        this.world.update(p.x, p.y, this.world.pendingBuilds > 20 ? 10 : 5);
        const life = streetLife(hourOfDay(this.state.time));
        this.crowd.update(dt, p.x, p.y, this.world, life);
        this.traffic.target = Math.round((this.quality.tier === 'low' ? 6 : this.quality.tier === 'high' ? 22 : 12) * Math.max(0.15, life));
        this.updateCars(dt);
        this.updateShady(dt);
        this.deeds.update(dt);
        this.gigT -= dt;
        if (this.gigT <= 0) { this.gigT = 5; this.deeds.checkGigExpiry(); }
        this.routeT -= dt;
        if (this.routeT <= 0) { this.routeT = 1.5; this.updateRoute(false); }
        if (this.flying && this.world.isLoadedAt(p.x, p.y) && this.state.flags.autoLand) { this.flying = false; this.state.flags.autoLand = false; }
      } else this.updateInterior(dt);
      this.updatePolice(dt);
      this.updateCombat(dt);
      this.advanceSim(dt);
      if (this.state.player.health <= 0 && !this.busy && !this.state.hospital) void this.knockout('You passed out from your injuries', 'serious');
    }
    if (this.driving) {
      // chase camera: further back, follows the car unless you look around
      this.rig.dist = 8.5;
      if (Math.abs(lx) + Math.abs(ly) < 0.5) {
        let d = this.driving.angle - this.rig.yaw;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        this.rig.yaw += d * Math.min(1, dt * (this.driving.speed < -0.5 ? 0.5 : 2.5));
      }
    } else this.rig.dist = 5;
    this.rig.update(dt, p.x, p.y, p.z + (this.driving ? 0.6 : 0), this.inside || this.flying ? null : this.world, this.input.isHeld('aim'), !!this.inside);
    this.sky.update(this.state.time, this.nearCam.position, this.nearFog, this.farFog);
    this.spotsT -= dt;
    if (this.spotsT <= 0) { this.spotsT = 0.4; this.refreshSpots(); }
    this.trackT -= dt;
    if (this.trackT <= 0) { this.trackT = 1; this.trackPlayer(); }
    this.postie.update(dt);
    const hideBubbles = this.paused || panelOpen();
    const shunned = this.chatter.update(dt, this.nearCam, this.player.x, this.player.y, this.player.z, !this.inside && !this.driving && !this.busy && !hideBubbles && !this.flying, hideBubbles);
    if (shunned) this.reportedOnSight();
    this.updatePrompts();
    this.hudT -= dt;
    if (this.hudT <= 0) {
      this.hudT = 0.25;
      this.hud.update(this.state, this.whereText());
      this.hud.setWanted(this.state.law.wanted, this.police.status, this.police.etaSeconds);
      this.hud.setDriving(this.driving ? { kmh: this.driving.kmh, limit: this.world.speedLimitAt(this.driving.x, this.driving.y), licence: this.state.player.licence && !this.sim.licenceValid ? 'suspended' : this.state.player.licenceStage, test: this.testLine() } : null);
    }
    this.saveT += dt;
    if (this.saveT > 60) { this.saveT = 0; this.persist(); }
    this.render(dt);
  };

  /** Keep the sim's idea of where you are current (rumours start there), and let warrants bite. */
  private trackPlayer() {
    const at = this.here();
    this.state.player.pos = { x: at.x, y: at.y, z: this.player.z, yaw: this.player.heading };
    this.state.player.place = this.world.streetName(at.x, at.y) || this.world.suburbName(at.x, at.y) || undefined;
    // a warrant is out: patrols may recognise you
    const w = this.state.law.warrant;
    if (w && !this.police.active && !this.inside && !this.busy && !this.state.hospital) {
      const tier = this.sim.repTier;
      let p = 0.004 * (tier === 'Villain' ? 3 : tier === 'Evil' ? 2 : tier === 'Criminal' ? 1.5 : 1);
      if (this.state.inventory.held === 'balaclava') p *= 0.4;
      if (Math.random() < p) {
        this.state.law.wanted = Math.max(1, this.state.law.wanted);
        this.state.law.reason = 'Outstanding warrant';
        this.police.dispatch(1);
        this.hud.toast(`🚓 A passing patrol recognised you — there's a warrant out for your arrest (${w.reason}).`, 'bad', 7000);
      }
    }
  }

  /** Evil / Villain: someone who recognises you may call the police (if there's anything to arrest you for). */
  private reportedOnSight() {
    const law = this.state.law;
    const owed = law.warrant || law.record.some((r) => r.reported && !r.punished);
    if (!owed || this.police.active || Math.random() > 0.3) return;
    law.wanted = Math.max(1, law.wanted);
    law.reason ||= law.warrant ? 'Outstanding warrant' : 'Reported sighting';
    this.police.dispatch(law.wanted);
    this.hud.toast('📞 Someone recognised you and called the police!', 'bad', 6000);
  }

  /** Fade out, let time pass doing something, fade back in. */
  private async skipTime(minutes: number, activity: Activity, text: string) {
    this.busy = true;
    this.hud.toast(text, 'info', 4000);
    await this.hud.fade(true);
    this.handleSimEvents(this.sim.advance(minutes, activity));
    await this.hud.fade(false);
    this.busy = false;
  }

  private clearWaypoint(label: string) {
    if (!this.waypoint || this.waypoint.label !== label) return;
    this.nearScene.remove(this.waypoint.mesh);
    this.waypoint = null;
    this.removeMarker('waypoint');
    this.clearRoute();
  }

  /** Volunteer a shift at the soup kitchen (a real place of worship). */
  private async volunteer() {
    await this.skipTime(180, 'work', '🥣 You serve soup, wash a mountain of dishes and chat with the regulars.');
    const n = this.state.player.needs;
    n.fun = Math.min(100, n.fun + 25);
    const at = this.here();
    this.sim.rumour('volunteered', 8, at.x, at.y);
    this.hud.toast('“Thanks, love — same time next week?” You feel good about today.', 'good', 5000);
    this.volunteered++;
  }

  /** Court, police station and soup-kitchen doors near you; deed and odd-job spots. */
  private extraSpots(spots: Spot[]) {
    const p = this.player;
    const law = this.state.law;
    const hr = hourOfDay(this.state.time);
    for (const q of this.world.manifest.pois) {
      if ((q.k !== 'court' && q.k !== 'police' && q.k !== 'worship') || Math.abs(q.x - p.x) > 70 || Math.abs(q.y - p.y) > 70) continue;
      const d = this.poiDoor(q);
      if (!d || Math.hypot(d.x - p.x, d.y - p.y) > 40) continue;
      if (q.k === 'court') {
        const c = law.court;
        if (c && !c.missed) {
          const open = c.custody || (this.state.time >= c.hearingAt && this.state.time <= c.hearingAt + 4 * 60);
          spots.push({ kind: 'court', x: d.x, y: d.y, r: 2.6, label: open ? 'Attend your court hearing' : `${q.n || 'Court'} — your hearing is ${weekdayName(c.hearingAt)} 9:00–13:00`, disabled: !open, act: () => this.openCourtPanel() });
        } else if ((law.communityHours ?? 0) > 0) {
          const ok = hr >= 7 && hr < 18;
          spots.push({ kind: 'court', x: d.x, y: d.y, r: 2.6, label: ok ? `Report for community service (${(law.communityHours ?? 0).toFixed(1)} h left)` : 'Community service: 7:00–18:00', disabled: !ok || this.deeds.active === 'community', act: () => this.deeds.startCommunity(d) });
        } else spots.push({ kind: 'court', x: d.x, y: d.y, r: 2.6, label: `${q.n || "Magistrates' Court"}`, disabled: true });
      } else if (q.k === 'police') {
        if (law.warrant || law.wanted > 0 || law.court?.missed) spots.push({ kind: 'police', x: d.x, y: d.y, r: 2.6, label: 'Hand yourself in', bad: undefined, act: () => void this.arrest(true) });
      } else if (hr >= 10 && hr < 15) spots.push({ kind: 'volunteer', x: d.x, y: d.y, r: 2.6, label: `Volunteer at the ${q.n ? q.n + ' ' : ''}soup kitchen (3 h)`, act: () => void this.volunteer() });
    }
    for (const ds of this.deeds.spots()) spots.push({ kind: 'deed', ...ds });
    if (this.postie.active && this.postie.carrying && this.postie.state === 'walk') spots.push({ kind: 'deed', x: this.postie.x, y: this.postie.y, r: 2, label: 'The postie', disabled: true, bad: `Punch the postie (lose today's ${this.postie.carrying} letter${this.postie.carrying > 1 ? 's' : ''})`, badAct: () => this.punchPostie() });
  }

  private punchPostie() {
    this.player.avatar.punch();
    const n = this.postie.hit();
    if (!n) return;
    const p = this.player;
    this.hud.toast(`👊 You punch the postie. The bag goes flying and ${n} letter${n > 1 ? 's' : ''} scatter down the street.`, 'bad', 6000);
    this.offence('assault', this.crowd.witnesses(p.x, p.y, 25, this.world).length + 1, 0.2, 'assault_postie');
  }

  /** Where you are in the city (the door you went in by when indoors). */
  private here(): { x: number; y: number } {
    if (this.inside) return { x: this.inside.outside.x, y: this.inside.outside.y };
    if (this.driving) return { x: this.driving.x, y: this.driving.y };
    return { x: this.player.x, y: this.player.y };
  }

  private fly(dt: number) {
    const p = this.player;
    const fast = this.input.sprint ? 90 : 20;
    const cp = Math.cos(this.rig.pitch), sp = Math.sin(this.rig.pitch);
    const fx = Math.cos(this.rig.yaw), fy = Math.sin(this.rig.yaw);
    const rx = Math.sin(this.rig.yaw), ry = -Math.cos(this.rig.yaw);
    const my = this.input.moveY, mx = this.input.moveX;
    p.x += (fx * cp * my + rx * mx) * fast * dt;
    p.y += (fy * cp * my + ry * mx) * fast * dt;
    p.z += (-sp * my * fast + (this.input.isHeld('jump') ? fast : 0) - (this.input.isHeld('sneak') ? fast : 0)) * dt;
    const b = this.world.half - 20;
    p.x = Math.max(-b, Math.min(b, p.x));
    p.y = Math.max(-b, Math.min(b, p.y));
    p.z = Math.max(this.world.heightAt(p.x, p.y) + 0.2, Math.min(1500, p.z));
    p.heading = this.rig.yaw;
    p.avatar.animate(dt, 0, 0, true);
    p.sync();
  }

  private render(dt: number) {
    const r = this.renderer;
    r.clear();
    if (this.inside) {
      r.render(this.inside.interior.scene, this.nearCam);
    } else {
      this.farCam.position.copy(this.nearCam.position);
      this.farCam.quaternion.copy(this.nearCam.quaternion);
      r.render(this.farScene, this.farCam);
      r.clearDepth();
      r.render(this.nearScene, this.nearCam);
    }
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
      else if (e.type === 'warrant') this.hud.toast(`⚠️ A warrant has been issued for your arrest: ${e.reason}. ${e.reason === 'Unpaid fines' ? 'Pay your fines in the Bank app, or' : 'You can'} hand yourself in at a police station.`, 'bad', 9000);
      else if (e.type === 'suspended') this.hud.toast(`🪪 Your driver licence is suspended (${e.reason}).`, 'bad', 7000);
      else if (e.type === 'police') {
        this.police.dispatch(e.level);
        this.hud.toast(`📞 Someone called the police (${e.reason}). Get out of here!`, 'bad', 6000);
        if (!this.inside) this.crowd.alarm(this.player.x, this.player.y, 25);
      }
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

  // ---------------------------------------------------------------- crime & police
  /** Commit an offence: who saw it decides whether it costs reputation and whether police come. */
  private offence(id: string, witnesses: number, reportBoost = 0, deed?: string) {
    const o = OFFENCES[id];
    let reported = false;
    for (let i = 0; i < witnesses && !reported; i++) reported = Math.random() < Math.min(0.97, reportChance(o.severity, this.state.reputation.score) + reportBoost);
    this.state.player.pos = { ...this.state.player.pos, ...this.here() };
    this.sim.commitOffence(id, { witnessed: witnesses > 0, reported, witnesses, deed });
    this.handleSimEvents(this.sim.drain());
    return reported;
  }

  private updatePolice(dt: number) {
    if (!this.police.active) return;
    const p = this.player;
    if (this.inside) {
      const sc = this.inside.interior.scene;
      const door = { x: this.inside.interior.spawn.x, y: 0.5 };
      this.police.update(dt, p.x, p.y, p.z, null, door);
      if (this.police.officers.length && this.police.officers[0].av.root.parent !== sc) this.police.setScene(sc);
    } else {
      if (this.police.officers.length && this.police.officers[0].av.root.parent !== this.nearScene) this.police.setScene(this.nearScene);
      this.police.update(dt, p.x, p.y, p.z, this.flying ? null : this.policeWorld, undefined, this.driving ? { speed: this.driving.speed } : undefined);
    }
  }

  private lostPolice() {
    if (!this.police.active) return;
    this.police.despawn();
    this.state.law.wanted = 0;
    this.state.law.reason = '';
    this.hud.toast('😮‍💨 You lost the police. Keep your head down for a while.', 'good', 6000);
  }

  private async arrest(handIn = false) {
    if (this.busy) return;
    this.busy = true;
    this.player.avatar.setArmsUp(1);
    this.hud.toast(handIn ? '👮 "Right. Take a seat — we\'ll process you now."' : '👮 "Stop right there! You\'re under arrest."', 'bad', 5000);
    await new Promise((r) => setTimeout(r, 1200));
    await this.hud.fade(true);
    const evaded = !handIn && this.police.chaseTime > 4;
    if (this.driving) {
      if (!this.state.player.licence && !this.test?.started) this.sim.commitOffence('unlicensed', { witnessed: true, reported: true });
      else if (!this.sim.licenceValid && !this.test?.started) this.sim.commitOffence('suspended_driving', { witnessed: true, reported: true });
      this.parkDriven(this.driving);
      this.driving.dispose();
      this.driving = null;
      this.player.avatar.root.visible = true;
    }
    this.police.despawn();
    if (this.inside) this.leaveInterior(true);
    const res = this.sim.arrest(evaded);
    this.handleSimEvents(this.sim.drain());
    if (res.court && !res.court.court) res.court.court = this.nearestCourt() ?? undefined;
    this.player.avatar.setArmsUp(0);
    this.assaultedPolice = false;
    if (res.court?.custody) {
      // bail refused: straight to court in the morning, under guard
      const c = res.court.court;
      const d = c ? await this.courtDoor(c) : this.outsideDoor();
      await this.teleportTo(d.x, d.y);
      await this.hud.fade(false);
      this.busy = false;
      this.hud.toast(`${res.warrant ? res.warrant + ' ' : ''}Bail refused. You're brought before the magistrate in the morning.`, 'bad', 8000);
      this.openCourtPanel();
      return;
    }
    // released from the watch-house: walk home from the station
    const o = this.outsideDoor();
    this.player.place(o.x, o.y, this.world.groundAt(o.x, o.y, this.world.heightAt(o.x, o.y) + 1), this.state.home.door.face);
    await this.hud.fade(false);
    this.busy = false;
    const what = res.offences.length ? ` for ${res.offences.join(', ')}` : '';
    if (res.court) this.hud.toast(`${res.warrant ? res.warrant + ' ' : ''}You spent the night in the watch-house${what}. You've been charged and bailed: attend court ${weekdayLabel(res.court.hearingAt)} 9:00–13:00${res.court.court ? ` at ${res.court.court.name}` : ''}. Miss it and there'll be a warrant.`, 'bad', 12000);
    else this.hud.toast(`${res.warrant ? res.warrant + ' ' : ''}You spent the night in the watch-house${what}.${res.total ? ` Penalty: ${res.total} dollarz (pay in the Bank app within 28 days).` : ''}`, 'bad', 10000);
  }

  // ---------------------------------------------------------------- court
  private nearestCourt(): { x: number; y: number; name: string } | null {
    const at = this.here();
    let best: Poi | null = null, bd = Infinity;
    for (const p of this.world.manifest.pois) if (p.k === 'court') { const d = Math.hypot(p.x - at.x, p.y - at.y); if (d < bd) { bd = d; best = p; } }
    return best ? { x: best.x, y: best.y, name: best.n || "the Magistrates' Court" } : null;
  }

  private courtPoi(c: { x: number; y: number }): Poi | undefined {
    return this.world.manifest.pois.find((p) => p.k === 'court' && Math.abs(p.x - c.x) < 0.5 && Math.abs(p.y - c.y) < 0.5);
  }

  /** The court's front door (streams the area in if needed). */
  private async courtDoor(c: { x: number; y: number }): Promise<{ x: number; y: number }> {
    const poi = this.courtPoi(c);
    if (!poi) return c;
    for (let i = 0; i < 60 && !this.world.isLoadedAt(poi.x, poi.y); i++) { this.world.update(poi.x, poi.y); await new Promise((r) => setTimeout(r, 100)); }
    return this.poiDoor(poi) ?? c;
  }

  private openCourtPanel() {
    const c = this.state.law.court;
    if (!c) return;
    this.openPanel(() => openCourt(this.panelHost(), {
      charges: c.charges.map((id) => OFFENCES[id]?.name ?? id),
      court: c.court?.name ?? "Magistrates' Court",
      custody: c.custody,
      money: this.state.player.money,
      lawDegree: this.state.player.qualifications.some((q) => q.field === 'Law'),
    }, (lawyer, plea) => this.courtHearing(lawyer, plea)));
  }

  private courtHearing(lawyer: LawyerId, plea: 'guilty' | 'not_guilty'): { ok: boolean; msg: string } {
    const jailBefore = this.state.law.jailDays ?? 0;
    const r = this.sim.courtHearing(lawyer, plea);
    this.handleSimEvents(this.sim.drain());
    if (r.ok && (this.state.law.jailDays ?? 0) > jailBefore) {
      // served the sentence (interim time-skip): released outside home
      void (async () => {
        this.closePanels();
        this.busy = true;
        await this.hud.fade(true);
        const o = this.outsideDoor();
        await this.teleportTo(o.x, o.y);
        await this.hud.fade(false);
        this.busy = false;
        this.hud.toast(`Released from prison after ${r.sentence!.jail} days. Your job is gone and it's on your permanent record.`, 'bad', 10000);
      })();
    }
    return r;
  }

  // ---------------------------------------------------------------- input
  private onInput(e: InputEvent) {
    switch (e) {
      case 'pause': if (panelOpen()) this.closePanels(); else if (this.paused) this.resume(); else this.pause(); return;
      case 'phone': case 'map': if (this.paused) return; this.togglePhone(e === 'map' ? 'map' : undefined); return;
      case 'backpack': if (this.paused) return; this.toggleBackpack(); return;
    }
    if (this.paused || panelOpen() || this.busy) return;
    if (this.driving) {
      if (e === 'interact') void this.exitCar(false);
      else if (e === 'drop' || e === 'abandon') void this.exitCar(true);
      return;
    }
    switch (e) {
      case 'interact': void this.interact(); break;
      case 'use': this.useAction(); break;
      case 'throw': break; // with a weapon in hand, aim + click fires (handled in useAction)
      case 'drop': this.drop(); break;
      case 'abandon': this.abandon(); break;
      case 'hold': this.holdAction(); break;
      case 'bad': case 'badMenu': void this.badAction(); break;
    }
  }

  private useHeld() {
    const id = this.state.inventory.held;
    if (!id) return;
    if (this.state.inventory.unpaid.some((u) => u.id === id)) { this.hud.toast('Pay for it first (checkout).', 'warn', 2000); return; }
    const r = this.sim.useItem(id);
    if (r.ok) {
      this.hud.toast('Done.', 'good', 1500);
      if (r.rubbish) this.state.flags.rubbish = true;
    }
  }

  private drop() {
    if (this.inside?.type === 'shop' && this.sim.putBack()) { this.hud.toast('You put it back on the shelf.', 'info', 1800); return; }
    if (this.state.flags.rubbish) {
      this.state.flags.rubbish = false;
      const nearBin = !!this.inside || this.spots.some((s) => (s.kind === 'entrance' || s.kind === 'home' || s.kind === 'work') && Math.hypot(s.x - this.player.x, s.y - this.player.y) < 8);
      if (nearBin) { this.hud.toast('Rubbish in the bin. 👍', 'good', 2000); this.deeds.binned(this.inside ? 0 : this.crowd.witnesses(this.player.x, this.player.y, 20, this.world).length); }
      else {
        this.state.stats.littered++;
        const seen = this.crowd.witnesses(this.player.x, this.player.y, 18, this.world).length;
        this.offence('littering', seen);
        this.hud.toast(seen ? 'You dropped rubbish on the footpath. Someone tutted at you.' : 'You dropped rubbish on the ground.', 'warn');
      }
      return;
    }
    const id = this.state.inventory.held;
    if (id) {
      this.sim.removeItem(id);
      this.state.inventory.held = null;
      this.hud.toast('Dropped it.', 'info', 1500);
    }
  }

  private abandon() {
    if (this.inside?.type === 'shop' && this.state.inventory.unpaid.length) {
      while (this.sim.putBack()) { /* put everything back */ }
      this.hud.toast('You put everything back and leave your basket.', 'info');
      return;
    }
    this.hud.toast('Nothing to abandon right now.', 'info', 1500);
  }

  private holdAction() {
    const s = this.nearestSpot('hold');
    if (s?.hold && s.act) { s.act(); this.refreshSpots(); return; }
    if (s?.hold && s.ispot?.kind === 'shelf' && this.inside) {
      const r = this.sim.pickUp(s.ispot.item!, this.inside.shopKind ?? 'shop');
      this.hud.toast(r.msg, r.ok ? 'info' : 'warn', 2500);
      if (r.ok) this.state.inventory.held = s.ispot.item!;
      return;
    }
    const inv = this.state.inventory;
    const all = [...inv.pockets, ...(inv.backpack?.items ?? [])].map((i) => i.id);
    if (!all.length) { this.hud.toast('Nothing to hold. Buy something at a shop.', 'info', 2000); return; }
    const i = inv.held ? all.indexOf(inv.held) : -1;
    inv.held = i + 1 < all.length ? all[i + 1] : null;
    this.hud.toast(inv.held ? `Holding: ${ITEMS[inv.held]?.name ?? inv.held}` : 'Hands free.', 'info', 1500);
  }

  // ---------------------------------------------------------------- spots & prompts
  private refreshSpots() {
    const p = this.player;
    const spots: Spot[] = [];
    if (this.inside) {
      for (const s of this.inside.interior.spots) {
        if (s.used) continue;
        const sp: Spot = { kind: 'interior', x: s.x, y: s.y, r: s.r, label: s.label, ispot: s };
        if (s.kind === 'shelf') { sp.label = `${s.label} — ${this.sim.priceOf(s.item!).toFixed(2)}`; sp.hold = `Take ${ITEMS[s.item!].name}`; sp.bad = 'Pocket it (shoplift)'; }
        if (s.kind === 'valuable' || (s.kind === 'desk' && s.bad)) { sp.bad = s.kind === 'desk' ? 'Steal the laptop' : s.label; sp.label = s.kind === 'desk' ? 'Desk' : s.label.replace(/^Steal |^Grab /, 'Look at '); }
        if (s.kind === 'checkout') sp.label = this.state.inventory.unpaid.length ? `Pay ${this.sim.unpaidTotal().toFixed(2)} at the checkout` : 'Checkout (ask the cashier)';
        if (s.kind === 'exit' && this.state.inventory.unpaid.length) sp.label = 'Leave (unpaid items!)';
        if (s.kind === 'counter' && !this.inside.staffed) sp.disabled = true;
        if (s.kind === 'teller') { if (!this.inside.staffed) sp.disabled = true; else if (this.heldWeapon()) sp.bad = 'Demand the cash (armed robbery)'; }
        if (s.kind === 'vault') sp.bad = this.sim.hasItem('lockpick') ? 'Crack the vault' : 'Crack the vault (needs lock picks)';
        spots.push(sp);
      }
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
    this.extraSpots(spots);
    for (const v of this.state.vehicles) {
      if (Math.hypot(v.x - p.x, v.y - p.y) > 4) continue;
      const m = CAR_BY_ID[v.model];
      spots.push({ kind: 'car', x: v.x, y: v.y, r: 3.2, label: v.stolen ? `Get in the stolen ${m.name}` : `Get in your ${m.name} (${v.plate})`, vehicle: v });
    }
    if (this.test && !this.test.started) spots.push({ kind: 'testcar', x: this.test.car.x, y: this.test.car.y, r: 3.4, label: 'Get in the test car (driving test)' });
    const pk = this.world.parkedNear(p.x, p.y, 3.2);
    if (pk) spots.push({ kind: 'parked', x: pk[0], y: pk[1], r: 3.2, label: "Someone's car — locked", bad: 'Steal the car (smash the window)', disabled: true, parked: pk });
    const hour = hourOfDay(this.state.time);
    for (const e of this.world.entrancesNear(p.x, p.y, 40)) {
      if (Math.hypot(e.x - door.x, e.y - door.y) < 3) continue; // our own front door
      const owned = this.state.properties.find((q) => `${q.c}:${q.b}` === e.key);
      let label = '', bad: string | undefined;
      const bm = this.blackMarket && this.state.flags.blackMarketKnown && e.key === `${this.blackMarket.c}:${this.blackMarket.b}`;
      if (owned) label = `Enter your ${owned.name.toLowerCase()}`;
      else if (bm) label = 'Unmarked back door — knock twice (black market)';
      else if (e.kind === 'shop' && e.poiKind === 'bank') {
        if (hour >= 9 && hour < 17) label = 'Enter Southern Cross Bank'; else { label = 'Bank — closed (opens 9:00)'; bad = 'Break in'; }
      }
      else if (e.kind === 'house') { label = 'Knock on the door'; bad = 'Break in'; }
      else if (e.kind === 'shop') {
        const k = e.poiKind ?? 'shop';
        const name = BRANDS[k]?.name ?? SHOP_STOCK[k]?.title ?? 'Shop';
        if (shopOpen(k, hour)) label = `Enter ${name}${SHOP_STOCK[k] ? ` (${SHOP_STOCK[k].title})` : ''}`;
        else { label = `${name} — closed (opens 7:00)`; bad = 'Break in'; }
      } else if (e.kind === 'mall') {
        if (hour >= 8 && hour < 21) label = 'Enter the shopping centre'; else { label = 'Shopping centre — closed'; bad = 'Break in'; }
      } else {
        if (hour >= 6 && hour < 20) label = `Enter the office tower (${Math.max(3, Math.round(e.height / 3.6))} floors)`; else { label = 'Office tower — locked after hours'; bad = 'Break in'; }
      }
      spots.push({ kind: 'entrance', x: e.x, y: e.y, r: 2.2, label, bad, entrance: e, disabled: label.includes('closed') || label.includes('locked') });
    }
    this.spots = spots;
    this.refreshMarkers();
  }

  /** A walkable point just outside the POI's real building, facing the street. */
  poiDoor(poi: Poi): { x: number; y: number } | null {
    if (this.doorCache.has(poi)) return this.doorCache.get(poi)!;
    if (!this.world.isLoadedAt(poi.x, poi.y)) return null;
    if (poi.c && poi.b != null) {
      const e = this.world.entranceByKey(`${poi.c}:${poi.b}`);
      if (e) { const r = { x: e.x, y: e.y }; this.doorCache.set(poi, r); return r; }
    }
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

  /** Nearest spot in reach; `want` picks which action it must offer (R, V or F). */
  private nearestSpot(want: 'interact' | 'bad' | 'hold' | 'any' = 'interact'): Spot | null {
    const p = this.player;
    let best: Spot | null = null, bd = Infinity;
    const shift = this.sim.currentShiftWindow();
    for (const s of this.spots) {
      if (want === 'interact' && s.disabled) continue;
      if (want === 'bad' && !s.bad) continue;
      if (want === 'hold' && !s.hold) continue;
      const d = Math.hypot(s.x - p.x, s.y - p.y) - (s.kind === 'work' && shift ? 1.5 : 0);
      if (d <= s.r && d < bd) { bd = d; best = s; }
    }
    return best;
  }

  private updatePrompts() {
    if (this.paused || panelOpen() || this.busy) { this.hud?.setPrompts([]); this.touch?.setContext({ interact: null, use: null, drop: null, hold: null, bad: null, aim: null }); return; }
    if (this.driving) {
      const fast = Math.abs(this.driving.speed) > 4.2;
      const list: Prompt[] = [{ key: KEY_LABEL.interact, text: fast ? 'Get out (slow down first)' : 'Get out', disabled: fast }];
      if (fast) list.push({ key: KEY_LABEL.drop, text: this.bailWarn ? 'BAIL OUT!' : 'Bail out through the window', bad: true });
      if (this.waypoint) list.push({ key: '📍', text: `${this.waypoint.label} · ${Math.round(Math.hypot(this.waypoint.x - this.driving.x, this.waypoint.y - this.driving.y))} m` });
      this.hud.setPrompts(list);
      this.touch?.setContext({ interact: fast ? null : 'Exit', drop: fast ? 'Bail' : null, use: null, hold: null, aim: null, bad: null }, this.bailWarn ? 'drop' : null);
      return;
    }
    const list: Prompt[] = [];
    const leading = this.shady?.state === 'lead' && !this.inside && Math.hypot(this.shady.x - this.player.x, this.shady.y - this.player.y) < 6;
    if (leading) list.push({ key: KEY_LABEL.interact, text: 'Walk the rest of the way with him (time passes)' });
    const s = leading ? null : this.nearestSpot('interact') ?? this.nearestSpot('any');
    if (s) {
      let label = s.label;
      if (s.kind === 'letterbox') { const n = this.sim.letterbox().length; label = n ? `Check letterbox (${n} new)` : 'Check letterbox (empty)'; }
      if (s.kind === 'work') { const sh = this.sim.currentShiftWindow(); const nx = this.sim.nextShift(); label = sh ? (sh.status === 'clocked' ? 'Work your shift' : 'Clock in') : nx ? `Work (next shift ${fmtTime(nx.start)})` : 'Work'; }
      list.push({ key: KEY_LABEL.interact, text: label, disabled: s.disabled });
    }
    const hs = this.nearestSpot('hold');
    if (hs?.hold) list.push({ key: KEY_LABEL.hold, text: hs.hold });
    const bs = this.nearestSpot('bad');
    if (bs?.bad) list.push({ key: KEY_LABEL.bad, text: bs.bad, bad: true });
    else if (!this.inside && this.police.lootable(this.player.x, this.player.y)) list.push({ key: KEY_LABEL.bad, text: "Take the officer's gear", bad: true });
    else if (!this.inside && this.deeds.badPrompt()) list.push({ key: KEY_LABEL.bad, text: this.deeds.badPrompt()!, bad: true });
    const wpn = this.heldWeapon();
    if (wpn) list.push(this.input.isHeld('aim') ? { key: KEY_LABEL.use, text: wpn === 'gun' ? 'Fire' : 'Tase', bad: true } : { key: KEY_LABEL.aim, text: `Aim the ${wpn === 'gun' ? 'handgun' : 'taser'} (hold)`, bad: true });
    else if (!this.state.inventory.held && (this.crowd.inFront(this.player.x, this.player.y, this.player.heading, 2.2) || this.police.officerInFront(this.player.x, this.player.y, this.player.heading, 2.2) || this.inside?.interior.npcs.some((n) => Math.hypot(n.x - this.player.x, n.y - this.player.y) < 1.6))) list.push({ key: KEY_LABEL.use, text: 'Punch', bad: true });
    const held = this.state.inventory.held;
    if (held && !ITEMS[held]?.weapon) list.push({ key: KEY_LABEL.use, text: `Use ${ITEMS[held]?.name ?? held}` });
    if (this.state.flags.rubbish) list.push({ key: KEY_LABEL.drop, text: 'Drop rubbish (bin nearby?)' });
    if (this.inside?.type === 'shop' && this.state.inventory.unpaid.length) list.push({ key: KEY_LABEL.drop, text: 'Put back' });
    if (this.flying) list.push({ key: '🕊️', text: 'Flying (admin) — Space up · Shift down' });
    if (this.waypoint && !this.inside) {
      const d = Math.hypot(this.waypoint.x - this.player.x, this.waypoint.y - this.player.y);
      if (d < 12 && this.waypoint.label !== 'Follow the stranger') { this.nearScene.remove(this.waypoint.mesh); this.waypoint = null; this.removeMarker('waypoint'); this.clearRoute(); }
      else list.push({ key: '📍', text: `${this.waypoint.label} · ${Math.round(this.routePts ? polylineLength(this.routePts) : d)} m` });
    }
    this.hud.setPrompts(list);
    this.touch?.setContext({
      interact: leading ? 'Follow' : s && !s.disabled ? 'Act' : null,
      use: held ? 'Use' : null,
      drop: this.state.flags.rubbish || held ? 'Drop' : null,
      hold: hs?.hold ? 'Take' : this.sim.invCount() ? 'Hold' : null,
      aim: held ? 'Aim' : null,
      bad: bs?.bad ? 'Bad' : null,
    });
  }

  private async interact() {
    if (this.shady?.state === 'lead' && !this.inside && Math.hypot(this.shady.x - this.player.x, this.shady.y - this.player.y) < 6) return this.walkWithStranger();
    const s = this.nearestSpot('interact');
    if (!s) { const d = this.nearestSpot('any'); if (d?.disabled) this.hud.toast(d.label, 'info', 2000); return; }
    if (s.act) { s.act(); this.refreshSpots(); return; }
    if (s.kind === 'home') return this.enterHome(true);
    if (s.kind === 'letterbox') {
      const got = this.sim.collectMail();
      if (!got.length) { this.hud.toast('The letterbox is empty.', 'info', 2000); return; }
      this.hud.toast(`You collect ${got.length} letter${got.length > 1 ? 's' : ''}.`, 'info');
      this.lastMailCount = 0;
      got[0].read = true;
      this.openPanel(() => showLetter(got[0], this.panelHost(), () => openPhone(this.panelHost(), 'mail')));
      return;
    }
    if (s.kind === 'work') return this.workFlow();
    if (s.kind === 'car' && s.vehicle) return this.enterCar(s.vehicle);
    if (s.kind === 'testcar') return this.enterTestCar();
    if (s.kind === 'entrance' && s.entrance) return this.useEntrance(s.entrance);
    if (s.kind === 'interior' && s.ispot && this.inside) return this.useInteriorSpot(s.ispot);
  }

  private async useEntrance(e: Entrance) {
    const owned = this.state.properties.find((q) => `${q.c}:${q.b}` === e.key);
    const seed = Math.abs(Math.round(e.x * 13 + e.y * 7));
    if (owned) return this.enterBuilding(e, buildHouse(seed, false, { apartment: e.buildingKind === 3, tier: owned.tier, own: true }), { owned: true });
    if (this.blackMarket && this.state.flags.blackMarketKnown && e.key === `${this.blackMarket.c}:${this.blackMarket.b}`) return this.enterBuilding(e, buildBlackMarket(seed), {});
    if (e.kind === 'shop' && e.poiKind === 'bank') return this.enterBuilding(e, buildBank(seed), { shopKind: 'bank' });
    switch (e.kind) {
      case 'shop': return this.enterBuilding(e, buildShop(e.poiKind ?? 'convenience', seed), { shopKind: e.poiKind ?? 'convenience' });
      case 'mall': return this.enterBuilding(e, buildMall(seed));
      case 'office': return this.enterBuilding(e, buildLobby(seed, Math.max(3, Math.round(e.height / 3.6))), { floors: Math.max(3, Math.round(e.height / 3.6)) });
      case 'house': {
        const home = occupiedChance(hourOfDay(this.state.time)) > Math.random();
        this.hud.toast(home ? '🚪 Someone opens the door: "Can I help you?" … "No? Okay then." They close it.' : '🚪 You knock. No one answers.', 'info', 4500);
        return;
      }
    }
  }

  /** V near an entrance: force the door. */
  private async breakIn(e: Entrance) {
    this.busy = true;
    this.hud.toast('🔧 Forcing the door…', 'warn', 2500);
    await new Promise((r) => setTimeout(r, 2200));
    this.busy = false;
    const seed = Math.abs(Math.round(e.x * 13 + e.y * 7));
    const sneaking = this.player.sneaking;
    const witnesses = this.crowd.witnesses(this.player.x, this.player.y, sneaking ? 18 : 30, this.world).length;
    if (e.kind === 'house') {
      const occupied = occupiedChance(hourOfDay(this.state.time)) > Math.random();
      if (witnesses) this.crowd.alarm(this.player.x, this.player.y, 20);
      this.offence('break_enter', witnesses);
      return this.enterBuilding(e, buildHouse(seed, occupied, { apartment: e.buildingKind === 3 }), { brokeIn: true });
    }
    // businesses after hours: alarms + CCTV almost always bring the police
    this.hud.toast('🚨 An alarm goes off!', 'bad');
    this.offence('break_enter', Math.max(1, witnesses), 0.3);
    const floors = Math.max(3, Math.round(e.height / 3.6));
    const int = e.kind === 'mall' ? buildMall(seed) : e.kind === 'office' ? buildLobby(seed, floors) : e.poiKind === 'bank' ? buildBank(seed) : buildShop(e.poiKind ?? 'convenience', seed);
    emptyInterior(int);
    return this.enterBuilding(e, int, { brokeIn: true, shopKind: e.poiKind, staffed: false, floors });
  }

  private async badAction() {
    // a knocked-out police officer: take their gear
    const o = !this.inside ? this.police.lootable(this.player.x, this.player.y) : null;
    if (o) {
      o.looted = true;
      const id = o.gear === 'gun' ? 'handgun' : 'taser';
      if (!this.sim.addItem(id)) { this.hud.toast('No room to carry it.', 'warn'); return; }
      this.state.inventory.held = id;
      this.hud.toast(`You take the officer's ${id === 'handgun' ? 'handgun' : 'taser'}.`, 'bad', 4000);
      this.offence('theft', 1, 0.6);
      return;
    }
    const s = this.nearestSpot('bad');
    if (s?.badAct) { s.badAct(); this.refreshSpots(); return; }
    if (!s?.bad) { if (!this.inside) this.deeds.doBad(); return; }
    if (s.kind === 'entrance' && s.entrance) return this.breakIn(s.entrance);
    if (s.kind === 'parked' && s.parked) return this.stealCar(s.parked);
    if (s.kind === 'interior' && s.ispot && this.inside) {
      const ins = this.inside, sp = s.ispot;
      if (sp.kind === 'teller') return this.robBank();
      if (sp.kind === 'vault') return this.crackVault();
      const staffSees = ins.interior.npcs.some((n) => n.role !== 'shopper' && Math.hypot(n.x - this.player.x, n.y - this.player.y) < 9);
      if (sp.kind === 'shelf') {
        if (!this.sim.addItem(sp.item!)) { this.hud.toast('No room in your pockets.', 'warn'); return; }
        const p = (staffSees ? 0.45 : 0.05) + (ins.interior.cameras ? 0.25 : 0) - (this.player.sneaking ? 0.25 : 0);
        const caught = Math.random() < p;
        this.hud.toast(caught ? '😠 "Oi! I saw that!"' : `You slip the ${ITEMS[sp.item!].name.toLowerCase()} into your pocket…`, caught ? 'bad' : 'warn');
        if (caught) this.offence('shoplifting', 1, 0.4);
        else this.sim.commitOffence('shoplifting', { witnessed: false, reported: false });
        return;
      }
      if (sp.kind === 'valuable' || sp.kind === 'desk') {
        if (!this.sim.addItem(sp.item!)) { this.hud.toast('No room — you need a bigger bag.', 'warn'); return; }
        sp.used = true;
        this.hud.toast(`You take the ${ITEMS[sp.item!].name.replace(' (stolen)', '').toLowerCase()}.`, 'warn');
        const occupants = ins.interior.npcs.filter((n) => n.role !== 'shopper' && Math.hypot(n.x - this.player.x, n.y - this.player.y) < 14).length;
        this.offence('theft', occupants, 0.3);
        return;
      }
    }
  }

  private async useInteriorSpot(sp: InteriorSpot) {
    const ins = this.inside!;
    switch (sp.kind) {
      case 'exit':
        if (ins.type === 'hospital' && this.state.hospital) { this.hud.toast('You haven\'t been discharged yet — ask at the nurse station.', 'warn', 3000); return; }
        return this.exitBuilding();
      case 'counter': case 'shopfront': {
        const kind = sp.shop ?? ins.shopKind ?? 'convenience';
        if (kind === 'car_dealer') {
          this.openPanel(() => openCarYard(this.panelHost(), (id: string) => this.buyCarAt(id, ins.outside)));
          return;
        }
        if (!SHOP_STOCK[kind]) { this.hud.toast('"We\'re just closing up, sorry."', 'info'); return; }
        this.openPanel(() => openShop(this.panelHost(), kind, (id) => this.onBought(id)));
        return;
      }
      case 'checkout': {
        if (!this.state.inventory.unpaid.length) {
          // nothing picked up: the cashier serves you over the counter
          const kind = sp.shop ?? ins.shopKind ?? 'convenience';
          if (ins.staffed && SHOP_STOCK[kind]) this.openPanel(() => openShop(this.panelHost(), kind, (id) => this.onBought(id)));
          else this.hud.toast('Take something off the shelves first (F), then pay here.', 'info', 3000);
          return;
        }
        const r = this.sim.checkout();
        this.hud.toast(r.ok ? `🧾 ${r.msg}` : r.msg, r.ok ? 'good' : 'warn');
        return;
      }
      case 'shelf': this.hud.toast(`Press ${KEY_LABEL.hold} to take it, then pay at the checkout.`, 'info', 2500); return;
      case 'reception': this.hud.toast(this.worksHere() ? 'Receptionist: "Morning! Head on up."' : 'Receptionist: "Do you have an appointment? Visitors need a pass to go upstairs."', 'info', 5000); return;
      case 'lift': return this.liftMenu();
      case 'bed': return this.timeSkip(() => this.sim.sleep(), (before) => `You slept ${Math.round((this.state.time - before) / 60)} h. It's ${fmtTime(this.state.time)}.`);
      case 'fridge': { const r = this.sim.eatAtHome(); this.hud.toast(r.msg, r.ok ? 'good' : 'warn'); return; }
      case 'shower': return this.timeSkip(() => this.sim.shower(), () => 'Fresh and clean. 🚿');
      case 'tv': return this.timeSkip(() => this.sim.watchTv(1), () => 'You watched an hour of TV. Fun +10.');
      case 'valuable': this.hud.toast('Nice things. They aren\'t yours.', 'info', 2000); return;
      case 'teller': this.openPanel(() => openPhone(this.panelHost(), 'bank')); return;
      case 'vault': this.hud.toast('The vault is locked. (V to crack it — you\'ll need lock picks.)', 'info', 3000); return;
      case 'fence': this.openPanel(() => openFence(this.panelHost())); return;
      case 'hospbed': return this.timeSkip(() => this.sim.restInHospital(), () => this.state.hospital && this.state.time < this.state.hospital.until ? `You rest. Discharge from ${fmtTime(this.state.hospital.until)} (Day ${dayIndex(this.state.hospital.until) + 1}).` : 'The doctor says you can go home. Ask at the nurse station.');
      case 'nurse': return this.hospitalDischarge();
      case 'desk': this.hud.toast('Someone\'s desk.', 'info', 1500); return;
    }
  }

  private onBought(id: string) {
    if (id === 'outfit') {
      const cols = ['#2d6cdf', '#d64545', '#2f9e66', '#f0b429', '#7b4fd6', '#1f2933', '#f5f5f5', '#e26d2e', '#11999e', '#ff7aa2'];
      const ap = this.state.player.appearance;
      ap.top = cols[Math.floor(Math.random() * cols.length)];
      ap.bottom = ['#1f2933', '#334e68', '#4a3b2f', '#c2b280', '#2b3a55'][Math.floor(Math.random() * 5)];
      this.player.avatar.setAppearance(ap);
    }
  }

  private worksHere(): boolean {
    const j = this.state.job;
    if (!j || !this.inside?.entranceKey) return false;
    const e = this.world.entranceByKey(this.inside.entranceKey);
    return !!e && Math.hypot(e.x - j.workplace.x, e.y - j.workplace.y) < 40;
  }

  private liftMenu() {
    const ins = this.inside!;
    const floors = ins.floors;
    const modal = h('div', { class: 'modal', id: 'lift-modal' });
    const close = () => { modal.remove(); this.busy = false; };
    const levels = [0, 1, Math.max(2, Math.floor(floors / 2)), floors].filter((v, i, a) => a.indexOf(v) === i && v <= floors);
    modal.append(h('div', { class: 'panel' }, h('h2', null, 'Lift'), h('p', { class: 'muted' }, this.worksHere() ? 'Your pass works on every floor.' : 'Upper floors are private offices. Going up without a pass is trespassing.'),
      h('div', { class: 'menu', style: 'margin:8px 0' }, ...levels.map((lv) => {
        const b = h('button', { class: 'btn' }, lv === 0 ? 'Ground (lobby)' : `Level ${lv}`);
        b.onclick = () => { close(); void this.goToLevel(lv); };
        return b;
      }), (() => { const b = h('button', { class: 'btn' }, 'Cancel'); b.onclick = close; return b; })())));
    ui().append(modal);
    this.busy = true;
    this.input.unlock();
  }

  private async goToLevel(level: number) {
    const ins = this.inside!;
    const seed = Math.abs(Math.round(ins.outside.x * 13 + ins.outside.y * 7)) + level;
    const next = level === 0 ? buildLobby(seed, ins.floors) : buildOfficeFloor(seed, level);
    if (ins.brokeIn) emptyInterior(next);
    this.busy = true;
    await this.hud.fade(true);
    ins.interior.scene.remove(this.player.avatar.root);
    if (!ins.cached) ins.interior.dispose();
    ins.interior = next;
    ins.type = next.kind;
    ins.trespassT = 0; ins.warned = false; ins.reported = false;
    next.scene.add(this.player.avatar.root);
    this.player.place(next.spawn.x, next.spawn.y, 0, next.spawn.heading);
    if (this.police.officers.length) this.police.setScene(next.scene);
    this.refreshSpots();
    await this.hud.fade(false);
    this.busy = false;
  }

  /** Staff, guards and residents react to people where they shouldn't be. */
  private updateInterior(dt: number) {
    const ins = this.inside!;
    const p = this.player;
    for (const n of ins.interior.npcs) n.avatar.animate(dt, 0, 0, false);
    if (ins.owned || ins.type === 'apartment') return;
    const inRestricted = ins.interior.restricted.some((r) => p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1);
    const watchers = ins.interior.npcs.filter((n) => n.role !== 'shopper');
    if (ins.type === 'house') {
      if (!ins.brokeIn || ins.reported) return;
      const resident = ins.interior.npcs.find((n) => n.role === 'resident');
      if (!resident) return;
      ins.noticeT += dt;
      if (ins.noticeT > 1.2) {
        ins.reported = true;
        resident.avatar.setArmsUp(1);
        this.hud.toast('😱 The resident screams: "Get out of my house! I\'m calling the police!"', 'bad', 6000);
        this.sim.commitOffence('break_enter', { witnessed: true, reported: true });
        this.handleSimEvents(this.sim.drain());
      }
      return;
    }
    if (!inRestricted || this.worksHere() || !watchers.length || ins.reported) { if (!inRestricted) ins.trespassT = Math.max(0, ins.trespassT - dt); return; }
    ins.trespassT += dt;
    const limit = ins.type === 'office' ? 15 : 6;
    if (!ins.warned && ins.trespassT > (ins.type === 'office' ? 0.5 : 1.5)) {
      ins.warned = true;
      const who = watchers.find((n) => n.role === 'guard') ?? watchers[0];
      this.hud.toast(ins.type === 'office' ? `${who.name}: "Excuse me — you can't be up here without a pass. Please leave."` : `${who.name}: "Hey! Staff only back there."`, 'warn', 5000);
    }
    if (ins.trespassT > limit) {
      ins.reported = true;
      this.hud.toast('📞 "That\'s it, I\'m calling the police."', 'bad');
      this.offence('trespass', 1, 0.5);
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

  // ---------------------------------------------------------------- fighting & weapons
  private heldWeapon(): 'gun' | 'taser' | null {
    const id = this.state.inventory.held;
    return id ? (ITEMS[id]?.weapon ?? null) : null;
  }

  /** Left click: punch with an empty hand, fire a weapon while aiming, otherwise use the held item. */
  private useAction() {
    const w = this.heldWeapon();
    if (w && this.input.isHeld('aim')) return this.fire(w);
    if (w) { this.hud.toast(`Hold ${KEY_LABEL.aim} to aim, then ${KEY_LABEL.use} to ${w === 'gun' ? 'fire' : 'tase'}.`, 'info', 2500); return; }
    if (this.state.inventory.held) return this.useHeld();
    this.punch();
  }

  private punch() {
    const p = this.player;
    p.avatar.punch();
    // you punch where you're looking
    const h = this.inside ? p.heading : this.rig.yaw;
    if (!this.inside) { p.heading = h; p.sync(); }
    if (this.inside) {
      const n = this.inside.interior.npcs.find((q) => !this.npcDown.has(q) && Math.hypot(q.x - p.x, q.y - p.y) < 1.5);
      if (!n) return;
      this.npcDown.set(n, 12);
      n.avatar.setDown(1);
      this.hud.toast(`You punch the ${n.name.toLowerCase()} and they go down.`, 'bad', 2500);
      const watchers = this.inside.interior.npcs.filter((q) => q !== n && !this.npcDown.has(q)).length;
      this.offence('assault', watchers + 1, 0.3);
      return;
    }
    const o = this.police.officerInFront(p.x, p.y, h, 1.6);
    if (o) {
      const down = this.police.hitOfficer(o, 1);
      this.hud.toast(down ? '👮 The officer goes down.' : '👊 You punch the police officer!', 'bad', 2000);
      if (!this.assaultedPolice) { this.assaultedPolice = true; this.offence('assault_police', 2, 0.8); }
      return;
    }
    if (this.shady && this.shady.state === 'approach' && Math.hypot(this.shady.x - p.x, this.shady.y - p.y) < 1.8) {
      this.shady.hp--;
      if (this.shady.hp <= 0) { this.shady.state = 'down'; this.shady.av.setDown(1); this.shady.t = 8; this.hud.toast('The hooded stranger goes down, then scrambles away into the dark.', 'warn'); }
      else this.hud.toast('👊 The stranger staggers back.', 'warn', 1500);
      return;
    }
    if (this.postie.active && this.postie.state !== 'flee' && Math.hypot(this.postie.x - p.x, this.postie.y - p.y) < 1.8) {
      if (this.postie.carrying) this.punchPostie();
      else { this.postie.hit(); this.offence('assault', this.crowd.witnesses(p.x, p.y, 25, this.world).length + 1, 0.2, 'assault_postie'); this.hud.toast('👊 You punch the postie. What did they ever do to you?', 'bad'); }
      return;
    }
    const v = this.crowd.inFront(p.x, p.y, h, 1.6);
    if (!v) return;
    const res = this.crowd.hit(v, 1, false, [p.x, p.y]);
    this.hud.toast(res === 'down' ? 'You knock them to the ground.' : '👊 You punch a stranger.', 'bad', 2000);
    const seen = this.crowd.witnesses(p.x, p.y, 25, this.world).length + (res === 'hurt' ? 1 : 0);
    this.crowd.alarm(p.x, p.y, 12);
    this.offence('assault', seen, 0.2);
  }

  /** Aim direction = camera heading. People in front put their hands up. */
  private updateCombat(dt: number) {
    for (const [n, t] of this.npcDown) {
      const left = t - dt;
      if (left <= 0) { this.npcDown.delete(n); (n as { avatar?: Avatar }).avatar?.setDown(0); } else this.npcDown.set(n, left);
    }
    const w = this.heldWeapon();
    this.police.suspectArmed = !!w;
    const aiming = !!w && this.input.isHeld('aim') && !this.driving;
    this.player.avatar.setAim(aiming ? 1 : 0);
    this.player.avatar.setProp(w);
    this.hud.setCrosshair(aiming);
    if (!aiming) { this.menacing = false; return; }
    const p = this.player;
    p.heading = this.rig.yaw;
    p.sync();
    if (this.inside) {
      for (const n of this.inside.interior.npcs) if (!this.npcDown.has(n) && n.role !== 'guard') n.avatar.setArmsUp(1);
      if (!this.menacing) { this.menacing = true; this.offence('weapon_threat', this.inside.interior.npcs.length, 0.4); }
      return;
    }
    this.crowd.menace(p.x, p.y, this.rig.yaw, 28);
    if (!this.menacing) {
      const seen = this.crowd.witnesses(p.x, p.y, 25, this.world).length;
      if (seen) { this.menacing = true; this.offence('weapon_threat', seen, 0.2); }
    }
  }

  private fire(w: 'gun' | 'taser') {
    const p = this.player, yaw = this.rig.yaw;
    const range = w === 'gun' ? 40 : 7;
    p.avatar.punch();
    this.hud.toast(w === 'gun' ? '💥 BANG!' : '⚡ Zzzt!', 'bad', 1000);
    const lethal = w === 'gun';
    if (this.inside) {
      const n = this.inside.interior.npcs.find((q) => !this.npcDown.has(q) && Math.hypot(q.x - p.x, q.y - p.y) < range);
      if (n) { this.npcDown.set(n, lethal ? 9999 : 12); n.avatar.setDown(1); }
      this.offence(n && lethal ? 'armed_assault' : 'assault', Math.max(1, this.inside.interior.npcs.length), 0.6);
      return;
    }
    if (lethal) this.crowd.alarm(p.x, p.y, 45); // gunshots: everyone runs
    const o = this.police.officerInFront(p.x, p.y, yaw, range);
    if (o) {
      this.police.hitOfficer(o, 99);
      if (!this.assaultedPolice || lethal) { this.assaultedPolice = true; this.offence(lethal ? 'armed_assault' : 'assault_police', 3, 0.9); }
      return;
    }
    const v = this.crowd.inFront(p.x, p.y, yaw, range, 0.25);
    const seen = Math.max(lethal ? 1 : 0, this.crowd.witnesses(p.x, p.y, 40, this.world).length);
    if (!v) { if (lethal) this.offence('weapon_threat', seen, 0.5); return; }
    const res = this.crowd.hit(v, lethal ? 3 : 99, lethal, [p.x, p.y]);
    if (res === 'dead') { this.hud.toast('They don\'t get up. An ambulance takes them away. This is murder.', 'bad', 6000); this.offence('murder', Math.max(1, seen), 0.9); }
    else if (lethal) { this.hud.toast('They collapse, badly hurt. People scream and run.', 'bad', 5000); this.offence('armed_assault', Math.max(1, seen), 0.8); }
    else { this.hud.toast('⚡ They drop to the ground, twitching.', 'bad', 3000); this.offence('assault', seen + 1, 0.4); }
  }

  /** The police got you with a taser. */
  private async tased() {
    if (this.busy || this.inside) return;
    this.hud.toast('⚡ An officer tases you!', 'bad', 3000);
    if (this.driving) return;
    this.busy = true;
    this.player.avatar.setDown(1);
    await new Promise((r) => setTimeout(r, 1800));
    this.player.avatar.setDown(0);
    this.busy = false;
    void this.arrest();
  }

  // ---------------------------------------------------------------- the night, the stranger, the black market
  private updateShady(dt: number) {
    const p = this.player;
    const hr = hourOfDay(this.state.time);
    const late = hr >= 23 || hr < 4.5; // the stranger only prowls late at night
    if (hr >= 22) this.ensureRoutes();
    const today = dayIndex(this.state.time - 6 * 60);
    if (!this.shady) {
      if (!late || this.driving || this.inside || this.busy || this.police.active || this.state.flags.noStranger || (this.state.flags.blackMarketKnown && this.state.flags.shadyMet)) return;
      const f = this.state.flags as Record<string, unknown>;
      if (f.shadyNight === today || Math.random() > dt / 20) return;
      f.shadyNight = today;
      // about 40% of nights (always once you're a known crook who hasn't met him yet)
      if (!this.sim.crooked && Math.random() > (f.forceStranger ? 1 : 0.4)) return;
      const back = this.rig.yaw + Math.PI;
      let x = p.x + Math.cos(back) * 22, y = p.y + Math.sin(back) * 22;
      const onStreet = this.routeGraph && snap(this.routeGraph, x, y, 120);
      if (onStreet && Math.hypot(onStreet.px - p.x, onStreet.py - p.y) < 45) { x = onStreet.px; y = onStreet.py; }
      else if (this.world.insideBuilding(x, y)) { x = p.x + 18; y = p.y; }
      const av = createNpc({ body: 'average', height: 1.0, skin: '#c08a5e', hairStyle: 'hood' as never, hairColor: '#202225', top: '#202225', bottom: '#1f2933', shoes: '#111' }, { sleeves: 'long' });
      this.nearScene.add(av.root);
      this.shady = { av, x, y, heading: 0, hp: 3, state: 'approach', t: 40, path: [], pi: 0, waitT: 0 };
      this.hud.toast('You hear footsteps behind you…', 'warn', 3500);
      return;
    }
    const s = this.shady;
    s.t -= dt;
    const dx = p.x - s.x, dy = p.y - s.y, d = Math.hypot(dx, dy);
    if (s.state === 'down') {
      if (s.t <= 0) { this.nearScene.remove(s.av.root); s.av.dispose(); this.shady = null; }
      return;
    }
    if (s.state === 'lead') { this.leadStep(s, dt, d); return; }
    if (s.state === 'approach' && d > 6 && this.routeGraph) {
      // walk the streets towards you (straight at you would get stuck behind buildings)
      s.waitT -= dt;
      if (s.waitT <= 0) { s.waitT = 2; s.path = streetRoute(this.routeGraph, s.x, s.y, p.x, p.y); s.pi = 0; }
      this.walkPath(s, 2.6, dt);
      this.placeShady(s, 2.6, dt);
      if (this.inside || this.driving || s.t <= 0) { s.state = 'leave'; s.t = 20; s.waitT = 0; }
      return;
    }
    const speed = s.state === 'approach' ? (d > 8 ? 2.6 : 1.5) : 2.2;
    const dir = s.state === 'approach' ? Math.atan2(dy, dx) : Math.atan2(-dy, -dx);
    let nx = s.x + Math.cos(dir) * speed * dt, ny = s.y + Math.sin(dir) * speed * dt;
    [nx, ny] = this.world.collide(nx, ny, 0.32, 0);
    s.x = nx; s.y = ny; s.heading = dir;
    s.av.animate(dt, speed, 0, false);
    s.av.root.position.set(s.x, this.world.heightAt(s.x, s.y), -s.y);
    s.av.root.rotation.y = Math.atan2(Math.cos(dir), -Math.sin(dir));
    if (s.state === 'leave' && (d > 40 || s.t <= 0)) { this.nearScene.remove(s.av.root); s.av.dispose(); this.shady = null; return; }
    if (s.state === 'approach' && (this.inside || this.driving || s.t <= 0)) { s.state = 'leave'; s.t = 20; return; }
    if (s.state === 'approach' && d < 1.6 && !this.busy) void this.meetShady();
  }

  private bmDoor(): { x: number; y: number } {
    const bm = this.blackMarket!;
    const e = bm.c && bm.b != null ? this.world.entranceByKey(`${bm.c}:${bm.b}`) : null;
    return e ? { x: e.x, y: e.y } : this.poiDoor(bm) ?? { x: bm.x, y: bm.y };
  }

  /** The stranger walks the street route to the black market, waiting whenever you fall behind. */
  private leadStep(s: NonNullable<Game['shady']>, dt: number, dPlayer: number) {
    const reveal = (arrived: boolean) => {
      this.state.flags.blackMarketKnown = true;
      this.state.flags.shadyMet = true;
      const d = this.bmDoor();
      this.setWaypoint(d.x, d.y, 'Black market (back door)');
      const bm = this.blackMarket!;
      const where = [this.world.streetName(bm.x, bm.y), this.world.suburbName(bm.x, bm.y)].filter(Boolean).join(', ') || 'the pawn shop';
      this.hud.toast(arrived ? '🧥 "Here. Round the back of the pawn shop — knock twice. Tell them I sent you." He slips away into the dark.' : `🧥 He shrugs: "Suit yourself. It's round the back of the pawn shop — ${where}. Knock twice." He's gone.`, 'warn', 9000);
      s.state = 'leave';
      s.t = 6;
    };
    if (dPlayer > 70) { s.waitT += dt; if (s.waitT > 15) return reveal(false); } else if (dPlayer < 40) s.waitT = 0;
    let speed = 0;
    const end = s.path.length / 2 - 1;
    if (s.pi >= end) return reveal(true);
    if (dPlayer < 12) {
      // keeps pace with you when you're right behind him (walk or run), slows if you drop back
      speed = dPlayer < 6 ? Math.max(2.3, Math.min(6.2, this.player.speed * 0.95)) : 2.0;
      this.walkPath(s, speed, dt);
    } else {
      // turn around and wait for you
      s.heading = Math.atan2(this.player.y - s.y, this.player.x - s.x);
      if (Math.floor(performance.now() / 6000) !== Math.floor((performance.now() - dt * 1000) / 6000)) this.hud.toast('🧥 "Keep up."', 'info', 1800);
    }
    this.placeShady(s, speed, dt);
    if (this.waypoint && this.waypoint.label === 'Follow the stranger') {
      // the marker beam hangs over him and the yellow line leads back to him, but only once you've lost him
      this.waypoint.x = s.x; this.waypoint.y = s.y;
      this.waypoint.mesh.position.set(s.x, this.world.heightAt(s.x, s.y) + 30, -s.y);
      this.waypoint.mesh.visible = dPlayer > 15;
    }
  }

  /** R next to the stranger while he leads: walk the rest of the way together (time passes). */
  private async walkWithStranger() {
    const s = this.shady;
    if (!s || s.state !== 'lead') return;
    const rest = polylineLength(s.path.slice(s.pi * 2));
    this.busy = true;
    this.hud.toast('🧥 You fall into step with him and walk through the dark streets…', 'info', 3000);
    await this.hud.fade(true);
    // walking pace in game time (same as if you'd walked it yourself, briskly)
    this.handleSimEvents(this.sim.advance(Math.round((rest / 3.2) * GAME_MIN_PER_REAL_SEC), 'walk'));
    const end = s.path.length / 2 - 1;
    const ex = s.path[end * 2], ey = s.path[end * 2 + 1];
    const px = s.path[Math.max(0, end - 1) * 2], py = s.path[Math.max(0, end - 1) * 2 + 1];
    const back = Math.atan2(py - ey, px - ex);
    await this.teleportTo(ex + Math.cos(back) * 1.3, ey + Math.sin(back) * 1.3);
    // you arrive just outside the door, facing it; he stops beside it
    const bm = this.blackMarket!;
    const e = this.world.entranceByKey(`${bm.c}:${bm.b}`);
    const face = e ? e.face : back;
    const dx = e ? e.x : ex, dy = e ? e.y : ey;
    this.player.place(dx + Math.cos(face) * 1.1, dy + Math.sin(face) * 1.1, this.world.groundAt(dx, dy, this.world.heightAt(dx, dy) + 1), face + Math.PI);
    this.rig.yaw = face + Math.PI;
    s.x = dx + Math.cos(face) * 1.4 + Math.cos(face + Math.PI / 2) * 1.4;
    s.y = dy + Math.sin(face) * 1.4 + Math.sin(face + Math.PI / 2) * 1.4;
    s.heading = face + Math.PI / 2 + Math.PI;
    s.pi = end;
    this.placeShady(s, 0, 0);
    this.refreshSpots();
    await this.hud.fade(false);
    this.busy = false;
  }

  /** Move the player somewhere far (screen faded): wait for the streets there to stream in. */
  private async teleportTo(x: number, y: number) {
    const ground = () => this.world.groundAt(x, y, this.world.heightAt(x, y) + 1);
    this.player.place(x, y, this.world.isLoadedAt(x, y) ? ground() : this.world.farHeightAt(x, y) + 2, this.player.heading);
    this.player.frozen = true;
    this.crowd.clear();
    for (let i = 0; i < 100 && !this.world.isLoadedAt(x, y); i++) await new Promise((r) => setTimeout(r, 100));
    this.player.place(x, y, ground(), this.player.heading);
    this.player.frozen = false;
  }

  /** Move the stranger along s.path at `speed`. */
  private walkPath(s: NonNullable<Game['shady']>, speed: number, dt: number) {
    const end = s.path.length / 2 - 1;
    let move = speed * dt;
    while (move > 0 && s.pi < end) {
      const tx = s.path[(s.pi + 1) * 2], ty = s.path[(s.pi + 1) * 2 + 1];
      const dx = tx - s.x, dy = ty - s.y, d = Math.hypot(dx, dy);
      if (d <= move) { s.x = tx; s.y = ty; s.pi++; move -= d; }
      else { s.x += (dx / d) * move; s.y += (dy / d) * move; s.heading = Math.atan2(dy, dx); move = 0; }
    }
  }

  private placeShady(s: NonNullable<Game['shady']>, speed: number, dt: number) {
    s.av.animate(dt, speed, 0, false);
    s.av.root.position.set(s.x, this.world.heightAt(s.x, s.y), -s.y);
    s.av.root.rotation.y = Math.atan2(Math.cos(s.heading), -Math.sin(s.heading));
  }

  private async meetShady() {
    const s = this.shady!;
    s.state = 'leave';
    s.t = 25;
    if (this.sim.crooked && this.blackMarket) {
      // he leads the way; follow him through the streets to the black market
      const d = this.bmDoor();
      s.state = 'lead';
      s.t = 600;
      s.waitT = 0;
      s.path = this.routeGraph ? streetRoute(this.routeGraph, s.x, s.y, d.x, d.y) : [s.x, s.y, d.x, d.y];
      s.pi = 0;
      this.setWaypoint(d.x, d.y, 'Follow the stranger');
      this.hud.toast('🧥 A hooded figure falls into step beside you: "Psst. You look like someone with things to sell. Follow me — and keep up."', 'warn', 9000);
      return;
    }
    // not one of them: wrong place, wrong time
    this.hud.toast('🧥 A hooded figure blocks your way: "Wrong street to be walking at night…"', 'bad', 4000);
    await new Promise((r) => setTimeout(r, 1400));
    await this.knockout('You were beaten up by a stranger', 'moderate');
  }

  // ---------------------------------------------------------------- bank jobs
  private async robBank() {
    const ins = this.inside!;
    if (!this.heldWeapon()) { this.hud.toast('The teller just stares at you. (You\'d need a weapon.)', 'info'); return; }
    this.busy = true;
    for (const n of ins.interior.npcs) n.avatar.setArmsUp(1);
    this.hud.toast('🔫 "Everyone stay calm! Fill the bag!" The teller shakily stuffs cash into a bag…', 'bad', 4000);
    await new Promise((r) => setTimeout(r, 3500));
    this.busy = false;
    const take = Math.round(6000 + Math.random() * 12000);
    this.sim.pay(take, 'Cash (stolen)');
    this.state.law.dirtyCash = (this.state.law.dirtyCash ?? 0) + take;
    this.hud.toast(`💰 You grab ${take.toLocaleString()} dollarz. Alarms are ringing — RUN!`, 'bad', 6000);
    this.offence('armed_robbery', ins.interior.npcs.length + 1, 0.95);
  }

  private async crackVault() {
    if (!this.sim.hasItem('lockpick')) { this.hud.toast('You need lock picks — the black market sells them.', 'warn'); return; }
    this.busy = true;
    this.hud.toast('🔐 Working the vault lock…', 'warn', 6000);
    await new Promise((r) => setTimeout(r, 6000));
    this.busy = false;
    const take = Math.round(20000 + Math.random() * 25000);
    this.sim.pay(take, 'Cash (stolen)');
    this.state.law.dirtyCash = (this.state.law.dirtyCash ?? 0) + take;
    this.hud.toast(`💰 The vault swings open: ${take.toLocaleString()} dollarz! The silent alarm has gone off.`, 'bad', 6000);
    const armed = !!this.heldWeapon();
    this.offence(armed ? 'armed_robbery' : 'theft', Math.max(1, this.inside?.interior.npcs.length ?? 1), 0.9);
  }

  // ---------------------------------------------------------------- hospital
  /** Knocked out: ambulance to the nearest public hospital. */
  async knockout(reason: string, severity: 'minor' | 'moderate' | 'serious' | 'critical') {
    if (this.busy) return;
    this.busy = true;
    if (!this.inside) { const at = this.here(); this.sim.rumour('knocked_out', this.crowd.witnesses(at.x, at.y, 30, this.world).length, at.x, at.y); }
    await this.hud.fade(true);
    if (this.driving) { this.parkDriven(this.driving); this.driving.dispose(); this.driving = null; this.player.avatar.root.visible = true; }
    this.police.despawn();
    this.state.law.wanted = 0;
    if (this.inside) this.leaveInterior(true);
    const hours = this.sim.hospitalise(reason, severity);
    this.handleSimEvents(this.sim.drain());
    await this.admitToHospital(true);
    this.busy = false;
    this.hud.toast(`🏥 ${reason}. You wake up in hospital. Doctors want you here about ${hours >= 24 ? `${Math.round(hours / 24)} day${hours >= 48 ? 's' : ''}` : `${hours} hours`}. Rest in bed to pass the time. Public hospital care is free (Medicare).`, 'bad', 10000);
  }

  private async admitToHospital(faded: boolean) {
    const p = this.player;
    const hs = this.world.manifest.pois.filter((q) => q.k === 'hospital').sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y));
    const h = hs[0];
    let out = { x: p.x, y: p.y, face: 0 };
    if (h) {
      const e = h.c && h.b != null ? this.world.entranceByKey(`${h.c}:${h.b}`) : null;
      out = e ? { x: e.x, y: e.y, face: e.face } : { x: h.x + 6, y: h.y + 6, face: 0 };
    }
    const ward = buildHospital(Math.round(out.x));
    if (!faded) this.busy = true;
    await this.enterInterior(ward, out, { type: 'hospital' }, false);
    this.state.player.inside = null;
    if (faded) await this.hud.fade(false);
    else this.busy = false;
  }

  private hospitalDischarge() {
    const h = this.state.hospital;
    if (!h) { this.hud.toast('Nurse: "You\'re free to go. Look after yourself."', 'info'); return; }
    if (this.state.time >= h.until) {
      this.sim.discharge(false);
      this.hud.toast('Nurse: "All signed off. Take it easy." You can leave.', 'good');
      return;
    }
    if (performance.now() - this.discharge < 6000) {
      this.sim.discharge(true);
      this.hud.toast('You discharge yourself against medical advice. You\'re still sore (−10 health).', 'warn');
      return;
    }
    this.discharge = performance.now();
    this.hud.toast(`Nurse: "You're not ready — the doctor wants you here until ${fmtTime(h.until)} (Day ${dayIndex(h.until) + 1}). Ask again to leave against advice."`, 'warn', 6000);
  }

  // ---------------------------------------------------------------- cars & driving
  private drive(dt: number) {
    const c = this.driving!;
    const inp = { throttle: this.input.moveY, steer: -this.input.moveX, handbrake: this.input.isHeld('jump') };
    const others = this.traffic.cars.map((t) => ({ x: t.x, y: t.y, r: 1.2 }));
    if (this.police.car) others.push({ x: this.police.car.x, y: this.police.car.y, r: 1.2 });
    const impact = c.update(dt, inp, this.driveWorld, others);
    const p = this.player;
    p.x = c.x; p.y = c.y; p.z = c.z; p.heading = c.angle;
    p.sync();
    if (impact > 7) {
      const hurt = Math.max(0, (impact - 7) * 1.4);
      this.state.player.health = Math.max(0, this.state.player.health - hurt);
      if (this.state.player.health <= 0) { void this.knockout('A car crash', impact > 25 ? 'critical' : 'serious'); return; }
      const v = this.state.vehicles.find((q) => q.id === c.vehicleId);
      if (v) v.health = Math.max(0, v.health - impact * 2);
      this.hud.toast(impact > 15 ? '💥 Big crash! That hurt.' : '💥 Crunch.', impact > 15 ? 'bad' : 'warn', 2000);
      if (impact > 15) this.sim.rumour('crash', this.crowd.witnesses(c.x, c.y, 35, this.world).length, c.x, c.y);
      if (this.test?.started) this.test.startHealth -= impact;
    }
    if (c.sunk) { this.hud.toast('🌊 The car is sinking — get out!', 'bad'); void this.exitCar(false, true); return; }
    // crash prediction: a flashing BAIL OUT prompt (and a moment of slow motion) before a big hit
    this.bailWarn = 0;
    if (Math.abs(c.speed) > 12) {
      const look = Math.abs(c.speed) * 0.9;
      const t = this.world.rayBlocked(c.x, c.y, c.x + Math.cos(c.angle) * look * Math.sign(c.speed), c.y + Math.sin(c.angle) * look * Math.sign(c.speed), 0.8);
      if (t < 1) { this.bailWarn = 1; if (!this.state.flags.slowmoShown && this.slowmo <= 0) { this.slowmo = 0.7; this.state.flags.slowmoShown = true; } }
      else this.state.flags.slowmoShown = false;
    }
    // pedestrians jump out of the way; reckless speed in front of people gets reported
    if (Math.abs(c.speed) > 3) this.crowd.alarm(c.x + Math.cos(c.angle) * 4, c.y + Math.sin(c.angle) * 4, Math.abs(c.speed) > 12 ? 9 : 5);
    const limit = this.world.speedLimitAt(c.x, c.y) ?? 50;
    this.checkSpeedCameras(dt, c);
    this.recklessT = c.kmh > limit + 30 ? this.recklessT + dt : Math.max(0, this.recklessT - dt);
    if (this.recklessT > 5) {
      this.recklessT = -20;
      const seen = this.crowd.witnesses(c.x, c.y, 30, this.world).length;
      if (seen) this.offence('dangerous_driving', seen, -0.35);
    }
    if (this.test?.started) this.updateTest(dt, limit);
  }

  /** Fixed speed cameras: passing one over the limit flashes; the notice comes by post. */
  private checkSpeedCameras(dt: number, c: DrivenCar) {
    this.camT -= dt;
    if (this.camT > 0) return;
    this.camT = 0.2;
    const now = this.state.time;
    for (const cam of this.world.camerasNear(c.x, c.y, 12)) {
      const key = `${Math.round(cam[0])},${Math.round(cam[1])}`;
      if ((this.camSeen.get(key) ?? -1) > now) continue;
      if (Math.hypot(cam[0] - c.x, cam[1] - c.y) > 11) continue;
      this.camSeen.set(key, now + 5);
      if (this.test?.started) continue;
      const v = this.state.vehicles.find((q) => q.id === c.vehicleId);
      const r = this.sim.speedCamera(c.kmh, cam[3], { model: c.model.name, stolen: !v || v.stolen });
      this.handleSimEvents(this.sim.drain());
      if (!r) continue;
      this.hud.flash();
      this.hud.toast(r.stolen ? `📸 FLASH! ${Math.round(c.kmh)} in a ${cam[3]} zone. (Not your car — the real owner gets the fine. Ha.)` : `📸 FLASH! Speed camera: ${Math.round(c.kmh)} in a ${cam[3]} zone. A ${r.fine}-dollarz fine and ${r.points} demerit point${r.points > 1 ? 's' : ''} will arrive by post.`, 'bad', 7000);
    }
  }

  private updateCars(dt: number) {
    const p = this.player;
    if (this.parkedSeen !== this.world.parkedVersion) {
      this.parkedSeen = this.world.parkedVersion;
      this.parkedFleet.set(this.world.parkedAll().map(([x, y, z, angle, seed]) => ({ x, y, z, angle, ...parkedLook(seed) })));
    }
    if (this.ownedDirty) {
      this.ownedDirty = false;
      this.ownedFleet.set(this.state.vehicles.filter((v) => v.id !== this.driving?.vehicleId).map((v) => ({ x: v.x, y: v.y, z: this.world.groundAt(v.x, v.y, this.world.heightAt(v.x, v.y) + 1), angle: v.angle, model: CAR_BY_ID[v.model], color: new THREE.Color(v.color) })));
    }
    const obstacles: { x: number; y: number }[] = [{ x: p.x, y: p.y }];
    if (this.police.car) obstacles.push({ x: this.police.car.x, y: this.police.car.y });
    for (const w of this.crowd.walkers) if (Math.hypot(w.x - p.x, w.y - p.y) < 120) obstacles.push({ x: w.x, y: w.y });
    this.traffic.update(dt, p.x, p.y, this.world, obstacles);
    for (const r of this.runaway) {
      r.update(dt, { throttle: 0, steer: 0, handbrake: false }, this.driveWorld);
      if (Math.abs(r.speed) < 0.2 || r.sunk) { this.parkDriven(r); r.dispose(); }
    }
    this.runaway = this.runaway.filter((r) => r.group.parent);
  }

  private carFromVehicle(v: Vehicle): DrivenCar {
    const z = this.world.groundAt(v.x, v.y, this.world.heightAt(v.x, v.y) + 1);
    return new DrivenCar(CAR_BY_ID[v.model] ?? CARS[0], v.color, v.x, v.y, z, v.angle, v.id);
  }

  private startDriving(c: DrivenCar) {
    this.driving = c;
    this.world.near.add(c.group);
    this.player.avatar.root.visible = false;
    this.ownedDirty = true;
    this.rig.yaw = c.angle;
    this.rig.pitch = 0.22;
    if (!this.state.player.licence && !this.test?.started && !this.warnedUnlicensed) {
      this.warnedUnlicensed = true;
      this.hud.toast("⚠️ You don't have a driver licence. If the police catch you driving, that's an offence. Get one in the phone's Driving app.", 'warn', 8000);
    }
    this.hud.toast(`W/S accelerate/brake · A/D steer · Space handbrake · ${KEY_LABEL.interact} get out (slow) · ${KEY_LABEL.drop} bail out (fast)`, 'info', 6000);
  }

  private async enterCar(v: Vehicle) {
    this.busy = true;
    await new Promise((r) => setTimeout(r, 350));
    this.busy = false;
    this.startDriving(this.carFromVehicle(v));
  }

  /** V at someone's parked car: smash the window and drive off. */
  private async stealCar(pk: number[]) {
    this.busy = true;
    this.hud.toast('🔨 Smashing the window…', 'warn', 2000);
    await new Promise((r) => setTimeout(r, 1500));
    this.busy = false;
    const [x, y, , angle, seed] = pk;
    const key = WorldClass.parkedKey(x, y);
    this.world.removedParked.add(key);
    this.state.flags[`parked:${key}`] = true;
    this.world.parkedVersion++;
    const look = parkedLook(seed);
    const v = this.sim.addVehicle({ model: look.model.id, color: `#${look.color.getHexString()}`, x, y, angle, stolen: true });
    const seen = this.crowd.witnesses(x, y, 28, this.world).length;
    if (seen) this.crowd.alarm(x, y, 15);
    this.offence('car_theft', seen, 0.1);
    this.startDriving(this.carFromVehicle(v));
  }

  private parkDriven(c: DrivenCar) {
    const v = this.state.vehicles.find((q) => q.id === c.vehicleId);
    if (v) { v.x = c.x; v.y = c.y; v.angle = c.angle; }
    this.ownedDirty = true;
  }

  /** R: get out (only when nearly stopped). Q / bail: dive out through the window at speed. */
  private async exitCar(bail: boolean, force = false) {
    const c = this.driving;
    if (!c) return;
    const fast = Math.abs(c.speed) > 4.2;
    if (fast && !bail && !force) { this.hud.toast(`Slow down to get out (under 15 km/h) — or ${KEY_LABEL.drop} to bail out.`, 'warn', 2500); return; }
    if (this.test?.started && !force) { this.failTest('You got out of the car before finishing the test.'); }
    this.driving = null;
    // we drive on the left: the driver's door is on the right
    const side = c.angle - Math.PI / 2;
    const ex = c.x + Math.cos(side) * (c.model.width / 2 + 0.7), ey = c.y + Math.sin(side) * (c.model.width / 2 + 0.7);
    const [px, py] = this.world.collide(ex, ey, 0.35, 0);
    this.player.avatar.root.visible = true;
    this.player.place(px, py, this.world.groundAt(px, py, c.z + 1), c.angle);
    if (fast && bail) {
      const hurt = Math.min(60, Math.abs(c.speed) * 1.6);
      this.state.player.health = Math.max(0, this.state.player.health - hurt);
      this.hud.toast(`🤸 You dive out of the moving car and tumble across the road (−${Math.round(hurt)} health). The car rolls on without you…`, 'bad', 6000);
      this.runaway.push(c);
      const seen = this.crowd.witnesses(c.x, c.y, 30, this.world).length;
      if (seen) this.offence('dangerous_driving', seen, -0.2);
      this.busy = true;
      this.player.crouch = 1;
      await new Promise((r) => setTimeout(r, 900));
      this.busy = false;
    } else {
      this.parkDriven(c);
      c.dispose();
    }
    if (this.test && !this.test.started) this.test = null;
    this.ownedDirty = true;
    this.refreshSpots();
  }

  /** Buy a car: it's delivered to the street outside (`at` = an entrance / front door). */
  buyCarAt(modelId: string, at: { x: number; y: number; face: number }): { ok: boolean; msg: string } {
    // park it on the street in front: step out from the door until we're on open ground
    let x = at.x + Math.cos(at.face) * 4, y = at.y + Math.sin(at.face) * 4;
    for (let d = 4; d < 16 && (this.world.insideBuilding(x, y) || this.world.parkedNear(x, y, 2.5)); d += 1.5) { x = at.x + Math.cos(at.face) * d; y = at.y + Math.sin(at.face) * d; }
    const r = this.sim.buyCar(modelId, { x, y, angle: at.face + Math.PI / 2 });
    if (r.ok && r.car) {
      this.ownedDirty = true;
      this.setWaypoint(x, y, `Your ${CAR_BY_ID[modelId].name}`);
      this.handleSimEvents(this.sim.drain());
    }
    return r;
  }

  // ---------------------------------------------------------------- driving test
  private startDrivingTest(): { ok: boolean; msg: string } {
    if (this.inside) return { ok: false, msg: 'Go outside first — the examiner meets you on the street.' };
    const r = this.sim.payDrivingTest();
    if (!r.ok) return r;
    const p = this.player;
    const roads = this.world.drivableNear(p.x, p.y, 200).filter((q) => q.cls >= 3 && q.cls <= 5);
    let best: { x: number; y: number; a: number } | null = null, bd = 1e9;
    for (const q of roads) for (let i = 0; i < q.pts.length - 2; i += 2) {
      const x = q.pts[i], y = q.pts[i + 1], d = Math.hypot(x - p.x, y - p.y);
      if (d < bd && d > 6) { bd = d; best = { x, y, a: Math.atan2(q.pts[i + 3] - y, q.pts[i + 2] - x) }; }
    }
    if (!best) return { ok: false, msg: 'No street nearby for the test. Walk to a proper road and try again.' };
    const car = new DrivenCar(CAR_BY_ID.sedan, '#f5f5f5', best.x, best.y, this.world.groundAt(best.x, best.y, this.world.heightAt(best.x, best.y) + 1), best.a, null, { learner: true });
    this.world.near.add(car.group);
    this.test = { car, checkpoints: [], idx: 0, timeLeft: 150, speeding: 0, startHealth: 100, started: false };
    this.setWaypoint(best.x, best.y, 'Driving test car');
    this.closePanels();
    return { ok: true, msg: `${r.msg} Walk to the white car with L plates (${Math.round(bd)} m) and press ${KEY_LABEL.interact}.` };
  }

  private enterTestCar() {
    const t = this.test!;
    // a route of three checkpoints along real streets
    const roads = this.world.drivableNear(t.car.x, t.car.y, 350).filter((q) => q.cls >= 2 && q.cls <= 5);
    const pts: { x: number; y: number }[] = [];
    for (const q of roads) for (let i = 0; i < q.pts.length; i += 2) pts.push({ x: q.pts[i], y: q.pts[i + 1] });
    let prev = { x: t.car.x, y: t.car.y };
    for (let k = 0; k < 3; k++) {
      const cand = pts.filter((q) => { const d = Math.hypot(q.x - prev.x, q.y - prev.y); return d > 110 && d < 240 && Math.hypot(q.x - t.car.x, q.y - t.car.y) < 380; });
      const pick = cand[Math.floor(Math.random() * cand.length)] ?? { x: prev.x + 120, y: prev.y };
      t.checkpoints.push(pick);
      prev = pick;
    }
    t.started = true;
    t.startHealth = 100;
    this.startDriving(t.car);
    this.setWaypoint(t.checkpoints[0].x, t.checkpoints[0].y, 'Test checkpoint 1/3');
    this.hud.toast('🧑‍🏫 Examiner: "Drive to the three checkpoints. Keep to the speed limit and don\'t hit anything. Off you go."', 'info', 8000);
  }

  private updateTest(dt: number, limit: number) {
    const t = this.test!, c = t.car;
    t.timeLeft -= dt;
    if (c.kmh > limit + 10) t.speeding += dt;
    const cp = t.checkpoints[t.idx];
    if (cp && Math.hypot(cp.x - c.x, cp.y - c.y) < 12) {
      t.idx++;
      if (t.idx >= t.checkpoints.length) return this.passTest();
      const n = t.checkpoints[t.idx];
      this.setWaypoint(n.x, n.y, `Test checkpoint ${t.idx + 1}/3`);
      this.hud.toast(`✅ Checkpoint ${t.idx}/3`, 'good', 2000);
    }
    if (t.timeLeft <= 0) this.failTest('You ran out of time.');
    else if (t.speeding > 4) this.failTest('You were speeding.');
    else if (t.startHealth < 75) this.failTest('You crashed the test car.');
  }

  private testLine(): string | null {
    const t = this.test;
    if (!t?.started) return null;
    return `Driving test · checkpoint ${Math.min(t.idx + 1, 3)}/3 · ${Math.max(0, Math.ceil(t.timeLeft))} s left`;
  }

  private passTest() {
    this.sim.passDrivingTest();
    this.handleSimEvents(this.sim.drain());
    this.hud.toast('🎉 Examiner: "Congratulations, you passed!" You have your provisional (P-plate) licence.', 'good', 8000);
    this.endTest();
  }

  private failTest(why: string) {
    this.sim.rumour('failed_test', 2);
    this.hud.toast(`❌ Test failed: ${why} You can book another test in the Driving app.`, 'bad', 7000);
    this.endTest();
  }

  /** The examiner takes the test car back. */
  private endTest() {
    const t = this.test;
    if (!t) return;
    this.test = null;
    if (this.waypoint) { this.nearScene.remove(this.waypoint.mesh); this.waypoint = null; this.removeMarker('waypoint'); this.clearRoute(); }
    if (this.driving === t.car) {
      const c = t.car;
      c.speed = 0;
      this.driving = null;
      const side = c.angle - Math.PI / 2;
      const [px, py] = this.world.collide(c.x + Math.cos(side) * 1.6, c.y + Math.sin(side) * 1.6, 0.35, 0);
      this.player.avatar.root.visible = true;
      this.player.place(px, py, this.world.groundAt(px, py, c.z + 1), c.angle);
    }
    t.car.dispose();
  }

  // ---------------------------------------------------------------- interiors
  private async enterHome(fade: boolean) {
    const home = this.state.home;
    const owned = this.state.properties.find((q) => q.c === home.building.c && q.b === home.building.b);
    const interior = owned ? buildHouse(Math.abs(Math.round(home.door.x * 13 + home.door.y * 7)), false, { apartment: owned.tier <= 5 || owned.tier === 9, tier: owned.tier, own: true }) : this.apartment;
    const out = this.outsideDoor();
    await this.enterInterior(interior, { x: out.x, y: out.y, face: home.door.face }, { owned: true, cached: interior === this.apartment, type: owned ? 'house' : 'apartment' }, fade);
    this.state.player.inside = 'home';
  }

  private async enterBuilding(e: Entrance, interior: Interior, o: Partial<Inside> = {}) {
    await this.enterInterior(interior, { x: e.x, y: e.y, face: e.face }, { entranceKey: e.key, ...o }, true);
  }

  private async enterInterior(interior: Interior, outside: Inside['outside'], o: Partial<Inside>, fade: boolean) {
    if (fade) { this.busy = true; await this.hud.fade(true); }
    if (this.flying) this.flying = false;
    this.player.avatar.root.parent?.remove(this.player.avatar.root);
    interior.scene.add(this.player.avatar.root);
    this.chatter.clear();
    this.inside = {
      interior, type: o.type ?? interior.kind, outside, entranceKey: o.entranceKey, shopKind: o.shopKind, owned: !!o.owned, brokeIn: !!o.brokeIn,
      staffed: o.staffed ?? interior.npcs.some((n) => n.role === 'staff'), floors: o.floors ?? 1, trespassT: 0, warned: false, reported: false, noticeT: 0, cached: o.cached,
    };
    this.crowd?.setVisible(false);
    const sp = interior.spawn;
    this.player.place(sp.x, sp.y, 0, sp.heading);
    this.rig.yaw = sp.heading;
    this.rig.pitch = 0.55;
    if (this.police?.officers.length) this.police.setScene(interior.scene);
    this.refreshSpots();
    if (fade) { await this.hud.fade(false); this.busy = false; }
  }

  /** Leave through the front door. Unpaid shop items become shoplifting. */
  private async exitBuilding() {
    const ins = this.inside;
    if (!ins) return;
    if (ins.type === 'shop' && this.state.inventory.unpaid.length) {
      const n = this.sim.takeUnpaid();
      const staff = ins.staffed ? 0.5 : 0;
      const p = staff + (ins.interior.cameras ? 0.3 : 0) - (this.player.sneaking ? 0.2 : 0);
      if (Math.random() < p) {
        this.hud.toast('🚨 The security gates beep. "Hey! You haven\'t paid for that!"', 'bad', 5000);
        this.offence('shoplifting', 1, 0.5);
      } else {
        this.sim.commitOffence('shoplifting', { witnessed: false, reported: false });
        this.hud.toast(`You walk out with ${n} unpaid item${n > 1 ? 's' : ''}… no one stops you.`, 'warn');
      }
    }
    this.busy = true;
    await this.hud.fade(true);
    this.leaveInterior(false);
    await this.hud.fade(false);
    this.busy = false;
  }

  private leaveInterior(silent: boolean) {
    const ins = this.inside;
    if (!ins) return;
    ins.interior.scene.remove(this.player.avatar.root);
    if (!ins.cached) ins.interior.dispose();
    this.inside = null;
    this.state.player.inside = null;
    this.nearScene.add(this.player.avatar.root);
    const o = ins.outside;
    this.player.place(o.x, o.y, this.world.groundAt(o.x, o.y, this.world.heightAt(o.x, o.y) + 1), o.face);
    this.rig.yaw = o.face;
    this.rig.pitch = 0.3;
    this.crowd.setVisible(true);
    if (this.police.officers.length) {
      // the officers were inside with you; they follow you out
      this.police.setScene(this.nearScene);
      this.police.officers.forEach((of, i) => { of.x = o.x - Math.cos(o.face) * 0.5 + i; of.y = o.y - Math.sin(o.face) * 0.5; });
    }
    if (!silent) this.refreshSpots();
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
      if (s.kind === 'letterbox' || s.kind === 'entrance') continue;
      const d = Math.hypot(s.x - p.x, s.y - p.y);
      if (d < 7) continue;
      keep.add(s.kind);
      this.setMarker(s.kind, s.kind, s.x, s.y, this.world.heightAt(s.x, s.y) + 4.7, 2.2);
    }
    // shops and shopping centres within 90 m so they can be found
    for (const e of this.world.entrancesNear(p.x, p.y, 90)) {
      if (e.kind !== 'shop' && e.kind !== 'mall') continue;
      const key = `e:${e.key}`;
      if (Math.hypot(e.x - p.x, e.y - p.y) < 7) continue;
      keep.add(key);
      this.setMarker(key, e.kind === 'mall' ? 'mall' : e.poiKind ?? 'mall', e.x, e.y, this.world.heightAt(e.x, e.y) + 4.8, 1.4);
    }
    if (this.blackMarket && this.state.flags.blackMarketKnown) {
      const bm = this.poiDoor(this.blackMarket) ?? this.blackMarket;
      if (Math.hypot(bm.x - p.x, bm.y - p.y) < 300 && Math.hypot(bm.x - p.x, bm.y - p.y) > 7) { keep.add('bm'); this.setMarker('bm', 'blackmarket', bm.x, bm.y, this.world.heightAt(bm.x, bm.y) + 4.6, 1.6); }
    }
    // the court you're due at (or doing community service at), the police station when you're wanted
    const law = this.state.law;
    const courtAt = law.court?.court ?? ((law.communityHours ?? 0) > 0 ? this.nearestCourt() : null);
    if (courtAt) {
      const cd = (() => { const q = this.courtPoi(courtAt); return (q && this.poiDoor(q)) ?? courtAt; })();
      if (Math.hypot(cd.x - p.x, cd.y - p.y) < 600 && Math.hypot(cd.x - p.x, cd.y - p.y) > 7) { keep.add('court'); this.setMarker('court', 'court', cd.x, cd.y, this.world.heightAt(cd.x, cd.y) + 6, 2); }
    }
    if (law.warrant) {
      let best: Poi | null = null, bd = 500;
      for (const q of this.world.manifest.pois) if (q.k === 'police') { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < bd) { bd = d; best = q; } }
      if (best && bd > 7) { keep.add('police'); this.setMarker('police', 'police', best.x, best.y, this.world.heightAt(best.x, best.y) + 6, 2); }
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
    this.updateRoute(true);
  }

  // ---------------------------------------------------------------- route line (waypoint navigation)
  /** Recompute the street route to the waypoint when needed and redraw the yellow line. */
  private updateRoute(force: boolean) {
    if (!this.waypoint) { this.clearRoute(); return; }
    this.ensureRoutes();
    const from = this.inside ? this.inside.outside : this.driving ? { x: this.driving.x, y: this.driving.y } : { x: this.player.x, y: this.player.y };
    const wp = this.waypoint;
    let pts = this.routePts;
    const moved = Math.hypot(from.x - this.routeFrom.x, from.y - this.routeFrom.y);
    const offRoute = pts ? distToPolyline(pts, from.x, from.y) > 25 : true;
    const targetMoved = pts ? Math.hypot(pts[pts.length - 2] - wp.x, pts[pts.length - 1] - wp.y) > 8 : true;
    if (force || offRoute || targetMoved || !pts) {
      pts = this.routeGraph ? streetRoute(this.routeGraph, from.x, from.y, wp.x, wp.y) : [from.x, from.y, wp.x, wp.y];
      this.routeFrom = { x: from.x, y: from.y };
    } else if (moved > 6) {
      pts = trimPolyline(pts, from.x, from.y);
      this.routeFrom = { x: from.x, y: from.y };
    } else if (!force && this.routeMesh) return;
    this.routePts = pts;
    this.buildRouteMesh();
    if (this.routeMesh && wp.label === 'Follow the stranger') this.routeMesh.visible = polylineLength(pts) > 15;
  }

  private routesLoading = false;
  private ensureRoutes() {
    if (this.routeGraph || this.routesLoading) return;
    this.routesLoading = true;
    void loadMapFile(`${this.state.player.city}/routes.bin`).then((b) => { this.routeGraph = decodeRoutes(b); if (this.waypoint) this.updateRoute(true); }).catch(() => { this.routesLoading = false; });
  }

  private clearRoute() {
    this.routePts = null;
    if (this.routeMesh) { this.routeMesh.parent?.remove(this.routeMesh); this.routeMesh.geometry.dispose(); this.routeMesh = null; }
  }

  /** A yellow ribbon laid along the route on the real terrain (first ~900 m). */
  private buildRouteMesh() {
    const pts = this.routePts;
    if (this.routeMesh) { this.routeMesh.parent?.remove(this.routeMesh); this.routeMesh.geometry.dispose(); this.routeMesh = null; }
    if (!pts || pts.length < 4) return;
    const dense: number[] = [];
    let acc = 0;
    for (let i = 0; i < pts.length - 2 && acc < 900; i += 2) {
      const ax = pts[i], ay = pts[i + 1], bx = pts[i + 2], by = pts[i + 3];
      const l = Math.hypot(bx - ax, by - ay);
      const n = Math.max(1, Math.ceil(l / 6));
      for (let k = 0; k < n; k++) dense.push(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n);
      acc += l;
    }
    dense.push(pts[pts.length - 2], pts[pts.length - 1]);
    const hw = this.driving ? 1.4 : 0.6;
    const pos: number[] = [];
    const idx: number[] = [];
    const h = (x: number, y: number) => (this.world.isLoadedAt(x, y) ? this.world.groundAt(x, y, this.world.heightAt(x, y) + 2) : this.world.farHeightAt(x, y)) + 0.35;
    for (let i = 0; i < dense.length / 2; i++) {
      const a = Math.max(0, i - 1), b = Math.min(dense.length / 2 - 1, i + 1);
      const dx = dense[b * 2] - dense[a * 2], dy = dense[b * 2 + 1] - dense[a * 2 + 1];
      const l = Math.hypot(dx, dy) || 1;
      const nx = (-dy / l) * hw, ny = (dx / l) * hw;
      const x = dense[i * 2], y = dense[i * 2 + 1], z = h(x, y);
      pos.push(x + nx, z, -(y + ny), x - nx, z, -(y - ny));
      if (i > 0) { const v = i * 2; idx.push(v - 2, v - 1, v + 1, v - 2, v + 1, v); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    this.routeMesh = new THREE.Mesh(geo, routeMaterial());
    this.routeMesh.renderOrder = 5;
    this.routeMesh.frustumCulled = false;
    this.nearScene.add(this.routeMesh);
  }

  // ---------------------------------------------------------------- panels / pause
  private panelHost(): PanelHost {
    return {
      sim: this.sim,
      findWorkplace: (id) => this.findWorkplace(id),
      mapSnapshot: () => ({
        chunks: this.world.loadedData(),
        pois: this.world.manifest.pois.filter((q) => Math.abs(q.x - this.player.x) < 1500 && Math.abs(q.y - this.player.y) < 1500),
        px: this.inside ? this.inside.outside.x : this.player.x,
        py: this.inside ? this.inside.outside.y : this.player.y,
        heading: this.inside ? this.inside.outside.face : this.player.heading,
        home: this.state.home.door,
        work: this.state.job ? this.state.job.workplace : null,
        waypoint: this.waypoint,
        route: this.routePts,
      }),
      setWaypoint: (x, y, l) => this.setWaypoint(x, y, l),
      toast: (t, tone) => this.hud.toast(t, tone),
      close: () => this.closePanels(),
      openPause: () => { this.closePanels(); this.pause(); },
      refresh: () => { this.hud.update(this.state, this.whereText()); this.refreshSpots(); },
      buyCarDelivered: (id) => this.buyCarAt(id, { x: this.state.home.door.x, y: this.state.home.door.y, face: this.state.home.door.face }),
      locateCar: (id) => { const v = this.state.vehicles.find((q) => q.id === id); if (v) { this.setWaypoint(v.x, v.y, `${CAR_BY_ID[v.model].name} (${v.plate})`); this.closePanels(); } },
      startDrivingTest: () => this.startDrivingTest(),
      gigOffers: () => this.deeds.makeOffers(),
      acceptGig: (i) => this.deeds.acceptGig(i),
      cancelGig: () => this.deeds.cancelGig(),
      onHold: () => this.player.avatar.setProp(this.heldWeapon()),
    };
  }

  findWorkplace(jobId: string): JobState['workplace'] | null {
    const def = JOB_BY_ID[jobId];
    if (!def) return null;
    const home = this.state.home.door;
    const cands = this.world.manifest.pois.filter((q) => def.poi.includes(q.k));
    if (!cands.length) return null;
    cands.sort((a, b) => Math.hypot(a.x - home.x, a.y - home.y) - Math.hypot(b.x - home.x, b.y - home.y));
    const pick = cands[Math.min(cands.length - 1, Math.floor(this.sim.rng.next() * Math.min(4, cands.length)))];
    const label = BRANDS[pick.k]?.name ?? SHOP_STOCK[pick.k]?.title ?? pick.k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
    let x = pick.x, y = pick.y;
    if (this.world.isLoadedAt(x, y)) { const d = this.poiDoor(pick); if (d) { x = d.x; y = d.y; } }
    return { x, y, kind: pick.k, label: `${label} (${this.world.streetName(pick.x, pick.y) ?? this.world.suburbName(pick.x, pick.y) ?? 'nearby'})` };
  }

  /** A workplace picked before its chunk loaded points at the POI inside the building; snap it to the door. */
  private fixWorkplaceDoor() {
    const j = this.state.job;
    if (!j || !this.world.isLoadedAt(j.workplace.x, j.workplace.y) || !this.world.insideBuilding(j.workplace.x, j.workplace.y)) return;
    const poi = this.world.manifest.pois.find((q) => q.k === j.workplace.kind && Math.abs(q.x - j.workplace.x) < 1 && Math.abs(q.y - j.workplace.y) < 1);
    const d = poi ? this.poiDoor(poi) : null;
    if (d) { j.workplace.x = d.x; j.workplace.y = d.y; }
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

  closePanels() { closePanel(); }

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
      admin: {
        active: !!this.state.flags.admin,
        onUnlock: () => { this.state.flags.admin = true; this.persist(); },
        panel: (rerender) => adminPanel(this.adminApi(), rerender),
      },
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
    if (this.driving) this.parkDriven(this.driving);
    const p = this.player;
    if (p && !this.inside && !this.flying) this.state.player.pos = { x: p.x, y: p.y, z: p.z, yaw: p.heading };
    return saveGame(this.state);
  }

  stop() {
    this.running = false;
    this.police?.despawn();
    this.world.dispose();
    this.renderer.dispose();
    for (const id of ['hud', 'touch', 'phone', 'title']) document.getElementById(id)?.remove();
    document.querySelector('.fade')?.remove();
    window.removeEventListener('resize', this.onResize);
  }

  private whereText(): string {
    if (this.inside) return `🏠 ${this.inside.interior.title}`;
    const st = this.world.streetName(this.player.x, this.player.y);
    const sub = this.world.suburbName(this.player.x, this.player.y);
    return [st, sub, this.world.manifest.name].filter(Boolean).join(' · ');
  }

  // ---------------------------------------------------------------- admin mode
  private adminApi(): AdminApi {
    const self = this;
    const s = this.state;
    return {
      state: s,
      get flying() { return self.flying; },
      setFlying: (v) => { if (self.inside) { self.toastLater('Leave the building first.'); return; } self.flying = v; if (!v) self.player.vz = 0; },
      destinations: () => {
        const d: { label: string; x: number; y: number }[] = [{ label: '🏠 Home', ...self.outsideDoor() }];
        if (s.job) d.push({ label: `💼 Work — ${s.job.workplace.label}`, x: s.job.workplace.x, y: s.job.workplace.y });
        for (const l of self.world.manifest.landmarks) d.push({ label: `🏛️ ${l.id.replace(/-/g, ' ')}`, x: l.x + 30, y: l.y - 30 });
        for (const k of ['supermarket', 'mall', 'fast_food', 'hospital', 'police', 'university', 'station']) {
          const p = self.world.manifest.pois.filter((q) => q.k === k).sort((a, b) => Math.hypot(a.x - self.player.x, a.y - self.player.y) - Math.hypot(b.x - self.player.x, b.y - self.player.y))[0];
          if (p) d.push({ label: `📍 nearest ${k.replace('_', ' ')}`, x: p.x + 4, y: p.y + 4 });
        }
        for (const p of self.world.manifest.places.filter((q) => q.k === 'suburb').slice(0, 30)) d.push({ label: `🗺️ ${p.n}`, x: p.x, y: p.y });
        for (const p of s.properties) d.push({ label: `🔑 ${p.name} #${p.id}`, x: p.x + Math.cos(p.face) * 1.4, y: p.y + Math.sin(p.face) * 1.4 });
        if (self.waypoint) d.push({ label: '📍 Map waypoint', x: self.waypoint.x, y: self.waypoint.y });
        return d;
      },
      teleport: (x, y) => {
        if (self.inside) self.leaveInterior(true);
        const loaded = self.world.isLoadedAt(x, y);
        self.player.place(x, y, loaded ? self.world.groundAt(x, y, self.world.heightAt(x, y) + 1) : self.world.farHeightAt(x, y) + 30, self.player.heading);
        if (!loaded) { self.flying = true; s.flags.autoLand = true; } // hover until the ground streams in
        self.crowd.clear();
        self.toastLater('Teleported.');
      },
      addMoney: (n) => { self.sim.pay(n, n >= 0 ? 'Admin grant' : 'Admin reset'); },
      grantProperty: (tier, moveIn) => {
        const t = HOUSING_BY_TIER[tier];
        const owned = new Set(s.properties.map((q) => `${q.c}:${q.b}`));
        const near = self.world.entrancesNear(self.player.x, self.player.y, 700).filter((e) => !owned.has(e.key));
        const byDist = (a: Entrance, b: Entrance) => Math.hypot(a.x - self.player.x, a.y - self.player.y) - Math.hypot(b.x - self.player.x, b.y - self.player.y);
        const fits = near.filter((e) => (e.kind === 'house' || (tier === 9 && e.kind === 'office')) && t.kinds.includes(e.buildingKind) && e.area >= t.minArea && e.area <= t.maxArea).sort(byDist);
        const e = fits[0] ?? near.filter((x) => x.kind === 'house').sort(byDist)[0] ?? near.filter((x) => x.kind === 'office').sort(byDist)[0];
        if (!e) return 'No suitable building nearby — fly somewhere residential and try again.';
        const [c, b] = e.key.split(':');
        const prop = self.sim.addProperty({ tier, name: t.name, x: e.x - Math.cos(e.face) * 1.1, y: e.y - Math.sin(e.face) * 1.1, face: e.face, c, b: +b, value: self.sim.propertyPrice(tier) });
        if (moveIn) { self.sim.moveInto(prop.id); self.placeLetterbox(); }
        self.setWaypoint(e.x, e.y, t.name);
        return `Granted: ${t.name} (${Math.round(Math.hypot(e.x - self.player.x, e.y - self.player.y))} m away)${moveIn ? ' — moved in' : ''}.`;
      },
      moveInto: (id) => { self.sim.moveInto(id); self.placeLetterbox(); },
      setReputation: (sc, f) => self.sim.setReputation(sc, f),
      lawTool: (what) => {
        if (what === 'fine') { self.sim.issueFine('Speed camera', 400, { from: 'Traffic Camera Office', subject: 'Infringement notice — speeding (admin)', body: 'Admin test fine: 400 dollarz.', delayDays: 0 }); }
        else if (what === 'warrant') self.sim.issueWarrant('Unpaid fines');
        else if (what === 'charge') { self.sim.commitOffence('break_enter', { witnessed: true, reported: false }); s.law.record[s.law.record.length - 1].reported = true; const r = self.sim.arrest(false); if (r.court) r.court.court = self.nearestCourt() ?? undefined; if (r.court) r.court.hearingAt = s.time; }
        else if (what === 'community') { s.law.communityHours = 2; s.law.communityDue = s.time + 28 * DAY; }
        else if (what === 'demerits') self.sim.addDemerits(4);
        self.handleSimEvents(self.sim.drain());
        return `Done: ${what}`;
      },
      spawnDeed: (k) => (self.deeds.spawn(k as never) ? `Spawned: ${k}` : 'Nothing suitable nearby.'),
      postieNow: () => (self.postie.forceStart() ? 'The postie is on the way.' : 'No route graph yet — try again in a moment.'),
      setWanted: (n) => {
        if (n <= 0) { self.police.despawn(); s.law.wanted = 0; s.law.reason = ''; return; }
        s.law.wanted = n;
        s.law.reason = 'Admin test';
        self.police.dispatch(n);
      },
      clearRecord: () => { s.law.record = []; s.law.finesOwed = 0; },
      fillNeeds: () => { Object.assign(s.player.needs, { energy: 100, hunger: 100, hygiene: 100, fun: 100 }); s.player.health = 100; },
      setGod: (v) => { s.flags.god = v; },
      setHour: (hr) => {
        // move forward to the next time it's `hr` o'clock (time never runs backwards)
        let t = dayIndex(s.time) * DAY + hr * 60;
        if (t < s.time) t += DAY;
        self.handleSimEvents(self.sim.advance(t - s.time, 'idle'));
      },
      skipDays: (n) => self.handleSimEvents(self.sim.advance(n * DAY, 'idle')),
      setTimeScale: (v) => { self.timeScale = v; },
      get timeScale() { return self.timeScale; },
      giveJob: (id) => {
        if (s.job) self.sim.quitJob();
        const def = JOB_BY_ID[id];
        const q = def.requires.qualification;
        if (q && !s.player.qualifications.some((x) => x.id === q && (!def.requires.field || x.field === def.requires.field))) s.player.qualifications.push({ id: q, field: def.requires.field });
        if (def.requires.licence) s.player.licence = true;
        const wp = self.findWorkplace(id);
        if (!wp) return 'No workplace of that kind in this city.';
        const needsCar = def.requires.car;
        def.requires.car = false;
        const r = self.sim.applyJob(id, wp);
        def.requires.car = needsCar;
        return r.msg;
      },
      giveQualification: (id, field) => { s.player.qualifications.push({ id, field }); },
      giveLicence: () => { s.player.licence = true; s.player.licenceStage = 'provisional'; },
      giveItem: (id) => {
        const it = ITEMS[id];
        if (!it) return 'Unknown item.';
        if (it.backpackSlots) { s.inventory.backpack = { slots: Math.max(it.backpackSlots, s.inventory.backpack?.slots ?? 0), items: s.inventory.backpack?.items ?? [] }; return `Equipped: ${it.name}.`; }
        if (it.fridgeMeals) { s.home.fridgeMeals += it.fridgeMeals; return `+${it.fridgeMeals} meals in the fridge.`; }
        if (it.outfit) { self.onBought('outfit'); return 'New outfit on.'; }
        if (it.eatNow && it.effect) { self.sim.applyEffect(it.effect, true); return `You enjoy the ${it.name.toLowerCase()}.`; }
        if (self.sim.invCount() >= self.sim.invCapacity()) s.inventory.backpack = { slots: (s.inventory.backpack?.slots ?? 0) + 10, items: s.inventory.backpack?.items ?? [] };
        self.sim.addItem(id);
        if (it.weapon) s.inventory.held = id;
        return `Added ${it.icon} ${it.name}${it.weapon ? ' (now in your hand)' : ''}.`;
      },
      get crowdTarget() { return self.crowd.target; },
      setCrowd: (n) => { self.crowd.target = Math.min(n, self.crowd.max); },
      debug: () => ({
        position: `${self.player.x.toFixed(0)}, ${self.player.y.toFixed(0)}, ${self.player.z.toFixed(1)}`,
        fps: self.fps.toFixed(0), chunks: self.world.loadedCount, pedestrians: self.crowd.walkers.length,
        reputation: `${s.reputation.score} / fame ${s.reputation.fame} (${self.sim.repTier})`, wanted: `${s.law.wanted} · police ${self.police.status}`,
        time: `Day ${dayIndex(s.time) + 1} ${fmtTime(s.time)}`, quality: self.quality.tier,
      }),
      toast: (t) => self.toastLater(t),
    };
  }

  private toastLater(t: string) { setTimeout(() => this.hud.toast(t, 'info'), 50); }

  // ---------------------------------------------------------------- debug / playtest API
  private installDebug() {
    const self = this;
    (window as unknown as { __game: unknown }).__game = {
      get state() { return self.state; },
      get sim() { return self.sim; },
      get player() { return { x: self.player.x, y: self.player.y, z: self.player.z, heading: self.player.heading, inside: !!self.inside, speed: self.player.speed, grounded: self.player.grounded, swimming: self.player.swimming, flying: self.flying }; },
      get interior() { return self.inside && { kind: self.inside.type, title: self.inside.interior.title, npcs: self.inside.interior.npcs.map((n) => n.role), spots: self.inside.interior.spots.map((s) => ({ kind: s.kind, x: s.x, y: s.y, label: s.label })) }; },
      get camYaw() { return self.rig.yaw; },
      set camYaw(v: number) { self.rig.yaw = v; },
      get fps() { return self.fps; },
      get pending() { return self.world.pendingBuilds; },
      get loaded() { return self.world.loadedCount; },
      get spots() { return self.spots.map((s) => ({ kind: s.kind, x: s.x, y: s.y, label: s.label, bad: s.bad, hold: s.hold, entrance: s.entrance?.kind, id: s.ispot?.id })); },
      get prompts() { return [...document.querySelectorAll('.prompt')].map((e) => e.textContent); },
      get paused() { return self.paused; },
      get busy() { return self.busy; },
      get panel() { return panelOpen(); },
      get police() { return { status: self.police.status, officers: self.police.officers.length, eta: self.police.etaSeconds }; },
      get crowd() { return self.crowd.walkers.length; },
      get traffic() { return self.traffic.cars.length; },
      get driving() { return self.driving && { x: self.driving.x, y: self.driving.y, kmh: self.driving.kmh, angle: self.driving.angle, model: self.driving.model.id }; },
      get test() { return self.test && { started: self.test.started, idx: self.test.idx, cps: self.test.checkpoints, car: { x: self.test.car.x, y: self.test.car.y } }; },
      parkedNear(r = 30) { return self.world.parkedNear(self.player.x, self.player.y, r); },
      get shady() { return self.shady && { x: self.shady.x, y: self.shady.y, state: self.shady.state, pi: self.shady.pi, n: self.shady.path.length / 2 }; },
      get route() { return self.routePts && { points: self.routePts.length / 2, length: polylineLength(self.routePts), drawn: !!self.routeMesh, visible: !!self.routeMesh?.visible, graph: !!self.routeGraph }; },
      togglePhone(app?: string) { self.togglePhone(app); },
      // M5: law, mail, reputation, deeds
      get deeds() { return { tourist: self.deeds.tourist, active: self.deeds.active, done: self.deeds.done, communityLeft: self.deeds.communityLeft, spots: self.deeds.spots().map((d) => ({ x: d.x, y: d.y, label: d.label, bad: d.bad })) }; },
      spawnDeed(k: string) { return self.deeds.spawn(k as never); },
      spawnWalker() { return !!self.crowd.spawnNear(self.world, self.player.x, self.player.y); },
      get postie() { const q = self.postie; return q.active ? { x: q.x, y: q.y, state: q.state, carrying: q.carrying, delivered: q.delivered, intercepted: q.intercepted } : { active: false, delivered: q.delivered, intercepted: q.intercepted }; },
      postieNow() { return self.postie.forceStart(); },
      postieWarp(m: number) { self.postie.warp(m); },
      get chatter() { return { last: self.chatter.last, heard: self.chatter.ambient }; },
      get people() { return { ...self.sim.people.stats(), tier: self.sim.repTier, feed: self.state.people?.feed.length ?? 0, rumours: self.state.people?.rumours.map((r) => ({ deed: r.deed, reach: r.reach })) ?? [] }; },
      cameras(r = 600) { const p = self.player; return self.world.camerasNear(p.x, p.y, r).map((c) => ({ x: c[0], y: c[1], angle: c[2], limit: c[3], d: Math.hypot(c[0] - p.x, c[1] - p.y) })).sort((a, b) => a.d - b.d); },
      court() { return { case: self.state.law.court, nearest: self.nearestCourt(), warrant: self.state.law.warrant, hours: self.state.law.communityHours ?? 0, notices: self.state.law.notices }; },
      openCourt() { self.openCourtPanel(); },
      gigs() { return self.deeds.makeOffers(); },
      acceptGig(i: number) { return self.deeds.acceptGig(i); },
      resume() { if (self.paused) self.resume(); },
      setWaypoint(x: number, y: number, label = 'Test') { self.setWaypoint(x, y, label); },
      get blackMarket() { return self.blackMarket && { ...(self.poiDoor(self.blackMarket) ?? self.blackMarket), known: !!self.state.flags.blackMarketKnown }; },
      press(a: string) { self.input.press(a as never); setTimeout(() => self.input.release(a as never), 60); },
      hold(a: string, on: boolean) { if (on) self.input.press(a as never); else self.input.release(a as never); },
      officers() { return self.police.officers.map((o) => ({ x: o.x, y: o.y, down: o.downT > 0, looted: o.looted })); },
      walkersNear(r = 10) { return self.crowd.walkers.filter((w) => Math.hypot(w.x - self.player.x, w.y - self.player.y) < r).map((w) => ({ x: w.x, y: w.y, state: w.state })); },
      knockout: (why: string) => self.knockout(why, 'moderate'),
      quiz: () => QUIZ_DATA,
      moveCar(x: number, y: number) { if (self.driving) { self.driving.x = x; self.driving.y = y; self.driving.speed = 0; } },
      giveCar(x: number, y: number, angle: number) { const v = self.sim.addVehicle({ model: 'sedan', color: '#2d6cdf', x, y, angle, stolen: false }); self.ownedDirty = true; return v.id; },
      enterCar(id: number) { const v = self.state.vehicles.find((q) => q.id === id); if (v) void self.enterCar(v); },
      carGo(x: number, y: number, angle: number, speed: number) { if (self.driving) { self.driving.x = x; self.driving.y = y; self.driving.angle = angle; self.driving.speed = speed; } },
      trafficSample() { return self.traffic.cars.slice(0, 5).map((c) => ({ x: c.x, y: c.y, kmh: c.speed * 3.6 })); },
      get _crowd() { return self.crowd; },
      get _world() { return self.world; },
      walkways(r = 130) { const w = self.world.walkwaysNear(self.player.x, self.player.y, r); return { n: w.length, pts: w.reduce((a, x) => a + x.pts.length / 2, 0), target: self.crowd.target, max: self.crowd.max }; },
      entrances(r = 120) { return self.world.entrancesNear(self.player.x, self.player.y, r).map((e) => ({ key: e.key, kind: e.kind, poiKind: e.poiKind, x: e.x, y: e.y, face: e.face, h: e.height })); },
      teleport(x: number, y: number) { if (self.inside) return false; self.player.place(x, y, self.world.groundAt(x, y, self.world.heightAt(x, y) + 1), self.player.heading); return true; },
      setTimeScale(v: number) { self.timeScale = v; },
      advance(min: number) { self.handleSimEvents(self.sim.advance(min, 'idle')); },
      pois(kinds: string[]) { return self.world.manifest.pois.filter((q) => kinds.includes(q.k)); },
      door(poi: Poi) { return self.poiDoor(poi); },
      groundAt(x: number, y: number) { return self.world.heightAt(x, y); },
      insideBuilding(x: number, y: number) { return self.world.insideBuilding(x, y); },
      waypoint: () => self.waypoint && { x: self.waypoint.x, y: self.waypoint.y },
      inPoly: pointInPoly,
      admin: () => self.adminApi(),
      manifest: () => ({ name: self.world.manifest.name, spawn: self.world.manifest.spawn, landmarks: self.world.manifest.landmarks }),
    };
  }
}

/** Remove staff/shoppers (a business broken into after hours is empty). */
function emptyInterior(int: Interior) {
  for (const n of int.npcs) int.scene.remove(n.avatar.root);
  int.npcs.length = 0;
}

/** The original run-down apartment, wrapped as a generic Interior. */
function adaptApartment(): Interior {
  const a = buildApartment();
  const map: Record<string, InteriorSpot['kind']> = { door: 'exit', bed: 'bed', fridge: 'fridge', shower: 'shower', tv: 'tv' };
  return {
    kind: 'apartment', title: 'Home', scene: a.scene, ground: a.ground, npcs: [], restricted: [], cameras: false, occupied: false,
    spawn: a.spawn, dispose() {},
    spots: a.spots.map((s) => ({ id: s.id, kind: map[s.id] ?? 'exit', x: s.x, y: s.y, r: s.r, label: s.label })),
  };
}

/** One black market per city: the back door of a pawn shop 0.6–2.6 km from the centre. */
function pickBlackMarket(pois: Poi[]): Poi | null {
  const pawn = pois.filter((p) => p.k === 'pawn' && p.c && p.b != null);
  const pool = pawn.length ? pawn : pois.filter((p) => p.k === 'shop' && p.c && p.b != null);
  const ranked = pool.map((p) => ({ p, d: Math.hypot(p.x, p.y) })).sort((a, b) => Math.abs(a.d - 1500) - Math.abs(b.d - 1500));
  return ranked[0]?.p ?? null;
}

let routeMat: THREE.MeshBasicMaterial | null = null;
function routeMaterial(): THREE.MeshBasicMaterial {
  routeMat ??= new THREE.MeshBasicMaterial({ color: '#ffd400', transparent: true, opacity: 0.85, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  return routeMat;
}

function distToPolyline(p: number[], x: number, y: number): number {
  let best = Infinity;
  for (let i = 0; i < p.length - 2; i += 2) {
    const ax = p[i], ay = p[i + 1], dx = p[i + 2] - ax, dy = p[i + 3] - ay, l2 = dx * dx + dy * dy || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
    best = Math.min(best, Math.hypot(ax + t * dx - x, ay + t * dy - y));
  }
  return best;
}

/** Drop the part of the route you've already walked past. */
function trimPolyline(p: number[], x: number, y: number): number[] {
  let best = Infinity, bi = 0, bt = 0;
  for (let i = 0; i < p.length - 2; i += 2) {
    const ax = p[i], ay = p[i + 1], dx = p[i + 2] - ax, dy = p[i + 3] - ay, l2 = dx * dx + dy * dy || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
    const d = Math.hypot(ax + t * dx - x, ay + t * dy - y);
    if (d < best) { best = d; bi = i; bt = t; }
  }
  const sx = p[bi] + (p[bi + 2] - p[bi]) * bt, sy = p[bi + 1] + (p[bi + 3] - p[bi + 1]) * bt;
  return [x, y, sx, sy, ...p.slice(bi + 2)];
}

function weekdayLabel(t: number): string { return `on ${weekdayName(t)}`; }
