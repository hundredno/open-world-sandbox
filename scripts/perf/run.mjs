#!/usr/bin/env node
// Load-time gate: time until the title screen is interactive (and until the city is playable)
// on the production build under throttled network + CPU.  Spec: TTI <= 3 s (4 s absolute max).
//   npm run build && npx vite preview --port 4173 &   then   npm run perf
import { chromium } from '@playwright/test';

const url = process.argv[2] || 'http://localhost:4173/';
const PROFILES = [
  { name: 'avg-broadband 50Mbps/20ms, CPU 4x', down: 50e6 / 8, up: 10e6 / 8, latency: 20, cpu: 4 },
  { name: 'slow-mobile 10Mbps/60ms, CPU 4x', down: 10e6 / 8, up: 3e6 / 8, latency: 60, cpu: 4 },
];

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const results = [];
for (const p of PROFILES) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, downloadThroughput: p.down, uploadThroughput: p.up, latency: p.latency });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: p.cpu });
  let bytes = 0;
  page.on('response', async (r) => { const len = Number(r.headers()['content-length'] || 0); bytes += len; });
  const t0 = Date.now();
  await page.goto(url, { waitUntil: 'commit' });
  await page.getByRole('button', { name: 'New life' }).waitFor({ state: 'visible' });
  const tti = Date.now() - t0;
  // continue into the game: time from "Start" click to a playable city (progressive load)
  await page.getByRole('button', { name: 'New life' }).click();
  await page.getByPlaceholder('Type your name').fill('Perf');
  await page.getByRole('button', { name: /Next: choose your city/ }).click();
  await page.locator('.city-card', { hasText: /^Melbourne/ }).click();
  const t1 = Date.now();
  await page.getByRole('button', { name: /Start life in/ }).click();
  await page.waitForSelector('#hud', { timeout: 180000 });
  const playable = Date.now() - t1;
  results.push({ profile: p.name, ttiMs: tti, cityPlayableMs: playable, transferredKB: Math.round(bytes / 1024), pass: tti <= 3000 });
  await ctx.close();
}
await browser.close();
console.table(results);
if (results.some((r) => r.ttiMs > 4000)) { console.error('FAIL: time to interactive above the 4 s maximum'); process.exit(1); }
