// The five screens: Arena (live duel), Replay, Leaderboard, Version comparison and Developer, with the
// pieces they share and the small DOM helpers. Every number they show comes from the engine's duel log.
import { COST_PER_UNIT, ORDERS_PER_DUEL, PRICE_CEILING_RANGE, RULES_SUMMARY, START_CAPACITY, TIE_PRIORITY_SEAT, duelTimeline, explainRound, sha256Hex, winningBidRange } from './rules/sealedBidDuel.js';
import { BOT_INTERFACE, BOT_VIEW_FIELDS, CUSTOM_BOT_TEMPLATE } from './bots/botInterface.js';
import { duelLogFileName, exportDuelLogJson } from './log/duelLogJson.js';
import { COMPARISON_SEEDS, POINTS_PER_DRAW, POINTS_PER_WIN, compareBotVersions, leagueSeeds, runRoundRobin } from './league/roundRobinAndVersionDiff.js';

// Arena / live duel: pick bot A, bot B and a seed, then play the duel order by order with both
// sealed bids, the winner, capacity left and the running score; play, pause, step back and forward.

/** Draws the arena into `root`; returns a cleanup function that stops playback. */
export function arenaScreen(root, app, params) {
  app.warnUnknownBots(params);
  const picked = app.pickDuel(params);
  const state = {
    a: picked.a,
    b: picked.b,
    seed: picked.seed,
    step: Number.isInteger(Number(params.step)) ? Math.max(0, Math.min(60, Number(params.step))) : 0,
    speed: SPEEDS.some(([s]) => s === params.speed) ? params.speed : '1',
    playing: params.play === '1',
    timer: null,
  };
  let duel = app.duel(state.a, state.b, state.seed);
  let steps = duelTimeline(duel.log);

  const seedInput = h('input.seed-input', { value: state.seed, 'aria-label': 'Seed', maxLength: 64, onkeydown: (e) => e.key === 'Enter' && start() });
  const setup = h(
    'div.setup-bar',
    {},
    h('label', {}, h('span.side-tag', {}, 'A'), botSelect(app.botOptions(), state.a, (v) => { state.a = v; start(); }, 'Bot A')),
    h('span.vs', {}, 'vs'),
    h('label', {}, h('span.side-tag.b', {}, 'B'), botSelect(app.botOptions(), state.b, (v) => { state.b = v; start(); }, 'Bot B')),
    h('label.seed-label', {}, 'Seed', seedInput),
    h('button.btn', { onclick: () => { seedInput.value = app.nextSeed(seedInput.value); start(); } }, 'Next seed'),
    h('button.btn.primary', { onclick: () => start() }, 'Start duel'),
  );
  const stage = h('div.stage');
  // The controls are built once, so a click or an open menu is never lost to a playback tick.
  const playButton = h('button.ctl.play', { title: 'Play / pause (space)', onclick: () => togglePlay() });
  const stepCount = h('span.step-count');
  const controls = h(
    'div.controls',
    {},
    h('button.ctl', { title: 'Back to the start', onclick: () => { state.playing = false; go(0); } }, '⏮'),
    h('button.ctl', { title: 'Step back (←)', onclick: () => { state.playing = false; go(state.step - 1); } }, '◀'),
    playButton,
    h('button.ctl', { title: 'Step forward (→)', onclick: () => { state.playing = false; go(state.step + 1); } }, '▶'),
    h('button.ctl', { title: 'Jump to the end', onclick: () => { state.playing = false; go(steps.length); } }, '⏭'),
    h('label.speed', {}, 'Speed', h('select', { onchange: (e) => { state.speed = e.target.value; schedule(); } }, SPEEDS.map(([s]) => h('option', { value: s, selected: s === state.speed }, `${s}x`)))),
    stepCount,
    h('button.btn', { onclick: () => app.navigate('replay', { a: state.a, b: state.b, seed: state.seed, step: Math.max(1, state.step) }) }, 'Open in replay'),
  );
  mount(root, h('section.screen.arena', {}, setup, stage, controls));

  function start() {
    state.seed = app.cleanSeed(seedInput.value);
    seedInput.value = state.seed;
    duel = app.duel(state.a, state.b, state.seed);
    steps = duelTimeline(duel.log);
    state.step = 0;
    state.playing = true;
    app.replaceParams({ a: state.a, b: state.b, seed: state.seed });
    schedule();
    draw();
  }

  function go(step) {
    state.step = Math.max(0, Math.min(steps.length, step));
    if (state.step === steps.length) state.playing = false;
    schedule();
    draw();
  }

  function schedule() {
    clearInterval(state.timer);
    state.timer = null;
    if (!state.playing) return;
    const ms = SPEEDS.find(([s]) => s === state.speed)[1];
    state.timer = setInterval(() => go(state.step + 1), ms);
  }

  function draw() {
    const { log, hash } = duel;
    app.current = { a: state.a, b: state.b, seed: state.seed };
    const names = app.namesFor(log, state.a, state.b);
    const step = state.step > 0 ? steps[state.step - 1] : null;
    const done = state.step === steps.length;
    const verdict = done
      ? h('div.verdict', { style: { '--bot': log.winner === 'draw' ? '#8a93a8' : names.colors[log.winner] } },
          log.winner === 'draw' ? `Draw ${log.totals.A} : ${log.totals.B}` : `${names[log.winner]} wins the duel ${log.totals[log.winner]} : ${log.totals[log.winner === 'A' ? 'B' : 'A']}`)
      : null;
    mount(
      stage,
      seedHashBand(log.seed, hash, h('div.band-note', {}, `Step ${state.step} / ${steps.length}`, h('br'), 'same seed + bots → same log')),
      h(
        'div.duel-grid',
        {},
        botPanel('A', log.bots.A, names.colors.A, step, log, names.A),
        h('div.center-col', {}, orderCard(step, log, names), verdict, rulesCard()),
        botPanel('B', log.bots.B, names.colors.B, step, log, names.B),
      ),
      orderTimeline(steps, state.step, names.colors, (s) => { state.playing = false; go(s); }),
    );
    playButton.textContent = state.playing ? '⏸ Pause' : done ? '↻ Replay' : '▶ Play';
    stepCount.textContent = `Step ${state.step} / ${steps.length}`;
  }

  function togglePlay() {
    if (state.step === steps.length) state.step = 0;
    state.playing = !state.playing;
    schedule();
    draw();
  }

  const onKey = (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
    if (e.key === ' ' && e.target instanceof HTMLButtonElement) return;
    if (e.key === ' ') { e.preventDefault(); togglePlay(); }
    if (e.key === 'ArrowRight') { state.playing = false; go(state.step + 1); }
    if (e.key === 'ArrowLeft') { state.playing = false; go(state.step - 1); }
  };
  document.addEventListener('keydown', onKey);
  schedule();
  draw();
  return () => {
    clearInterval(state.timer);
    document.removeEventListener('keydown', onKey);
  };
}

