// The rules of a BotArena duel, exactly as the brief states them, and the engine that plays them.
// Pure functions with no DOM, clock or Math.random, so the browser and the Node tests run the same code.
//
//  - 30 orders; each needs 1-5 capacity units and pays at most a ceiling of 8-28 points.
//  - Each bot starts each leg with 24 capacity units.
//  - Per order a bot sees size, ceiling and its own capacity left, and hands in one hidden whole-number bid or passes.
//  - A bid is valid only above cost (3 points a unit), not above the ceiling, and with enough capacity left.
//  - The lowest valid bid wins; equal bids go to seat 1 (fixed seat priority). No valid bid: nobody gets it.
//  - The winner spends the capacity and earns its bid minus its cost.
//  - The same 30 orders are played twice with the seats swapped; the higher total wins, equal totals draw.
// The seeded random stream and the SHA-256 of the duel log live here too: a duel is a pure function of
// its two bots and its seed.

export const RULES = { orders: 30, size: [1, 5], ceiling: [8, 28], capacity: 24, unitCost: 3 };
/** Which seat wins equal valid bids. Fixed for every order of every duel, and shown on every screen. */
export const TIE_PRIORITY_SEAT = 1;
export const ORDERS_PER_DUEL = RULES.orders;
export const START_CAPACITY = RULES.capacity;
export const COST_PER_UNIT = RULES.unitCost;
export const ORDER_SIZE_RANGE = Object.freeze(RULES.size);
export const PRICE_CEILING_RANGE = Object.freeze(RULES.ceiling);
Object.freeze(RULES);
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

/**
 * What would have flipped an order for one seat, the other seat's bid held as it was: the range of
 * whole-number bids that seat could have made to win it ({ seat, from, to }), or why none would have
 * ({ seat, from: null, to: null, reason }). A bid must still be valid: above cost, not above the
 * ceiling, with the capacity the seat had before the order; to beat a valid rival bid it must be
 * lower, or equal from the seat with tie priority.
 */
export function winningBidRange(round, seat) {
  const before = round.capacity[seat - 1] + (round.winnerSeat === seat ? round.size : 0);
  if (before < round.size) return { seat, from: null, to: null, reason: `needs ${round.size} units, had ${before}` };
  const rival = round.bids[2 - seat];
  let to = round.ceiling;
  if (rival.status === 'bid') to = Math.min(to, seat === TIE_PRIORITY_SEAT ? rival.amount : rival.amount - 1);
  const from = round.cost + 1;
  if (from > to) {
    const reason = round.ceiling <= round.cost ? `ceiling ${round.ceiling} is not above cost ${round.cost}` : `no valid bid ${seat === TIE_PRIORITY_SEAT ? 'up to' : 'below'} ${rival.amount}`;
    return { seat, from: null, to: null, reason };
  }
  return { seat, from, to };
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

// Seeded pseudo-random numbers: the only source of chance in BotArena. The same seed text always
// gives the same stream on every machine (32-bit integer maths only, no Math.random, no clock).

/** Hashes any seed text to a 32-bit unsigned integer (xmur3-style string mixer). */
export function hashSeedText(text) {
  const s = String(text);
  let h = 1779033703 ^ s.length;
  for (let i = 0; i < s.length; i += 1) {
    h = Math.imul(h ^ s.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

/** A mulberry32 generator: returns a function giving floats in [0, 1). */
export function createSeededRandom(seedText) {
  let state = hashSeedText(seedText);
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A whole number in [min, max], both ends included, drawn from `random`. */
export function randomInt(random, min, max) {
  return min + Math.floor(random() * (max - min + 1));
}

/** Seeds are shown and stored as trimmed text; an empty seed falls back to "1". */
export function normalizeSeed(seed) {
  const text = String(seed ?? '').trim();
  return text === '' ? '1' : text.slice(0, 64);
}

// The duel-log hash: SHA-256 of the log's canonical JSON (sorted keys, no spaces), shown short.
// Written out here (synchronous, no crypto.subtle) so the hash is the same in the page, from a
// file:// or http:// origin, and in Node's tests.

/** Short hash shown in the app: the first 12 hex digits of hashDuelLogFull. */
export function hashDuelLog(log) {
  return hashDuelLogFull(log).slice(0, 12);
}

/** The full 64-hex-digit SHA-256 of canonicalJson(log). */
export function hashDuelLogFull(log) {
  return sha256Hex(canonicalJson(log));
}

/** JSON with object keys sorted and no whitespace: one spelling per value. */
export function canonicalJson(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('canonicalJson: non-finite number');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  throw new TypeError(`canonicalJson: cannot encode ${typeof value}`);
}

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** SHA-256 of a text's UTF-8 bytes, as 64 lowercase hex digits. */
export function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const bitLength = data.length * 8;
  const padded = new Uint8Array((((data.length + 9 + 63) >> 6) << 6));
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bitLength / 4294967296));
  view.setUint32(padded.length - 4, bitLength >>> 0);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  return Array.from(h, (x) => x.toString(16).padStart(8, '0')).join('');
}
