// BotArena app shell: the bot registry, the duel cache, hash routing (#/arena, #/replay, #/leaderboard,
// #/compare, #/developer) and the shared helpers every screen gets as `app`.
import { runDuel } from './engine/duelEngine.js';
import { normalizeSeed } from './engine/seededRandom.js';
import { hashDuelLog } from './engine/duelLogHash.js';
import { loadBotModuleFromSource } from './bots/botInterface.js';
import { BUILTIN_BOTS, botKey, botLabel } from './bots/builtinBots.js';
import { exportDuelLogJson, importDuelLogJson } from './log/duelLogJson.js';
import { renderArenaScreen } from './ui/arenaScreen.js';
import { renderReplayScreen } from './ui/replayScreen.js';
import { renderLeaderboardScreen } from './ui/leaderboardScreen.js';
import { renderCompareScreen } from './ui/compareScreen.js';
import { renderDeveloperScreen } from './ui/developerScreen.js';

const SCREENS = {
  arena: { title: 'Arena', render: renderArenaScreen },
  replay: { title: 'Replay', render: renderReplayScreen },
  leaderboard: { title: 'Leaderboard', render: renderLeaderboardScreen },
  compare: { title: 'Version comparison', render: renderCompareScreen },
  developer: { title: 'Developer', render: renderDeveloperScreen },
};
const CUSTOM_COLORS = ['#ff9f1c', '#2ec4b6', '#e76f51', '#a3e635', '#38bdf8'];

