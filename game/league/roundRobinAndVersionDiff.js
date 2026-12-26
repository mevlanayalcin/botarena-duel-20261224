// The leaderboard: a round-robin of bots in which every pair duels on every league seed. A duel
// already plays the orders in both seat orders (leg 1 and leg 2), so each pair meets in both seats.
import { hashDuelLog, runDuel } from '../rules/sealedBidDuel.js';
import { botKey } from '../bots/botInterface.js';

/**
 * Runs the round-robin and returns { rows, matrix, duels }: rows sorted by league points, then
 * average score, then wins, then name; matrix[a][b] is a's points against b; duels lists every
 * duel with its seed, sides, totals, winner and log hash; stats counts orders played, orders nobody
 * won, equal bids settled by seat priority and drawn duels.
 */
export function runRoundRobin(bots, seeds) {
  const rows = new Map(bots.map((bot) => [botKey(bot), { key: botKey(bot), bot, played: 0, wins: 0, draws: 0, losses: 0, points: 0, scoreSum: 0, against: 0 }]));
  const matrix = {};
  for (const bot of bots) matrix[botKey(bot)] = {};
  const duels = [];
  const stats = { orders: 0, unclaimed: 0, seatTies: 0, draws: 0 };
  for (let i = 0; i < bots.length; i += 1) {
    for (let j = i + 1; j < bots.length; j += 1) {
      const a = bots[i];
      const b = bots[j];
      for (const seed of seeds) {
        const log = runDuel(a, b, seed);
        duels.push({ seed, a: botKey(a), b: botKey(b), totals: log.totals, winner: log.winner, hash: hashDuelLog(log) });
        countOrders(stats, log);
        record(rows.get(botKey(a)), log.totals.A, log.totals.B, matrix, botKey(a), botKey(b));
        record(rows.get(botKey(b)), log.totals.B, log.totals.A, matrix, botKey(b), botKey(a));
      }
    }
  }
  const sorted = [...rows.values()].map((row) => ({
    ...row,
    averageScore: row.played === 0 ? 0 : row.scoreSum / row.played,
    averageAgainst: row.played === 0 ? 0 : row.against / row.played,
  }));
  sorted.sort((x, y) => y.points - x.points || y.averageScore - x.averageScore || y.wins - x.wins || x.key.localeCompare(y.key));
  sorted.forEach((row, index) => {
    row.rank = index + 1;
  });
  return { rows: sorted, matrix, duels, stats, seeds: [...seeds] };
}

// Version comparison: bot version X and version Y each duel the same opponents on the same seeds
// (the tested version always sits as side A, so leg 1 is seat 1 and leg 2 is seat 2), then every
// order whose result changed between the two runs is listed.

/**
 * Compares versionX and versionY against each opponent on each seed. Returns
 * { duels, perOpponent, totals, changedOrders }, where changedOrders lists every (opponent, seed,
 * leg, order) whose result for the tested bot differs between X and Y: won / lost / nobody, or the points gained.
 */
export function compareBotVersions(versionX, versionY, opponents, seeds) {
  const duels = [];
  const changedOrders = [];
  const perOpponent = [];
  const totals = { x: tally(), y: tally() };
  for (const opponent of opponents) {
    const row = { opponent: botKey(opponent), x: tally(), y: tally() };
    for (const seed of seeds) {
      const logX = runDuel(versionX, opponent, seed);
      const logY = runDuel(versionY, opponent, seed);
      duels.push({
        opponent: botKey(opponent),
        seed,
        x: { total: logX.totals.A, against: logX.totals.B, result: resultFor(logX), hash: hashDuelLog(logX) },
        y: { total: logY.totals.A, against: logY.totals.B, result: resultFor(logY), hash: hashDuelLog(logY) },
        delta: logY.totals.A - logX.totals.A,
      });
      add(row.x, logX);
      add(row.y, logY);
      add(totals.x, logX);
      add(totals.y, logY);
      changedOrders.push(...diffOrders(logX, logY, botKey(opponent), seed));
    }
    perOpponent.push(row);
  }
  return { x: botKey(versionX), y: botKey(versionY), seeds: [...seeds], duels, perOpponent, totals, changedOrders };
}

function record(row, own, other, matrix, key, otherKey) {
  row.played += 1;
  row.scoreSum += own;
  row.against += other;
  let points = 0;
  if (own > other) {
    row.wins += 1;
    points = POINTS_PER_WIN;
  } else if (own === other) {
    row.draws += 1;
    points = POINTS_PER_DRAW;
  } else row.losses += 1;
  row.points += points;
  matrix[key][otherKey] = (matrix[key][otherKey] ?? 0) + points;
}

function countOrders(stats, log) {
  if (log.winner === 'draw') stats.draws += 1;
  for (const leg of log.legs) {
    for (const round of leg.rounds) {
      stats.orders += 1;
      if (round.winnerSeat === null) stats.unclaimed += 1;
      if (round.tie) stats.seatTies += 1;
    }
  }
}

/** The orders whose result for side A (won, lost or nobody, and points gained) differs between two logs of the same seed and opponent. */
export function diffOrders(logX, logY, opponentKey, seed) {
  const changed = [];
  logX.legs.forEach((legX, legIndex) => {
    const legY = logY.legs[legIndex];
    legX.rounds.forEach((roundX, i) => {
      const roundY = legY.rounds[i];
      const x = sideOutcome(roundX, legX.seats);
      const y = sideOutcome(roundY, legY.seats);
      if (x.outcome !== y.outcome || x.gain !== y.gain) {
        changed.push({ opponent: opponentKey, seed, leg: legX.leg, order: roundX.order, size: roundX.size, ceiling: roundX.ceiling, x, y, swing: y.gain - x.gain });
      }
    });
  });
  return changed;
}

/** What side A bid on a round, whether it won, lost or nobody took it, and what A gained. */
function sideOutcome(round, seats) {
  const seatOfA = seats[0] === 'A' ? 1 : 2;
  const mine = round.bids[seatOfA - 1];
  const rival = round.bids[2 - seatOfA];
  const outcome = round.winnerSide === 'A' ? 'won' : round.winnerSide === 'B' ? 'lost' : 'none';
  return { bid: bidText(mine), rivalBid: bidText(rival), outcome, gain: round.winnerSide === 'A' ? round.gain : 0 };
}

function bidText(bid) {
  if (bid.status === 'bid') return String(bid.amount);
  if (bid.status === 'pass') return 'pass';
  return `invalid ${bid.amount ?? ''}`.trim();
}

function resultFor(log) {
  return log.winner === 'A' ? 'W' : log.winner === 'B' ? 'L' : 'D';
}

function tally() {
  return { wins: 0, draws: 0, losses: 0, score: 0, duels: 0 };
}

function add(t, log) {
  t.duels += 1;
  t.score += log.totals.A;
  if (log.winner === 'A') t.wins += 1;
  else if (log.winner === 'B') t.losses += 1;
  else t.draws += 1;
}

// League points and seeds.
export const POINTS_PER_WIN = 3;
export const POINTS_PER_DRAW = 1;

/** League seeds: `count` seeds derived from a base text, e.g. league-1 ... league-8. */
export function leagueSeeds(base = 'league', count = 8) {
  return Array.from({ length: count }, (_, i) => `${base}-${i + 1}`);
}
/** Default seeds for a comparison: three fixed seeds, editable in the app. */
export const COMPARISON_SEEDS = Object.freeze(['cmp-1', 'cmp-2', 'cmp-3']);
