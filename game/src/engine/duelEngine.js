// The duel engine: sealed-bid delivery orders, exactly as the BotArena brief states them.
// Pure functions with no DOM, clock or Math.random, so the browser and the Node tests run the same code.
//
// Rules (see RULES_SUMMARY, shown in the app):
//  - 30 orders; each needs 1-5 capacity units and pays at most a ceiling of 8-28 points.
//  - Each bot starts each leg with 24 capacity units.
//  - Per order a bot sees size, ceiling and its own capacity left, and hands in one hidden whole-number bid or passes.
//  - A bid is valid only above cost (3 points a unit), not above the ceiling, and with enough capacity left.
//  - The lowest valid bid wins; equal bids go to seat 1 (fixed seat priority). No valid bid: nobody gets it.
//  - The winner spends the capacity and earns its bid minus its cost.
//  - The same 30 orders are played twice with the seats swapped; the higher total wins, equal totals draw.
import { createSeededRandom, normalizeSeed, randomInt } from './seededRandom.js';

export const ORDERS_PER_DUEL = 30;
export const START_CAPACITY = 24;
export const COST_PER_UNIT = 3;
export const ORDER_SIZE_RANGE = Object.freeze([1, 5]);
export const PRICE_CEILING_RANGE = Object.freeze([8, 28]);
/** Which seat wins equal valid bids. Fixed for every order of every duel. */
export const TIE_PRIORITY_SEAT = 1;
export const DUEL_LOG_FORMAT = 'botarena/duel-log@1';

export const RULES_SUMMARY = Object.freeze([
  `${ORDERS_PER_DUEL} orders, each 1-5 units with a price ceiling of 8-28 points`,
  `Each bot starts each leg with ${START_CAPACITY} capacity units`,
  `Valid bid: whole number > cost (${COST_PER_UNIT} x size), <= ceiling, enough capacity`,
  'Lowest valid bid wins; equal bids go to seat 1; no valid bid: nobody',
  'Winner spends the units and earns bid - cost',
  'Played twice with seats swapped; higher total wins, equal totals draw',
]);

/** The 30 orders of a seed: the same seed text always gives the same sequence. */
export function generateOrders(seed) {
  const random = createSeededRandom(`orders:${normalizeSeed(seed)}`);
  const orders = [];
  for (let index = 0; index < ORDERS_PER_DUEL; index += 1) {
    const size = randomInt(random, ORDER_SIZE_RANGE[0], ORDER_SIZE_RANGE[1]);
    const ceiling = randomInt(random, PRICE_CEILING_RANGE[0], PRICE_CEILING_RANGE[1]);
    orders.push({ order: index + 1, size, ceiling });
  }
  return orders;
}

/** Cost of delivering an order: 3 points per capacity unit. */
export function orderCost(order) {
  return order.size * COST_PER_UNIT;
}

/**
 * Checks one hidden bid against the rules. `raw` is what the bot returned: a whole number to bid,
 * or null / undefined / 'pass' to pass. Returns { status: 'bid' | 'pass' | 'invalid', amount, reason }.
 */
export function validateBid(raw, order, capacityLeft) {
  if (raw === null || raw === undefined || raw === 'pass') return { status: 'pass', amount: null, reason: 'passed' };
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw)) {
    return { status: 'invalid', amount: null, reason: `not a whole number (${describeRaw(raw)})` };
  }
  const cost = orderCost(order);
  if (raw <= cost) return { status: 'invalid', amount: raw, reason: `${raw} is not above cost ${cost}` };
  if (raw > order.ceiling) return { status: 'invalid', amount: raw, reason: `${raw} is above ceiling ${order.ceiling}` };
  if (capacityLeft < order.size) {
    return { status: 'invalid', amount: raw, reason: `needs ${order.size} units, has ${capacityLeft}` };
  }
  return { status: 'bid', amount: raw, reason: 'valid' };
}

/**
 * Decides one order from the two seats' checked bids: the lowest valid bid wins, a tie goes to
 * TIE_PRIORITY_SEAT, and with no valid bid nobody wins. Returns { winnerSeat: 1 | 2 | null, tie, price, gain }.
 */
