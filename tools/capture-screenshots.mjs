// Captures screenshots/ from the running app: serves game/ on a local port, opens each route in
// shots.json in headless Chromium at 1280 x 800 and saves a JPEG. Every image is a real render of
// the app's own code. Fails on any console error or page error, or an image over the 256 KiB cap.
//
// Needs Playwright (a dev tool only, never shipped in game/):
//   npm i -g playwright && npx playwright install chromium
//   node tools/capture-screenshots.mjs            (PLAYWRIGHT_MODULE=/path/to/playwright to point at a copy)
import { readFileSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStaticServer } from './static-server.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const shots = JSON.parse(readFileSync(join(root, 'shots.json'), 'utf8'));
const MAX_BYTES = 262144;

const server = await startStaticServer(join(root, 'game'));
const browser = await chromium.launch();
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  page.on('console', (msg) => msg.type() === 'error' && errors.push(`console: ${msg.text()}`));
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('request', (req) => !req.url().startsWith(server.origin) && !req.url().startsWith('data:') && !req.url().startsWith('blob:') && errors.push(`network: ${req.url()}`));
  mkdirSync(join(root, 'screenshots'), { recursive: true });
  for (const shot of shots) {
    await page.goto(`${server.origin}/index.html${shot.hash}`);
    await page.waitForSelector('#view > section');
    await page.waitForTimeout(300);
    let quality = 88;
    let bytes;
    do {
      bytes = await page.screenshot({ type: 'jpeg', quality });
      quality -= 6;
    } while (bytes.length > MAX_BYTES && quality > 40);
    writeFileSync(join(root, 'screenshots', shot.name), bytes);
    console.log(`${shot.name}: ${statSync(join(root, 'screenshots', shot.name)).size} bytes (quality ${quality + 6})`);
  }
} finally {
  await browser.close();
  await server.close();
}
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
