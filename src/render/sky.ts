// Day/night: sky dome, sun + hemisphere lights for both render passes, fog, window lights.
import * as THREE from 'three';
import { hourOfDay } from '../core/clock';
import { sharedUniforms } from './materials';

const C = (h: string) => new THREE.Color(h);
// keyframes by hour: [zenith, horizon, sun colour, sun intensity, ambient intensity]
const KEYS: [number, THREE.Color, THREE.Color, THREE.Color, number, number][] = [
  [0, C('#060b18'), C('#121a2c'), C('#8aa0ff'), 0.12, 0.32],
  [5, C('#0b1228'), C('#2a2840'), C('#8aa0ff'), 0.1, 0.34],
  [6, C('#3a4f80'), C('#f0a070'), C('#ffb070'), 0.7, 0.6],
  [7.5, C('#5f8fd0'), C('#cfe0f0'), C('#ffe2b8'), 1.5, 0.9],
  [12, C('#4a86d4'), C('#bcd6ee'), C('#fff6e6'), 2.1, 1.05],
  [16.5, C('#5a8fd2'), C('#d4e2ee'), C('#ffe9c8'), 1.7, 0.95],
  [18, C('#40558a'), C('#f39a68'), C('#ff9a58'), 0.8, 0.65],
  [19.2, C('#141c38'), C('#3a3048'), C('#8aa0ff'), 0.15, 0.38],
  [24, C('#060b18'), C('#121a2c'), C('#8aa0ff'), 0.12, 0.32],
];

export class Sky {
  readonly zenith = new THREE.Color();
  readonly horizon = new THREE.Color();
  readonly sunColor = new THREE.Color();
  sunIntensity = 1;
  ambient = 1;
  night = 0;
  readonly sunDir = new THREE.Vector3();
  private dome: THREE.Mesh;
  private uniforms = { uTop: { value: new THREE.Color() }, uBottom: { value: new THREE.Color() }, uSun: { value: new THREE.Vector3() }, uSunCol: { value: new THREE.Color() } };
  readonly nearLights: { hemi: THREE.HemisphereLight; sun: THREE.DirectionalLight };
  readonly farLights: { hemi: THREE.HemisphereLight; sun: THREE.DirectionalLight };

  constructor(near: THREE.Scene, far: THREE.Scene, shadows: number) {
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w; }`,
      fragmentShader: `uniform vec3 uTop; uniform vec3 uBottom; uniform vec3 uSun; uniform vec3 uSunCol; varying vec3 vDir;
        void main(){ float h = clamp(vDir.y, -0.2, 1.0); vec3 c = mix(uBottom, uTop, pow(max(h,0.0), 0.55));
          float s = max(dot(normalize(vDir), normalize(uSun)), 0.0); c += uSunCol * (pow(s, 600.0) * 2.5 + pow(s, 12.0) * 0.18);
          gl_FragColor = vec4(c, 1.0); }`,
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(20000, 24, 12), mat);
    this.dome.renderOrder = -10;
    this.dome.frustumCulled = false;
    far.add(this.dome);
    const mk = (scene: THREE.Scene, withShadow: boolean) => {
      const hemi = new THREE.HemisphereLight(0xffffff, 0x666655, 1);
      const sun = new THREE.DirectionalLight(0xffffff, 1);
      scene.add(hemi, sun, sun.target);
      if (withShadow && shadows) {
        sun.castShadow = true;
        sun.shadow.mapSize.set(shadows, shadows);
        const cam = sun.shadow.camera as THREE.OrthographicCamera;
        cam.left = -55; cam.right = 55; cam.top = 55; cam.bottom = -55; cam.near = 1; cam.far = 400;
        sun.shadow.bias = -0.0006;
        sun.shadow.normalBias = 0.4;
      }
      return { hemi, sun };
    };
    this.nearLights = mk(near, true);
    this.farLights = mk(far, false);
  }

  update(time: number, focus: THREE.Vector3, nearFog: THREE.Fog, farFog: THREE.Fog) {
    const h = hourOfDay(time);
    let i = 0;
    while (i < KEYS.length - 2 && KEYS[i + 1][0] <= h) i++;
    const a = KEYS[i], b = KEYS[i + 1];
    const t = (h - a[0]) / (b[0] - a[0]);
    this.zenith.copy(a[1]).lerp(b[1], t);
    this.horizon.copy(a[2]).lerp(b[2], t);
    this.sunColor.copy(a[3]).lerp(b[3], t);
    this.sunIntensity = a[4] + (b[4] - a[4]) * t;
    this.ambient = a[5] + (b[5] - a[5]) * t;
    // southern hemisphere: sun rises in the east, arcs through the north, sets in the west
    const s = ((h - 6) / 12) * Math.PI;
    const up = Math.sin(s);
    if (up > -0.05) this.sunDir.set(Math.cos(s), Math.max(0.05, up * 0.88), -0.45 * Math.max(0, up));
    else this.sunDir.set(-Math.cos(s) * 0.5, 0.6, 0.3); // moonlight
    this.sunDir.normalize();
    this.night = THREE.MathUtils.clamp(1 - (up + 0.12) / 0.3, 0, 1);
    sharedUniforms.uNight.value = this.night;
    this.uniforms.uTop.value.copy(this.zenith);
    this.uniforms.uBottom.value.copy(this.horizon);
    this.uniforms.uSun.value.copy(this.sunDir);
    this.uniforms.uSunCol.value.copy(this.sunColor).multiplyScalar(up > 0 ? 1 : 0.2);
    for (const L of [this.nearLights, this.farLights]) {
      L.hemi.color.copy(this.zenith).lerp(new THREE.Color(1, 1, 1), 0.55);
      L.hemi.groundColor.set(0x5b5a4c).multiplyScalar(0.7 + 0.3 * (1 - this.night));
      L.hemi.intensity = this.ambient * 1.25;
      L.sun.color.copy(this.sunColor);
      L.sun.intensity = this.sunIntensity;
    }
    const nl = this.nearLights.sun;
    nl.position.copy(focus).addScaledVector(this.sunDir, 200);
    nl.target.position.copy(focus);
    this.farLights.sun.position.copy(this.sunDir).multiplyScalar(1000);
    this.farLights.sun.target.position.set(0, 0, 0);
    this.dome.position.copy(focus);
    const fogCol = this.horizon.clone().lerp(this.zenith, 0.25);
    nearFog.color.copy(fogCol);
    farFog.color.copy(fogCol);
  }
}
