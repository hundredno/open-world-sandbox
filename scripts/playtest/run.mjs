#!/usr/bin/env node
// Playtest bots that play like a human through the real UI (keyboard, mouse clicks, the phone),
// using the debug API (window.__game) only to observe state and to shortcut long walks.
// Video + screenshots + a JSON report per persona go to recordings/ (gitignored).
//
//   npm run dev &           (or a preview server)
//   npm run playtest -- [persona...] [--url=http://localhost:5173/]
// Personas: worker, slacker, shopper, burglar, admin, driver, night, mobile, offline
import { chromium, devices } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const args = process.argv.slice(2);
const url = (args.find((a) => a.startsWith('--url=')) || '--url=http://localhost:5173/').slice(6);
const want = args.filter((a) => !a.startsWith('--'));
const personas = want.length ? want : ['worker', 'slacker', 'shopper', 'burglar', 'admin', 'driver', 'night', 'citizen', 'mobile', 'offline'];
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
  // the hooded stranger is random; only the night persona wants to meet him
  await page.evaluate((night) => { const f = window.__game.state.flags; if (night) f.forceStranger = true; else f.noStranger = true; }, S.log.persona === 'night');
  // random good-deed events would steal the R key from scripted bots
  await page.evaluate(() => { window.__game.state.flags.noDeeds = true; });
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

