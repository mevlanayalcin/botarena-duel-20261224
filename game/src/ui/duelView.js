// The pieces of a duel shared by the arena and the replay: the seed and log-hash band, the two bot
// panels, the order card, the 2 x 30 order timeline and the running-score chart. Each draws one step
// of the engine's duelTimeline; none of them computes a result itself.
import { COST_PER_UNIT, START_CAPACITY, TIE_PRIORITY_SEAT, explainRound } from '../engine/duelEngine.js';
import { h, signed } from './dom.js';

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

/** One bot's panel for the current step: seat, capacity bar, scores and this order's bid. */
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
    h('div.cap-row', {}, h('span', {}, 'Capacity'), h('b', {}, `${capacity} / ${START_CAPACITY}`)),
    h('div.cap-bar', {}, cells),
    h('div.score-row', {}, h('div', {}, h('span', {}, 'Leg score'), h('b', {}, legScore)), h('div', {}, h('span', {}, 'Total'), h('b.total', {}, total))),
  );
}

function bidBadge(bid, won) {
  if (!bid) return h('span.bid.none', {}, '–');
  if (bid.status === 'pass') return h('span.bid.pass', {}, 'PASS');
  if (bid.status === 'invalid') return h('span.bid.invalid', { title: bid.reason }, h('s', {}, bid.amount ?? '?'), h('small', {}, bid.reason));
  return h(`span.bid${won ? '.win' : ''}`, {}, bid.amount);
}

/** The current order: size as unit blocks, ceiling, cost, the winner and why. */
export function orderCard(step, log, names) {
  if (!step) {
    return h('div.order-card', {}, h('div.order-title', {}, 'Ready'), h('p.why', {}, `Press play: ${log.orders.length} sealed-bid orders, played twice with seats swapped.`));
  }
  const { round, leg, seats } = step;
  const units = [];
  for (let i = 0; i < round.size; i += 1) units.push(h('span.unit'));
  const winner = round.winnerSide;
  const banner = winner
    ? h('div.result-banner', { style: { '--bot': names.colors[winner] } }, `${names[winner]} wins at ${round.price}`, h('span.gain', {}, signed(round.gain)), round.tie ? h('span.tie', {}, 'tie → seat 1') : null)
    : h('div.result-banner.nobody', {}, 'Nobody wins: no valid bid');
  return h(
    'div.order-card',
    {},
    h('div.order-title', {}, `Order ${round.order} / ${log.orders.length}`, h('span.leg-tag', {}, `Leg ${leg}`)),
    h('div.order-facts', {},
      h('div.fact', {}, h('span', {}, 'Size'), h('div.units', {}, units), h('b', {}, `${round.size} u`)),
      h('div.fact', {}, h('span', {}, 'Ceiling'), h('b.big', {}, round.ceiling)),
      h('div.fact', {}, h('span', {}, `Cost (${COST_PER_UNIT}/u)`), h('b.big', {}, round.cost)),
    ),
    banner,
    h('p.why', {}, explainRound(round, seats, names)),
  );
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

/** Running total of both sides over the 60 steps, as an SVG line chart up to `current`. */
export function scoreChart(steps, current, colors, width = 520, height = 120) {
  const max = Math.max(10, ...steps.map((s) => Math.max(s.totals.A, s.totals.B)));
  const x = (i) => 8 + ((width - 16) * i) / steps.length;
  const y = (v) => height - 8 - ((height - 16) * v) / max;
  const line = (side) => {
    let d = `M${x(0)},${y(0)}`;
    for (let i = 0; i < current; i += 1) d += ` L${x(i + 1)},${y(steps[i].totals[side])}`;
    return d;
  };
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('class', 'score-chart');
  const add = (tag, attrs) => {
    const el = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    svg.append(el);
    return el;
  };
  add('line', { x1: x(30), x2: x(30), y1: 4, y2: height - 4, stroke: '#3a4256', 'stroke-dasharray': '4 4' });
  add('text', { x: x(30) + 6, y: 16, fill: '#8a93a8', 'font-size': 13 }).textContent = 'seats swap';
  for (const side of ['A', 'B']) add('path', { d: line(side), fill: 'none', stroke: colors[side], 'stroke-width': 3, 'stroke-linejoin': 'round' });
  return svg;
}
