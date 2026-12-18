#!/usr/bin/env node
// Playtest bots that play like a human through the real UI (keyboard, mouse clicks, the phone),
// using the debug API (window.__game) only to observe state and to shortcut long walks.
// Video + screenshots + a JSON report per persona go to recordings/ (gitignored).
//
//   npm run dev &           (or a preview server)
//   npm run playtest -- [persona...] [--url=http://localhost:5173/]
// Personas: worker, slacker, mobile, offline
import { chromium, devices } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const args = process.argv.slice(2);
const url = (args.find((a) => a.startsWith('--url=')) || '--url=http://localhost:5173/').slice(6);
const want = args.filter((a) => !a.startsWith('--'));
const personas = want.length ? want : ['worker', 'slacker', 'mobile', 'offline'];
const GL = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
mkdirSync('recordings', { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: GL });

async function session(name, ctxOpts = {}) {
  const dir = `recordings/${name}`;
  mkdirSync(dir, { recursive: true });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, recordVideo: { dir, size: { width: 960, height: 540 } }, ...ctxOpts });
  const page = await ctx.newPage();
  const log = { persona: name, errors: [], events: [], samples: [] };
  page.on('pageerror', (e) => log.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') log.errors.push(m.text()); });
  const g = (expr) => page.evaluate(expr);
  const shot = (n) => page.screenshot({ path: `${dir}/${n}.png` });
  const note = (e) => { log.events.push(e); console.log(`  [${name}] ${e}`); };
  const sample = async () => {
    const s = await g('({ t: window.__game.state.time, money: window.__game.state.player.money, needs: window.__game.state.player.needs, job: window.__game.state.job && window.__game.state.job.title, fps: window.__game.fps })');
    log.samples.push(s);
    return s;
  };
  return { ctx, page, g, shot, note, sample, log, dir };
}

async function newLife(S, city = 'Melbourne', name = 'Bot') {
  const { page } = S;
  await page.goto(url);
  await page.getByRole('button', { name: 'New life' }).click();
  await page.getByPlaceholder('Type your name').fill(name);
  await page.getByRole('button', { name: /Next: choose your city/ }).click();
  await page.locator('.city-card', { hasText: new RegExp(`^${city}`) }).click();
  await page.getByRole('button', { name: /Start life in/ }).click();
  await page.waitForSelector('#hud', { timeout: 120000 });
  await page.waitForTimeout(800);
}

/** Walk to (x, y) with real keys: point the camera at the target and hold W. */
async function walkTo(S, x, y, radius = 0.8, timeoutMs = 20000) {
  const t0 = Date.now();
  let last = null, stuck = 0;
  while (Date.now() - t0 < timeoutMs) {
    const p = await S.g('window.__game.player');
    const d = Math.hypot(x - p.x, y - p.y);
    if (d <= radius) { await S.page.keyboard.up('KeyW'); return true; }
    await S.g(`window.__game.camYaw = ${Math.atan2(y - p.y, x - p.x)}`);
    await S.page.keyboard.down('KeyW');
    await S.page.waitForTimeout(Math.min(400, d * 250));
    if (last && Math.hypot(p.x - last.x, p.y - last.y) < 0.05) { if (++stuck > 6) break; } else stuck = 0;
    last = p;
  }
  await S.page.keyboard.up('KeyW');
  return false;
}

async function pressInteract(S) {
  await S.page.keyboard.press('KeyR');
  await S.page.waitForTimeout(900);
  for (let i = 0; i < 20 && (await S.g('window.__game.busy')); i++) await S.page.waitForTimeout(250);
}

async function goOutside(S) {
  if (!(await S.g('window.__game.player.inside'))) return;
  await walkTo(S, 7.0, 0.9, 0.6);
  await pressInteract(S);
}

async function applyForJob(S, title) {
  const { page } = S;
  await page.keyboard.press('Tab');
  await page.getByRole('button', { name: /Jobs/ }).click();
  const item = page.locator('.item', { hasText: title }).first();
  await item.getByRole('button', { name: 'Apply' }).click();
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');
  const job = await S.g('window.__game.state.job');
  S.note(job ? `hired as ${job.title} at ${job.workplace.label}` : 'application failed');
  return job;
}

/** Skip ahead (as if the bot waited) until a given game time, by speeding up the clock. */
async function waitUntil(S, gameTime) {
  for (let i = 0; i < 400; i++) {
    const t = await S.g('window.__game.state.time');
    if (t >= gameTime) break;
    const left = gameTime - t;
    await S.g(`window.__game.advance(${Math.min(left, 120)})`);
    await S.page.waitForTimeout(30);
  }
}

