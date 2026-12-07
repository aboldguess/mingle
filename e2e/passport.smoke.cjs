const { chromium } = require('playwright');
// Chunk 2 end to end: Mingle Passport, a public event page with registration,
// swapping cards in the venue, a guest saving their Passport by email, and the
// same avatar and connections on a second computer.
// Needs the same setup as venue.smoke.cjs, with the API log at API_LOG (emails
// are written there when SMTP_URL is not set):
//   BASE_URL=http://localhost:5173 API_LOG=/tmp/api.log node e2e/passport.smoke.cjs
const fs = require('node:fs');
const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const SHOTS = process.env.SCREENSHOT_DIR ?? '.';
const API_LOG = process.env.API_LOG;
const W = (page, fn, arg) => page.evaluate(fn, arg);

function check(cond, msg) {
  if (!cond) throw new Error(`Check failed: ${msg}`);
  console.log('ok -', msg);
}

async function closeHelp(page) {
  if (await page.isVisible('.hud-pause')) await page.click('.hud-pause', { position: { x: 5, y: 5 } });
}

/** Wait for an email link to appear in the API log. */
async function linkFromLog(pattern, after) {
  for (let i = 0; i < 40; i++) {
    const log = fs.readFileSync(API_LOG, 'utf8').slice(after);
    const links = log.match(pattern) ?? [];
    if (links.length) return links.at(-1);
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`no email link matching ${pattern}`);
}