export function resolveOrder(order, seat1Bid, seat2Bid) {
  const valid1 = seat1Bid.status === 'bid';
  const valid2 = seat2Bid.status === 'bid';
  let winnerSeat = null;
  let tie = false;
  if (valid1 && valid2) {
    if (seat1Bid.amount === seat2Bid.amount) {
      tie = true;
      winnerSeat = TIE_PRIORITY_SEAT;
    } else winnerSeat = seat1Bid.amount < seat2Bid.amount ? 1 : 2;
  } else if (valid1) winnerSeat = 1;
  else if (valid2) winnerSeat = 2;
  if (winnerSeat === null) return { winnerSeat: null, tie: false, price: null, gain: 0 };
  const price = winnerSeat === 1 ? seat1Bid.amount : seat2Bid.amount;
  return { winnerSeat, tie, price, gain: price - orderCost(order) };
}

/**
 * Plays a full duel: both legs of the seed's 30 orders, bot A in seat 1 then seat 2.
 * `botA` and `botB` follow the bot interface (bots/botInterface.js). Returns the full duel log.
 */
export function runDuel(botA, botB, seed) {
  const seedText = normalizeSeed(seed);
  const orders = generateOrders(seedText);
  const sides = { A: botA, B: botB };
  const legs = [];
  const totals = { A: 0, B: 0 };
  const seatings = [['A', 'B'], ['B', 'A']];
  seatings.forEach((seats, legIndex) => {
    const leg = playLeg(sides, seats, orders, seedText, legIndex + 1);
    totals[seats[0]] += leg.final.score[0];
    totals[seats[1]] += leg.final.score[1];
    legs.push(leg);
  });
  const winner = totals.A === totals.B ? 'draw' : totals.A > totals.B ? 'A' : 'B';
  return {
    format: DUEL_LOG_FORMAT,
    seed: seedText,
    rules: {
      orders: ORDERS_PER_DUEL,
      startCapacity: START_CAPACITY,
      costPerUnit: COST_PER_UNIT,
      sizeRange: [...ORDER_SIZE_RANGE],
      ceilingRange: [...PRICE_CEILING_RANGE],
      tiePrioritySeat: TIE_PRIORITY_SEAT,
    },
    bots: { A: botIdentity(botA), B: botIdentity(botB) },
    orders,
    legs,
    totals,
    winner,
  };
}

/** One leg: the 30 orders with the given seating, each seat starting with START_CAPACITY units. */
function playLeg(sides, seats, orders, seedText, legNumber) {
  const capacity = [START_CAPACITY, START_CAPACITY];
  const score = [0, 0];
  const memory = [{}, {}];
  // A bot's random stream depends on the seed, its seat and its id, not on the leg: so duel(B, A) is
  // exactly duel(A, B) with its legs swapped, for seeded-random bots too.
  const random = seats.map((side, i) => createSeededRandom(`bot:${seedText}:${i + 1}:${sides[side].id}`));
  const rounds = [];
  for (const order of orders) {
    const checked = seats.map((side, i) => {
      const view = Object.freeze({
        orderNumber: order.order,
        ordersLeft: ORDERS_PER_DUEL - order.order,
        totalOrders: ORDERS_PER_DUEL,
        size: order.size,
        ceiling: order.ceiling,
        cost: orderCost(order),
        costPerUnit: COST_PER_UNIT,
        capacity: capacity[i],
        startCapacity: START_CAPACITY,
        score: score[i],
        seat: i + 1,
        leg: legNumber,
        random: random[i],
      });
      const raw = callBot(sides[side], view, memory[i]);
      const result = raw.error ? { status: 'invalid', amount: null, reason: raw.error } : validateBid(raw.value, order, capacity[i]);
      return { seat: i + 1, side, raw: jsonSafe(raw.value), ...result };
    });
    const outcome = resolveOrder(order, checked[0], checked[1]);
    if (outcome.winnerSeat !== null) {
      capacity[outcome.winnerSeat - 1] -= order.size;
      score[outcome.winnerSeat - 1] += outcome.gain;
    }
    rounds.push({
      order: order.order,
      size: order.size,
      ceiling: order.ceiling,
      cost: orderCost(order),
      bids: checked,
      winnerSeat: outcome.winnerSeat,
      winnerSide: outcome.winnerSeat === null ? null : seats[outcome.winnerSeat - 1],
      tie: outcome.tie,
      price: outcome.price,
      gain: outcome.gain,
      capacity: [...capacity],
      score: [...score],
    });
  }
  return { leg: legNumber, seats: [...seats], rounds, final: { capacity: [...capacity], score: [...score] } };
}