/** Playback speeds: label and milliseconds per order. */
const SPEEDS = [
  ['0.5', 1600],
  ['1', 800],
  ['2', 400],
  ['4', 200],
];

// Replay: reopen any finished duel from its seed (or from an imported JSON log) and step through
// every order of both legs, with the reason each order was won, lost or left unclaimed.

/** Draws the replay into `root`. params: a, b, seed, step (1-60), or source=import for the last imported log. */
export function replayScreen(root, app, params) {
  const imported = params.source === 'import' && app.imported ? app.imported : null;
  if (!imported) app.warnUnknownBots(params);
  if (params.source === 'import' && !imported) app.toast('No imported log in this tab (imports are kept in memory only): showing the last duel instead.');
  const picked = app.pickDuel(params);
  const state = {
    a: picked.a,
    b: picked.b,
    seed: picked.seed,
    step: Math.max(1, Math.min(60, Math.floor(Number(params.step)) || 1)),
  };
  if (!imported) app.current = { a: state.a, b: state.b, seed: state.seed };
  const duel = imported ? { log: imported.log, hash: imported.hash, checks: imported.checks } : app.duel(state.a, state.b, state.seed);
  const log = duel.log;
  const steps = duelTimeline(log);
  const names = imported ? app.namesForImported(log) : app.namesFor(log, state.a, state.b);
  const verified = imported ? imported.checks : app.verify(duel);

  const form = { a: state.a, b: state.b };
  const seedInput = h('input.seed-input', { value: log.seed, 'aria-label': 'Seed', maxLength: 64 });
  const openForm = h(
    'form.setup-bar',
    { onsubmit: (e) => { e.preventDefault(); app.navigate('replay', { a: form.a, b: form.b, seed: app.cleanSeed(seedInput.value), step: 1 }); } },
    h('span.form-title', {}, 'Open duel'),
    botSelect(app.botOptions(), state.a, (v) => { form.a = v; }, 'Bot A'),
    h('span.vs', {}, 'vs'),
    botSelect(app.botOptions(), state.b, (v) => { form.b = v; }, 'Bot B'),
    h('label.seed-label', {}, 'Seed', seedInput),
    h('button.btn.primary', { type: 'submit' }, 'Open replay'),
    h('span.spacer'),
    h('button.btn', { type: 'button', onclick: () => downloadText(duelLogFileName(log), exportDuelLogJson(log)) }, '⤓ Export JSON'),
    h('button.btn', { type: 'button', onclick: () => app.pickAndImport() }, '⤒ Import JSON'),
  );
  const stage = h('div.stage');
  // The scrubber is built once, so dragging the slider is never cut off by a redraw.
  const slider = h('input', { type: 'range', min: 1, max: steps.length, value: state.step, 'aria-label': 'Step', oninput: (e) => go(Number(e.target.value)) });
  const stepCount = h('span.step-count');
  const timelineSlot = h('div.timeline-slot');
  const scrubber = h('div.scrubber', {},
    h('button.ctl', { onclick: () => go(state.step - 1), title: 'Previous order (←)' }, '◀'),
    slider,
    h('button.ctl', { onclick: () => go(state.step + 1), title: 'Next order (→)' }, '▶'),
    stepCount,
    h('button.btn', { onclick: () => app.navigate('arena', { a: state.a, b: state.b, seed: log.seed, step: state.step }), disabled: Boolean(imported) }, 'Watch in arena'));
  mount(root, h('section.screen.replay', {}, openForm, stage, scrubber, timelineSlot));

  function go(step) {
    state.step = Math.max(1, Math.min(steps.length, step));
    app.replaceParams({ ...(imported ? { source: 'import' } : { a: state.a, b: state.b, seed: log.seed }), step: state.step });
    draw();
  }

  function draw() {
    const step = steps[state.step - 1];
    const failed = verified.some((c) => c.ok === false);
    const rerun = verified.find((c) => c.name === 'replay')?.ok === true;
    const tone = failed ? '.bad' : rerun ? '' : '.partial';
    const badge = h(`div.verify-chip${tone}`, { title: verified.map((c) => `${c.name}: ${c.detail}`).join('\n') },
      failed ? '✗ log fails its checks' : rerun ? '✓ re-run from seed: identical log' : '✓ rules re-checked · not re-run (bot not loaded)');
    const legRounds = log.legs[step.leg - 1];
    const table = h(
      'div.leg-table-wrap',
      {},
      h('table.leg-table', {},
        h('thead', {}, h('tr', {}, h('th', {}, '#'), h('th', {}, 'Size'), h('th', {}, 'Ceil'),
          h('th', {}, `${names[legRounds.seats[0]]} (S1)`), h('th', {}, `${names[legRounds.seats[1]]} (S2)`), h('th', {}, 'Winner'), h('th', {}, 'Gain'))),
        h('tbody', {}, legRounds.rounds.map((round, i) => {
          const index = (step.leg - 1) * 30 + i + 1;
          const w = round.winnerSide;
          return h(`tr${index === state.step ? '.now' : ''}`, { onclick: () => go(index) },
            h('td', {}, round.order), h('td', {}, round.size), h('td', {}, round.ceiling),
            ...round.bids.map((b) => h(`td.bidcell.st-${b.status}${round.winnerSeat === b.seat ? '.won' : ''}`, { title: b.reason }, b.status === 'bid' ? b.amount : b.status === 'pass' ? 'pass' : `✗${b.amount ?? ''}`)),
            h('td', { style: w ? { color: names.colors[w] } : {} }, w ? names[w] : '—'),
            h('td', {}, w ? signed(round.gain) : '0'));
        })),
      ),
    );
    const sideBox = (side) => {
      const seat = step.seats.indexOf(side) + 1;
      return h('div.side-box', { style: { '--bot': names.colors[side] } },
        h('b', {}, names[side]), h('span', {}, `S${seat} · cap ${step.round.capacity[seat - 1]} · leg ${step.round.score[seat - 1]}`), h('span.total', {}, step.totals[side]));
    };
    mount(
      stage,
      seedHashBand(log.seed, duel.hash, badge),
      h('div.replay-grid', {},
        h('div.replay-main', {}, orderCard(step, log, names), h('div.side-boxes', {}, sideBox('A'), sideBox('B'))),
        table),
    );
    mount(timelineSlot, orderTimeline(steps, state.step, names.colors, go));
    if (Number(slider.value) !== state.step) slider.value = String(state.step);
    stepCount.textContent = `Step ${state.step} / ${steps.length} · Leg ${step.leg} order ${step.round.order}`;
    const now = table.querySelector('tr.now');
    if (now) table.scrollTop = Math.max(0, now.offsetTop - table.clientHeight / 2 + now.offsetHeight / 2);
  }

  const onKey = (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key === 'ArrowRight') go(state.step + 1);
    if (e.key === 'ArrowLeft') go(state.step - 1);
  };
  document.addEventListener('keydown', onKey);
  draw();
  return () => document.removeEventListener('keydown', onKey);
}

