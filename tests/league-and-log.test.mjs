// Leaderboard, version comparison, JSON export/import and routing tests. Run: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { runDuel } from '../game/src/engine/duelEngine.js';
import { hashDuelLogFull } from '../game/src/engine/duelLogHash.js';
import { BUILTIN_BOTS, MARGE, SPRINT, TAKTIK_V1, TAKTIK_V2, ZUFALL_FIX, botKey } from '../game/src/bots/builtinBots.js';
import { POINTS_PER_DRAW, POINTS_PER_WIN, leagueSeeds, runRoundRobin } from '../game/src/league/roundRobinLeaderboard.js';
import { compareBotVersions, diffOrders } from '../game/src/league/versionComparison.js';
import { duelLogFileName, exportDuelLogJson, importDuelLogJson } from '../game/src/log/duelLogJson.js';
import { createApp, parseRoute, routeHash } from '../game/src/main.js';

const findBuiltin = (identity) => BUILTIN_BOTS.find((b) => b.id === identity.id && b.version === identity.version) ?? null;

test('round-robin: every pair on every seed, W+D+L = played, points = 3W + 1D, wins = losses overall', () => {
  const seeds = leagueSeeds('t', 6);
  const table = runRoundRobin(BUILTIN_BOTS, seeds);
  const n = BUILTIN_BOTS.length;
  assert.equal(table.duels.length, (n * (n - 1) / 2) * seeds.length);
  let wins = 0;
  let losses = 0;
  let draws = 0;
  for (const row of table.rows) {
    assert.equal(row.played, (n - 1) * seeds.length);
    assert.equal(row.wins + row.draws + row.losses, row.played);
    assert.equal(row.points, POINTS_PER_WIN * row.wins + POINTS_PER_DRAW * row.draws);
    const fromMatrix = Object.values(table.matrix[row.key]).reduce((s, v) => s + v, 0);
    assert.equal(fromMatrix, row.points);
    wins += row.wins;
    losses += row.losses;
    draws += row.draws;
  }
  assert.equal(wins, losses);
  assert.equal(draws % 2, 0);
  for (let i = 1; i < table.rows.length; i += 1) assert.ok(table.rows[i - 1].points >= table.rows[i].points);
  assert.equal(table.stats.orders, table.duels.length * 60);
});

test('round-robin is deterministic and its average score matches its duels', () => {
  const seeds = leagueSeeds('det', 4);
  const a = runRoundRobin(BUILTIN_BOTS, seeds);
  const b = runRoundRobin(BUILTIN_BOTS, seeds);
  assert.deepEqual(a.duels, b.duels);
  const sprint = a.rows.find((r) => r.key === 'sprint@1');
  let sum = 0;
  for (const d of a.duels) {
    if (d.a === 'sprint@1') sum += d.totals.A;
    if (d.b === 'sprint@1') sum += d.totals.B;
  }
  assert.equal(sprint.averageScore, sum / sprint.played);
});

test('version comparison: identical versions change nothing', () => {
  const r = compareBotVersions(TAKTIK_V2, TAKTIK_V2, [SPRINT, MARGE, ZUFALL_FIX], ['a', 'b', 'c']);
  assert.equal(r.changedOrders.length, 0);
  assert.deepEqual(r.totals.x, r.totals.y);
  assert.ok(r.duels.every((d) => d.delta === 0 && d.x.hash === d.y.hash));
});

test('version comparison: same opponents and seeds, deltas and changed orders add up', () => {
  const opponents = [SPRINT, MARGE, ZUFALL_FIX];
  const seeds = ['cmp-1', 'cmp-2', 'cmp-3'];
  const r = compareBotVersions(TAKTIK_V1, TAKTIK_V2, opponents, seeds);
  assert.equal(r.duels.length, 9);
  assert.ok(r.changedOrders.length > 0);
  for (const d of r.duels) {
    const x = runDuel(TAKTIK_V1, opponents.find((o) => botKey(o) === d.opponent), d.seed);
    const y = runDuel(TAKTIK_V2, opponents.find((o) => botKey(o) === d.opponent), d.seed);
    assert.equal(d.delta, y.totals.A - x.totals.A);
    const swing = r.changedOrders.filter((c) => c.opponent === d.opponent && c.seed === d.seed).reduce((s, c) => s + c.swing, 0);
    assert.equal(swing, d.delta, 'the swings of the changed orders add up to the score difference');
  }
  for (const c of r.changedOrders) assert.ok(c.x.outcome !== c.y.outcome || c.x.gain !== c.y.gain);
  assert.equal(r.totals.x.duels, 9);
});

