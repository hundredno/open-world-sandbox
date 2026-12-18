#!/usr/bin/env node
// Smoke test: start a new life through the real UI, step outside, look around, visit a landmark.
// Screenshots go to recordings/ (gitignored).  Usage: node scripts/playtest/smoke.mjs [city] [url]
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const city = process.argv[2] || 'melbourne';
const url = process.argv[3] || 'http://localhost:5173/';
const out = `recordings/smoke-${city}`;
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
const t0 = Date.now();
await page.goto(url);
await page.getByRole('button', { name: 'New life' }).click();
const tTitle = Date.now() - t0;
await page.getByPlaceholder('Type your name').fill('Robin');
await page.getByRole('button', { name: /Next: choose your city/ }).click();
await page.locator('.city-card', { hasText: new RegExp(`^${city}`, 'i') }).click();
await page.getByRole('button', { name: /Start life in/ }).click();
await page.waitForSelector('#hud', { timeout: 120000 });
const tGame = Date.now() - t0;
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}/01-apartment.png` });
const g = (expr) => page.evaluate(expr);
console.log('inside spots', JSON.stringify(await g('window.__game.spots')));
await page.keyboard.press('KeyR'); // go outside (spawn is at the door)
await page.waitForTimeout(2500);
console.log('player', JSON.stringify(await g('window.__game.player')));
for (let i = 0; i < 4; i++) {
  await g(`window.__game.camYaw = ${(i * Math.PI) / 2}`);
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${out}/02-outside-${i}.png` });
}
// walk forward for a few seconds
await page.keyboard.down('KeyW');
await page.waitForTimeout(3000);
await page.keyboard.up('KeyW');
console.log('after walk', JSON.stringify(await g('window.__game.player')));
await page.screenshot({ path: `${out}/03-walked.png` });
const lms = await g('window.__game.manifest().landmarks');
for (const lm of lms.slice(0, 3)) {
  await g(`window.__game.teleport(${lm.x + 140}, ${lm.y - 140})`);
  await g(`window.__game.camYaw = ${Math.atan2(140, -140)}`);
  for (let k = 0; k < 40; k++) { await page.waitForTimeout(250); if ((await g('window.__game.pending')) === 0) break; }
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}/04-landmark-${lm.id}.png` });
}
console.log(JSON.stringify({ city, tTitleMs: tTitle, tGameMs: tGame, fps: await g('window.__game.fps'), loaded: await g('window.__game.loaded') }));
console.log('errors:', errors.length ? errors.slice(0, 20).join('\n') : 'none');
await browser.close();
