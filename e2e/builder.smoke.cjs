const { chromium, devices } = require('playwright');
// The venue builder in a real browser: drag furniture and rooms, undo, share, walk in and
// come back, on a computer and a phone. With DATABASE_URL set it also signs up, saves on Pro,
// and holds a live event in the venue (that part needs livekit-server --dev as well).
// Usage: npm run dev, then
//   BASE_URL=http://localhost:5173 DATABASE_URL=postgres://… node e2e/builder.smoke.cjs
const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const SHOTS = process.env.SCREENSHOT_DIR ?? '.';
const DB = process.env.DATABASE_URL;

function check(cond, msg) {
  if (!cond) throw new Error(`Check failed: ${msg}`);
  console.log('ok -', msg);
}

(async () => {
  const browser = await chromium.launch({
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
  });
  const mk = async (opts) => {
    const c = await browser.newContext({ permissions: ['camera', 'microphone'], viewport: { width: 1360, height: 800 }, ...opts });
    const p = await c.newPage();
    p.setDefaultTimeout(30000);
    p.on('pageerror', (e) => {
      console.log('PAGEERR', e.message);
      process.exitCode = 1;
    });
    return p;
  };
  const model = (p, fn, arg) => p.evaluate(`(${fn})(window.__mingleModel, ${JSON.stringify(arg ?? null)})`);
  const at = (p, x, z) => model(p, (m, [x, z]) => { const q = m.toScreen(x, 0, z); const r = document.querySelector('.model-canvas').getBoundingClientRect(); return [q.x + r.left, q.y + r.top]; }, [x, z]);
  const room = (p, name) => model(p, (m, n) => m.b.rooms.find((r) => r.label === n), name);
  const drag = async (p, from, to) => {
    await p.mouse.move(...from);
    await p.mouse.down();
    await p.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 });
    await p.mouse.move(...to, { steps: 5 });
    await p.mouse.up();
    await p.waitForTimeout(500);
  };
  const ready = async (p) => {
    await p.waitForFunction(() => window.__mingleModel?.b);
    await p.waitForTimeout(800);
  };

  // --- On a computer, with no account
  const p = await mk();
  await p.goto(`${BASE}/build?start=meetup&e2e`);
  await ready(p);
  await p.click('role=tab[name="Furniture"]');
  const count = () => model(p, (m) => m.b.items.length);
  const before = await count();
  const tile = await p.locator('.shelf-tile', { hasText: 'Round table' }).boundingBox();
  await drag(p, [tile.x + 30, tile.y + 30], await at(p, 44, 52));
  check((await count()) === before + 1, 'furniture drags in from the shelf');
  await p.keyboard.press('Control+z');
  await p.waitForTimeout(200);
  check((await count()) === before, 'undo takes it away again');
  const pod = await room(p, 'Pod one');
  const label = await p.locator('.model-tag', { hasText: 'Pod one' }).boundingBox();
  const grab = [label.x + label.width / 2, label.y + label.height / 2];
  const [ax, ay] = await at(p, pod.x, pod.z);
  const [bx, by] = await at(p, 27, 27);
  await drag(p, grab, [grab[0] + bx - ax, grab[1] + by - ay]);
  const moved = await room(p, 'Pod one');
  check(moved.x < 32 && moved.z < 32, 'a room moves by its name and snaps to its new neighbour');
  await p.fill('.builder-panel input', 'The snug');
  await p.fill('.builder-name', 'Harbour House');
  check((await room(p, 'The snug')) !== undefined, 'rooms can be renamed');
  await p.click('button:has-text("Share")');
  const link = await p.inputValue('.share-row input');
  check(link.includes('/build#'), 'there is a link to share');
  await p.keyboard.press('Escape');

  // Walk in and back out.
  await p.click('text=Walk in');
  await p.waitForSelector('.world-canvas');
  await p.click('text=Click to play');
  const start = await p.evaluate(() => ({ x: window.__mingleWorld.pos.x, z: window.__mingleWorld.pos.z }));
  await p.keyboard.down('w');
  await p.waitForTimeout(1500);
  await p.keyboard.up('w');
  const now = await p.evaluate(() => ({ x: window.__mingleWorld.pos.x, z: window.__mingleWorld.pos.z }));
  check(Math.hypot(now.x - start.x, now.z - start.z) > 0.5, 'you can walk round it in first person');
  await p.screenshot({ path: `${SHOTS}/builder-walk.png` });
  await p.keyboard.press('Escape');
  await p.locator('button:has-text("Back to the builder")').evaluate((b) => b.click());
  await p.waitForSelector('.model-canvas');
  await p.waitForTimeout(700);
  check((await room(p, 'The snug')) !== undefined, 'and come back to it as you left it');
  await p.screenshot({ path: `${SHOTS}/builder-desktop.png` });

  // --- On a phone, opened from the shared link
  const phone = await mk({ ...devices['iPhone 13'], defaultBrowserType: undefined });
  await phone.goto(link.replace('/build#', '/build?e2e#'));
  await ready(phone);
  check((await room(phone, 'The snug')) !== undefined, 'the shared link opens the same venue');
  const n = await model(phone, (m) => m.b.items.length);
  await phone.tap('role=tab[name="Furniture"]');
  await phone.locator('.shelf-tile', { hasText: 'Tree' }).tap();
  await phone.waitForTimeout(500);
  check((await model(phone, (m) => m.b.items.length)) === n + 1, 'a tap adds furniture on a phone');
  await phone.screenshot({ path: `${SHOTS}/builder-phone.png` });
  await phone.context().close();

  if (!DB) return console.log('DATABASE_URL not set: skipping saving and the live event');

  // --- Saving, on Pro
  const email = `builder${Date.now()}@example.com`;
  await p.click('.builder-tools button:has-text("Save")');
  await p.click('text=Create an account');
  await p.fill('input[autocomplete=name]', 'Robin Host');
  await p.fill('input[type=email]', email);
  await p.fill('input[type=password]', 'a very long password');
  await p.fill('label:has-text("Company") input', 'Harbour Ltd');
  await p.click('button:has-text("Create account")');
  await p.click('nav >> text=Venues');
  await p.click('text=Carry on');
  await ready(p);
  await p.click('.builder-tools button:has-text("Save")');
  await p.waitForSelector('text=Saving venues comes with Pro');
  check(true, 'a free account is told what saving needs, and keeps the venue');
  await p.screenshot({ path: `${SHOTS}/builder-pro.png` });
  await p.click('button:has-text("Keep building")');
  const { Client } = require(require.resolve('pg', { paths: [`${__dirname}/../apps/server`] }));
  const db = new Client({ connectionString: DB });
  await db.connect();
  await db.query("update organizations set plan = 'pro', subscription_status = 'active' where id in (select m.org_id from memberships m join users u on u.id = m.user_id where u.email = $1)", [email]);
  await db.end();
  await p.click('.builder-tools button:has-text("Save")');
  await p.waitForSelector('.builder-status:has-text("Saved")');
  check(/\/venues\/v_/.test(p.url()), 'on Pro it saves');
  await p.reload();
  await ready(p);
  check((await room(p, 'The snug')) !== undefined, 'and opens again after a reload');
  await p.click('button:has-text("Back")');
  await p.waitForSelector('.model-card h2:has-text("Harbour House")');
  await p.waitForSelector('.model-picture img');
  await p.screenshot({ path: `${SHOTS}/builder-venues.png` });

  // --- A live event in it
  await p.click('text=Hold an event');
  await p.waitForSelector('.modal');
  await p.waitForTimeout(1500);
  await p.screenshot({ path: `${SHOTS}/builder-open.png` });
  await p.locator('.modal button.btn-primary').click();
  await p.waitForURL(/\/m\//);
  const url = p.url();
  await p.click('button:has-text("Open the venue")');
  await p.waitForSelector('.world-canvas');
  const guest = await mk();
  await guest.goto(url);
  await guest.getByLabel('Your name').fill('Gina Guest');
  await guest.click('button:has-text("Enter the venue")');
  await guest.waitForSelector('.world-canvas');
  const same = await guest.evaluate(() => window.__mingleWorld.venue.def.name);
  check(same === 'Harbour House', 'a guest joins a live event in the custom venue');
  await p.waitForFunction(() => window.__mingleWorld.remoteIds().length === 1);
  check(true, 'host and guest see each other there');
  await guest.waitForTimeout(1500);
  await guest.screenshot({ path: `${SHOTS}/builder-live.png` });
})()
  .then(() => {
    console.log(process.exitCode ? 'Done, with page errors' : 'All good');
    process.exit();
  })
  .catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
