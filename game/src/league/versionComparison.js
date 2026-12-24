// Version comparison: bot version X and version Y each duel the same opponents on the same seeds
// (the tested version always sits as side A, so leg 1 is seat 1 and leg 2 is seat 2), then every
// order whose result changed between the two runs is listed.
import { runDuel } from '../engine/duelEngine.js';
import { hashDuelLog } from '../engine/duelLogHash.js';
import { botKey } from '../bots/builtinBots.js';

/** Default seeds for a comparison: three fixed seeds, editable in the app. */
export const COMPARISON_SEEDS = Object.freeze(['cmp-1', 'cmp-2', 'cmp-3']);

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
