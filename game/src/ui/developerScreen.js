// Developer page: the bot interface, an editor that loads a bot from ES module source, and the JSON
// export and import of a full duel log (imports are verified, then opened in the replay).
import { RULES_SUMMARY } from '../engine/duelEngine.js';
import { BOT_INTERFACE_SIGNATURE, BOT_VIEW_FIELDS, CUSTOM_BOT_TEMPLATE } from '../bots/botInterface.js';
import { duelLogFileName, exportDuelLogJson } from '../log/duelLogJson.js';
import { botSelect, downloadText, h, mount } from './dom.js';

/** Draws the developer page into `root`. */
export function renderDeveloperScreen(root, app) {
  const editor = h('textarea.code', { spellcheck: false, wrap: 'off', 'aria-label': 'Bot source', value: app.draftSource ?? CUSTOM_BOT_TEMPLATE, oninput: (e) => { app.draftSource = e.target.value; } });
  const loadStatus = h('div.status-line', {}, 'Write a bot module, then load it: it joins every bot menu.');
  const loaded = h('ul.loaded-list');
  const drawLoaded = () => mount(loaded, app.customBots().length === 0 ? h('li.muted', {}, 'No custom bots loaded yet.') : app.customBots().map((bot) =>
    h('li', {}, h('b', {}, app.labelOf(app.keyOf(bot))), h('code', {}, app.keyOf(bot)),
      h('button.btn.small', { onclick: () => app.navigate('arena', { a: app.keyOf(bot), b: 'taktik@2', seed: app.defaults.seed, play: '1' }) }, 'Duel'),
      h('button.btn.small', { onclick: () => app.navigate('compare', { x: 'taktik@2', y: app.keyOf(bot) }) }, 'Compare vs Taktik v2'))));
  drawLoaded();

  async function loadBot() {
    try {
      const bot = await app.loadCustomBot(editor.value);
      loadStatus.textContent = `Loaded ${bot.name} v${bot.version} as ${app.keyOf(bot)}.`;
      loadStatus.className = 'status-line ok';
      drawExportMenus();
    } catch (err) {
      loadStatus.textContent = `Not loaded: ${err.message}`;
      loadStatus.className = 'status-line bad';
    }
    drawLoaded();
  }

  // Export: any duel by bots and seed.
  const ex = { a: app.defaults.a, b: app.defaults.b };
  const exSeed = h('input.seed-input', { value: app.defaults.seed, 'aria-label': 'Seed to export' });
  const exportMenus = h('div.row');
  const drawExportMenus = () => mount(exportMenus,
    botSelect(app.botOptions(), ex.a, (v) => { ex.a = v; fillExport(); }, 'Export bot A'),
    botSelect(app.botOptions(), ex.b, (v) => { ex.b = v; fillExport(); }, 'Export bot B'));
  drawExportMenus();
  const exOut = h('textarea.code.json', { readOnly: true, spellcheck: false, 'aria-label': 'Exported duel log' });
  const fillExport = () => {
    const { log } = app.duel(ex.a, ex.b, app.cleanSeed(exSeed.value));
    exOut.value = exportDuelLogJson(log);
    return log;
  };
  fillExport();

  // Import: paste or pick a file.
  const imIn = h('textarea.code.json', { spellcheck: false, placeholder: 'Paste a duel log JSON here, or choose a file.', 'aria-label': 'Duel log to import' });
  const imChecks = h('ul.check-list');
  const fileInput = h('input', { type: 'file', accept: '.json,application/json', onchange: async (e) => { const f = e.target.files[0]; if (f) { imIn.value = await f.text(); runImport(); } } });
  function runImport() {
    try {
      const result = app.importLog(imIn.value);
      mount(imChecks, result.checks.map((c) => h(`li.${c.ok === true ? 'ok' : c.ok === false ? 'bad' : 'muted'}`, {}, `${c.ok === true ? '✓' : c.ok === false ? '✗' : '•'} ${c.name}: ${c.detail}`)),
        result.log && result.checks.every((c) => c.ok !== false) ? h('li', {}, h('button.btn.primary.small', { onclick: () => app.navigate('replay', { source: 'import', step: 1 }) }, `Open in replay (hash ${result.hash})`)) : null);
    } catch (err) {
      mount(imChecks, h('li.bad', {}, `✗ ${err.message}`));
    }
  }

  mount(root, h('section.screen.developer', {},
    h('div.dev-grid', {},
      h('div.dev-col', {},
        h('h3', {}, 'Bot interface'),
        h('pre.sig', {}, `export default {\n  id, name, version,\n  ${BOT_INTERFACE_SIGNATURE}\n}`),
        h('table.fields', {}, h('tbody', {}, BOT_VIEW_FIELDS.map(([k, v]) => h('tr', {}, h('td', {}, h('code', {}, `view.${k}`)), h('td', {}, v))))),
        h('p.note', {}, 'Bids run synchronously in the page: a bot that never returns freezes the tab, so keep bid() short. Return a whole number to bid, or null to pass. An invalid bid (not above cost, above the ceiling, too little capacity, not a whole number, a throw) counts as no bid. memory is your own object for one leg. Use only view.random() for chance, so the same seed gives the same log.'),
        h('h3', {}, 'Rules'),
        h('ul.rules', {}, RULES_SUMMARY.map((r) => h('li', {}, r)))),
      h('div.dev-col', {},
        h('h3', {}, 'Bot editor (ES module)'),
        editor,
        h('div.row', {}, h('button.btn.primary', { onclick: loadBot }, 'Load bot'), h('button.btn', { onclick: () => { editor.value = CUSTOM_BOT_TEMPLATE; app.draftSource = editor.value; } }, 'Reset template')),
        loadStatus,
        h('h3', {}, 'Loaded custom bots'),
        loaded),
      h('div.dev-col', {},
        h('h3', {}, 'Export a duel log (JSON)'),
        exportMenus,
        h('div.row', {}, exSeed, h('button.btn', { onclick: fillExport }, 'Refresh'), h('button.btn.primary', { onclick: () => { const log = fillExport(); downloadText(duelLogFileName(log), exOut.value); } }, '⤓ Download')),
        exOut,
        h('h3', {}, 'Import a duel log'),
        h('div.row', {}, fileInput, h('button.btn.primary', { onclick: runImport }, 'Verify & import')),
        imIn,
        imChecks)),
  ));
  return () => {};
}
