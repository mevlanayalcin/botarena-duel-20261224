// Browser smoke test: drives every screen of the app in headless Chromium and fails on any console
// error, page error or request that leaves the local server. Needs Playwright, like the screenshot tool:
//   node tools/browser-smoke.mjs            (Playwright installed in this repository: npm i --no-save playwright)
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { startStaticServer } from './static-server.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const server = await startStaticServer(join(root, 'game'));
const browser = await chromium.launch();
const problems = [];
let fileMode = false;
const passed = [];
const check = async (name, fn) => {
  try {
    await fn();
    passed.push(name);
  } catch (err) {
    problems.push(`${name}: ${err.message}`);
  }
};

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('console', (msg) => msg.type() === 'error' && !fileMode && problems.push(`console: ${msg.text()}`));
  page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));
  page.on('request', (req) => { const u = req.url(); if (!u.startsWith(server.origin) && !u.startsWith('blob:') && !u.startsWith('data:') && !(fileMode && u.startsWith('file:'))) problems.push(`network: ${u}`); });
  // Each check starts from a fresh page load (the app keeps loaded bots in memory only).
  const open = async (hash) => {
    await page.goto('about:blank');
    await page.goto(`${server.origin}/index.html${hash}`);
    await page.waitForSelector('main.view > section');
  };
  const text = (sel) => page.locator(sel).first().innerText();

  await check('arena plays, pauses and steps', async () => {
    await open('#/arena?a=sprint%401&b=taktik%402&seed=42&speed=4&play=1');
    await page.waitForTimeout(1300);
    const playing = await text('.step-count');
    assert.ok(Number(/Step (\d+)/.exec(playing)[1]) >= 3, playing);
    await page.click('.ctl.play');
    const paused = await text('.step-count');
    await page.waitForTimeout(500);
    assert.equal(await text('.step-count'), paused);
    await page.click('button[title^="Step back"]');
    const n = Number(/Step (\d+)/.exec(paused)[1]);
    assert.equal(await text('.step-count'), `Step ${n - 1} / 60`);
    await page.keyboard.press('ArrowRight');
    assert.equal(await text('.step-count'), `Step ${n} / 60`);
    await page.click('button[title="Jump to the end"]');
    assert.match(await text('.verdict'), /wins the duel|Draw/);
    assert.equal(await text('#seed-value'), '42');
  });

  await check('arena: the same seed shows the same hash after reload and a new seed another', async () => {
    await open('#/arena?a=marge%401&b=zufall-fix%401&seed=abc');
    const h1 = await text('#log-hash');
    await page.reload();
    await page.waitForSelector('#log-hash');
    assert.equal(await text('#log-hash'), h1);
    await page.click('text=Next seed');
    assert.equal(await text('#seed-value'), 'abc-1');
    assert.notEqual(await text('#log-hash'), h1);
  });

  await check('arena: on all 60 orders the bid ladder, the bid checks and the winner agree', async () => {
    await open('#/arena?a=taktik%402&b=zufall-fix%401&seed=20261224&step=1');
    for (let step = 1; step <= 60; step += 1) {
      const seen = await page.evaluate(() => {
        const pins = [...document.querySelectorAll('.ladder .pin')].map((p) => ({ win: p.classList.contains('win'), bad: p.classList.contains('bad'), amount: Number(/(\d+)$/.exec(p.innerText.trim())[1]) }));
        const checks = [...document.querySelectorAll('.bot-panel .checks')].map((c) => ({ ok: c.querySelectorAll('.ok').length, bad: c.querySelectorAll('.bad').length }));
        return { pins, checks, banner: document.querySelector('.result-banner').innerText };
      });
      const valid = seen.pins.filter((p) => !p.bad).map((p) => p.amount);
      const winner = /wins at (\d+)/.exec(seen.banner);
      if (winner) {
        assert.equal(Number(winner[1]), Math.min(...valid), `step ${step}: the winning price is the lowest valid bid`);
        assert.equal(seen.pins.filter((p) => p.win).length, 1, `step ${step}: one winning pin`);
      } else {
        assert.equal(valid.length, 0, `step ${step}: nobody wins only when no bid is valid`);
      }
      for (const c of seen.checks) assert.ok(c.bad === 0 || c.ok < 3, `step ${step}: a bid with a failed check is not shown as passing all three`);
      await page.keyboard.press('ArrowRight');
    }
  });

  await check('arena: the cover order shows both sealed bids passing their three checks', async () => {
    await open('#/arena?a=taktik%402&b=marge%401&seed=20261224&step=48');
    const panels = await page.locator('.bot-panel .checks').allInnerTexts();
    assert.match(panels[0], /✓ 16 > cost 6/);
    assert.match(panels[1], /✓ 18 ≤ ceiling 21/);
    assert.match(await text('.result-banner'), /Taktik v2 wins at 16/);
    assert.equal(await page.locator('.rules-card li').count(), 6);
  });

  await check('narrow window (800 x 500, the screenshots\' zoom): no screen overflows sideways', async () => {
    await page.setViewportSize({ width: 800, height: 500 });
    try {
      for (const hash of ['#/arena', '#/replay?a=taktik%402&b=marge%401&seed=20261224&step=17', '#/leaderboard?count=4', '#/compare', '#/developer']) {
        await open(hash);
        const wide = await page.evaluate(() => document.documentElement.scrollWidth);
        assert.ok(wide <= 800, `${hash}: ${wide}px wide`);
      }
    } finally {
      await page.setViewportSize({ width: 1280, height: 800 });
    }
  });

  await check('replay steps and verifies', async () => {
    await open('#/replay?a=taktik%402&b=marge%401&seed=20261224&step=17');
    assert.match(await text('.verify-chip'), /identical log/);
    assert.match(await text('.order-title'), /Order 17/);
    await page.click('.scrubber button[title^="Next"]');
    assert.match(await text('.order-title'), /Order 18/);
    await page.click('.leg-table tbody tr:nth-child(3)');
    assert.match(await text('.order-title'), /Order 3/);
    assert.match(await text('.why'), /Order 3:/);
  });

  await check('leaderboard runs and links to a replay', async () => {
    await open('#/leaderboard?base=league&count=4');
    assert.equal(await page.locator('.board tbody tr').count(), 5);
    await page.click('.matrix td.cell >> nth=0');
    await page.waitForSelector('section.replay');
  });

  await check('version comparison lists changed orders and opens one', async () => {
    await open('#/compare');
    assert.ok((await page.locator('.changed-wrap tbody tr').count()) > 0);
    await page.click('.changed-wrap tbody tr >> nth=0');
    await page.waitForSelector('section.replay');
  });

  await check('version Y source forks into the editor and loads as a custom bot', async () => {
    await open('#/compare');
    await page.click('text=Edit in developer');
    await page.waitForSelector('section.developer');
    assert.match(await page.locator('textarea.code >> nth=0').inputValue(), /taktik-edit/);
    await page.click('text=Load bot');
    await page.waitForSelector('.status-line.ok');
  });

  await check('developer: load a custom bot, duel it, compare it, rank it', async () => {
    await open('#/developer');
    await page.click('text=Reset template');
    await page.click('text=Load bot');
    await page.waitForFunction(() => /Loaded My Bot/.test(document.querySelector('.status-line').textContent));
    assert.match(await text('.status-line'), /Loaded My Bot v1/);
    await page.click('.loaded-list button:has-text("Duel")');
    await page.waitForSelector('section.arena');
    await page.click('button[title="Jump to the end"]');
    assert.match(await text('.verdict'), /wins the duel|Draw/);
    await page.evaluate(() => { location.hash = '#/leaderboard?custom=1&count=4'; });
    await page.waitForFunction(() => document.querySelectorAll('.board tbody tr').length === 6);
    await page.evaluate(() => { location.hash = '#/developer'; });
    await page.waitForSelector('section.developer');
    await page.click('.loaded-list button:has-text("Compare")');
    await page.waitForSelector('section.compare');
  });

  await check('developer: a broken bot is refused with a reason', async () => {
    await open('#/developer');
    await page.fill('textarea.code >> nth=0', 'export default { id: "x", name: "X" };');
    await page.click('text=Load bot');
    await page.waitForSelector('.status-line.bad');
    assert.match(await text('.status-line'), /bid must be a function/);
    await page.fill('textarea.code >> nth=0', 'this is not javascript (');
    await page.click('text=Load bot');
    await page.waitForFunction(() => /Not loaded/.test(document.querySelector('.status-line').textContent));
    await page.fill('textarea.code >> nth=0', 'export default { id: "dice", name: "Dice", bid: (v) => v.cost + 1 + Math.floor(Math.random() * 4) };');
    await page.click('text=Load bot');
    await page.waitForFunction(() => /not deterministic/.test(document.querySelector('.status-line').textContent));
  });

  await check('JSON export -> import -> replay keeps the hash', async () => {
    await open('#/developer');
    const json = await page.locator('textarea.code.json >> nth=0').inputValue();
    const exported = JSON.parse(json);
    await page.fill('textarea.code.json >> nth=1', json);
    await page.click('text=Verify & import');
    const checks = await page.locator('.check-list li').allInnerTexts();
    assert.ok(checks.slice(0, 5).every((c) => c.startsWith('✓')), checks.join(' | '));
    await page.click('.check-list button');
    await page.waitForSelector('section.replay');
    assert.equal(await text('#log-hash'), exported.logHash.slice(0, 12));
    await open('#/developer');
    const tampered = { ...exported, totals: { A: 0, B: 0 } };
    await page.fill('textarea.code.json >> nth=1', JSON.stringify(tampered));
    await page.click('text=Verify & import');
    const bad = await page.locator('.check-list li.bad').count();
    assert.ok(bad >= 1);
  });

  await check('replay slider can be dragged across many orders', async () => {
    await open('#/replay?a=taktik%402&b=marge%401&seed=20261224&step=1');
    const box = await page.locator('.scrubber input[type=range]').boundingBox();
    await page.mouse.move(box.x + 4, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2, { steps: 12 });
    await page.mouse.move(box.x + box.width * 0.9, box.y + box.height / 2, { steps: 12 });
    await page.mouse.up();
    const step = Number(/Step (\d+)/.exec(await text('.scrubber .step-count'))[1]);
    assert.ok(step >= 45, `dragged to step ${step}`);
    await page.keyboard.press('ArrowLeft');
    assert.match(await text('.scrubber .step-count'), new RegExp(`^Step ${step - 1} /`), 'one key, one order');
  });

  await check('a leaderboard cell opens the very duel the league played', async () => {
    await open('#/leaderboard?base=league&count=4');
    await page.click('.matrix tbody tr:last-child td.cell >> nth=0');
    await page.waitForSelector('section.replay');
    const params = new URLSearchParams(page.url().split('?')[1]);
    const order = ['sprint@1', 'marge@1', 'taktik@1', 'taktik@2', 'zufall-fix@1'];
    assert.ok(order.indexOf(params.get('a')) < order.indexOf(params.get('b')), `${params.get('a')} before ${params.get('b')}`);
    assert.match(await text('.verify-chip'), /identical log/);
  });

  await check('an imported log whose bot is not loaded says it was not re-run', async () => {
    await open('#/developer');
    await page.click('text=Reset template');
    await page.click('text=Load bot');
    await page.waitForFunction(() => /Loaded My Bot/.test(document.querySelector('.status-line').textContent));
    const json = await page.evaluate(() => window.botArena.duel(window.botArena.customBots()[0] && `${window.botArena.customBots()[0].id}@1`, 'sprint@1', '5').log);
    await open('#/developer');
    await page.fill('textarea.code.json >> nth=1', JSON.stringify(json));
    await page.click('text=Verify & import');
    await page.click('.check-list button');
    await page.waitForSelector('section.replay');
    assert.match(await text('.verify-chip'), /not re-run/);
  });

  await check('the Replay tab opens the duel last watched in the arena', async () => {
    await open('#/arena?a=sprint%401&b=marge%401&seed=5');
    await page.click('nav a[data-screen=replay]');
    await page.waitForSelector('section.replay');
    assert.equal(await text('#seed-value'), '5');
    assert.match(await text('.leg-table th:nth-child(4)'), /Sprint/i);
  });

  await check('replay export button downloads the log', async () => {
    await open('#/replay?a=sprint%401&b=marge%401&seed=9');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('text=Export JSON')]);
    assert.match(download.suggestedFilename(), /^botarena-Sprint-vs-Marge-seed-9-[0-9a-f]{12}\.json$/);
  });
  await check('opened from file:// the page explains how to serve it', async () => {
    fileMode = true; // Chrome itself logs the blocked module here; that error is the point of this check.
    await page.goto(`file://${join(root, 'game', 'index.html')}`);
    assert.match(await text('.boot'), /node serve\.ts/);
  });

} finally {
  await browser.close();
  await server.close();
}
for (const name of passed) console.log(`ok   ${name}`);
if (problems.length) {
  console.error(problems.map((p) => `FAIL ${p}`).join('\n'));
  process.exit(1);
}
console.log(`browser smoke: ${passed.length} checks passed, no console errors, no network requests`);
