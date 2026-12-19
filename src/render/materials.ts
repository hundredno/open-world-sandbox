import * as THREE from 'three';

/** Uniforms shared by every building material (updated once per frame). */
export const sharedUniforms = {
  uNight: { value: 0 },
  uTime: { value: 0 },
};

/**
 * Facade material: vertex colours + a procedural window pattern driven by the `aFacade`
 * attribute (u = metres along the wall, v = metres above the base, z = style, w = seed).
 * Styles: 0 none (roofs), 1 apartments, 2 glass office, 3 shopfront + windows, 4 industrial, 5 house.
 */
export function makeBuildingMaterial(windows: boolean): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  if (!windows) return m;
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = sharedUniforms.uNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aFacade;\nvarying vec4 vFacade;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFacade = aFacade;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uNight;
varying vec4 vFacade;
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  float st = floor(vFacade.z + 0.5);
  if (st > 0.5) {
    float spacing = st == 2.0 ? 1.8 : (st == 5.0 ? 3.4 : (st == 4.0 ? 6.0 : 3.0));
    float floorH = st == 2.0 ? 3.7 : (st == 5.0 ? 3.0 : 3.2);
    vec2 cell = vec2(vFacade.x / spacing, vFacade.y / floorH);
    vec2 f = fract(cell);
    float wx0 = st == 2.0 ? 0.07 : 0.3, wx1 = 1.0 - wx0;
    float wy0 = st == 2.0 ? 0.08 : 0.38, wy1 = st == 2.0 ? 0.92 : 0.8;
    if (st == 4.0) { wy0 = 0.6; wy1 = 0.85; }
    bool shopfront = (st == 3.0 || st == 2.0) && vFacade.y < floorH * 1.0 && vFacade.y > 0.15;
    if (shopfront) { wx0 = 0.04; wx1 = 0.96; wy0 = 0.08; wy1 = 0.8; }
    float win = step(wx0, f.x) * step(f.x, wx1) * step(wy0, f.y) * step(f.y, wy1);
    if (st == 5.0 && vFacade.y > 2.6 * 2.0) win = 0.0;
    vec3 glass = st == 2.0 ? vec3(0.32, 0.42, 0.5) : vec3(0.17, 0.2, 0.24);
    glass = mix(glass, vec3(0.05, 0.06, 0.08), uNight * 0.85);
    diffuseColor.rgb = mix(diffuseColor.rgb, glass, win * 0.9);
    float r = h21(floor(cell) + vFacade.w * 97.0);
    float lit = step(st == 2.0 ? 0.62 : 0.5, r) * uNight;
    if (shopfront) lit = uNight * step(0.25, r);
    vec3 warm = mix(vec3(1.0, 0.78, 0.45), vec3(0.85, 0.92, 1.0), step(0.8, r));
    totalEmissiveRadiance += win * lit * warm * 0.85;
  }
}`);
  };
  m.customProgramCacheKey = () => 'building-windows-v1';
  return m;
}

export function makeGroundMaterial(): THREE.MeshLambertMaterial {
  return new THREE.MeshLambertMaterial({ color: 0xffffff });
}

export function makeWaterMaterial(): THREE.MeshPhongMaterial {
  return new THREE.MeshPhongMaterial({ color: 0x2c6e8f, specular: 0x9cc7e0, shininess: 90, flatShading: false });
}

export const vertexColorLambert = (): THREE.MeshLambertMaterial => new THREE.MeshLambertMaterial({ vertexColors: true });

/** Street lamp heads: lit at night (emissive scales with uNight). */
export function makeLampMaterial(): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = sharedUniforms.uNight;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.86, 0.6) * uNight * 1.6;');
  };
  m.customProgramCacheKey = () => 'lamp-v1';
  return m;
}
