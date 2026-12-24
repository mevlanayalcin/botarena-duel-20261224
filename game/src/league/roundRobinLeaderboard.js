// The leaderboard: a round-robin of bots in which every pair duels on every league seed. A duel
// already plays the orders in both seat orders (leg 1 and leg 2), so each pair meets in both seats.
import { runDuel } from '../engine/duelEngine.js';
import { hashDuelLog } from '../engine/duelLogHash.js';
import { botKey } from '../bots/builtinBots.js';

export const POINTS_PER_WIN = 3;
export const POINTS_PER_DRAW = 1;

/** League seeds: `count` seeds derived from a base text, e.g. league-1 ... league-8. */
export function leagueSeeds(base = 'league', count = 8) {
  return Array.from({ length: count }, (_, i) => `${base}-${i + 1}`);
}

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