// Leaderboard: a round-robin of every built-in bot (and, if asked, the bots loaded on the developer
// page): wins, draws, losses, league points (3 per win, 1 per draw), average score and a head-to-head grid.

/** Draws the leaderboard into `root`. params: base (seed text), count (seeds per pair), custom=1. */
export function leaderboardScreen(root, app, params) {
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

// Version comparison: bot version X and version Y each duel the same three opponents on the same
// seeds; the screen shows the score difference and every order whose result changed.

/** Draws the comparison into `root`. params: x, y (bot keys), opp (3 keys, comma-separated), seeds (comma-separated). */
export function compareScreen(root, app, params) {
  app.warnUnknownBots(params, ['x', 'y', 'opp']);
  const pick = (key, fallback) => (app.hasBot(key) ? key : fallback);
  const state = {
    x: pick(params.x, 'taktik@1'),
    y: pick(params.y, 'taktik@2'),
    opp: (params.opp ? params.opp.split(',') : ['sprint@1', 'marge@1', 'zufall-fix@1']).slice(0, 3).map((k, i) => pick(k, ['sprint@1', 'marge@1', 'zufall-fix@1'][i])),
    seeds: (params.seeds ? params.seeds.split(',') : [...COMPARISON_SEEDS]).map((s) => s.trim()).filter(Boolean).map((s) => app.cleanSeed(s)).slice(0, 12),
  };
  while (state.opp.length < 3) state.opp.push('sprint@1');
  const result = compareBotVersions(app.getBot(state.x), app.getBot(state.y), state.opp.map((k) => app.getBot(k)), state.seeds);
  const seedsInput = h('input.seed-input.wide', { value: state.seeds.join(', '), 'aria-label': 'Seeds' });
  const run = () => app.navigate('compare', { x: state.x, y: state.y, opp: state.opp.join(','), seeds: seedsInput.value.split(',').map((s) => s.trim()).filter(Boolean).join(',') });
  const opts = app.botOptions();
  const openOrder = (botKey, c) => app.navigate('replay', { a: botKey, b: c.opponent, seed: c.seed, step: (c.leg - 1) * 30 + c.order });

  const card = (label, key, t, other) => h('div.cmp-card', { style: { '--bot': app.colorOf(key) } },
    h('span.cmp-tag', {}, label), h('b.cmp-name', {}, app.labelOf(key)),
    h('div.cmp-wdl', {}, h('span.w', {}, `${t.wins}W`), h('span.d', {}, `${t.draws}D`), h('span.l', {}, `${t.losses}L`)),
    h('div.cmp-avg', {}, `avg ${fixed1(t.score / Math.max(1, t.duels))}`, other ? h('span.delta', {}, signed(Math.round((t.score - other.score) / Math.max(1, t.duels) * 10) / 10)) : null));
  const swing = result.changedOrders.reduce((s, c) => s + c.swing, 0);

  const duelRows = result.duels.map((d) => h('tr', { title: 'Open version Y\'s duel (X: the X cell)', onclick: () => app.navigate('replay', { a: state.y, b: d.opponent, seed: d.seed, step: 1 }) },
    h('td', {}, app.labelOf(d.opponent)), h('td.mono', {}, d.seed),
    h(`td.res.${d.x.result}`, { title: 'Open version X\'s duel', onclick: (e) => { e.stopPropagation(); app.navigate('replay', { a: state.x, b: d.opponent, seed: d.seed, step: 1 }); } }, `${d.x.result} ${d.x.total}:${d.x.against}`),
    h(`td.res.${d.y.result}`, {}, `${d.y.result} ${d.y.total}:${d.y.against}`),
    h(`td.${d.delta > 0 ? 'up' : d.delta < 0 ? 'down' : 'same'}`, {}, signed(d.delta)),
    h('td.muted.mono', {}, `${d.x.hash.slice(0, 4)}/${d.y.hash.slice(0, 4)}`)));
  const changedRows = result.changedOrders.map((c) => h('tr', { title: 'Open version Y\'s duel at this order (X: the X cell)', onclick: () => openOrder(state.y, c) },
    h('td', {}, app.shortLabelOf(c.opponent)), h('td.mono', {}, c.seed), h('td', {}, `L${c.leg} #${c.order}`), h('td.muted', {}, `${c.size}u ≤${c.ceiling}`),
    h(`td.oc.${c.x.outcome}`, { title: 'Open version X\'s duel at this order', onclick: (e) => { e.stopPropagation(); openOrder(state.x, c); } }, `${c.x.bid} vs ${c.x.rivalBid} → ${c.x.outcome}`),
    h(`td.oc.${c.y.outcome}`, {}, `${c.y.bid} vs ${c.y.rivalBid} → ${c.y.outcome}`),
    h(`td.${c.swing > 0 ? 'up' : c.swing < 0 ? 'down' : 'same'}`, {}, signed(c.swing))));

  mount(root, h('section.screen.compare', {},
    h('div.setup-bar', {},
      h('label', {}, h('span.side-tag', {}, 'X'), botSelect(opts, state.x, (v) => { state.x = v; run(); }, 'Version X')),
      h('label', {}, h('span.side-tag.b', {}, 'Y'), botSelect(opts, state.y, (v) => { state.y = v; run(); }, 'Version Y')),
      h('span.form-title', {}, 'vs'),
      state.opp.map((k, i) => botSelect(opts, k, (v) => { state.opp[i] = v; run(); }, `Opponent ${i + 1}`)),
      h('label.seed-label', {}, 'Seeds', seedsInput),
      h('button.btn.primary', { onclick: run }, 'Compare')),
    h('div.cmp-summary', {},
      card('Version X', state.x, result.totals.x, null),
      card('Version Y', state.y, result.totals.y, result.totals.x),
      h('div.cmp-card.changes', {}, h('span.cmp-tag', {}, 'Orders changed'), h('b.cmp-name.big', {}, result.changedOrders.length), h('div.cmp-avg', {}, `of ${result.duels.length * 60} · Y swing ${signed(swing)} pts`)),
      h('div.cmp-card.per-opp', {}, h('span.cmp-tag', {}, 'Per opponent: X → Y avg'),
        result.perOpponent.map((p) => h('div.per-row', {}, h('span', { style: { color: app.colorOf(p.opponent) } }, app.shortLabelOf(p.opponent)),
          h('b', {}, `${fixed1(p.x.score / p.x.duels)} → ${fixed1(p.y.score / p.y.duels)}`))))),
    h('div.cmp-grid', {},
      h('div.cmp-col', {}, h('h3', {}, `Duels: same opponents, same seeds (${state.seeds.length} seeds)`),
        h('table.cmp-table', {}, h('thead', {}, h('tr', {}, ['Opponent', 'Seed', 'X', 'Y', 'Δ', 'Log X / Y'].map((t) => h('th', {}, t)))), h('tbody', {}, duelRows)),
        sourceCard(app, state.y)),
      h('div.cmp-col', {}, h('h3', {}, `Orders where the result changed (${result.changedOrders.length})`),
        h('div.changed-wrap', {}, h('table.cmp-table', {}, h('thead', {}, h('tr', {}, ['Opp', 'Seed', 'Order', 'Task', 'X: bid vs rival', 'Y: bid vs rival', 'Δ'].map((t) => h('th', {}, t)))), h('tbody', {}, changedRows))),
        h('p.note', {}, 'Click a row for version Y\'s duel at that order, or the X cell for version X\'s.'))),
  ));
  return () => {};
}

/** Version Y's own bid() source, as the engine runs it, with a button to edit it as a custom bot. */
function sourceCard(app, key) {
  const bot = app.getBot(key);
  const code = bot.source ?? `bid${String(bot.bid).replace(/^bid\s*/, '')}`;
  const draft = bot.source ?? `export default {\n  id: '${bot.id}-edit',\n  name: '${bot.name} edit',\n  version: '${bot.version}',\n  ${code.split('\n').join('\n  ')},\n};\n`;
  return h('div.src-card', {},
    h('div.src-head', {}, h('span.cmp-tag', {}, `Y source · ${app.labelOf(key)}`), h('code', {}, 'bid(view, memory)'),
      h('button.btn.small', { onclick: () => { app.draftSource = draft; app.navigate('developer'); } }, 'Edit in developer')),
    h('pre.src', {}, code));
}

// Developer page: the bot interface, an editor that loads a bot from ES module source, and the JSON
// export and import of a full duel log (imports are verified, then opened in the replay).

/** Draws the developer page into `root`. */
export function developerScreen(root, app) {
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
        h('pre.sig', {}, `export default {\n  id, name, version,\n  ${BOT_INTERFACE}\n}`),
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

/** Seeds per pair the leaderboard offers. */
const COUNTS = [4, 8, 16, 32];

// The pieces of a duel shared by the arena and the replay: the seed and log-hash band, the two bot
// panels, the order card, the 2 x 30 order timeline and the running-score chart. Each draws one step
// of the engine's duelTimeline; none of them computes a result itself.

/** The big seed and duel-log hash, readable in a screenshot. */
export function seedHashBand(seed, hash, extra = null) {
  return h(
    'div.seed-band',
    {},
    h('div.seed-chip', {}, h('span.chip-label', {}, 'SEED'), h('span.chip-value', { id: 'seed-value' }, seed)),
    h('div.seed-chip', {}, h('span.chip-label', {}, 'LOG HASH'), h('span.chip-value.hash', { id: 'log-hash' }, hash)),
    extra,
  );
}

/** The duel's rules, numbered, beside the seed and hash: what every order on screen is decided by. */
export function rulesCard() {
  const rule = (n, text) => h('li', {}, h('b', {}, n), text);
  return h('ol.rules-card', { 'aria-label': 'Rules' },
    rule(1, `${ORDERS_PER_DUEL} orders, played twice, seats swapped`),
    rule(2, `${START_CAPACITY} units per bot, each leg`),
    rule(3, `valid: cost < bid ≤ ceiling, units left`),
    rule(4, 'lowest valid bid wins'),
    rule(5, `tie → seat ${TIE_PRIORITY_SEAT} · no valid bid → nobody`),
    rule(6, 'winner earns bid − cost'));
}

/** One bot's panel for the current step: seat, this order's sealed bid with its three rule checks, capacity and scores. */
export function botPanel(side, bot, color, step, log, label) {
  const legIndex = step ? step.leg - 1 : 0;
  const seats = log.legs[legIndex].seats;
  const seat = seats.indexOf(side) + 1;
  const round = step ? step.round : null;
  const capacity = round ? round.capacity[seat - 1] : START_CAPACITY;
  const legScore = round ? round.score[seat - 1] : 0;
  const total = step ? step.totals[side] : 0;
  const bid = round ? round.bids[seat - 1] : null;
  const won = round && round.winnerSide === side;
  const cells = [];
  for (let i = 0; i < START_CAPACITY; i += 1) cells.push(h(`span.cap-cell${i < capacity ? '.on' : ''}`, { style: i < capacity ? { background: color } : {} }));
  return h(
    `div.bot-panel${won ? '.won' : ''}`,
    { style: { '--bot': color } },
    h('div.bot-head', {}, h('span.side-tag', {}, side), h('span.bot-name', {}, label)),
    h('div.bot-seat', {}, `Seat ${seat}${seat === TIE_PRIORITY_SEAT ? ' · wins ties' : ''} · Leg ${step ? step.leg : 1}`),
    h('div.bid-box', {}, h('span.bid-label', {}, 'Sealed bid'), bidBadge(bid, won)),
    bidChecks(round, bid, seat),
    h('div.cap-row', {}, h('span', {}, 'Capacity left'), h('b', {}, `${capacity} / ${START_CAPACITY}`)),
    h('div.cap-bar', {}, cells),
    h('div.score-row', {}, h('div', {}, h('span', {}, `Leg ${step ? step.leg : 1}`), h('b', {}, legScore)), h('div', {}, h('span', {}, 'Total'), h('b.total', {}, total))),
  );
}

/**
 * The three rules a bid must pass, checked for this bot on this order: above cost, not above the
 * ceiling, enough capacity left before the order. A pass shows as a pass, never as a failed check.
 */
function bidChecks(round, bid, seat) {
  if (!round || !bid) return h('ul.checks.idle', {}, h('li', {}, 'bid > cost'), h('li', {}, 'bid ≤ ceiling'), h('li', {}, 'units ≤ capacity'));
  const before = round.capacity[seat - 1] + (round.winnerSeat === seat ? round.size : 0);
  if (bid.status === 'pass') return h('ul.checks.idle', {}, h('li', {}, 'passed: no bid'), h('li', {}, `capacity ${before} before`));
  if (typeof bid.amount !== 'number') return h('ul.checks', {}, h('li.bad', {}, `✗ ${bid.reason}`));
  const row = (ok, text) => h(`li${ok ? '.ok' : '.bad'}`, {}, `${ok ? '✓' : '✗'} ${text}`);
  return h(
    'ul.checks',
    {},
    row(bid.amount > round.cost, `${bid.amount} > cost ${round.cost}`),
    row(bid.amount <= round.ceiling, `${bid.amount} ≤ ceiling ${round.ceiling}`),
    row(before >= round.size, `${round.size} u ≤ ${before} left`),
  );
}

function bidBadge(bid, won) {
  if (!bid) return h('span.bid.none', {}, '–');
  if (bid.status === 'pass') return h('span.bid.pass', {}, 'PASS');
  if (bid.status === 'invalid') return h('span.bid.invalid', { title: bid.reason }, h('s', {}, bid.amount ?? '?'), h('small', {}, 'invalid'));
  return h(`span.bid${won ? '.win' : ''}`, {}, bid.amount);
}

/** The current order: size as unit blocks, ceiling, cost, the bid ladder, the winner and why. */
export function orderCard(step, log, names) {
  if (!step) {
    return h('div.order-card', {}, h('div.order-title', {}, 'Ready'), h('p.why', {}, `Press play: ${log.orders.length} sealed-bid orders, played twice with seats swapped.`));
  }
  const { round, leg, seats } = step;
  const units = [];
  for (let i = 0; i < round.size; i += 1) units.push(h('span.unit'));
  const winner = round.winnerSide;
  const banner = winner
    ? h('div.result-banner', { style: { '--bot': names.colors[winner] } }, `${names[winner]} wins at ${round.price}`, round.tie ? h('span.tie', {}, `tie → seat ${TIE_PRIORITY_SEAT}`) : null, h('span.gain', {}, `${round.price} − ${round.cost} = ${signed(round.gain)}`))
    : h('div.result-banner.nobody', {}, 'Nobody wins: no valid bid');
  return h(
    'div.order-card',
    {},
    h('div.order-title', {}, `Order ${round.order} / ${log.orders.length}`, h('span.leg-tag', {}, `Leg ${leg}`), h('span.seat-note', {}, `seat 1: ${names[seats[0]]}`)),
    h('div.order-facts', {},
      h('div.fact', {}, h('span', {}, 'Size'), h('div.units', {}, units, h('b', {}, `${round.size} u`))),
      h('div.fact', {}, h('span', {}, 'Ceiling'), h('b.big', {}, round.ceiling)),
      h('div.fact', {}, h('span', {}, `Cost ${COST_PER_UNIT}/u`), h('b.big', {}, round.cost)),
    ),
    bidLadder(round, seats, names),
    banner,
    h('p.why', {}, explainRound(round, seats, names)),
  );
}

/**
 * The bid ladder: one price scale from 0 to the highest possible ceiling, with the invalid zone at or
 * below cost, the valid zone up to this order's ceiling, the zone above it, and both sealed bids
 * pinned on it. The lowest pin in the valid zone is the winner.
 */
export function bidLadder(round, seats, names) {
  const top = PRICE_CEILING_RANGE[1] + 2;
  const at = (v) => `${(Math.max(0, Math.min(top, v)) / top) * 100}%`;
  const zone = (from, to, cls, text, short) => h(`div.zone.${cls}`, { style: { left: at(from), width: `calc(${at(to)} - ${at(from)})` }, title: text }, to - from >= 7 ? text : to - from >= 3 ? short : '');
  const pins = round.bids.map((b, i) => {
    const side = seats[i];
    const amount = typeof b.amount === 'number' ? b.amount : null;
    if (b.status === 'pass' || amount === null) return null;
    const win = round.winnerSeat === b.seat;
    return h(`div.pin${i === 0 ? '.up' : '.down'}${win ? '.win' : ''}${b.status === 'invalid' ? '.bad' : ''}`, { style: { left: at(amount), '--bot': names.colors[side] } },
      h('span.pin-label', {}, `${names[side]} ${amount}`));
  });
  const passed = round.bids.filter((b) => b.status === 'pass').map((b) => `${names[seats[b.seat - 1]]} passed`);
  return h(
    'div.ladder',
    {},
    h('div.ladder-track', {},
      zone(0, round.cost, 'low', `≤ ${round.cost} invalid`, `≤ ${round.cost}`),
      zone(round.cost, round.ceiling, 'ok', round.ceiling > round.cost ? `valid ${round.cost + 1}–${round.ceiling}` : '', 'valid'),
      zone(round.ceiling, top, 'high', `> ${round.ceiling}`, `> ${round.ceiling}`),
      pins),
    h('div.ladder-foot', {}, h('span', {}, passed.length ? `lowest valid bid wins · ${passed.join(' · ')}` : 'lowest valid bid wins'), flipNote(round, seats, names)),
  );
}

/** Why the order went the way it did, from the other side: the bids that would have won it instead. */
function flipNote(round, seats, names) {
  const losers = round.winnerSeat === null ? [1, 2] : [3 - round.winnerSeat];
  const parts = losers.map((seat) => {
    const r = winningBidRange(round, seat);
    const who = names[seats[seat - 1]];
    if (r.from === null) return `${who} could not win it: ${r.reason}`;
    return `${who} would have won with ${r.from === r.to ? r.from : `${r.from}–${r.to}`}`;
  });
  return h('span.flip', {}, parts.join(' · '));
}

/** Two rows of 30 cells, one per order of each leg, coloured by who won; click to jump. */
export function orderTimeline(steps, current, colors, onPick) {
  const rows = [1, 2].map((leg) => {
    const cells = steps
      .map((step, index) => ({ step, index }))
      .filter(({ step }) => step.leg === leg)
      .map(({ step, index }) => {
        const shown = index < current;
        const w = step.round.winnerSide;
        return h(
          `button.tl-cell${index === current - 1 ? '.now' : ''}${shown ? '' : '.future'}`,
          { title: `Leg ${leg}, order ${step.round.order}`, style: shown && w ? { background: colors[w] } : {}, onclick: () => onPick(index + 1) },
          shown ? (w ? String(step.round.price) : '·') : '',
        );
      });
    return h('div.tl-row', {}, h('span.tl-label', {}, `Leg ${leg}`), cells);
  });
  return h('div.timeline', {}, rows);
}

// Small DOM helpers shared by every screen: element creation, select menus and number formatting.

/** Creates an element: h('div.card', { onclick }, child, ...). Strings become text nodes; null is skipped. */
export function h(tagAndClasses, props = {}, ...children) {
  const [tag, ...classes] = tagAndClasses.split('.');
  const el = document.createElement(tag || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value);
    else if (key === 'style' && typeof value === 'object') {
      for (const [prop, v] of Object.entries(value)) {
        if (prop.startsWith('--')) el.style.setProperty(prop, v);
        else el.style[prop] = v;
      }
    }
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key in el && key !== 'list' && key !== 'type') el[key] = value;
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  appendAll(el, children);
  return el;
}

function appendAll(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

/** Replaces an element's children. */
export function mount(el, ...children) {
  el.replaceChildren();
  appendAll(el, children);
  return el;
}

/** A <select> of bots; `bots` is [[key, label]], `selected` a key. */
export function botSelect(bots, selected, onchange, label) {
  return h(
    'select.bot-select',
    { onchange: (e) => onchange(e.target.value), 'aria-label': label },
    bots.map(([key, text]) => h('option', { value: key, selected: key === selected }, text)),
  );
}

/** Signed number for score swings: +4, -2, 0. */
export function signed(n) {
  return n > 0 ? `+${n}` : String(n);
}

/** One decimal place, for averages. */
export function fixed1(n) {
  return (Math.round(n * 10) / 10).toFixed(1);
}

/** Saves text as a file through a local blob: URL (no network). */
export function downloadText(fileName, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: fileName });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
