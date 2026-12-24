// Version comparison: bot version X and version Y each duel the same three opponents on the same
// seeds; the screen shows the score difference and every order whose result changed.
import { COMPARISON_SEEDS, compareBotVersions } from '../league/versionComparison.js';
import { botSelect, fixed1, h, mount, signed } from './dom.js';

/** Draws the comparison into `root`. params: x, y (bot keys), opp (3 keys, comma-separated), seeds (comma-separated). */
export function renderCompareScreen(root, app, params) {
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