/** Calls a bot's bid function; a throw or a promise is recorded as an invalid bid, never a crash. */
function callBot(bot, view, memory) {
  try {
    const value = bot.bid(view, memory);
    if (value !== null && typeof value === 'object' && typeof value.then === 'function') return { value: 'promise', error: 'bid() returned a promise (bids are synchronous)' };
    return { value, error: null };
  } catch (err) {
    return { value: 'error', error: `bot threw: ${String(err && err.message ? err.message : err).slice(0, 80)}` };
  }
}

function botIdentity(bot) {
  const identity = { id: String(bot.id), name: String(bot.name), version: String(bot.version ?? '1') };
  if (bot.sourceHash) identity.sourceHash = String(bot.sourceHash);
  return identity;
}

function describeRaw(raw) {
  if (typeof raw === 'number') return String(raw);
  if (typeof raw === 'string') return JSON.stringify(raw.slice(0, 20));
  return typeof raw;
}

/** What a bot returned, as JSON can hold it: numbers that JSON cannot spell become text. */
function jsonSafe(value) {
  if (value === undefined || value === null) return 'pass';
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  return describeRaw(value);
}

/**
 * The duel as 60 steps (leg 1 then leg 2), each with the round and the running totals per side after it.
 * The arena and the replay both walk this list.
 */
export function duelTimeline(log) {
  const steps = [];
  const running = { A: 0, B: 0 };
  for (const leg of log.legs) {
    for (const round of leg.rounds) {
      if (round.winnerSide) running[round.winnerSide] += round.gain;
      steps.push({ leg: leg.leg, seats: leg.seats, round, totals: { ...running } });
    }
  }
  return steps;
}

/** A plain-words reason why an order was won, lost or left unclaimed. `names` maps 'A'/'B' to bot names. */
export function explainRound(round, seats, names) {
  const who = (seat) => `${names[seats[seat - 1]]} (seat ${seat})`;
  const parts = round.bids.map((b) => {
    if (b.status === 'bid') return `${who(b.seat)} bid ${b.amount}`;
    if (b.status === 'pass') return `${who(b.seat)} passed`;
    return `${who(b.seat)} invalid: ${b.reason}`;
  });
  const head = `Order ${round.order}: ${round.size} unit${round.size === 1 ? '' : 's'}, ceiling ${round.ceiling}, cost ${round.cost}.`;
  if (round.winnerSeat === null) {
    const cannot = round.ceiling <= round.cost ? ` No bid can be valid: ceiling ${round.ceiling} is not above cost ${round.cost}.` : '';
    return `${head} ${parts.join('; ')}. No valid bid, so nobody wins it.${cannot}`;
  }
  const winner = round.bids[round.winnerSeat - 1];
  const loser = round.bids[2 - round.winnerSeat];
  let why;
  if (round.tie) why = `Equal bids of ${winner.amount}: seat ${TIE_PRIORITY_SEAT} has priority`;
  else if (loser.status === 'bid') why = `${winner.amount} is lower than ${loser.amount}`;
  else why = `The only valid bid`;
  return `${head} ${parts.join('; ')}. ${why}, so ${who(round.winnerSeat)} wins and earns ${winner.amount} - ${round.cost} = ${round.gain}.`;
}

/** Per-side counts across both legs: orders won, units used, points, passes and invalid bids. */
export function duelStats(log) {
  const stats = { A: blank(), B: blank(), unclaimed: 0, ties: 0 };
  for (const leg of log.legs) {
    for (const round of leg.rounds) {
      if (round.winnerSide === null) stats.unclaimed += 1;
      if (round.tie) stats.ties += 1;
      for (const bid of round.bids) {
        const s = stats[bid.side];
        if (bid.status === 'pass') s.passes += 1;
        if (bid.status === 'invalid') s.invalid += 1;
      }
      if (round.winnerSide) {
        stats[round.winnerSide].won += 1;
        stats[round.winnerSide].units += round.size;
        stats[round.winnerSide].points += round.gain;
      }
    }
  }
  return stats;
}

function blank() {
  return { won: 0, units: 0, points: 0, passes: 0, invalid: 0 };
}
