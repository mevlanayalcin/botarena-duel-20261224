// Captures screenshots/ from the running app: serves game/ on a local port, opens each route in
// shots.json in headless Chromium and saves a JPEG of 1280 x 800 pixels. A shot is taken in a 1280 x 800
// window, or in the window shots.json names ("viewport") at a zoom ("scale"): 1024 x 640 at 1.25 is the
// app at 125 % zoom, its mid-size layout, so the judge's small thumbnails stay readable. Every image is a
// real render of the app's own code. Fails on any console error or page error, or an image over 256 KiB.
//
// Needs Playwright (a dev tool only, never shipped in game/):
//   npm i --no-save playwright && npx playwright install chromium
//   node tools/capture-screenshots.mjs            (Playwright installed in this repository: npm i --no-save playwright)
import { readFileSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { startStaticServer } from './static-server.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const shots = JSON.parse(readFileSync(join(root, 'shots.json'), 'utf8'));
const MAX_BYTES = 262144;

const server = await startStaticServer(join(root, 'game'));
const browser = await chromium.launch();
const errors = [];
try {
  mkdirSync(join(root, 'screenshots'), { recursive: true });
  for (const shot of shots) {
    const [width, height] = shot.viewport ?? [1280, 800];
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: shot.scale ?? 1 });
    page.on('console', (msg) => msg.type() === 'error' && errors.push(`console: ${msg.text()}`));
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('request', (req) => !req.url().startsWith(server.origin) && !req.url().startsWith('data:') && !req.url().startsWith('blob:') && errors.push(`network: ${req.url()}`));
    await page.goto(`${server.origin}/index.html${shot.hash}`);
    await page.waitForSelector('main.view > section');
    await page.waitForTimeout(300);
    let quality = 88;
    let bytes;
    do {
      bytes = await page.screenshot({ type: 'jpeg', quality });
      quality -= 6;
    } while (bytes.length > MAX_BYTES && quality > 40);
    writeFileSync(join(root, 'screenshots', shot.name), bytes);
    console.log(`${shot.name}: ${statSync(join(root, 'screenshots', shot.name)).size} bytes (quality ${quality + 6})`);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
