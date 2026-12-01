const os = require('node:os');
const { chromium } = require('playwright');
// Load test: fill a live event with headless "bot" attendees that walk around with fake
// cameras and microphones, while one observer browser measures what a real attendee sees.
//
//   EVENT_URL=https://mingle.example.com/m/abc-defg-hij BOTS=20 node e2e/load.cjs
//
// Settings (environment variables):
//   EVENT_URL      the event's invite link (guests must be allowed; turn the door queue off)
//   BOTS           how many bots (default 10)
//   PER_BROWSER    bots per Chromium process (default 10)
//   MINUTES        how long to run once everyone is in (default 3)
//   CAMERA=0       bots join with cameras off (much lighter; tests movement and audio only)
//   RAMP_MS        gap between bots joining (default 1500)
//
// Each bot is a full browser tab, so a laptop manages roughly 10 to 25. Run the bots from a
// different machine to the server (or several machines at once) so they don't steal its CPU.
const EVENT_URL = process.env.EVENT_URL;
const BOTS = Number(process.env.BOTS ?? 10);
const PER_BROWSER = Number(process.env.PER_BROWSER ?? 10);
const MINUTES = Number(process.env.MINUTES ?? 3);
const CAMERA = process.env.CAMERA !== '0';
const RAMP_MS = Number(process.env.RAMP_MS ?? 1500);

if (!EVENT_URL || !/\/m\/[a-z]{3}-[a-z]{4}-[a-z]{3}/.test(EVENT_URL)) {
  console.error('Set EVENT_URL to an event link, e.g. EVENT_URL=http://localhost:3000/m/abc-defg-hij');
  process.exit(1);
}

const ARGS = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required', '--mute-audio'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (xs, p) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))] : NaN);

async function join(browser, name, { camera }) {
  const ctx = await browser.newContext({ permissions: ['camera', 'microphone'], viewport: { width: 960, height: 600 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(60000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const t0 = Date.now();
  await page.goto(EVENT_URL);
  await page.waitForSelector('.studio');
  await page.getByLabel('Your name').fill(name);
  if (!camera) {
    const cam = page.locator('button:has-text("Camera on")');
    if (await cam.count()) await cam.click();
  }
  await page.click('button:has-text("Enter the venue")');
  await page.waitForSelector('.world-canvas', { timeout: 45000 });
  await page.waitForFunction(() => window.__mingleSession?.room?.state === 'connected', null, { timeout: 45000 });
  return { page, ctx, errors, joinMs: Date.now() - t0 };
}

/** Wander between random spots in the lobby and auditorium, sometimes chatting or waving. */
async function wander(page, i) {
  await page.evaluate((seed) => {
    const w = window.__mingleWorld;
    const s = window.__mingleSession;
    let n = seed;
    const rand = () => ((n = (n * 9301 + 49297) % 233280) / 233280);
    window.__botTimer = setInterval(() => {
      const inHall = rand() < 0.35;
      w.pos.set((rand() - 0.5) * 16, 0, inHall ? -4 - rand() * 12 : 4 + rand() * 12);
      w.yaw = rand() * Math.PI * 2;
      if (rand() < 0.08) s.chat(`hello from bot ${seed}`);
      if (rand() < 0.1) s.emote('👋');
    }, 2500 + rand() * 2500);
  }, i + 1);
}

(async () => {
  console.log(`Load test: ${BOTS} bots (${CAMERA ? 'cameras on' : 'cameras off'}) for ${MINUTES} min on ${EVENT_URL}`);
  const browsers = [];
  const bots = [];
  let failures = 0;
  const observerBrowser = await chromium.launch({ args: ARGS });
  const observer = await join(observerBrowser, 'Load observer', { camera: true });
  console.log(`observer joined in ${observer.joinMs} ms`);

  for (let i = 0; i < BOTS; i++) {
    if (i % PER_BROWSER === 0) browsers.push(await chromium.launch({ args: ARGS }));
    try {
      const bot = await join(browsers[browsers.length - 1], `Bot ${i + 1}`, { camera: CAMERA });
      await wander(bot.page, i);
      bots.push(bot);
      console.log(`bot ${i + 1} joined in ${bot.joinMs} ms (load ${os.loadavg()[0].toFixed(1)})`);
    } catch (err) {
      failures++;
      console.log(`bot ${i + 1} failed to join: ${err.message.split('\n')[0]}`);
    }
    await sleep(RAMP_MS);
  }

  // Measure the observer's frame rate and what it receives, once a second.
  await observer.page.evaluate(() => {
    window.__frames = 0;
    const tick = () => {
      window.__frames++;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const fps = [];
  const seen = [];
  const end = Date.now() + MINUTES * 60_000;
  let last = await observer.page.evaluate(() => window.__frames);
  while (Date.now() < end) {
    await sleep(1000);
    const now = await observer.page.evaluate(() => ({ frames: window.__frames, remotes: window.__mingleWorld.remoteIds().length, room: window.__mingleSession.room.remoteParticipants.size }));
    fps.push(now.frames - last);
    seen.push(now.remotes);
    last = now.frames;
    if (fps.length % 15 === 0) console.log(`  ${fps.length}s: observer ${fps.at(-1)} fps, sees ${now.remotes} avatars, ${now.room} in the room`);
  }
  const stillIn = await Promise.all(bots.map((b) => b.page.evaluate(() => window.__mingleSession?.room?.state === 'connected').catch(() => false)));
  const joinTimes = bots.map((b) => b.joinMs);
  const pageErrors = [observer, ...bots].reduce((n, b) => n + b.errors.length, 0);

  console.log('\nResults');
  console.log(`  bots joined:          ${bots.length}/${BOTS} (${failures} failed)`);
  console.log(`  still connected:      ${stillIn.filter(Boolean).length}/${bots.length}`);
  console.log(`  join time:            median ${pct(joinTimes, 50)} ms, p95 ${pct(joinTimes, 95)} ms`);
  console.log(`  observer frame rate:  median ${pct(fps, 50)} fps, worst 5% ${pct(fps, 5)} fps (headless, software 3D: compare runs, not absolute numbers)`);
  console.log(`  avatars seen:         ${Math.max(...seen, 0)} at most`);
  console.log(`  page errors:          ${pageErrors}`);
  for (const b of [observer, ...bots]) for (const e of b.errors.slice(0, 3)) console.log(`    ${e}`);

  for (const b of browsers) await b.close();
  await observerBrowser.close();
  process.exit(failures || stillIn.some((x) => !x) ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