// ---------------------------------------------------------------- personas
const PERSONAS = {
  /** Gets a fast-food job and works a full week, eating and sleeping at home. */
  async worker() {
    const S = await session('worker');
    await newLife(S, 'Melbourne', 'Wendy Worker');
    await S.shot('00-home');
    await goOutside(S);
    await S.shot('01-outside');
    const job = await applyForJob(S, 'Fast food crew');
    if (!job) throw new Error('no job');
    const home = await S.g('window.__game.state.home.door');
    for (let day = 0; day < 5; day++) {
      const sh = await S.g('window.__game.sim.nextShift()');
      if (!sh) { S.note('no shift (fired?)'); break; }
      await waitUntil(S, sh.start - 20);
      const wp = await S.g('window.__game.state.job.workplace');
      await S.g(`window.__game.teleport(${wp.x}, ${wp.y})`); // the tram ride: get dropped at the door
      for (let k = 0; k < 20 && (await S.g('window.__game.pending')) > 0; k++) await S.page.waitForTimeout(250);
      await S.page.waitForTimeout(600);
      const w2 = await S.g('window.__game.state.job.workplace');
      await walkTo(S, w2.x, w2.y, 2.2, 12000);
      await pressInteract(S);
      const btn = S.page.getByRole('button', { name: /Work until/ });
      if (await btn.isVisible().catch(() => false)) {
        if (day === 0) await S.shot('02-clock-in');
        await btn.click();
        await S.page.waitForTimeout(1500);
        S.note(`day ${day + 1}: worked shift, money ${(await S.sample()).money.toFixed(0)}`);
      } else S.note(`day ${day + 1}: could not clock in: ${(await S.g('window.__game.prompts')).join(' | ')}`);
      // head home, eat, sleep
      await S.g(`window.__game.teleport(${home.x + Math.cos(home.face) * 3}, ${home.y + Math.sin(home.face) * 3})`);
      await S.page.waitForTimeout(1200);
      await walkTo(S, home.x + Math.cos(home.face) * 1.4, home.y + Math.sin(home.face) * 1.4, 1.2, 8000);
      await pressInteract(S);
      if (await S.g('window.__game.player.inside')) {
        await walkTo(S, 6.6, 2.4, 0.7);
        if ((await S.g('window.__game.state.home.fridgeMeals')) > 0) await pressInteract(S);
        await walkTo(S, 4.0, 2.3, 0.6);
        await walkTo(S, 1.8, 3.6, 0.8);
        await pressInteract(S);
        await goOutside(S);
      }
      const s = await S.sample();
      S.note(`day ${day + 1} end: money ${s.money.toFixed(0)} hunger ${s.needs.hunger.toFixed(0)} energy ${s.needs.energy.toFixed(0)}`);
      if (s.needs.hunger < 40) {
        // buy food at the nearest supermarket on the way
        const shops = await S.g('window.__game.pois(["supermarket"])');
        const p = await S.g('window.__game.player');
        shops.sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y));
        for (const shop of shops.slice(0, 3)) {
          await S.g(`window.__game.teleport(${shop.x}, ${shop.y})`);
          for (let k = 0; k < 20 && (await S.g('window.__game.pending')) > 0; k++) await S.page.waitForTimeout(250);
          const d = await S.g(`window.__game.door(${JSON.stringify(shop)})`);
          if (!d) continue;
          await S.g(`window.__game.teleport(${d.x}, ${d.y})`);
          await S.page.waitForTimeout(800);
          {
            await pressInteract(S);
            const buy = S.page.locator('.item', { hasText: 'Week of groceries' }).getByRole('button');
            if (await buy.isVisible().catch(() => false)) { await buy.click(); S.note('bought groceries'); }
            await S.page.keyboard.press('Escape');
            break;
          }
        }
      }
    }
    await S.shot('09-end');
    const s = await S.sample();
    const ok = s.job === 'Fast food crew' && s.money > 1000;
    S.note(`RESULT worker: ${ok ? 'PASS' : 'FAIL'} (money ${s.money.toFixed(0)}, job ${s.job})`);
    return finish(S, ok);
  },

  /** Takes a job and never shows up: expects a warning call, then being fired + a letter. */
  async slacker() {
    const S = await session('slacker');
    await newLife(S, 'Adelaide', 'Sam Slacker');
    await goOutside(S);
    await applyForJob(S, 'Barista');
    const first = await S.g('window.__game.sim.nextShift()');
    await waitUntil(S, first.end + 10);
    const warned = await S.g('window.__game.state.job && window.__game.state.job.warnings');
    S.note(`after 1st no-show: warnings=${warned}`);
    await S.shot('01-warned');
    const second = await S.g('window.__game.sim.nextShift()');
    await waitUntil(S, second.end + 10);
    const fired = await S.g('window.__game.state.job === null && window.__game.state.jobHistory.some(h => h.reason === "fired")');
    // the termination letter arrives by post the next day; check the letterbox like a human
    await waitUntil(S, (await S.g('window.__game.state.time')) + 26 * 60);
    const home = await S.g('window.__game.state.home.door');
    const lb = { x: home.x + Math.cos(home.face) * 1.5 + Math.cos(home.face + Math.PI / 2) * 1.6, y: home.y + Math.sin(home.face) * 1.5 + Math.sin(home.face + Math.PI / 2) * 1.6 };
    await S.g(`window.__game.teleport(${home.x + Math.cos(home.face) * 1.6}, ${home.y + Math.sin(home.face) * 1.6})`);
    await S.page.waitForTimeout(1000);
    await walkTo(S, lb.x, lb.y, 1.2, 8000);
    await pressInteract(S);
    await S.page.waitForTimeout(600);
    await S.shot('02-letter');
    const letter = await S.page.locator('#phone').textContent().catch(() => '');
    const gotLetter = /Termination|warning/i.test(letter || '');
    S.note(`fired=${fired} letterShown=${gotLetter}`);
    const ok = warned === 1 && fired && gotLetter;
    S.note(`RESULT slacker: ${ok ? 'PASS' : 'FAIL'}`);
    return finish(S, ok);
  },

  /** Phone-sized touch device; rotates portrait -> landscape -> portrait mid-game. */
  async mobile() {
    const S = await session('mobile', { ...devices['Pixel 7'], recordVideo: { dir: 'recordings/mobile', size: { width: 412, height: 839 } } });
    await newLife(S, 'Hobart', 'Mo Bile');
    await S.shot('01-portrait');
    const check = async (label) => {
      const r = await S.g(`(() => { const c = document.getElementById('game'); return { cw: c.clientWidth, ch: c.clientHeight, w: innerWidth, h: innerHeight, bw: c.width, bh: c.height, touch: !!document.getElementById('touch'), zoom: visualViewport ? visualViewport.scale : 1 }; })()`);
      const okSize = r.cw === r.w && r.ch === r.h && Math.abs(r.bw / r.bh - r.w / r.h) < 0.02;
      S.note(`${label}: css ${r.cw}x${r.ch} buffer ${r.bw}x${r.bh} touch=${r.touch} zoom=${r.zoom} ${okSize ? 'OK' : 'BAD SCALE'}`);
      return okSize && r.touch && r.zoom === 1;
    };
    let ok = await check('portrait');
    await S.page.setViewportSize({ width: 839, height: 412 });
    await S.page.waitForTimeout(800);
    await S.shot('02-landscape');
    ok = (await check('landscape')) && ok;
    // touch: tap the interact button to go outside (spawn is at the door)
    await S.page.locator('.tbtn[data-act="interact"]').tap().catch(() => {});
    await S.page.waitForTimeout(1500);
    await S.shot('03-outside-landscape');
    await S.page.setViewportSize({ width: 412, height: 839 });
    await S.page.waitForTimeout(800);
    ok = (await check('portrait again')) && ok;
    await S.shot('04-outside-portrait');
    S.note(`RESULT mobile: ${ok ? 'PASS' : 'FAIL'}`);
    return finish(S, ok);
  },

  /** The single-file offline build works from file://. */
  async offline() {
    const S = await session('offline');
    const file = 'file://' + resolve('dist/open-world-sandbox.html');
    const prev = url;
    await S.page.goto(file);
    await S.page.getByRole('button', { name: 'New life' }).click();
    await S.page.getByPlaceholder('Type your name').fill('Off Line');
    await S.page.getByRole('button', { name: /Next: choose your city/ }).click();
    await S.page.locator('.city-card', { hasText: /^Perth/ }).click();
    await S.page.getByRole('button', { name: /Start life in/ }).click();
    const ok = await S.page.waitForSelector('#hud', { timeout: 120000 }).then(() => true, () => false);
    await S.page.waitForTimeout(1500);
    await S.shot('01-offline');
    S.note(`RESULT offline (${file}): ${ok ? 'PASS' : 'FAIL'}`);
    void prev;
    return finish(S, ok);
  },
};

async function finish(S, ok) {
  S.log.pass = ok;
  await S.ctx.close();
  writeFileSync(`${S.dir}/report.json`, JSON.stringify(S.log, null, 2));
  if (S.log.errors.length) console.log(`  [${S.log.persona}] errors:\n   ` + S.log.errors.slice(0, 10).join('\n   '));
  return ok;
}

let failed = 0;
for (const p of personas) {
  console.log(`\n▶ ${p}`);
  try {
    if (!(await PERSONAS[p]())) failed++;
  } catch (e) {
    failed++;
    console.log(`  [${p}] CRASH ${e.message}`);
  }
}
await browser.close();
console.log(failed ? `\n${failed} persona(s) failed` : '\nall personas passed');
process.exit(failed ? 1 : 0);
