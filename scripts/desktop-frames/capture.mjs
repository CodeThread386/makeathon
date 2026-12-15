// Renders the live 3D board (the desktop camera) at a series of points along the story, on a transparent background:
// one PNG per point. Machines with no GPU show these instead of running the renderer (see qStill in P-Breadboard.dc.html).
//
//   npm i --no-save playwright-core        # a Chrome or Chromium must be installed
//   npm start                              # in another terminal: serves http://localhost:8000
//   node scripts/desktop-frames/capture.mjs out-dir
//   python3 scripts/desktop-frames/encode.py out-dir desktop     # needs Pillow; writes desktop/f-NNN.webp and desktop/frames.json
//
// The page is 1440 x 900 "stage" pixels scaled to the window, so frames taken at 1920 x 1200 (scale 1.333) fit every window.
// CHROME defaults to /usr/bin/google-chrome; BASE defaults to http://localhost:8000; STEP is the spacing in story units.
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';

const OUT = process.argv[2] || 'desktop-frames-out';
const BASE = process.env.BASE || 'http://localhost:8000';
const STEP = +(process.env.STEP || 0.1);
// where the board is on screen: the opening to the end of the run, and the sign-up (a3 in qStep3D)
const RANGES = [[0, 14.35], [21.55, 23.35]];
mkdirSync(OUT, { recursive: true });

const sps = [];
for (const [a, b] of RANGES) for (let s = a; s <= b + 1e-9; s += STEP) sps.push(+s.toFixed(3));

const browser = await chromium.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true,
  args: ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'],   // a real GPU, so the live renderer runs
});
// reduced motion keeps the scene still (calm mode), so every frame reads the same sensor value
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1200 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
const page = await ctx.newPage();
await page.route(BASE + '/', async (route) => {
  const res = await route.fetch();
  let body = await res.text();
  const n0 = body.length;
  body = body.replace('componentDidMount() {\nthis.qCur = 0;', 'componentDidMount() { window.__mkLogic = this;\nthis.qCur = 0;')
             .replace('alpha: a3, ground: 1', 'alpha: 1, ground: 1');       // full opacity: the page fades the picture itself
  if (body.length === n0) throw new Error('the page source no longer matches the capture hooks');
  await route.fulfill({ response: res, body });
});
await page.goto(BASE + '/', { waitUntil: 'load' });
await page.waitForTimeout(8000);
const ok = await page.evaluate(() => !!window.__mkLogic && window.__mkGPU && !window.__mkGPU.soft);
if (!ok) throw new Error('the live renderer did not start (no GPU?)');
await page.addStyleTag({ content: `
html,body,.k-root,.mk-desktop-theater,.mk-desktop-theater>div{background:transparent!important}
.k-root>*:not(.mk-desktop-theater){display:none!important}
.mk-desktop-theater>div>*:not(.k-clip){display:none!important}
.k-clip{clip-path:none!important}
.k-clip canvas:not(.k-cvs){display:none!important}
.k-mat{display:none!important}
.k-cvs{opacity:1!important;visibility:visible!important}` });

let n = 0;
for (const sp of sps) {
  await page.evaluate((sp) => { const L = window.__mkLogic; L.qCur = sp; L.qTarget = sp; L.qKey3 = ''; L.qWake(); }, sp);
  await page.waitForTimeout(sp >= 12.4 && sp <= 14.4 ? 3000 : 1500);   // lets the glow of a landing part and the power-up flash die away
  await page.screenshot({ path: `${OUT}/f${String(n).padStart(3, '0')}.png`, omitBackground: true });
  n++;
  if (n % 20 === 0) console.log(`${n}/${sps.length}`);
}
writeFileSync(`${OUT}/sp.json`, JSON.stringify(sps));
await browser.close();
console.log(`wrote ${n} frames to ${OUT}`);
