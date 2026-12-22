/*
 * A first-time visitor's path through the solo demo, on a laptop and a phone:
 * in with one tap, every challenge done, scorecard, rating. Only needs vite:
 *   BASE_URL=http://localhost:5173 node e2e/demo.smoke.cjs
 * SHOTS=/some/dir keeps screenshots.
 */
const { chromium, devices } = require('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:5173';
const SHOTS = process.env.SHOTS;

let failed = 0;
async function run(browser, label, context, touch) {
  const check = (name, ok) => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${label}: ${name}`);
    if (!ok) failed++;
  };
  const ctx = await browser.newContext(context);
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  const posted = [];
  await ctx.route('**/api/pulse', (r) => (posted.push(r.request().postDataJSON().step), r.fulfill({ status: 204 })));
  await ctx.route('**/api/feedback', (r) => (posted.push(r.request().postDataJSON()), r.fulfill({ status: 204 })));
  const shot = async (n) => SHOTS && (await p.screenshot({ path: `${SHOTS}/${label}-${n}.png` }));

  await p.goto(`${BASE}/play?ref=smoke`);
  const enter = p.locator('button:has-text("Enter the venue")');
  await enter.waitFor();
  await p.waitForTimeout(800);
  await shot('1-door');
  const box = await enter.boundingBox();
  const view = p.viewportSize();
  check('the way in is on the first screen', Boolean(box) && box.y + box.height <= view.height);
  check('a name is already filled in', (await p.inputValue('input[placeholder*="name tag"]')).length > 2);
  await enter.click();
  await p.waitForSelector('.hud-pause');
  await p.waitForTimeout(1200);
  await shot('2-welcome');
  await p.locator('.pause-card .btn-primary').click();
  await p.waitForSelector('.challenge');
  const w = (fn, arg) => p.evaluate(fn, arg);
  const done = (n) => p.waitForFunction((k) => document.querySelector('.challenge-done') || document.querySelector('.challenge-head')?.textContent.includes(`${k}/6`), n, { timeout: 20000 }).then(() => true, () => false);

  // Next to a wandering bot, looking at it. Keep trying: they walk about.
  await w(() => {
    const world = window.__mingleWorld;
    window.__near = () => {
      const lobby = world.remoteIds().filter((id) => world.zoneOf(id) === 'lobby' || world.venue.kindOf(world.zoneOf(id)) === 'networking');
      for (const id of lobby) if (world.teleportTo(id)) return id;
      return null;
    };
    window.__near();
  });
  check('a bot stops to say hello', await done(1));
  await p.waitForTimeout(1500);
  await shot('3-hello');
  if (touch) await p.locator('.challenge .btn:has-text("Swap cards")').click();
  else await p.keyboard.press('KeyE');
  check('cards swapped', await done(2));
  // Aim by hand and fire until three land.
  for (let i = 0; i < 40; i++) {
    const n = await w(() => {
      const world = window.__mingleWorld;
      const id = world.nearest(6);
      if (!id) return void window.__near();
      const b = world.remotePosition(id);
      world.yaw = Math.atan2(-(b.x - world.pos.x), -(b.z - world.pos.z));
      world.pitch = -0.05;
      world.fire();
    });
    await p.waitForTimeout(350);
    if (await p.evaluate(() => document.querySelector('.challenge-head')?.textContent.includes('3/6'))) break;
  }
  check('three confetti shots landed', await done(3));
  await w(() => window.__mingleWorld.teleport(0, -8, 0));
  check('keynote found', await done(4));
  await w(() => {
    const world = window.__mingleWorld;
    const s = world.venue.stage.rect;
    for (let x = s.minX + 1; x < s.maxX; x += 0.7) for (let z = s.minZ + 1; z < s.maxZ; z += 0.7) if (world.venue.zoneAt(x, z, world.venue.stage.top) === 'stage' && world.teleport(x, z, Math.PI)) return;
  });
  check('on stage', await done(5));
  await p.waitForTimeout(900);
  await shot('4-stage');
  await w(() => {
    const world = window.__mingleWorld;
    const at = world.venue.waypoints.map((v) => v).sort((a, b) => Math.hypot(b.x, b.y - 28.7) + Math.abs(b.x) - Math.hypot(a.x, a.y - 28.7) - Math.abs(a.x))[0];
    world.teleport(at.x, at.y + 1, 0);
  });
  await p.waitForSelector('.challenge-done', { timeout: 15000 }).catch(() => {});
  check('the golden telly finishes the list', await p.isVisible('.challenge-done'));
  await p.waitForTimeout(1200);
  await shot('5-finale');
  // The mouse is looking around on a laptop, so there's a key for it.
  if (touch) await p.click('text=See your scorecard');
  else await p.keyboard.press('KeyG');
  await p.waitForSelector('.recap-poster');
  await p.waitForTimeout(2400);
  await shot('6-recap');
  check('scorecard adds up', (await p.textContent('.recap-tally')).includes('6 of 6'));
  await p.click('.rate .btn:has-text("Yes")');
  await p.fill('.rate textarea', 'The golden telly');
  await p.click('.rate button:has-text("Send")');
  await p.waitForSelector('text=Thank you');
  check('rating sent with where they came from', posted.some((x) => x.rating === 3 && x.source === 'smoke' && x.comment === 'The golden telly'));
  check('each step counted once', ['visit', 'demo_open', 'demo_enter', 'demo_quest', 'demo_done', 'recap'].every((s) => posted.filter((x) => x === s).length === 1));
  if (SHOTS) {
    const png = await p.evaluate(() => document.querySelector('.recap-poster').toDataURL());
    require('fs').writeFileSync(`${SHOTS}/${label}-poster.png`, Buffer.from(png.split(',')[1], 'base64'));
  }
  await p.click('text=Play again');
  check('can play again', await enter.waitFor({ timeout: 5000 }).then(() => true, () => false));
  check('no page errors', errors.length === 0);
  if (errors.length) console.log(errors);
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const both = [run(browser, 'laptop', { viewport: { width: 1280, height: 720 } }, false), run(browser, 'phone', devices['iPhone 13'], true)];
  for (const r of await Promise.allSettled(both)) if (r.status === 'rejected') { console.log('FAIL', r.reason.message); failed++; }
  await browser.close();
  console.log(failed ? `${failed} failed` : 'demo checks passed');
  process.exit(failed ? 1 : 0);
})();
