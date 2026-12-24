// Replay: reopen any finished duel from its seed (or from an imported JSON log) and step through
// every order of both legs, with the reason each order was won, lost or left unclaimed.
import { duelTimeline } from '../engine/duelEngine.js';
import { duelLogFileName, exportDuelLogJson } from '../log/duelLogJson.js';
import { botSelect, downloadText, h, mount, signed } from './dom.js';
import { orderCard, orderTimeline, scoreChart, seedHashBand } from './duelView.js';

/** Draws the replay into `root`. params: a, b, seed, step (1-60), or source=import for the last imported log. */
export function renderReplayScreen(root, app, params) {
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
  const timelineSlot = h('div');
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
        h('div.replay-main', {}, orderCard(step, log, names), h('div.side-boxes', {}, sideBox('A'), sideBox('B')), scoreChart(steps, state.step, names.colors, 640, 90)),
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
