// JSON export and import of a full duel log. An import is checked four ways before it is replayed:
// its shape, its SHA-256 against the hash it carries, its orders against its seed, and every round
// re-decided by the engine's own rules from the bids it records; when both bots are known here the
// whole duel is also re-run from the seed and must give the same hash.
import { DUEL_LOG_FORMAT, ORDERS_PER_DUEL, START_CAPACITY, generateOrders, resolveOrder, runDuel, validateBid } from '../engine/duelEngine.js';
import { canonicalJson, hashDuelLog, hashDuelLogFull } from '../engine/duelLogHash.js';

/** The duel log as JSON text, with its full SHA-256 in logHash (the hash of everything else). */
export function exportDuelLogJson(log) {
  return `${JSON.stringify({ ...log, logHash: hashDuelLogFull(log) }, null, 2)}\n`;
}

/** A file name for an exported log: botarena-<A>-vs-<B>-seed-<seed>-<hash>.json */
export function duelLogFileName(log) {
  const safe = (s) => String(s).replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 24);
  return `botarena-${safe(log.bots.A.name)}-vs-${safe(log.bots.B.name)}-seed-${safe(log.seed)}-${hashDuelLog(log)}.json`;
}

/**
 * Parses and checks exported JSON. `findBot(identity)` returns a bot for a log's bot identity, or null.
 * Returns { log, hash, checks }, each check { name, ok, detail }; throws only on text that is not a duel log.
 */
export function importDuelLogJson(text, findBot = () => null) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new Error(`not JSON: ${err.message}`);
  }
  if (data === null || typeof data !== 'object' || data.format !== DUEL_LOG_FORMAT) throw new Error(`not a BotArena duel log (format must be "${DUEL_LOG_FORMAT}")`);
  const { logHash, ...log } = data;
  const checks = [];
  checks.push(shapeCheck(log));
  if (!checks[0].ok) return { log: null, hash: null, checks };
  const fullHash = hashDuelLogFull(log);
  checks.push({ name: 'hash', ok: logHash === undefined || logHash === fullHash, detail: logHash === undefined ? `no logHash carried; computed ${fullHash.slice(0, 12)}` : logHash === fullHash ? `SHA-256 ${fullHash.slice(0, 12)} matches` : `carried ${String(logHash).slice(0, 12)}, computed ${fullHash.slice(0, 12)}` });
  const orders = generateOrders(log.seed);
  const ordersOk = canonicalJson(orders) === canonicalJson(log.orders);
  checks.push({ name: 'orders', ok: ordersOk, detail: ordersOk ? `30 orders match seed "${log.seed}"` : `orders differ from those seed "${log.seed}" generates` });
  const rules = rulesCheck(log);
  checks.push(rules);
  const botA = findBot(log.bots.A);
  const botB = findBot(log.bots.B);
  if (botA && botB) {
    const rerun = runDuel(botA, botB, log.seed);
    const same = hashDuelLogFull(rerun) === fullHash;
    checks.push({ name: 'replay', ok: same, detail: same ? 'seed + bots re-run to the identical log' : `re-run gives ${hashDuelLog(rerun)}, not ${fullHash.slice(0, 12)}` });
  } else {
    const missing = [log.bots.A, log.bots.B].filter((b, i) => !(i === 0 ? botA : botB)).map((b) => `${b.name} v${b.version}`);
    checks.push({ name: 'replay', ok: null, detail: `not re-run: ${missing.join(', ')} not loaded here` });
  }
  return { log, hash: fullHash.slice(0, 12), checks };
}

function shapeCheck(log) {
  const fail = (detail) => ({ name: 'shape', ok: false, detail });
  if (typeof log.seed !== 'string') return fail('seed missing');
  if (!log.bots || !log.bots.A || !log.bots.B) return fail('bots missing');
  if (!Array.isArray(log.orders) || log.orders.length !== ORDERS_PER_DUEL) return fail('needs exactly 30 orders');
  if (!Array.isArray(log.legs) || log.legs.length !== 2) return fail('needs exactly 2 legs');
  for (const leg of log.legs) {
    if (!Array.isArray(leg.rounds) || leg.rounds.length !== ORDERS_PER_DUEL) return fail(`leg ${leg.leg} needs 30 rounds`);
    if (!Array.isArray(leg.seats) || leg.seats.length !== 2) return fail(`leg ${leg.leg} needs 2 seats`);
    for (const round of leg.rounds) if (!Array.isArray(round.bids) || round.bids.length !== 2) return fail(`order ${round.order} needs 2 bids`);
  }
  if (log.legs[0].seats.join() !== 'A,B' || log.legs[1].seats.join() !== 'B,A') return fail('seats must be A,B then B,A');
  return { name: 'shape', ok: true, detail: '2 legs x 30 orders, seats swapped' };
}

/** Re-decides every round from its recorded bids with the engine's rules and compares the log's results. */
function rulesCheck(log) {
  const totals = { A: 0, B: 0 };
  for (const leg of log.legs) {
    const capacity = [START_CAPACITY, START_CAPACITY];
    const score = [0, 0];
    for (let i = 0; i < ORDERS_PER_DUEL; i += 1) {
      const round = leg.rounds[i];
      const order = log.orders[i];
      const checked = round.bids.map((b, seat) => {
        if (b.status === 'invalid' && typeof b.raw !== 'number') return { status: 'invalid', amount: null };
        return validateBid(b.raw === 'pass' ? null : b.raw, order, capacity[seat]);
      });
      for (let seat = 0; seat < 2; seat += 1) {
        if (checked[seat].status !== round.bids[seat].status) return { name: 'rules', ok: false, detail: `leg ${leg.leg} order ${i + 1}: seat ${seat + 1}'s bid should be ${checked[seat].status}` };
      }
      const outcome = resolveOrder(order, checked[0], checked[1]);
      if (outcome.winnerSeat !== round.winnerSeat || outcome.gain !== round.gain) return { name: 'rules', ok: false, detail: `leg ${leg.leg} order ${i + 1}: winner or gain contradicts the rules` };
      if (outcome.winnerSeat !== null) {
        capacity[outcome.winnerSeat - 1] -= order.size;
        score[outcome.winnerSeat - 1] += outcome.gain;
      }
      if (canonicalJson(capacity) !== canonicalJson(round.capacity) || canonicalJson(score) !== canonicalJson(round.score)) return { name: 'rules', ok: false, detail: `leg ${leg.leg} order ${i + 1}: capacity or score does not add up` };
    }
    totals[leg.seats[0]] += score[0];
    totals[leg.seats[1]] += score[1];
  }
  const winner = totals.A === totals.B ? 'draw' : totals.A > totals.B ? 'A' : 'B';
  if (totals.A !== log.totals?.A || totals.B !== log.totals?.B || winner !== log.winner) return { name: 'rules', ok: false, detail: 'totals or winner do not add up' };
  return { name: 'rules', ok: true, detail: '60 rounds re-decided: bids, winners, capacity, scores agree' };
}
