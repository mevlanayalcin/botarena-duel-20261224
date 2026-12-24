// Leaderboard: a round-robin of every built-in bot (and, if asked, the bots loaded on the developer
// page): wins, draws, losses, league points (3 per win, 1 per draw), average score and a head-to-head grid.
import { sha256Hex } from '../engine/duelLogHash.js';
import { POINTS_PER_DRAW, POINTS_PER_WIN, leagueSeeds, runRoundRobin } from '../league/roundRobinLeaderboard.js';
import { fixed1, h, mount } from './dom.js';

const COUNTS = [4, 8, 16, 32];

/** Draws the leaderboard into `root`. params: base (seed text), count (seeds per pair), custom=1. */
export function renderLeaderboardScreen(root, app, params) {
  const base = app.cleanSeed(params.base || 'league');
  const count = COUNTS.includes(Number(params.count)) ? Number(params.count) : 8;
  const withCustom = params.custom === '1';
  const bots = withCustom ? app.allBots() : app.builtinBots();
  const seeds = leagueSeeds(base, count);
  const table = runRoundRobin(bots, seeds);
  const leagueHash = sha256Hex(table.duels.map((d) => d.hash).join(',')).slice(0, 12);

  const baseInput = h('input.seed-input', { value: base, 'aria-label': 'League seed base', maxLength: 40 });
  const countSelect = h('select', { 'aria-label': 'Seeds per pair' }, COUNTS.map((n) => h('option', { value: n, selected: n === count }, `${n} seeds`)));
  const customBox = h('input', { type: 'checkbox', checked: withCustom, disabled: app.customBots().length === 0 });
  const rerun = () => app.navigate('leaderboard', { base: app.cleanSeed(baseInput.value), count: countSelect.value, custom: customBox.checked ? '1' : '0' });

  const rows = table.rows.map((row) =>
    h('tr', {},
      h('td.rank', {}, row.rank),
      h('td.botcell', {}, h('span.dot', { style: { background: app.colorOf(row.key) } }), h('b', {}, app.labelOf(row.key)), h('small', {}, row.bot.description)),
      h('td', {}, row.played), h('td.w', {}, row.wins), h('td.d', {}, row.draws), h('td.l', {}, row.losses),
      h('td.pts', {}, row.points), h('td', {}, fixed1(row.averageScore)), h('td.muted', {}, fixed1(row.averageAgainst))),
  );
  const keys = table.rows.map((r) => r.key);
  // Opens the duel exactly as the league played it (A and B in the order the round-robin paired them).
  const openPairing = (rowKey, colKey) => {
    const duel = table.duels.find((d) => (d.a === rowKey && d.b === colKey) || (d.a === colKey && d.b === rowKey));
    app.navigate('replay', { a: duel.a, b: duel.b, seed: duel.seed, step: 1 });
  };
  const matrix = h('table.matrix', {},
    h('thead', {}, h('tr', {}, h('th', {}, 'pts vs →'), keys.map((k) => h('th', { style: { color: app.colorOf(k) } }, app.shortLabelOf(k))))),
    h('tbody', {}, keys.map((rowKey) => h('tr', {},
      h('th', { style: { color: app.colorOf(rowKey) } }, app.shortLabelOf(rowKey)),
      keys.map((colKey) => {
        if (rowKey === colKey) return h('td.self', {}, '—');
        const pts = table.matrix[rowKey][colKey] ?? 0;
        const max = count * POINTS_PER_WIN;
        const tone = pts / max > 0.6 ? '.good' : pts / max < 0.4 ? '.bad' : '';
        return h(`td.cell${tone}`, { title: `${app.labelOf(rowKey)} vs ${app.labelOf(colKey)}: ${pts} of ${max} points. Click for the replay of seed ${seeds[0]}.`, onclick: () => openPairing(rowKey, colKey) }, pts);
      })))),
  );

  mount(
    root,
    h('section.screen.leaderboard', {},
      h('div.setup-bar', {},
        h('span.form-title', {}, 'Round-robin'),
        h('label.seed-label', {}, 'Seed base', baseInput),
        h('label', {}, countSelect),
        h('label.check', {}, customBox, 'include custom bots'),
        h('button.btn.primary', { onclick: rerun }, 'Run league'),
        h('span.spacer'),
        h('span.league-hash', {}, `${table.duels.length} duels · hash ${leagueHash}`)),
      h('p.note', {}, `Every pair duels on ${count} seeds (${seeds[0]} … ${seeds[seeds.length - 1]}); each duel plays both seat orders (leg 1: A in seat 1, leg 2: seats swapped), so B vs A would only repeat it with the legs swapped. ${POINTS_PER_WIN} points per win, ${POINTS_PER_DRAW} per draw; ties in the table break on average score.`),
      h('div.board-grid', {},
        h('div', {}, h('table.board', {},
          h('thead', {}, h('tr', {}, ['#', 'Bot', 'P', 'W', 'D', 'L', 'Pts', 'Avg score', 'Avg conceded'].map((t) => h('th', {}, t)))),
          h('tbody', {}, rows)),
        h('div.league-stats', {},
          h('div.stat', {}, h('span', {}, 'Orders played'), h('b', {}, table.stats.orders)),
          h('div.stat', {}, h('span', {}, 'No valid bid'), h('b', {}, table.stats.unclaimed)),
          h('div.stat', {}, h('span', {}, 'Ties → seat 1'), h('b', {}, table.stats.seatTies)),
          h('div.stat', {}, h('span', {}, 'Drawn duels'), h('b', {}, table.stats.draws)))),
        h('div.matrix-wrap', {}, h('h3', {}, 'Head to head (league points)'), matrix, h('p.note', {}, 'Click a cell to replay that pairing.'))),
    ),
  );
  return () => {};
}