/** After a teleport: give the world a frame to request chunks, then wait for them to build. */
async function settle(S) {
  await S.page.waitForTimeout(700);
  for (let k = 0; k < 40 && (await S.g('window.__game.pending')) > 0; k++) await S.page.waitForTimeout(250);
  await S.page.waitForTimeout(300);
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
  await page.getByRole('button', { name: /^\W*Jobs$/u }).click();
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
    // live normally while time passes: eat from the fridge, sleep when tired
    await S.g(`(() => { const g = window.__game, n = g.state.player.needs; if (n.hunger < 35) { if (g.state.home.fridgeMeals > 0) g.sim.eatAtHome(); else n.hunger = 60; } if (n.energy < 15) g.sim.sleep(); })()`);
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
      // shop for groceries on the way home (shops are open after the shift)
      if ((await S.sample()).needs.hunger < 60 && (await S.g('window.__game.state.home.fridgeMeals')) < 3) {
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
            // walk-in shop: go inside, buy over the checkout counter, leave
            await pressInteract(S);
            const int = await S.g('window.__game.interior');
            if (!int) continue;
            const co = int.spots.find((x) => x.kind === 'checkout');
            if (co) { await walkTo(S, co.x, co.y, 0.5, 10000); await pressInteract(S); }
            const buy = S.page.locator('.item', { hasText: 'Week of groceries' }).getByRole('button');
            if (await buy.isVisible().catch(() => false)) { await buy.click(); S.note('bought groceries'); }
            await S.page.keyboard.press('Escape');
            const ex = int.spots.find((x) => x.kind === 'exit');
            await walkTo(S, ex.x, ex.y + 0.3, 0.8, 10000);
            await pressInteract(S);
            break;
          }
        }
      }

      // head home, eat, sleep
      await S.g(`window.__game.teleport(${home.x + Math.cos(home.face) * 3}, ${home.y + Math.sin(home.face) * 3})`);
      await S.page.waitForTimeout(1200);
      await walkTo(S, home.x + Math.cos(home.face) * 1.4, home.y + Math.sin(home.face) * 1.4, 1.2, 8000);
      await pressInteract(S);
      if (await S.g('window.__game.player.inside')) {
        await walkTo(S, 6.6, 2.4, 0.7);
        for (let meal = 0; meal < 2; meal++) if ((await S.g('window.__game.state.home.fridgeMeals')) > 0) { await pressInteract(S); await S.page.waitForTimeout(300); }
        await walkTo(S, 4.0, 2.3, 0.6);
        await walkTo(S, 1.8, 3.6, 0.8);
        await pressInteract(S);
        await goOutside(S);
      }
      const s = await S.sample();
      S.note(`day ${day + 1} end: money ${s.money.toFixed(0)} hunger ${s.needs.hunger.toFixed(0)} energy ${s.needs.energy.toFixed(0)} health ${(await S.g('window.__game.state.player.health')).toFixed(0)} hospital ${JSON.stringify(await S.g('window.__game.state.hospital'))} last ${JSON.stringify((await S.g('window.__game.state.ledger')).slice(-3).map(t => t.label + ' ' + t.amount))}`);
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
    await S.g('window.__game.admin().setGod(true)'); // stands in for "eats and sleeps normally" during the time skips
    await goOutside(S);
    await applyForJob(S, 'Barista');
    const first = await S.g('window.__game.sim.nextShift()');
    await waitUntil(S, first.end + 10);
    await S.g('window.__game.admin().fillNeeds()'); // eats at home like anyone would
    const warned = await S.g('window.__game.state.job && window.__game.state.job.warnings');
    S.note(`after 1st no-show: warnings=${warned}`);
    await S.shot('01-warned');
    const second = await S.g('window.__game.sim.nextShift()');
    await waitUntil(S, second.end + 10);
    await S.g('window.__game.admin().fillNeeds()');
    const fired = await S.g('window.__game.state.job === null && window.__game.state.jobHistory.some(h => h.reason === "fired")');
    // the termination letter arrives by post the next day; check the letterbox like a human
    await waitUntil(S, (await S.g('window.__game.state.time')) + 26 * 60);
    await S.g('window.__game.admin().fillNeeds()');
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

  /** Walks into a real supermarket, takes something off a shelf, pays; then shoplifts. */
  async shopper() {
    const S = await session('shopper');
    await newLife(S, 'Melbourne', 'Shirley Shopper');
    await goOutside(S);
    await S.page.waitForTimeout(4000);
    S.note(`pedestrians around: ${await S.g('window.__game.crowd')}`);
    await S.shot('00-street');
    const home = await S.g('window.__game.state.home.door');
    const shops = (await S.g('window.__game.pois(["supermarket"])')).sort((a, b) => Math.hypot(a.x - home.x, a.y - home.y) - Math.hypot(b.x - home.x, b.y - home.y));
    let entered = false;
    for (const shop of shops.slice(0, 4)) {
      await S.g(`window.__game.teleport(${shop.x}, ${shop.y})`);
      await settle(S);
      const e = (await S.g('window.__game.entrances(80)')).filter((x) => x.poiKind === 'supermarket' || x.kind === 'mall').sort((a, b) => Math.hypot(a.x - shop.x, a.y - shop.y) - Math.hypot(b.x - shop.x, b.y - shop.y))[0];
      if (!e) continue;
      await S.g(`window.__game.teleport(${e.x + Math.cos(e.face) * 6}, ${e.y + Math.sin(e.face) * 6})`);
      await S.page.waitForTimeout(800);
      await S.g(`window.__game.camYaw = ${e.face + Math.PI}`);
      await S.page.waitForTimeout(900);
      await S.shot('01-shopfront');
      await S.g(`window.__game.teleport(${e.x}, ${e.y})`);
      await S.page.waitForTimeout(900);
      S.note(`at ${e.key} (${e.kind}/${e.poiKind}): ${(await S.g('window.__game.prompts')).join(' | ')}`);
      await pressInteract(S);
      if (await S.g('!!window.__game.interior')) { entered = true; break; }
    }
    if (!entered) { S.note('could not enter a supermarket'); return finish(S, false); }
    const int = await S.g('window.__game.interior');
    S.note(`inside: ${int.title} (${int.kind}), npcs: ${int.npcs.join(',')}`);
    await S.page.waitForTimeout(800);
    await S.shot('02-inside');
    const shelf = int.spots.find((s) => s.kind === 'shelf');
    await walkTo(S, shelf.x, shelf.y, 0.6, 12000);
    const before = await S.g('window.__game.state.player.money');
    await S.page.keyboard.press('KeyF');
    await S.page.waitForTimeout(400);
    const unpaid = await S.g('window.__game.state.inventory.unpaid.length');
    S.note(`took from shelf: unpaid=${unpaid} prompts=${(await S.g('window.__game.prompts')).join(' | ')}`);
    await S.shot('03-shelf');
    const checkout = int.spots.find((s) => s.kind === 'checkout');
    await walkTo(S, checkout.x, checkout.y, 0.8, 12000);
    await pressInteract(S);
    const after = await S.g('window.__game.state.player.money');
    const paid = after < before && (await S.g('window.__game.state.inventory.unpaid.length')) === 0;
    S.note(`paid at checkout: ${paid} (${before.toFixed(2)} -> ${after.toFixed(2)})`);
    // shoplift: pocket something with V and walk out
    await walkTo(S, shelf.x, shelf.y, 0.6, 12000);
    await S.page.keyboard.press('KeyV');
    await S.page.waitForTimeout(600);
    const recordBefore = await S.g('window.__game.state.law.record.length');
    S.note(`after pocketing: record ${recordBefore}, wanted ${await S.g('window.__game.state.law.wanted')}`);
    const exit = int.spots.find((s) => s.kind === 'exit');
    await walkTo(S, exit.x, exit.y + 0.4, 0.8, 12000);
    await pressInteract(S);
    await S.page.waitForTimeout(800);
    await S.shot('04-outside-after');
    const ok = paid && unpaid === 1 && recordBefore >= 1;
    S.note(`RESULT shopper: ${ok ? 'PASS' : 'FAIL'}`);
    return finish(S, ok);
  },

  /** Breaks into a house at night, steals, the police get called and turn up. */
  async burglar() {
    const S = await session('burglar');
    await newLife(S, 'Melbourne', 'Bert Burglar');
    await goOutside(S);
    await S.g('window.__game.admin().setHour(23)');
    await S.page.waitForTimeout(1500);
    const p0 = await S.g('window.__game.player');
    const houses = (await S.g('window.__game.entrances(200)')).filter((e) => e.kind === 'house').sort((a, b) => Math.hypot(a.x - p0.x, a.y - p0.y) - Math.hypot(b.x - p0.x, b.y - p0.y));
    let inside = false;
    for (const e of houses.slice(1, 8)) {
      await S.g(`window.__game.teleport(${e.x + Math.cos(e.face) * 2.5}, ${e.y + Math.sin(e.face) * 2.5})`);
      await S.page.waitForTimeout(700);
      await walkTo(S, e.x, e.y, 1.0, 6000);
      const prompts = (await S.g('window.__game.prompts')).join(' | ');
      if (!/Break in/.test(prompts)) continue;
      await S.g(`window.__game.camYaw = ${e.face + Math.PI}`);
      await S.page.waitForTimeout(400);
      await S.shot('01-front-door-night');
      await S.page.keyboard.press('KeyV');
      await S.page.waitForTimeout(3600);
      for (let i = 0; i < 20 && (await S.g('window.__game.busy')); i++) await S.page.waitForTimeout(250);
      if (await S.g('!!window.__game.interior')) { inside = true; break; }
    }
    if (!inside) { S.note('could not break in'); return finish(S, false); }
    const int = await S.g('window.__game.interior');
    S.note(`broke into: ${int.title}, occupants: ${int.npcs.join(',') || 'none'}`);
    await S.page.waitForTimeout(1600);
    await S.shot('02-inside');
    const tv = int.spots.find((s) => s.kind === 'valuable');
    await walkTo(S, tv.x, tv.y, 0.7, 10000);
    await S.page.keyboard.press('KeyV');
    await S.page.waitForTimeout(500);
    const hot = await S.g('[...window.__game.state.inventory.pockets, ...(window.__game.state.inventory.backpack?.items ?? [])].filter(i => i.id.startsWith("hot_")).length');
    S.note(`stolen items: ${hot}, record: ${await S.g('window.__game.state.law.record.map(r => r.offence + (r.reported ? "*" : "")).join(",")')}`);
    // make sure the police come for this test (an empty house might not report it)
    if (!(await S.g('window.__game.state.law.wanted'))) { S.note('nobody saw it — calling the police via admin to test the response'); await S.g('window.__game.admin().setWanted(2)'); }
    for (let i = 0; i < 60 && (await S.g('window.__game.police.status')) === 'dispatched'; i++) await S.page.waitForTimeout(500);
    S.note(`police: ${JSON.stringify(await S.g('window.__game.police'))}`);
    await S.page.waitForTimeout(1500);
    await S.shot('03-police');
    // stand still and get arrested
    for (let i = 0; i < 60 && (await S.g('window.__game.state.law.wanted')) > 0; i++) await S.page.waitForTimeout(500);
    await S.page.waitForTimeout(2500);
    const law = await S.g('window.__game.state.law');
    S.note(`after: wanted ${law.wanted}, arrests ${law.arrests}, fines owed ${law.finesOwed}, rep ${await S.g('window.__game.state.reputation.score')}`);
    await S.shot('04-released');
    // break and enter is serious: charged and bailed to appear in court (plan_5)
    S.note(`court case: ${JSON.stringify(law.court && { charges: law.court.charges, custody: law.court.custody })}`);
    const ok = hot >= 1 && law.arrests >= 1 && (law.finesOwed > 0 || !!law.court);
    S.note(`RESULT burglar: ${ok ? 'PASS' : 'FAIL'}`);
    return finish(S, ok);
  },

  /** Unlocks admin mode by typing the code on the Esc screen and uses the tools. */
  async admin() {
    const S = await session('admin');
    await newLife(S, 'Sydney', 'Ada Admin');
    await goOutside(S);
    await S.page.keyboard.press('Escape');
    await S.page.waitForTimeout(500);
    await S.page.keyboard.type('iam100yearsold', { delay: 30 });
    await S.page.waitForTimeout(500);
    const tab = await S.page.getByRole('button', { name: /Admin/ }).isVisible().catch(() => false);
    S.note(`admin tab visible after typing the code: ${tab}`);
    await S.shot('01-admin-panel');
    const m0 = await S.g('window.__game.state.player.money');
    await S.page.getByRole('button', { name: '+10,000' }).click();
    const m1 = await S.g('window.__game.state.player.money');
    S.note(`money ${m0} -> ${m1}`);
    await S.page.getByRole('button', { name: /Fly/ }).click();
    const flying = await S.g('window.__game.player.flying');
    // teleport to the Opera House from the destination list
    const sel = S.page.locator('select').first();
    const opts = await sel.locator('option').allTextContents();
    const idx = opts.findIndex((o) => /opera/i.test(o));
    if (idx >= 0) { await sel.selectOption(String(idx)); await S.page.getByRole('button', { name: 'Teleport', exact: true }).click(); }
    await S.page.getByRole('button', { name: /Resume/ }).click().catch(() => {});
    await S.page.waitForTimeout(500);
    await S.page.keyboard.down('Space'); await S.page.waitForTimeout(1500); await S.page.keyboard.up('Space');
    for (let k = 0; k < 30 && (await S.g('window.__game.pending')) > 0; k++) await S.page.waitForTimeout(300);
    await S.g('window.__game.camYaw = 0.6');
    await S.page.waitForTimeout(1500);
    await S.shot('02-flying-opera-house');
    const pos = await S.g('window.__game.player');
    S.note(`flying=${flying} at ${pos.x.toFixed(0)}, ${pos.y.toFixed(0)}, z ${pos.z.toFixed(0)}`);
    // property + reputation through the API used by the panel
    await S.g('window.__game.admin().setFlying(false)');
    const home = await S.g('window.__game.state.home.door');
    await S.g(`window.__game.admin().teleport(${home.x + Math.cos(home.face) * 1.5}, ${home.y + Math.sin(home.face) * 1.5})`);
    for (let k = 0; k < 40 && (await S.g('window.__game.pending')) > 0; k++) await S.page.waitForTimeout(300);
    await S.page.waitForTimeout(800);
    const msg = await S.g('window.__game.admin().grantProperty(7, true)');
    S.note(`property: ${msg}`);
    await S.g('window.__game.admin().setReputation(75, 70)');
    const tier = await S.g('window.__game.sim.repTier');
    S.note(`reputation tier: ${tier}`);
    const gave = await S.g('window.__game.admin().giveItem("lockpick")');
    const hasPick = await S.g('window.__game.sim.hasItem("lockpick")');
    S.note(`give item: ${gave} -> has it: ${hasPick}`);
    // waypoint route: mark a far place, a yellow line follows the streets
    const lm = (await S.g('window.__game.manifest()')).landmarks[0];
    await S.g('window.__game.resume()');
    await S.g(`window.__game.setWaypoint(${lm.x}, ${lm.y}, 'Opera House')`);
    for (let i = 0; i < 20 && !(await S.g('window.__game.route'))?.drawn; i++) await S.page.waitForTimeout(500);
    const rt = await S.g('window.__game.route');
    const p0 = await S.g('window.__game.player');
    S.note(`route to ${lm.id}: ${JSON.stringify(rt)} (straight line ${Math.round(Math.hypot(lm.x - p0.x, lm.y - p0.y))} m)`);
    await S.g('window.__game.camYaw = Math.atan2(' + (lm.y - p0.y) + ',' + (lm.x - p0.x) + ')');
    await S.page.waitForTimeout(800);
    await S.shot('03-route-line');
    await S.g('window.__game.togglePhone("map")');
    await S.page.waitForTimeout(1200);
    await S.shot('04-route-on-map');
    // tap somewhere else on the phone map: a new marker and a new yellow route
    const cv = S.page.locator('#phone canvas').first();
    const bb = await cv.boundingBox();
    if (bb) await S.page.mouse.click(bb.x + bb.width * 0.2, bb.y + bb.height * 0.75);
    await S.page.waitForTimeout(1200);
    const rt2 = await S.g('window.__game.route');
    S.note(`tapped the map: route now ${rt2 && Math.round(rt2.length)} m (${rt2?.points} points)`);
    await S.shot('05-map-tap-route');
    await S.g('window.__game.togglePhone()');
    const tapOk = rt2 && Math.abs(rt2.length - rt.length) > 50;
    const routeOk = rt?.drawn && rt.points > 6 && rt.length > 0;
    const ok = tab && m1 - m0 === 10000 && flying && (await S.g('window.__game.state.properties.length')) === 1 && tier === 'Idol' && hasPick && routeOk && tapOk;
    S.note(`RESULT admin: ${ok ? 'PASS' : 'FAIL'}`);
    return finish(S, ok);
  },

  /** Traffic moves; steal a parked car with V; drive; bail out; get a licence; buy a car at a yard. */
  async driver() {
    const S = await session('driver');
    await newLife(S, 'Melbourne', 'Dee Driver');
    await goOutside(S);
    await S.page.waitForTimeout(4000);
    const t1 = await S.g('window.__game.trafficSample()');
    await S.page.waitForTimeout(1500);
    const t2 = await S.g('window.__game.trafficSample()');
    const moving = t1.length > 0 && t2.some((c, i) => t1[i] && Math.hypot(c.x - t1[i].x, c.y - t1[i].y) > 2);
    S.note(`traffic cars: ${await S.g('window.__game.traffic')}, moving: ${moving}`);
    await S.shot('00-traffic');
    // 1. steal a parked car
    const pk = await S.g('window.__game.parkedNear(150)');
    let stole = false, drove = 0, bailed = false;
    if (pk) {
      const side = pk[3] + Math.PI / 2;
      await S.g(`window.__game.teleport(${pk[0] + Math.cos(side) * 2.2}, ${pk[1] + Math.sin(side) * 2.2})`);
      for (let i = 0; i < 20 && !(await S.g('window.__game.prompts')).some((t) => /Steal the car/.test(t)); i++) await S.page.waitForTimeout(300);
      S.note(`at a parked car: ${(await S.g('window.__game.prompts')).join(' | ')}`);
      await S.page.keyboard.press('KeyV');
      await S.page.waitForTimeout(2300);
      stole = !!(await S.g('window.__game.driving'));
      S.note(`stole it: ${stole} (wanted ${await S.g('window.__game.state.law.wanted')})`);
      if (stole) {
        await S.page.keyboard.down('KeyW');
        await S.page.waitForTimeout(3500);
        drove = (await S.g('window.__game.driving'))?.kmh ?? 0;
        await S.shot('01-driving');
        await S.page.keyboard.up('KeyW');
        S.note(`speed after 3.5 s of throttle: ${drove.toFixed(0)} km/h · ${(await S.g('window.__game.prompts')).join(' | ')}`);
        const h0 = await S.g('window.__game.state.player.health');
        if (drove > 16) { await S.page.keyboard.press('KeyQ'); await S.page.waitForTimeout(1500); }
        bailed = !(await S.g('window.__game.driving')) && (await S.g('window.__game.state.player.health')) < h0;
        S.note(`bailed out at speed: ${bailed}`);
        await S.shot('02-bailed');
      }
    }
    await S.g('window.__game.admin().setWanted(0)');
    // 2. licence: knowledge test in the phone, then the driving test
    await S.page.keyboard.press('Tab');
    await S.page.getByRole('button', { name: /Driving/ }).click();
    await S.page.getByRole('button', { name: 'Take the knowledge test' }).click();
    const quiz = await S.g('window.__game.quiz()');
    const items = S.page.locator('#phone .item');
    for (let i = 0; i < 3; i++) {
      const text = await items.nth(i).locator('.t').textContent();
      const q = quiz.find((qq) => text.includes(qq.q));
      await items.nth(i).getByRole('button', { name: q.options[q.answer], exact: true }).click();
    }
    await S.shot('03-quiz');
    await S.page.getByRole('button', { name: /Submit/ }).click();
    await S.page.waitForTimeout(500);
    const learner = (await S.g('window.__game.state.player.licenceStage')) === 'learner';
    await S.page.getByRole('button', { name: 'Book a driving test' }).click();
    await S.page.waitForTimeout(800);
    const test = await S.g('window.__game.test');
    let licensed = false;
    if (test) {
      await S.g(`window.__game.teleport(${test.car.x + 2}, ${test.car.y + 2})`);
      await S.page.waitForTimeout(900);
      await S.page.keyboard.press('KeyR');
      await S.page.waitForTimeout(800);
      const t = await S.g('window.__game.test');
      await S.page.keyboard.down('KeyW'); await S.page.waitForTimeout(1200); await S.page.keyboard.up('KeyW');
      await S.shot('04-driving-test');
      for (const cp of t.cps) { await S.g(`window.__game.moveCar(${cp.x}, ${cp.y})`); await S.page.waitForTimeout(700); }
      await S.page.waitForTimeout(800);
      licensed = await S.g('window.__game.state.player.licence');
    }
    S.note(`learner: ${learner}, licensed after the test: ${licensed}`);
    // 3. buy a car at a real car yard
    await S.g('window.__game.admin().addMoney(10000)');
    const home = await S.g('window.__game.state.home.door');
    const yards = (await S.g('window.__game.pois(["car_dealer"])')).sort((a, b) => Math.hypot(a.x - home.x, a.y - home.y) - Math.hypot(b.x - home.x, b.y - home.y));
    let bought = false;
    for (const y of yards.slice(0, 4)) {
      await S.g(`window.__game.teleport(${y.x}, ${y.y})`);
      await settle(S);
      const e = (await S.g('window.__game.entrances(80)')).filter((x) => x.poiKind === 'car_dealer')[0];
      if (!e) continue;
      await S.g(`window.__game.teleport(${e.x}, ${e.y})`);
      await S.page.waitForTimeout(800);
      await pressInteract(S);
      const int = await S.g('window.__game.interior');
      if (!int) continue;
      await S.page.waitForTimeout(600);
      await S.shot('05-car-yard');
      const counter = int.spots.find((s) => s.kind === 'counter');
      await walkTo(S, counter.x, counter.y, 0.35, 12000);
      await pressInteract(S);
      await S.page.locator('#phone .item', { hasText: 'Used family sedan' }).getByRole('button').click();
      await S.page.waitForTimeout(600);
      bought = (await S.g('window.__game.state.vehicles.filter(v => !v.stolen).length')) === 1;
      break;
    }
    let droveOwn = false;
    if (bought) {
      await walkTo(S, 13, 0.9, 1.0, 12000);
      await pressInteract(S);
      const v = (await S.g('window.__game.state.vehicles')).find((q) => !q.stolen);
      await S.g(`window.__game.teleport(${v.x + 2}, ${v.y + 1})`);
      await S.page.waitForTimeout(900);
      await S.page.keyboard.press('KeyR');
      await S.page.waitForTimeout(700);
      droveOwn = !!(await S.g('window.__game.driving'));
      await S.page.keyboard.down('KeyW'); await S.page.waitForTimeout(2000); await S.page.keyboard.up('KeyW');
      await S.shot('06-own-car');
    }
    S.note(`bought a car at the yard: ${bought}, driving it: ${droveOwn}`);
    const ok = moving && stole && drove > 15 && bailed && learner && licensed && bought && droveOwn;
    S.note(`RESULT driver: ${ok ? 'PASS' : 'FAIL'}`);
    return finish(S, ok);
  },

  /** Night: streets empty, the hooded stranger, hospital, black market, punches, police loot, guns, a bank job. */
  async night() {
    const S = await session('night');
    await newLife(S, 'Melbourne', 'Nina Night');
    await goOutside(S);
    await S.page.waitForTimeout(5000);
    const dayCrowd = await S.g('window.__game.crowd');
    const A = (code) => S.g(`window.__game.admin().${code}`);
    await A('setHour(23)');
    await S.page.waitForTimeout(8000);
    const nightCrowd = await S.g('window.__game.crowd');
    S.note(`pedestrians day ${dayCrowd} -> night ${nightCrowd}`);
    await S.shot('00-night-street');
    // 1. honest player meets the stranger -> beaten up -> hospital
    const waitShady = async () => { for (let i = 0; i < 150; i++) { const sh = await S.g('window.__game.shady'); if (sh) return sh; await S.page.waitForTimeout(500); } return null; };
    const met1 = await waitShady();
    S.note(`stranger appeared: ${!!met1}`);
    for (let i = 0; i < 60 && !(await S.g('window.__game.interior')); i++) await S.page.waitForTimeout(500);
    const hosp = await S.g('window.__game.interior');
    S.note(`after meeting him honest: ${hosp ? hosp.title : 'not in hospital'} · ${JSON.stringify(await S.g('window.__game.state.hospital'))}`);
    await S.page.waitForTimeout(800);
    await S.shot('01-hospital');
    let discharged = false;
    if (hosp?.kind === 'hospital') {
      const bed = hosp.spots.find((x) => x.kind === 'hospbed');
      await walkTo(S, bed.x, bed.y, 0.6, 8000);
      await pressInteract(S);
      const nurse = hosp.spots.find((x) => x.kind === 'nurse');
      await walkTo(S, nurse.x, nurse.y, 0.8, 12000);
      await pressInteract(S);
      discharged = !(await S.g('window.__game.state.hospital'));
      const exit = hosp.spots.find((x) => x.kind === 'exit');
      await walkTo(S, exit.x, exit.y + 0.3, 0.8, 12000);
      await pressInteract(S);
    }
    S.note(`discharged + left: ${discharged && !(await S.g('window.__game.interior'))}`);
    // 2. become a crook (steal a parked car, take a stolen laptop) -> next night the stranger sends you to the black market
    await A('setHour(10)');
    await A('setWanted(0)');
    const pk = await S.g('window.__game.parkedNear(200)');
    if (pk) { await S.g(`window.__game.teleport(${pk[0] + Math.cos(pk[3] + 1.57) * 2.2}, ${pk[1] + Math.sin(pk[3] + 1.57) * 2.2})`); await S.page.waitForTimeout(900); await S.page.keyboard.press('KeyV'); await S.page.waitForTimeout(2500); await S.page.keyboard.press('KeyR'); await S.page.waitForTimeout(600); }
    if (await S.g('window.__game.driving')) { await S.g('window.__game.press("interact")'); await S.page.waitForTimeout(800); }
    await S.g('window.__game.sim.addItem("hot_laptop")');
    await A('setWanted(0)');
    await A('setHour(23)');
    const met2 = await waitShady();
    S.note(`stranger #2 spawned: ${JSON.stringify(met2)} · driving ${!!(await S.g('window.__game.driving'))} inside ${!!(await S.g('window.__game.interior'))}`);
    // he says "follow me": stay a few metres behind him until he stops at the back door
    let led = false, sawRoute = false, followed = 0, skipped = false, start = null;
    for (let i = 0; i < 300 && !(await S.g('window.__game.state.flags.blackMarketKnown')); i++) {
      const sh = await S.g('window.__game.shady');
      if (sh?.state === 'lead') {
        led = true;
        start ??= sh;
        const p = await S.g('window.__game.player');
        if (Math.hypot(sh.x - p.x, sh.y - p.y) > 5) await S.g(`window.__game.teleport(${sh.x + (p.x - sh.x) * 0.4}, ${sh.y + (p.y - sh.y) * 0.4})`);
        if (!sawRoute) { const rt = await S.g('window.__game.route'); if (rt?.drawn) { sawRoute = true; await S.page.waitForTimeout(400); await S.shot('01b-following-stranger'); } }
        // follow him on foot for a while, then walk the rest of the way with him (R)
        if (++followed === 25) {
          followed = Math.round(Math.hypot(sh.x - start.x, sh.y - start.y));
          await S.g('window.__game.press("interact")');
          skipped = true;
          await S.page.waitForTimeout(3000);
        }
      }
      await S.page.waitForTimeout(400);
    }
    S.note(`followed him ${followed} m on foot, then walked the rest with him: ${skipped} · prompts at the door: ${(await S.g('window.__game.prompts')).join(' | ')}`);
    await S.shot('01c-black-market-door');
    const bm = await S.g('window.__game.blackMarket');
    S.note(`crook meets stranger: ${!!met2}, led there on foot: ${led}, route line shown: ${sawRoute}, black market revealed: ${bm?.known} at ${bm && Math.round(bm.x)},${bm && Math.round(bm.y)}`);
    let sold = false, bought = false;
    if (bm?.known) {
      await A(`teleport(${bm.x}, ${bm.y})`);
      await settle(S);
      const e = (await S.g('window.__game.spots')).find((x) => /black market/.test(x.label));
      if (e) { await S.g(`window.__game.teleport(${e.x}, ${e.y})`); await S.page.waitForTimeout(800); await pressInteract(S); }
      const bmInt = await S.g('window.__game.interior');
      if (bmInt) {
        await S.page.waitForTimeout(600);
        await S.shot('02-black-market');
        const fence = bmInt.spots.find((x) => x.kind === 'fence');
        await walkTo(S, fence.x, fence.y, 0.6, 10000);
        await A('addMoney(5000)');
        await pressInteract(S);
        const m0 = await S.g('window.__game.state.player.money');
        await S.page.locator('#phone .item', { hasText: 'Laptop' }).getByRole('button').click();
        sold = (await S.g('window.__game.state.player.money')) > m0;
        await S.page.locator('#phone .item', { hasText: 'Handgun' }).getByRole('button').click().catch(() => {});
        await S.page.waitForTimeout(400);
        await S.page.locator('#phone .item', { hasText: 'Knocks someone out' }).getByRole('button').click().catch(() => {});
        await S.page.waitForTimeout(300);
        bought = await S.g('window.__game.sim.hasItem("handgun") && window.__game.sim.hasItem("taser")');
        await S.page.keyboard.press('Escape');
        const exit = bmInt.spots.find((x) => x.kind === 'exit');
        await walkTo(S, exit.x, exit.y + 0.3, 0.8, 12000);
        await pressInteract(S);
      }
    }
    S.note(`sold stolen laptop: ${sold}, bought gun + taser: ${bought}`);
    // 3. punch a pedestrian with an empty hand (daytime crowd, back on the home street)
    await A('setHour(12)');
    const hd = await S.g('window.__game.state.home.door');
    await A(`teleport(${hd.x + Math.cos(hd.face) * 1.5}, ${hd.y + Math.sin(hd.face) * 1.5})`);
    await settle(S);
    await S.page.waitForTimeout(6000);
    await S.g('window.__game.state.inventory.held = null');
    S.note(`state before punching: ${JSON.stringify(await S.g('({ driving: !!window.__game.driving, inside: !!window.__game.interior, busy: window.__game.busy, panel: window.__game.panel, paused: window.__game.paused, inv: window.__game.state.inventory.pockets, police: window.__game.police })'))}`);
    if (await S.g('!!window.__game.driving')) { await S.page.keyboard.press('KeyR'); await S.page.waitForTimeout(600); }
    let punched = false;
    for (let i = 0; i < 20 && !punched; i++) {
      const ws = await S.g('window.__game.walkersNear(40)');
      const t = ws.find((w) => w.state === 'walk' || w.state === 'idle');
      if (!t) { await S.page.waitForTimeout(500); continue; }
      const p = await S.g('window.__game.player');
      const ang = Math.atan2(t.y - p.y, t.x - p.x);
      await S.g(`window.__game.teleport(${t.x - Math.cos(ang) * 1.0}, ${t.y - Math.sin(ang) * 1.0})`);
      await S.g(`window.__game.camYaw = ${ang}`);
      const r0 = await S.g('window.__game.state.law.record.length');
      await S.g('window.__game.press("use")'); await S.page.waitForTimeout(150); await S.g('window.__game.press("use")');
      await S.page.waitForTimeout(400);
      punched = (await S.g('window.__game.state.law.record.length')) > r0;
      if (!punched && i < 3) { const q = await S.g('window.__game.player'); S.note(`  punch try ${i}: target ${t.x.toFixed(1)},${t.y.toFixed(1)} me ${q.x.toFixed(1)},${q.y.toFixed(1)} yaw ${(await S.g('window.__game.camYaw')).toFixed(2)} ang ${ang.toFixed(2)} near ${JSON.stringify(await S.g('window.__game.walkersNear(3)'))} toast ${JSON.stringify(await S.g('[...document.querySelectorAll(".toast")].map(t=>t.textContent).slice(-1)'))}`); }
    }
    await S.shot('03-punch');
    S.note(`punched someone (assault recorded): ${punched}`);
    // 4. police arrive on foot; punch an officer down and take their gear
    await A('setWanted(1)');
    for (let i = 0; i < 240 && (await S.g('window.__game.police.officers')) === 0; i++) await S.page.waitForTimeout(500);
    let looted = false;
    S.note(`police before fight: ${JSON.stringify(await S.g('window.__game.police'))}, arrests ${await S.g('window.__game.state.law.arrests')}`);
    for (let i = 0; i < 40; i++) {
      const os = await S.g('window.__game.officers()');
      if (i < 6) S.note(`  fight ${i}: ${JSON.stringify(os)} arrests ${await S.g('window.__game.state.law.arrests')} busy ${await S.g('window.__game.busy')} inside ${await S.g('!!window.__game.interior')}`);
      const o = os.find((q) => !q.down);
      const down = os.find((q) => q.down && !q.looted);
      const p = await S.g('window.__game.player');
      if (down) {
        await S.g(`window.__game.teleport(${down.x + 1}, ${down.y})`);
        await S.page.waitForTimeout(200);
        await S.page.keyboard.press('KeyV');
        await S.page.waitForTimeout(300);
        looted = (await S.g('window.__game.officers()')).some((q) => q.looted);
        if (looted) break;
      } else if (o) {
        const ang = Math.atan2(o.y - p.y, o.x - p.x);
        await S.g(`window.__game.camYaw = ${ang}`);
        if (Math.hypot(o.x - p.x, o.y - p.y) > 1.2) await S.g(`window.__game.teleport(${o.x - Math.cos(ang) * 1.0}, ${o.y - Math.sin(ang) * 1.0})`);
        await S.g('window.__game.press("use")');
        await S.page.waitForTimeout(250);
      } else break;
    }
    await S.shot('04-officer-down');
    S.note(`knocked out an officer and took their gear: ${looted} · offences ${await S.g('window.__game.state.law.record.map(r => r.offence).join(",")')}`);
    await A('setWanted(0)');
    // 5. aim a gun at people -> hands up
    await S.g('window.__game.state.inventory.held = "handgun"');
    await S.page.waitForTimeout(3000);
    let ws = [];
    for (let i = 0; i < 20 && !ws.length; i++) {
      const far = (await S.g('window.__game.walkersNear(80)')).filter((w) => w.state === 'walk' || w.state === 'idle');
      if (far.length) { await S.g(`window.__game.teleport(${far[0].x + 6}, ${far[0].y + 6})`); await S.page.waitForTimeout(300); }
      ws = (await S.g('window.__game.walkersNear(18)')).filter((w) => w.state === 'walk' || w.state === 'idle');
      if (!ws.length) await S.page.waitForTimeout(800);
    }
    let handsUp = false;
    if (ws.length) {
      const p = await S.g('window.__game.player');
      await S.g(`window.__game.camYaw = ${Math.atan2(ws[0].y - p.y, ws[0].x - p.x)}`);
      await S.g('window.__game.hold("aim", true)');
      await S.page.waitForTimeout(600);
      handsUp = (await S.g('window.__game.walkersNear(35)')).some((w) => w.state === 'handsup');
      await S.shot('05-hands-up');
      await S.g('window.__game.hold("aim", false)');
    }
    S.note(`people put their hands up at gunpoint: ${handsUp}`);
    await A('setWanted(0)');
    // 6. rob a bank
    await A('setHour(10)');
    const home = await S.g('window.__game.state.home.door');
    const banks = (await S.g('window.__game.pois(["bank"])')).sort((a, b) => Math.hypot(a.x - home.x, a.y - home.y) - Math.hypot(b.x - home.x, b.y - home.y));
    let robbed = false;
    for (const b of banks.slice(0, 6)) {
      await A(`teleport(${b.x}, ${b.y})`);
      await settle(S);
      const e = (await S.g('window.__game.entrances(80)')).find((x) => x.poiKind === 'bank');
      if (!e) continue;
      await S.g(`window.__game.teleport(${e.x}, ${e.y})`);
      await S.page.waitForTimeout(800);
      await pressInteract(S);
      const int = await S.g('window.__game.interior');
      if (!int || int.kind !== 'bank') continue;
      await S.page.waitForTimeout(600);
      await S.shot('06-bank');
      const teller = int.spots.find((x) => x.kind === 'teller');
      await walkTo(S, teller.x, teller.y, 0.5, 10000);
      await S.g('window.__game.state.inventory.held = "handgun"');
      const m0 = await S.g('window.__game.state.player.money');
      await S.page.keyboard.press('KeyV');
      await S.page.waitForTimeout(4500);
      robbed = (await S.g('window.__game.state.player.money')) > m0 + 5000;
      S.note(`bank robbery: +${Math.round((await S.g('window.__game.state.player.money')) - m0)} dollarz, wanted ${await S.g('window.__game.state.law.wanted')}`);
      await S.shot('07-robbery');
      break;
    }
    const ok = nightCrowd < dayCrowd && !!met1 && hosp?.kind === 'hospital' && discharged && bm?.known && led && sold && bought && punched && looted && handsUp && robbed;
    S.note(`RESULT night: ${ok ? 'PASS' : 'FAIL'}`);
    return finish(S, ok);
  },

  /** M5 — the world responds: good deeds + gossip, speed cameras, the postie, fines -> warrant, court, community service, odd jobs. */
  async citizen() {
    const S = await session('citizen');
    await newLife(S, 'Melbourne', 'Casey Citizen');
    await goOutside(S);
    const G = (e) => S.g(`window.__game.${e}`);
    const A = (code) => S.g(`window.__game.admin().${code}`);
    const goTo = async (x, y) => { await S.g(`window.__game.teleport(${x}, ${y})`); await S.page.waitForTimeout(600); };
    const spot = async (re) => (await G('deeds')).spots.find((s) => re.test(s.label));
    const near = (list, p) => [...list].sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y));
    /** stand at the front door of the nearest POI of a kind; returns the door */
    const toPoiDoor = async (kind, want) => {
      const p = await G('player');
      for (const poi of near(await G(`pois(["${kind}"])`), p).slice(0, 4)) {
        await A(`teleport(${poi.x}, ${poi.y})`);
        await settle(S);
        const d = await G(`door(${JSON.stringify(poi)})`);
        if (!d) continue;
        await goTo(d.x, d.y);
        await S.page.waitForTimeout(700);
        if (!want || (await G('prompts')).some((t) => want.test(t))) return d;
      }
      return null;
    };
    await A('setHour(11)');
    await settle(S);
    await S.page.waitForTimeout(3000);

    // 1. good deeds -> gossip -> reputation
    await G('spawnDeed("wallet")');
    const w = await spot(/Pick up the wallet/);
    if (w) { await goTo(w.x + 0.5, w.y); await pressInteract(S); }
    const owner = await spot(/Return the wallet/);
    await S.page.waitForTimeout(500);
    await S.shot('01-wallet-found');
    if (owner) { await goTo(owner.x, owner.y); await settle(S); await pressInteract(S); }
    // back to a street with people on it
    const home0 = await G('state.home.door');
    await goTo(home0.x + Math.cos(home0.face) * 4, home0.y + Math.sin(home0.face) * 4);
    await settle(S);
    for (let i = 0; i < 20 && (await G('walkersNear(18)')).length < 2; i++) await S.page.waitForTimeout(1000);
    S.note(`pedestrians nearby: ${(await G('walkersNear(18)')).length} within 18 m, ${(await G('walkersNear(80)')).length} within 80 m, crowd ${await G('crowd')}`);
    let tripped = false;
    for (let i = 0; i < 10 && !tripped; i++) { tripped = await G('spawnDeed("trip")'); if (!tripped) await S.page.waitForTimeout(1500); }
    const t = await spot(/Help them up/);
    if (t) { await goTo(t.x + 1, t.y); await S.shot('02-someone-tripped'); await pressInteract(S); }
    let tour = false;
    for (let i = 0; i < 10 && !tour; i++) { tour = await G('spawnDeed("tourist")'); if (!tour) await S.page.waitForTimeout(1500); }
    S.note(`events: someone tripped ${tripped}, lost tourist ${tour}`);
    const tt = (await G('deeds')).tourist;
    const ts = await spot(/Point the way/);
    if (tt && ts) {
      await goTo(ts.x + 1.2, ts.y);
      const p = await G('player');
      await G(`camYaw = ${Math.atan2(tt.y - p.y, tt.x - p.x)}`);
      await S.page.waitForTimeout(400);
      await S.shot('03-lost-tourist');
      await pressInteract(S);
    }
    const vol = await toPoiDoor('worship', /Volunteer/);
    if (vol) await pressInteract(S);
    const done = (await G('deeds')).done;
    await G('advance(240)');
    const ppl = await G('people');
    S.note(`good deeds ${JSON.stringify(done)}, volunteered ${!!vol}; the city: score ${ppl.score}, fame ${ppl.fame}%, tier ${ppl.tier}, rumours ${JSON.stringify(ppl.rumours)}`);
    const deedsOk = (done.wallet_returned ?? 0) + (done.helped_up ?? 0) + (done.directions ?? 0) >= 2 && !!vol && ppl.score > 0;
    // what people say: wait among pedestrians for a speech bubble (famous enough that strangers talk)
    const home = await G('state.home.door');
    await goTo(home.x + Math.cos(home.face) * 4, home.y + Math.sin(home.face) * 4);
    await settle(S);
    let heard = (await G('chatter')).heard;
    const h0 = heard;
    for (let i = 0; i < 50 && heard === h0; i++) {
      if (i % 5 === 0) {
        await G('spawnWalker()');
        const p = await G('player');
        const w = near(await G('walkersNear(14)'), p)[0];
        if (w) await G(`camYaw = ${Math.atan2(w.y - p.y, w.x - p.x)}`);
      }
      await S.page.waitForTimeout(1000);
      heard = (await G('chatter')).heard;
      if (i === 20) await A('setReputation(80, 70)');
    }
    const said = (await G('chatter')).last;
    await S.shot('04-speech-bubble');
    S.note(`a passer-by said: ${JSON.stringify(said)} (tier now ${(await G('people')).tier})`);
    await G('togglePhone("feed")');
    await S.page.waitForTimeout(800);
    await S.shot('05-chirp-feed');
    const feedN = (await G('people')).feed;
    await G('togglePhone()');

    // 2. speed camera -> infringement notice + demerit points
    await A('giveLicence()');
    let cam = null;
    for (const [x, y] of [[null, null], [0, 0], [600, 0], [0, 600], [-600, 0], [0, -600], [900, 900]]) {
      if (x != null) { await A(`teleport(${x}, ${y})`); await settle(S); }
      cam = (await G('cameras(700)'))[0];
      if (cam) break;
    }
    let flashed = false;
    if (cam) {
      const a = cam.angle, rx = cam.x + Math.sin(a) * 5, ry = cam.y - Math.cos(a) * 5;
      const sx = rx - Math.cos(a) * 40, sy = ry - Math.sin(a) * 40;
      await A(`teleport(${sx + Math.sin(a) * 3}, ${sy - Math.cos(a) * 3})`);
      await settle(S);
      const id = await G(`giveCar(${sx}, ${sy}, ${a})`);
      await S.page.waitForTimeout(800);
      await G(`enterCar(${id})`);
      await S.page.waitForTimeout(1500);
      const n0 = (await G('court()')).notices.length;
      await G(`carGo(${sx}, ${sy}, ${a}, ${(cam.limit + 24) / 3.6})`);
      await S.page.keyboard.down('KeyW');
      for (let i = 0; i < 80 && !flashed; i++) { await S.page.waitForTimeout(150); flashed = (await G('court()')).notices.length > n0; }
      await S.page.keyboard.up('KeyW');
      await S.page.waitForTimeout(200);
      await S.shot('06-speed-camera-flash');
      await S.page.keyboard.down('Space'); await S.page.waitForTimeout(2500); await S.page.keyboard.up('Space');
      await G('press("interact")');
      await S.page.waitForTimeout(1500);
    }
    S.note(`speed camera ${cam ? `at ${Math.round(cam.x)},${Math.round(cam.y)} (${cam.limit} zone)` : 'not found'}: flashed + notice ${flashed} ${JSON.stringify((await G('court()')).notices.slice(-1))}, demerits ${await G('sim.demeritTotal()')}, licence valid ${await G('sim.licenceValid')}`);

    // 3. the postie: punch them (letters lost -> final notice), then let them deliver the next day
    await A('setHour(9)');
    await goTo(home.x + Math.cos(home.face) * 3, home.y + Math.sin(home.face) * 3);
    await settle(S);
    await A('lawTool("fine")');
    await G('postieNow()');
    let pz = await G('postie');
    for (let i = 0; i < 240 && pz.state; i++) {
      const p = await G('player');
      if (Math.hypot(pz.x - p.x, pz.y - p.y) < 25) break;
      await S.page.waitForTimeout(500);
      pz = await G('postie');
    }
    for (let k = 0; k < 4 && pz.state && !pz.intercepted; k++) {
      await goTo(pz.x + 0.8, pz.y);
      if (k === 0) await S.shot('07-postie');
      await G('press("bad")');
      await S.page.waitForTimeout(800);
      pz = await G('postie');
    }
    pz = await G('postie');
    const finalNotice = (await G('state.mail')).some((m) => /^FINAL NOTICE/.test(m.subject));
    S.note(`postie punched: letters lost ${pz.intercepted}, final notice coming: ${finalNotice}`);
    await A('setHour(9)');
    await goTo(home.x + Math.cos(home.face) * 3, home.y + Math.sin(home.face) * 3);
    await settle(S);
    await A('lawTool("fine")');
    const started = await G('postieNow()');
    await S.page.waitForTimeout(1500);
    await G('postieWarp(12)'); // headless frame rates make the full walk take minutes; the walk itself was seen above
    for (let i = 0; i < 200 && (await G('postie')).delivered === 0; i++) await S.page.waitForTimeout(500);
    S.note(`second round started: ${started}`);
    const delivered = (await G('postie')).delivered;
    await S.shot('08-postie-delivered');
    S.note(`next morning the postie delivered ${delivered} letter(s); letterbox now has ${(await G('sim.letterbox()')).length}`);

    // 4. unpaid fines -> reminder -> enforcement -> warrant; broke -> hand yourself in -> community service
    await A('setGod(true)');
    await A('skipDays(60)');
    await A('setGod(false)');
    await S.g('window.__game.state.player.money = 100');
    const warrant = (await G('court()')).warrant;
    S.note(`after 60 days unpaid: warrant ${JSON.stringify(warrant)}, licence valid ${await G('sim.licenceValid')}`);
    const station = await toPoiDoor('police', /Hand yourself in/);
    if (station) await pressInteract(S);
    for (let i = 0; i < 30 && (await G('busy')); i++) await S.page.waitForTimeout(500);
    const afterHandIn = await G('court()');
    S.note(`handed in at a police station: warrant ${JSON.stringify(afterHandIn.warrant)}, community service ${afterHandIn.hours} h`);

    // 5. charged -> court -> legal aid, plead guilty
    await A('setHour(10)');
    await A('lawTool("charge")');
    const cs = await G('court()');
    let verdict = '';
    const cdoor = await toPoiDoor('court', /court hearing/);
    if (cdoor) {
      await pressInteract(S);
      await S.page.waitForTimeout(800);
      await S.shot('09-court');
      await S.page.getByRole('button', { name: /Plead guilty/ }).click();
      await S.page.waitForTimeout(800);
      verdict = (await S.page.locator('#phone').textContent()) ?? '';
      await S.shot('10-verdict');
      await S.page.getByRole('button', { name: /Leave court/ }).click();
    }
    S.note(`court (${cs.case?.court?.name}): ${verdict.replace(/.*The magistrate:/, '').slice(0, 220)}`);

    // 6. community service: litter duty at the court
    await A('setHour(10)');
    const h1 = (await G('court()')).hours;
    let served = 0;
    if (h1 > 0 && (await toPoiDoor('court', /community service/))) {
      await pressInteract(S);
      for (let i = 0; i < 8; i++) {
        const pc = await spot(/community service/);
        if (!pc) break;
        await goTo(pc.x, pc.y);
        if (i === 0) await S.shot('11-community-service');
        await pressInteract(S);
      }
      served = h1 - (await G('court()')).hours;
    }
    S.note(`community service: ${h1} h owed, served ${served.toFixed(1)} h`);

    // 7. an odd job
    await A('setHour(11)');
    await goTo(home.x + Math.cos(home.face) * 3, home.y + Math.sin(home.face) * 3);
    await settle(S);
    const gigs = await G('gigs()');
    let gigDone = false;
    const gi = Math.max(0, gigs.findIndex((g) => g.kind === 'groceries'));
    if (gigs.length) {
      const g = gigs[gi];
      S.note(await G(`acceptGig(${gi})`));
      if (g.pickup) { await goTo(g.pickup.x, g.pickup.y); await settle(S); await pressInteract(S); }
      await goTo(g.dropoff.x, g.dropoff.y);
      await settle(S);
      await S.shot('12-odd-job');
      await pressInteract(S);
      for (let i = 0; i < 20 && (await G('busy')); i++) await S.page.waitForTimeout(500);
      gigDone = ((await G('deeds')).done.odd_job ?? 0) > 0;
      S.note(`odd job "${g.title}" (${g.pay} dollarz): done ${gigDone}`);
    }
    const ok = deedsOk && heard > h0 && feedN > 0 && flashed && pz.intercepted > 0 && finalNotice && delivered > 0 && !!warrant && !!station && !afterHandIn.warrant && afterHandIn.hours > 0 && /sentences you/.test(verdict) && served > 0 && gigDone;
    S.note(`RESULT citizen: ${ok ? 'PASS' : 'FAIL'}`);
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