(async () => {
  if (!API_LOG) throw new Error('Set API_LOG to the API server log file');
  const browser = await chromium.launch({
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
  });
  const mk = async (viewport = { width: 1280, height: 820 }) => {
    const c = await browser.newContext({ permissions: ['camera', 'microphone'], viewport, deviceScaleFactor: 2 });
    const p = await c.newPage();
    p.setDefaultTimeout(60000);
    p.on('pageerror', (e) => console.log('PAGEERR', e.message));
    return p;
  };

  // ----- Computer 1: the organiser sets up their Passport -----
  const host = await mk();
  const email = `hana${Date.now()}@example.com`;
  await host.goto(BASE + '/signup');
  await host.fill('input[autocomplete=name]', 'Hana Host');
  await host.fill('input[type=email]', email);
  await host.fill('input[type=password]', 'a very long password');
  await host.click('button:has-text("Create account")');
  await host.waitForSelector('text=Open a venue now');
  await host.click('nav >> text=Passport');
  await host.waitForSelector('text=Your Mingle Passport');
  await host.selectOption('select:near(:text("Casing"))', 'tomato');
  await host.selectOption('select:near(:text("Telly"))', 'flat');
  await host.getByLabel(/Ask me about/).fill('community events');
  await host.getByLabel(/Here to/).fill('meet founders');
  await host.getByLabel(/Pronouns/).fill('she/her');
  await host.getByLabel(/Business card/).fill('hana@example.com');
  // LinkedIn is optional, checked as you type and tidied when you leave the field.
  await host.getByLabel(/LinkedIn/).fill('https://example.com/hana');
  await host.getByLabel(/Pronouns/).click();
  await host.waitForSelector('text=That isn’t a LinkedIn profile link');
  check(true, 'a non-LinkedIn link is flagged on the Passport');
  await host.locator('.linkedin-field').scrollIntoViewIfNeeded();
  await host.screenshot({ path: `${SHOTS}/linkedin-passport-error.png` });
  await host.getByLabel(/LinkedIn/).fill('uk.linkedin.com/in/hana-host/?trk=public_profile');
  await host.getByLabel(/Pronouns/).click();
  check((await host.getByLabel(/LinkedIn/).inputValue()) === 'https://www.linkedin.com/in/hana-host', 'LinkedIn link tidied to one form');
  check(await host.isVisible('.passport-card :text("in/hana-host")'), 'LinkedIn shows on the Passport card preview');
  await host.waitForSelector('.sync-synced', { timeout: 10000 });
  await host.waitForTimeout(1200);
  await host.screenshot({ path: `${SHOTS}/linkedin-passport.png` });
  check(true, 'Passport saves to the account');

  // ----- The organiser schedules an event with a public page -----
  await host.click('text=Dashboard');
  await host.click('button:has-text("Schedule")');
  await host.fill('input[placeholder^="Founders drinks"]', 'Founders & Friends: Winter Mixer');
  await host.click('button[role=tab]:has-text("Event page")');
  await host.fill('textarea[placeholder^="What will happen"]', 'An hour of speed-networking in the Mingle venue, then a five-minute keynote on raising a seed round.\n\nBring a mug of something warm.');
  await host.fill('input[type=number]', '40'); // within the free plan's 50 delegates
  await host.getByLabel('Question 1').fill('What are you building?');
  await host.click('button[role=tab]:has-text("People & roles")');
  await host.fill('input[placeholder="speaker@example.com, panelist@example.com"]', 'speaker@example.com');
  await host.click('form[aria-label="Schedule an event"] button:has-text("Schedule")');
  await host.waitForSelector('text=Founders & Friends: Winter Mixer');
  const code = await host.getAttribute('a:has-text("Event page")', 'href').then((h) => h.split('/').pop());
  check(/^[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(code), 'event created with a public page');

  // ----- Anyone can see the page and register -----
  const visitor = await mk();
  await visitor.goto(`${BASE}/e/${code}`);
  await visitor.waitForSelector('h1:has-text("Winter Mixer")');
  check(await visitor.isVisible('text=40 of 40 places left'), 'event page shows places left');
  check(await visitor.isVisible('.event-countdown'), 'event page counts down to the start');
  await visitor.screenshot({ path: `${SHOTS}/chunk2-event-page.png` });
  const logBefore = fs.statSync(API_LOG).size;
  await visitor.getByLabel('Your name').fill('Rita Registrant');
  await visitor.getByLabel('Email').fill(`rita${Date.now()}@example.com`);
  await visitor.getByLabel('What are you building?').fill('A bakery robot');
  await visitor.click('button:has-text("Register")');
  await visitor.waitForSelector('text=You’re registered');
  check(await visitor.isVisible('text=1 person has registered'), 'registration counted');
  await visitor.screenshot({ path: `${SHOTS}/chunk2-registered.png` });
  const confirmation = fs.readFileSync(API_LOG, 'utf8').slice(logBefore);
  check(confirmation.includes("You're in: Founders & Friends: Winter Mixer"), 'confirmation email sent');

  // Organiser sees the registration.
  await host.reload();
  await host.click('button:has-text("Registrations")');
  await host.waitForSelector('td:has-text("A bakery robot")');
  check(true, 'organiser sees registrations with answers');
  await host.screenshot({ path: `${SHOTS}/chunk2-registrations.png` });
  await host.click('button[aria-label=Close]');

  // ----- In the venue: swap cards with a guest -----
  await host.goto(`${BASE}/m/${code}`);
  await host.waitForSelector('.studio');
  check((await host.inputValue('select:near(:text("Casing"))')) === 'tomato', 'pre-join uses the Passport look');
  await host.click('button:has-text("Open the venue")');
  await host.waitForFunction(() => window.__mingleWorld, null, { timeout: 90000 });

  const guest = await mk();
  await guest.goto(`${BASE}/m/${code}`);
  await guest.waitForSelector('.studio');
  await guest.getByLabel('Your name').fill('Gus Guest');
  await guest.click('button:has-text("Name tag & card")');
  await guest.getByLabel(/Ask me about/).fill('robots');
  await guest.getByLabel(/Business card/).fill('gus@example.com');
  await guest.getByLabel(/LinkedIn/).fill('gus-guest');
  await guest.getByLabel(/Ask me about/).click();
  await guest.screenshot({ path: `${SHOTS}/linkedin-prejoin.png` });
  await guest.click('button:has-text("Enter the venue")');
  await guest.waitForFunction(() => window.__mingleWorld, null, { timeout: 90000 });
  await guest.waitForFunction(() => window.__mingleWorld?.remoteIds().length > 0, null, { timeout: 30000 });
  await host.waitForFunction(() => window.__mingleWorld?.remoteIds().length > 0, null, { timeout: 30000 });

  const guestId = await W(host, () => window.__mingleWorld.remoteIds()[0]);
  const hostId = await W(guest, () => window.__mingleWorld.remoteIds()[0]);
  await closeHelp(host);
  await closeHelp(guest);
  await W(host, (id) => window.__mingleWorld.teleportTo(id), guestId);
  await host.waitForTimeout(800);
  await host.keyboard.press('KeyE');
  await guest.waitForSelector('.hud-btn:has-text("Cards 1")');
  // The card arrives with a one-tap Connect on LinkedIn, sent only to the guest.
  await guest.waitForSelector('button:has-text("Connect on LinkedIn")');
  check(true, 'receiving a card offers Connect on LinkedIn');
  await guest.click('.hud-btn:has-text("Cards 1")');
  await guest.waitForSelector('.card-row:has-text("in/hana-host")');
  check(true, 'cards panel links to their LinkedIn profile');
  await guest.screenshot({ path: `${SHOTS}/linkedin-cards-panel.png` });
  await guest.click('aside[aria-label="Business cards"] button[aria-label=Close]');
  await W(guest, (id) => window.__mingleWorld.teleportTo(id), hostId);
  await guest.waitForTimeout(800);
  await guest.keyboard.press('KeyE');
  await host.waitForSelector('.hud-btn:has-text("Cards 1")');
  check(true, 'cards swapped both ways in the venue (E key)');

  // The guest leaves and is offered to keep the people they met.
  await guest.click('button.hud-btn.leave');
  await guest.waitForSelector('text=Keep the person you met');
  check(await guest.isVisible('.met-face'), 'guest sees who gave them a card');
  const before = fs.statSync(API_LOG).size;
  await guest.getByLabel('Your email').fill(`gus${Date.now()}@example.com`);
  await guest.click('button:has-text("Email me a link")');
  await guest.waitForSelector('text=Check your inbox');
  await guest.screenshot({ path: `${SHOTS}/chunk2-save-passport.png` });
  const welcome = await linkFromLog(/http:\/\/localhost:5173\/welcome\?token=[A-Za-z0-9_-]+/g, before);
  check(true, 'save-your-Passport email sent');

  // ----- Computer 2: the guest opens the email link -----
  const guest2 = await mk();
  await guest2.goto(welcome.replace('http://localhost:5173', BASE));
  await guest2.waitForSelector('text=Your Passport is saved');
  await guest2.click('text=See the people you met');
  await guest2.waitForSelector('.book-card:has-text("Hana Host")');
  check(await guest2.isVisible('.book-card:has-text("swapped")'), 'guest’s connections book has the host, as a two-way swap');
  check(await guest2.isVisible('text=Ask me about community events'), 'the card shows what she wrote on her Passport');
  check(await guest2.isVisible('.book-card button:has-text("Connect on LinkedIn")'), 'connections book has Connect on LinkedIn');
  check(await guest2.isVisible('text=1 person you met is on LinkedIn and not connected yet'), 'connections book lists who to follow up on LinkedIn');
  await guest2.screenshot({ path: `${SHOTS}/linkedin-connections.png` });

  // ----- Computer 2: the organiser signs in, same look and connections -----
  const host2 = await mk();
  await host2.goto(BASE + '/login?next=/passport');
  await host2.fill('input[type=email]', email);
  await host2.fill('input[type=password]', 'a very long password');
  await host2.click('button:has-text("Sign in")');
  await host2.waitForSelector('.sync-synced');
  check((await host2.inputValue('select:near(:text("Casing"))')) === 'tomato', 'same avatar on another computer');
  check((await host2.getByLabel(/Ask me about/).inputValue()) === 'community events', 'same name tag on another computer');
  await host2.goto(BASE + '/connections');
  await host2.waitForSelector('.book-card:has-text("Gus Guest")');
  await host2.fill('textarea.book-note', 'Building robots. Intro to the hardware folk.');
  await host2.click('h1');
  await host2.waitForTimeout(500);
  await host2.reload();
  await host2.waitForSelector('textarea.book-note');
  check((await host2.inputValue('textarea.book-note')) === 'Building robots. Intro to the hardware folk.', 'private notes are kept');
  check(await host2.isVisible('.book-card:has-text("in/gus-guest")'), 'a guest’s LinkedIn reaches the host’s connections book');
  await host2.screenshot({ path: `${SHOTS}/chunk2-connections.png` });

  // A phone-sized event page.
  const phone = await mk({ width: 390, height: 844 });
  await phone.goto(`${BASE}/e/${code}`);
  await phone.waitForSelector('h1:has-text("Winter Mixer")');
  const overflow = await W(phone, () => document.documentElement.scrollWidth > window.innerWidth + 1);
  check(!overflow, 'event page fits a phone without sideways scrolling');
  await phone.screenshot({ path: `${SHOTS}/chunk2-event-phone.png`, fullPage: true });

  await browser.close();
  console.log('all passport checks passed');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