test('diffOrders of a log with itself is empty', () => {
  const log = runDuel(TAKTIK_V1, MARGE, 'd');
  assert.deepEqual(diffOrders(log, log, 'marge@1', 'd'), []);
});

test('JSON export then import: every check passes and the replay re-runs to the same hash', () => {
  for (const [a, b, seed] of [[TAKTIK_V2, MARGE, '20261224'], [SPRINT, SPRINT, 'mirror'], [ZUFALL_FIX, TAKTIK_V1, 'ü-seed']]) {
    const log = runDuel(a, b, seed);
    const text = exportDuelLogJson(log);
    const result = importDuelLogJson(text, findBuiltin);
    assert.deepEqual(result.checks.map((c) => [c.name, c.ok]), [['shape', true], ['hash', true], ['orders', true], ['rules', true], ['replay', true]]);
    assert.equal(hashDuelLogFull(result.log), hashDuelLogFull(log));
    assert.deepEqual(result.log, log);
  }
});

test('import without the bots still checks hash, orders and rules but marks the replay as not re-run', () => {
  const result = importDuelLogJson(exportDuelLogJson(runDuel(TAKTIK_V2, MARGE, 'q')), () => null);
  assert.equal(result.checks.find((c) => c.name === 'replay').ok, null);
  assert.ok(result.checks.filter((c) => c.name !== 'replay').every((c) => c.ok === true));
});

test('import catches tampering: a changed bid, gain, total, order or hash', () => {
  const log = runDuel(TAKTIK_V2, MARGE, 'tamper');
  const base = JSON.parse(exportDuelLogJson(log));
  const tamper = (edit) => {
    const copy = structuredClone(base);
    edit(copy);
    return importDuelLogJson(JSON.stringify(copy), findBuiltin).checks;
  };
  const failed = (checks) => checks.filter((c) => c.ok === false).map((c) => c.name);
  assert.ok(failed(tamper((l) => { l.legs[0].rounds[3].gain += 1; })).includes('rules'));
  assert.ok(failed(tamper((l) => { l.totals.A += 5; })).includes('rules'));
  assert.ok(failed(tamper((l) => { l.orders[0].ceiling = 99; })).includes('orders'));
  assert.ok(failed(tamper((l) => { l.logHash = '0'.repeat(64); })).includes('hash'));
  assert.ok(failed(tamper((l) => { const r = l.legs[1].rounds[0]; r.bids[0].raw = 1; })).length > 0);
  // Re-hashed after the edit: the hash check passes but the rules or the re-run catch it.
  const rehashed = structuredClone(base);
  rehashed.legs[0].rounds[0].winnerSeat = rehashed.legs[0].rounds[0].winnerSeat === 1 ? 2 : 1;
  delete rehashed.logHash;
  const checks = importDuelLogJson(JSON.stringify(rehashed), findBuiltin).checks;
  assert.ok(failed(checks).includes('rules'));
  assert.ok(failed(checks).includes('replay'));
});

test('import refuses text that is not a duel log', () => {
  assert.throws(() => importDuelLogJson('not json'), /not JSON/);
  assert.throws(() => importDuelLogJson('{"format":"other"}'), /not a BotArena duel log/);
  const short = JSON.parse(exportDuelLogJson(runDuel(SPRINT, MARGE, 's')));
  short.orders.pop();
  assert.equal(importDuelLogJson(JSON.stringify(short)).checks[0].ok, false);
  const swapped = JSON.parse(exportDuelLogJson(runDuel(SPRINT, MARGE, 's')));
  swapped.legs[1].seats = ['A', 'B'];
  assert.equal(importDuelLogJson(JSON.stringify(swapped)).checks[0].ok, false);
});

test('exported file names are safe and carry the hash', () => {
  const name = duelLogFileName(runDuel(ZUFALL_FIX, MARGE, 'a/b c'));
  assert.match(name, /^botarena-Zufall-fix-vs-Marge-seed-a-b-c-[0-9a-f]{12}\.json$/);
});

