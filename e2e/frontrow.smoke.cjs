const { chromium } = require('playwright');
// Front-row view: a PDF deck on the big screen fits the window (whole slide
// visible, right shape) on desktop and phone, and after resizing/rotating.
// Usage: start the web app (vite dev on 5173 is enough; the solo demo needs no
// API), then: BASE_URL=http://localhost:5173 node e2e/frontrow.smoke.cjs
const path = require('path');
const os = require('os');
const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const SHOTS = process.env.SCREENSHOT_DIR ?? '.';

function check(cond, msg) {
  if (!cond) throw new Error(`Check failed: ${msg}`);
  console.log('ok -', msg);
}

/** Where the slide actually lands on screen: the canvas box, narrowed by object-fit. */
const slideRect = () => {
  const c = document.querySelector('.front-row canvas');
  if (!c || !c.width) return null;
  const r = c.getBoundingClientRect();
  const fit = getComputedStyle(c).objectFit;
  let { left, top, width, height } = r;
  if (fit === 'contain') {
    const k = Math.min(r.width / c.width, r.height / c.height);
    width = c.width * k;
    height = c.height * k;
    left += (r.width - width) / 2;
    top += (r.height - height) / 2;
  }
  return { left, top, width, height, aspect: width / height, srcAspect: c.width / c.height, vw: innerWidth, vh: innerHeight };
};

async function expectFits(page, label) {
  await page.waitForTimeout(400);
  const r = await page.evaluate(slideRect);
  check(r, `${label}: slide is drawn`);
  const inside = r.left >= -1 && r.top >= -1 && r.left + r.width <= r.vw + 1 && r.top + r.height <= r.vh + 1;
  check(inside, `${label}: whole slide is on screen (${Math.round(r.width)}x${Math.round(r.height)} at ${Math.round(r.left)},${Math.round(r.top)} in ${r.vw}x${r.vh})`);
  check(Math.abs(r.aspect - r.srcAspect) / r.srcAspect < 0.02, `${label}: slide keeps its shape (${r.aspect.toFixed(2)} vs ${r.srcAspect.toFixed(2)})`);
  check(r.width >= r.vw * 0.5 || r.height >= r.vh * 0.45, `${label}: slide is big, not a postage stamp`);
}

(async () => {
  const browser = await chromium.launch({
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });

  // A two-slide 16:9 PDF deck, made on the fly.
  const deck = path.join(os.tmpdir(), `frontrow-deck-${Date.now()}.pdf`);
  const maker = await browser.newPage();
  await maker.setContent(`<style>@page{size:1280px 720px;margin:0}body{margin:0}div{width:1280px;height:720px;display:grid;place-items:center;font:bold 90px sans-serif;color:#fff;page-break-after:always;border:12px solid #f5c518;box-sizing:border-box}</style>
    <div style="background:#2a5bd7">Slide one · corners matter</div><div style="background:#d72a6b">Slide two</div>`);
  await maker.pdf({ path: deck, width: '1280px', height: '720px', printBackground: true });
  await maker.close();

  const runs = [
    { name: 'desktop', ctx: { viewport: { width: 1280, height: 720 } }, rotate: { width: 900, height: 900 } },
    { name: 'phone', ctx: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, rotate: { width: 844, height: 390 } },
  ];
  for (const run of runs) {
    const c = await browser.newContext({ permissions: ['camera', 'microphone'], ...run.ctx });
    const p = await c.newPage();
    p.setDefaultTimeout(60000);
    p.on('pageerror', (e) => console.log('PAGEERR', e.message));
    await p.goto(BASE + '/play');
    await p.fill('input[placeholder*="name tag"]', 'Front Row Fan');
    await p.click('button:has-text("Enter the venue")');
    await p.waitForSelector('.world-canvas', { timeout: 30000 });
    await p.waitForFunction(() => window.__mingleWorld);
    // Close the welcome card without grabbing the pointer.
    await p.locator('.hud-pause').click({ position: { x: 5, y: 5 } }).catch(() => {});
    await p.waitForSelector('.hud-pause', { state: 'detached' });
    // Step up to the podium and put the deck up.
    await p.evaluate(() => window.__mingleWorld.teleport(5.6, -28.95, Math.PI));
    await p.waitForTimeout(800);
    // The file picker lives in the podium's slide library, so open that first (as a presenter would).
    await p.locator('.screen-bar button:has-text("Slides")').dispatchEvent('click');
    await p.setInputFiles('input[type=file][accept*=pdf]', deck);
    await p.waitForSelector('.screen-bar:has-text("Slide 1 of")', { timeout: 60000 });
    // dispatchEvent: on a phone the HUD layout is someone else's business here.
    // Phones keep Front row under ⋯ More.
    if (!(await p.locator('.hud-btn:has-text("Front row")').count())) await p.locator('.hud-btn:has-text("More")').dispatchEvent('click');
    await p.locator('.hud-btn:has-text("Front row")').dispatchEvent('click');
    await p.waitForSelector('.front-row canvas');
    await expectFits(p, run.name);
    await p.screenshot({ path: `${SHOTS}/frontrow-${run.name}.png` });
    await p.setViewportSize(run.rotate);
    await expectFits(p, `${run.name} after resize`);
    await p.screenshot({ path: `${SHOTS}/frontrow-${run.name}-resized.png` });
    await c.close();
  }
  await browser.close();
  console.log('front-row checks passed');
})().catch((e) => {
  console.error('FAIL', e);
  process.exit(1);
});
