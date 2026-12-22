const { chromium } = require('playwright');
// Trust and safety in a live venue: block, report, the host's report list and ban, plus
// the forgotten-password email flow. Needs the same setup as venue.smoke.cjs, with the API
// log at API_LOG (emails are written there when SMTP_URL is not set).
// The API needs OPERATOR_NAME="Test Operator".
//   BASE_URL=http://localhost:5173 API_LOG=/tmp/api.log node e2e/safety.smoke.cjs
const fs = require('node:fs');
const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const SHOTS = process.env.SCREENSHOT_DIR ?? '.';
const API_LOG = process.env.API_LOG;

/** Close the first-run help card if it is showing, then open the People panel. */
async function openPeople(page) {
  if (await page.isVisible('.hud-pause')) await page.click('.hud-pause', { position: { x: 5, y: 5 } });
  if (!(await page.isVisible('aside[aria-label="People"]'))) await page.click('button[title="People (Tab)"]');
  await page.waitForSelector('aside[aria-label="People"]');
}

function check(cond, msg) {
  if (!cond) throw new Error(`Check failed: ${msg}`);
  console.log('ok -', msg);
}

(async () => {
  const browser = await chromium.launch({
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
  });
  const mk = async () => {
    const c = await browser.newContext({ permissions: ['camera', 'microphone'], viewport: { width: 1200, height: 760 } });
    const p = await c.newPage();
    p.setDefaultTimeout(60000);
    p.on('pageerror', (e) => console.log('PAGEERR', e.message));
    return p;
  };

  const host = await mk();
  const email = `host${Date.now()}@example.com`;
  await host.goto(BASE + '/signup');
  await host.fill('input[autocomplete=name]', 'Hana Host');
  await host.fill('input[type=email]', email);
  await host.fill('input[type=password]', 'a very long password');
  await host.click('button:has-text("Create account")');
  await host.waitForSelector('text=Open a venue now');
  check(await host.isVisible('.verify-banner'), 'new accounts are asked to confirm their email');
  await host.click('text=Open a venue now');
  await host.click('.modal button:has-text("Open The Atrium")');
  await host.waitForURL(/\/m\//);
  const url = host.url();
  await host.waitForSelector('.studio');
  check(await host.isVisible('a[href="/conduct"]'), 'pre-join links the code of conduct');
  await host.click('button:has-text("Open the venue")');
  await host.waitForSelector('.world-canvas', { timeout: 30000 });

  const guest = await mk();
  await guest.goto(url);
  await guest.waitForSelector('.studio');
  await guest.getByLabel('Your name').fill('Rude Guest');
  await guest.click('button:has-text("Enter the venue")');
  await guest.waitForSelector('.world-canvas', { timeout: 30000 });
  await guest.waitForFunction(() => window.__mingleWorld?.remoteIds().length > 0, null, { timeout: 30000 });

  // Chat is filtered.
  await guest.evaluate(() => window.__mingleSession.chat('this is shit'));
  await host.waitForFunction(() => document.body.innerText.includes('this is s***'), null, { timeout: 20000 });
  check(true, 'chat is filtered for everyone');

  // Guest blocks the host: the host's avatar disappears for the guest only.
  await openPeople(guest);
  await guest.click('button[aria-label="More for Hana Host"]');
  await guest.click('.person-more button:has-text("Block")');
  const hidden = await guest.evaluate(() => {
    const w = window.__mingleWorld;
    return w.remoteIds().every((id) => !w.getAvatar(id).root.visible);
  });
  check(hidden, 'blocking hides that person');
  await guest.click('.person-more button:has-text("Unblock")');
  check(await guest.evaluate(() => window.__mingleWorld.remoteIds().every((id) => window.__mingleWorld.getAvatar(id).root.visible)), 'unblocking brings them back');

  // Host reports... the other way round: the host reports the guest from the People list.
  await openPeople(host);
  await host.click('button[aria-label="More for Rude Guest"]');
  await host.click('.person-more button:has-text("Report")');
  await host.selectOption('.person-more select', 'spam');
  await host.fill('.person-more textarea', 'Kept posting links');
  await host.click('.person-more button:has-text("Send report")');
  await host.waitForSelector('text=The host and the people who run this server have been told');
  check(true, 'reports can be sent from the People list');
  await host.waitForSelector('.report-note', { timeout: 15000 });
  check((await host.textContent('.report-note')).includes('Rude Guest'), 'the host sees the report');
  await host.screenshot({ path: `${SHOTS}/safety-report.png` });

  // Ban from the report: the guest is removed and can't come back.
  host.once('dialog', (d) => d.accept());
  await host.click('.report-note button:has-text("Ban")');
  await host.waitForFunction(() => window.__mingleWorld.remoteIds().length === 0 || window.__mingleSession.room.remoteParticipants.size === 0, null, { timeout: 20000 });
  check(true, 'banning removes them from the venue');
  await guest.goto(url);
  await guest.waitForSelector('.studio');
  await guest.getByLabel('Your name').fill('Totally New Person');
  await guest.click('button:has-text("Enter the venue")');
  await guest.waitForSelector('text=removed you from this event', { timeout: 20000 });
  check(true, 'a banned guest cannot rejoin from the same browser');

  // Forgotten password: the link arrives (in the log here) and works.
  const anon = await mk();
  await anon.goto(BASE + '/login');
  await anon.click('text=Forgot your password?');
  await anon.fill('input[type=email]', email);
  await anon.click('button:has-text("Email me a link")');
  await anon.waitForSelector('text=we\'ve emailed it a link');
  if (API_LOG) {
    await anon.waitForTimeout(1500);
    const links = fs.readFileSync(API_LOG, 'utf8').match(/http:\/\/localhost:5173\/reset-password\?token=[A-Za-z0-9_-]+/g) ?? [];
    check(links.length > 0, 'the reset link is written to the log when email is not set up');
    await anon.goto(links.at(-1));
    await anon.fill('input[type=password]', 'my new long password');
    await anon.click('button:has-text("Save and sign in")');
    await anon.waitForURL(/\/app/);
    check(true, 'the reset link sets a new password and signs in');
  }
  await anon.goto(BASE + '/privacy');
  await anon.waitForSelector('h1:has-text("Privacy notice")');
  check((await anon.textContent('.legal')).includes('Test Operator'), 'legal pages render with the operator name');
  await anon.screenshot({ path: `${SHOTS}/privacy.png`, fullPage: true });

  await browser.close();
  console.log('All safety checks passed');
})().catch((err) => {
  console.error('FAIL', err);
  process.exit(1);
});
