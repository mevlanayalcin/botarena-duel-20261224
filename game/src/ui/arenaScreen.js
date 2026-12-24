// Arena / live duel: pick bot A, bot B and a seed, then play the duel order by order with both
// sealed bids, the winner, capacity left and the running score; play, pause, step back and forward.
import { duelTimeline } from '../engine/duelEngine.js';
import { botSelect, h, mount } from './dom.js';
import { botPanel, orderCard, orderTimeline, scoreChart, seedHashBand } from './duelView.js';

const SPEEDS = [
  ['0.5', 1600],
  ['1', 800],
  ['2', 400],
  ['4', 200],
];

/** Draws the arena into `root`; returns a cleanup function that stops playback. */
export function renderArenaScreen(root, app, params) {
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
      seedHashBand(log.seed, hash, h('div.rule-chip', {}, 'Lowest valid bid wins · bid > 3×size, ≤ ceiling · tie → seat 1')),
      h(
        'div.duel-grid',
        {},
        botPanel('A', log.bots.A, names.colors.A, step, log, names.A),
        h('div.center-col', {}, orderCard(step, log, names), verdict, scoreChart(steps, state.step, names.colors, 560, 150)),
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