test('app: duel cache, verify, seeds and routes', () => {
  const app = createApp();
  const duel = app.duel('taktik@2', 'marge@1', '20261224');
  assert.equal(app.duel('taktik@2', 'marge@1', '20261224'), duel);
  assert.ok(app.verify(duel).every((c) => c.ok === true));
  assert.equal(app.nextSeed('20261224'), '20261225');
  assert.equal(app.nextSeed('cmp-9'), 'cmp-10');
  assert.equal(app.nextSeed('abc'), 'abc-1');
  assert.equal(app.nextSeed('99999999999999999999'), '100000000000000000000');
  assert.deepEqual(app.botOptions().map(([k]) => k), ['sprint@1', 'marge@1', 'taktik@1', 'taktik@2', 'zufall-fix@1']);
  assert.equal(app.labelOf('taktik@1'), 'Taktik v1');
  const names = app.namesFor(duel.log, 'sprint@1', 'sprint@1');
  assert.notEqual(names.A, names.B);
  assert.notEqual(names.colors.A, names.colors.B);
  const hash = routeHash('replay', { a: 'sprint@1', seed: 'x y', step: 5, empty: '' });
  assert.equal(hash, '#/replay?a=sprint%401&seed=x+y&step=5');
  assert.deepEqual(parseRoute(hash), { screen: 'replay', params: { a: 'sprint@1', seed: 'x y', step: '5' } });
  assert.equal(parseRoute('#/nope').screen, 'arena');
  assert.equal(parseRoute('').screen, 'arena');
  assert.equal(parseRoute('#/__proto__').screen, 'arena');
});

test('import never throws on malformed rounds, bids, legs or orders: it reports a failed check', () => {
  const base = JSON.parse(exportDuelLogJson(runDuel(SPRINT, MARGE, 'm')));
  const edits = [
    (l) => { l.legs[0].rounds[0].bids = [null, null]; },
    (l) => { l.orders = l.orders.map(() => null); },
    (l) => { l.legs[1] = null; },
    (l) => { l.legs[0].rounds[5] = null; },
    (l) => { l.bots.A = 'x'; },
    (l) => { delete l.totals; },
    (l) => { l.legs[0].rounds[2].bids[0].raw = { evil: true }; },
  ];
  for (const edit of edits) {
    const copy = structuredClone(base);
    edit(copy);
    const result = importDuelLogJson(JSON.stringify(copy), findBuiltin);
    assert.ok(result.checks.some((c) => c.ok === false), JSON.stringify(result.checks));
  }
});

test('import compares every shown field: price, tie, winner side, amounts and order facts', () => {
  const base = JSON.parse(exportDuelLogJson(runDuel(TAKTIK_V2, MARGE, 'fields')));
  delete base.logHash;
  const won = base.legs[0].rounds.findIndex((r) => r.winnerSeat !== null);
  for (const edit of [
    (r) => { r.price += 1; },
    (r) => { r.tie = !r.tie; },
    (r) => { r.winnerSide = r.winnerSide === 'A' ? 'B' : 'A'; },
    (r) => { r.bids[r.winnerSeat - 1].amount += 1; },
    (r) => { r.cost += 1; },
  ]) {
    const copy = structuredClone(base);
    edit(copy.legs[0].rounds[won]);
    const checks = importDuelLogJson(JSON.stringify(copy), () => null).checks;
    assert.equal(checks.find((c) => c.name === 'rules').ok, false);
  }
  assert.equal(importDuelLogJson(JSON.stringify(base), () => null).checks.find((c) => c.name === 'hash').ok, null, 'no carried hash is not a pass');
});

test('custom bots must be deterministic', async () => {
  const { assertDeterministic, defineBot } = await import('../game/src/bots/botInterface.js');
  assert.doesNotThrow(() => assertDeterministic(TAKTIK_V2));
  assert.doesNotThrow(() => assertDeterministic(ZUFALL_FIX));
  let counter = 0;
  const leaky = defineBot({ id: 'leaky', name: 'Leaky', version: '1', bid: (v) => { counter += 1; return v.cost + 1 + (counter % 7); } });
  assert.throws(() => assertDeterministic(leaky), /not deterministic/);
  const dice = defineBot({ id: 'dice', name: 'Dice', version: '1', bid: (v) => v.cost + 1 + Math.floor(Math.random() * 3) });
  assert.throws(() => assertDeterministic(dice), /not deterministic/);
});
