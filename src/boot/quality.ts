// Device capability probe + graphics presets. Runs before three.js is loaded.

export type Tier = 'low' | 'medium' | 'high';

export interface QualitySettings {
  tier: Tier | 'custom';
  pixelRatio: number; // cap
  viewDistance: number; // metres of streamed detail
  groundTexture: number; // px per 256 m chunk
  shadows: 0 | 1024 | 2048;
  antialias: boolean;
  npcDensity: number; // 0..1
  treeDensity: number; // 0..1 procedural park trees
  windows: boolean; // procedural window shader
  dynamicResolution: boolean;
}

export const PRESETS: Record<Tier, QualitySettings> = {
  low: { tier: 'low', pixelRatio: 0.85, viewDistance: 420, groundTexture: 128, shadows: 0, antialias: false, npcDensity: 0.3, treeDensity: 0.35, windows: true, dynamicResolution: true },
  medium: { tier: 'medium', pixelRatio: 1.25, viewDistance: 640, groundTexture: 256, shadows: 0, antialias: false, npcDensity: 0.6, treeDensity: 0.7, windows: true, dynamicResolution: true },
  high: { tier: 'high', pixelRatio: 2, viewDistance: 900, groundTexture: 512, shadows: 2048, antialias: true, npcDensity: 1, treeDensity: 1, windows: true, dynamicResolution: true },
};

export interface DeviceInfo {
  webgl2: boolean;
  renderer: string;
  software: boolean;
  mobile: boolean;
  touch: boolean;
  cores: number;
  memory: number | null;
  screen: string;
  dpr: number;
  recommended: Tier;
  reasons: string[];
}

export function probeDevice(): DeviceInfo {
  const reasons: string[] = [];
  let renderer = 'unknown';
  let webgl2 = false;
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2', { powerPreference: 'high-performance' }) as WebGL2RenderingContext | null;
    webgl2 = !!gl;
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      renderer = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    webgl2 = false;
  }
  const ua = navigator.userAgent;
  const touch = navigator.maxTouchPoints > 0 || 'ontouchstart' in window;
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (touch && Math.min(screen.width, screen.height) < 820);
  const cores = navigator.hardwareConcurrency || 4;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null;
  const r = renderer.toLowerCase();
  const software = /swiftshader|llvmpipe|software|basic render|softpipe|lavapipe/.test(r);
  const dedicated = /nvidia|geforce|rtx|gtx|radeon rx|radeon pro|arc a\d|apple m\d (pro|max|ultra)/.test(r);
  const strongMobile = /apple gpu|apple m\d|adreno \(tm\) (7[3-9]\d|8\d\d)|mali-g7[1-9]|mali-g[89]\d|immortalis/.test(r);

  let recommended: Tier = 'medium';
  if (!webgl2) { recommended = 'low'; reasons.push('no WebGL2'); }
  else if (software) { recommended = 'low'; reasons.push('software renderer'); }
  else if (mobile) {
    recommended = strongMobile && (memory ?? 4) >= 6 ? 'medium' : 'low';
    reasons.push(strongMobile ? 'capable mobile GPU' : 'mobile device');
  } else if (dedicated && cores >= 6) { recommended = 'high'; reasons.push('dedicated GPU'); }
  else {
    recommended = cores >= 8 && (memory ?? 8) >= 8 ? 'medium' : cores <= 4 ? 'low' : 'medium';
    reasons.push('integrated GPU');
  }
  if (memory != null && memory <= 3 && recommended !== 'low') { recommended = 'low'; reasons.push('low memory'); }
  return {
    webgl2, renderer, software, mobile, touch, cores, memory,
    screen: `${screen.width}x${screen.height}`, dpr: window.devicePixelRatio || 1, recommended, reasons,
  };
}

const KEY = 'ows.quality.v1';

export function loadQuality(device: DeviceInfo): QualitySettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const q = JSON.parse(raw) as QualitySettings;
      if (q && q.tier) return { ...PRESETS.medium, ...q };
    }
  } catch {
    /* storage unavailable */
  }
  return { ...PRESETS[device.recommended] };
}

export function saveQuality(q: QualitySettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(q));
  } catch {
    /* storage unavailable */
  }
}

/** Adjusts the tier after a short in-game FPS sample (only if the player hasn't chosen one). */
export function adjustForFps(q: QualitySettings, fps: number): QualitySettings | null {
  if (q.tier === 'custom') return null;
  if (fps < 24 && q.tier !== 'low') return { ...PRESETS[q.tier === 'high' ? 'medium' : 'low'] };
  if (fps > 58 && q.tier === 'low') return null; // stay conservative; player can raise it
  return null;
}
