// Renders banner.html into brand/email-banner.jpg, the picture at the top of the welcome email (api/_lib/welcome-email.js).
// It uses the fonts, logo and board render already in the repo. Re-run it when the board or branding changes:
//
//   npm i --no-save playwright-core      # a Chrome or Chromium must be installed (CHROME=/path/to/chrome to choose one)
//   node scripts/email-banner/render.mjs
import { chromium } from 'playwright-core';
import { fileURLToPath } from 'node:url';

const page = fileURLToPath(new URL('./banner.html', import.meta.url));
const out = fileURLToPath(new URL('../../brand/email-banner.jpg', import.meta.url));
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' });
const tab = await browser.newPage({ viewport: { width: 1200, height: 640 }, deviceScaleFactor: 1 });
await tab.goto('file://' + page);
await tab.evaluate(() => document.fonts.ready);
await tab.waitForTimeout(400);
await tab.screenshot({ path: out, type: 'jpeg', quality: 90 });
await browser.close();
console.log('wrote', out);
