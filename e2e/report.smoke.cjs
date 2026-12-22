/*
 * A real event, measured: two people stand together and talk (a made-up voice, as
 * the browser's fake microphone only blips and nobody counts as speaking), one leaves and rates it, and the organiser's report says so.
 * Needs the API, vite and LiveKit:
 *   BASE_URL=http://localhost:5173 node e2e/report.smoke.cjs
 */
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const check = (ok, msg) => {
  if (!ok) throw new Error(`Check failed: ${msg}`);
  console.log('ok -', msg);
};

/** Ten seconds of a buzzy, syllable-shaped voice as a WAV file. */
function voice() {
  const rate = 48000;
  const n = rate * 10;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    phase += (2 * Math.PI * (130 + 25 * Math.sin(t * 5))) / rate;
    let v = 0;
    for (let h = 1; h <= 20; h++) v += Math.sin(phase * h) / h;
    buf.writeInt16LE(Math.round(v * 9000 * (0.55 + 0.45 * Math.sin(t * 25))), 44 + i * 2);
  }
  const file = path.join(os.tmpdir(), 'mingle-voice.wav');
  fs.writeFileSync(file, buf);
  return file;
}

(async () => {
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${voice()}`, '--use-fake-ui-for-media-stream', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const mk = async () => {
    const page = await (await browser.newContext({ permissions: ['camera', 'microphone'], viewport: { width: 900, height: 600 } })).newPage();
    page.on('pageerror', (e) => console.log('page error:', e.message));
    return page;
  };
  const host = await mk();
  const guest = await mk();
  const api = (page, url, body) => page.evaluate(async ([u, b]) => {
    const r = await fetch(`/api${u}`, b ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) } : {});
    return r.status === 204 ? null : r.json();
  }, [url, body]);

  await host.goto(BASE);
  const { orgId } = await api(host, '/auth/signup', { email: `report.${Date.now()}@example.com`, password: 'correct horse battery', name: 'Rae Porter' });
  const { meeting } = await api(host, `/orgs/${orgId}/meetings`, { title: 'Measured mixer' });
  const enter = async (page, name, button) => {
    await page.goto(`${BASE}/m/${meeting.code}`);
    await page.waitForSelector('.studio');
    if (name) await page.fill('input[placeholder*="name tag"]', name);
    await page.click(`button:has-text("${button}")`);
    await page.waitForFunction(() => window.__mingleWorld && document.querySelector('.hud-pause'), null, { timeout: 40000 });
    await page.click('.hud-pause', { position: { x: 5, y: 5 } });
  };
  await enter(host, null, 'Open the venue');
  await enter(guest, 'Gail Guest', 'Enter the venue');
  await guest.waitForFunction(() => window.__mingleWorld.remoteIds().length === 1, null, { timeout: 20000 });
  await guest.evaluate(() => window.__mingleWorld.teleportTo(window.__mingleWorld.remoteIds()[0]));
  for (let i = 0; i < 7; i++) {
    await guest.waitForTimeout(10_000);
    if (process.env.DEBUG) console.log(await guest.evaluate(() => { const w = window.__mingleWorld; const id = w.remoteIds()[0]; const r = w.remotePosition?.(id); return JSON.stringify({ pos: w.pos, r, zone: w.localZone, rz: id && w.zoneOf(id), mic: document.querySelector('.hud-btn')?.textContent, recap: null }); }));
  }
  await guest.evaluate(() => [...document.querySelectorAll('.hud-btn.leave')].at(-1).click());
  await guest.waitForSelector('.recap');
  if (process.env.DEBUG) console.log(await guest.textContent('.recap'));
  check((await guest.textContent('.recap-tally')).includes('Good conversations1'), 'the scorecard counts one good conversation');
  await guest.click('.rate .btn:has-text("Yes")');
  await guest.fill('.rate textarea', 'Met Rae.');
  await guest.click('.rate button:has-text("Send")');
  await guest.waitForSelector('text=Thank you');
  await host.waitForTimeout(1500);
  const { report, level } = await api(host, `/meetings/${meeting.code}/report`);
  console.log(JSON.stringify(report));
  check(level === 'headline', 'a free organiser gets the headline numbers');
  check(report.attendees === 2 && report.conversations === 1 && report.metEach === 1, 'two people, one conversation');
  check(report.ratings.yes === 1, 'the rating arrived');
  await browser.close();
  console.log('All good');
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