/** Creates the `app` object the screens use. Exported for the tests' sake: it touches no DOM until run. */
export function createApp() {
  const registry = new Map(BUILTIN_BOTS.map((bot) => [botKey(bot), bot]));
  const cache = new Map();
  const app = {
    defaults: { a: 'taktik@2', b: 'marge@1', seed: '20261224' },
    imported: null,
    draftSource: null,
    hasBot: (key) => registry.has(key),
    getBot: (key) => registry.get(key),
    keyOf: (bot) => botKey(bot),
    builtinBots: () => [...BUILTIN_BOTS],
    customBots: () => [...registry.values()].filter((bot) => bot.custom),
    allBots: () => [...registry.values()],
    botOptions: () => [...registry.entries()].map(([key, bot]) => [key, bot.custom ? `★ ${botLabel(bot)}` : botLabel(bot)]),
    labelOf: (key) => (registry.has(key) ? botLabel(registry.get(key)) : key),
    shortLabelOf: (key) => (registry.has(key) ? botLabel(registry.get(key)).replace('Zufall-fix', 'Zufall') : key),
    colorOf: (key) => registry.get(key)?.color ?? '#9aa4b8',
    cleanSeed: (seed) => normalizeSeed(seed),
    nextSeed(seed) {
      const text = normalizeSeed(seed);
      const m = /^(.*?)(\d+)$/.exec(text);
      return m ? `${m[1]}${BigInt(m[2]) + 1n}` : `${text}-1`;
    },
    /** The duel of two bot keys on a seed, run once and cached: { log, hash }. */
    duel(aKey, bKey, seed) {
      const id = `${aKey}|${bKey}|${normalizeSeed(seed)}`;
      if (!cache.has(id)) {
        const log = runDuel(registry.get(aKey), registry.get(bKey), seed);
        cache.set(id, { log, hash: hashDuelLog(log) });
      }
      return cache.get(id);
    },
    /** Re-checks a cached duel: a fresh run from the seed and the rules re-decided from its log. */
    verify(duel) {
      return importDuelLogJson(exportDuelLogJson(duel.log), findBot).checks;
    },
    namesFor(log, aKey, bKey) {
      const same = aKey === bKey;
      const colorB = same ? '#e9ecf2' : app.colorOf(bKey);
      return { A: same ? `${app.labelOf(aKey)} (A)` : app.labelOf(aKey), B: same ? `${app.labelOf(bKey)} (B)` : app.labelOf(bKey), colors: { A: app.colorOf(aKey), B: colorB } };
    },
    namesForImported(log) {
      const keyA = `${log.bots.A.id}@${log.bots.A.version}`;
      const keyB = `${log.bots.B.id}@${log.bots.B.version}`;
      const label = (b) => (b.id === 'taktik' || b.version !== '1' ? `${b.name} v${b.version}` : b.name);
      const same = keyA === keyB;
      return { A: label(log.bots.A) + (same ? ' (A)' : ''), B: label(log.bots.B) + (same ? ' (B)' : ''), colors: { A: app.colorOf(keyA), B: same ? '#e9ecf2' : app.colorOf(keyB) } };
    },
    importLog(text) {
      const result = importDuelLogJson(text, findBot);
      if (result.log && result.checks.every((c) => c.ok !== false)) app.imported = result;
      return result;
    },
    pickAndImport() {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.onchange = async () => {
        const file = input.files[0];
        if (!file) return;
        try {
          const result = app.importLog(await file.text());
          if (result.log && result.checks.every((c) => c.ok !== false)) app.navigate('replay', { source: 'import', step: 1 });
          else app.toast(`Import refused: ${result.checks.map((c) => c.detail).join('; ')}`);
        } catch (err) {
          app.toast(`Import refused: ${err.message}`);
        }
      };
      input.click();
    },
    async loadCustomBot(source) {
      const bot = await loadBotModuleFromSource(source);
      const key = botKey(bot);
      const color = registry.get(key)?.color ?? CUSTOM_COLORS[app.customBots().length % CUSTOM_COLORS.length];
      const withColor = Object.freeze({ ...bot, color });
      registry.set(key, withColor);
      for (const id of [...cache.keys()]) if (id.includes(key)) cache.delete(id);
      return withColor;
    },
    navigate(screen, params = {}) {
      const hash = routeHash(screen, params);
      if (location.hash === hash && app.rerender) app.rerender();
      else location.hash = hash;
    },
    /** The duel last shown in the arena or replay: the nav tabs open it, not the defaults. */
    current: null,
    pickDuel(params) {
      const base = app.current ?? app.defaults;
      const fromUrl = params.a || params.b || params.seed;
      return {
        a: app.hasBot(params.a) ? params.a : fromUrl ? app.defaults.a : base.a,
        b: app.hasBot(params.b) ? params.b : fromUrl ? app.defaults.b : base.b,
        seed: params.seed ? normalizeSeed(params.seed) : base.seed,
      };
    },
    replaceParams(params) {
      const { screen } = parseRoute(location.hash);
      history.replaceState(null, '', routeHash(screen, params));
    },
    /** Says so when a link names a bot that is not loaded (a custom bot after a reload), instead of switching silently. */
    warnUnknownBots(params, keys = ['a', 'b']) {
      const missing = keys.flatMap((k) => String(params[k] ?? '').split(',')).filter((key) => key && !registry.has(key));
      if (missing.length) app.toast(`Not loaded here: ${missing.join(', ')}. Showing the default bots instead; load custom bots on the Developer page.`);
    },
    toast(message) {
      const el = document.getElementById('toast');
      if (!el) return;
      el.textContent = message;
      el.hidden = false;
      clearTimeout(app.toastTimer);
      app.toastTimer = setTimeout(() => { el.hidden = true; }, 5000);
    },
  };
  function findBot(identity) {
    const key = `${identity.id}@${identity.version}`;
    const bot = registry.get(key);
    if (!bot) return null;
    if ((bot.sourceHash ?? null) !== (identity.sourceHash ?? null)) return null;
    return bot;
  }
  return app;
}

/** '#/replay?a=sprint%401&seed=7' for ('replay', { a: 'sprint@1', seed: 7 }). */
export function routeHash(screen, params) {
  const query = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)])).toString();
  return `#/${screen}${query ? `?${query}` : ''}`;
}

/** Parses location.hash into { screen, params }; an unknown screen is the arena. */
export function parseRoute(hash) {
  const text = String(hash || '').replace(/^#\/?/, '');
  const [name, query = ''] = text.split('?');
  const screen = Object.hasOwn(SCREENS, name) ? name : 'arena';
  return { screen, params: Object.fromEntries(new URLSearchParams(query)) };
}

function start() {
  const app = createApp();
  const view = document.getElementById('view');
  let cleanup = () => {};
  const render = () => {
    const { screen, params } = parseRoute(location.hash);
    cleanup();
    for (const link of document.querySelectorAll('[data-screen]')) link.classList.toggle('active', link.dataset.screen === screen);
    document.title = `BotArena · ${SCREENS[screen].title}`;
    cleanup = SCREENS[screen].render(view, app, params) ?? (() => {});
    document.body.dataset.screen = screen;
  };
  app.rerender = render;
  window.addEventListener('hashchange', render);
  render();
  window.botArena = app;
}

if (typeof document !== 'undefined') start();
