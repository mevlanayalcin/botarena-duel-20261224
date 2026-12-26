// Rules, determinism and log tests for the duel engine. Run: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COST_PER_UNIT, ORDERS_PER_DUEL, ORDER_SIZE_RANGE, PRICE_CEILING_RANGE, RULES, START_CAPACITY, TIE_PRIORITY_SEAT,
  canonicalJson, createSeededRandom, duelStats, duelTimeline, explainRound, generateOrders, hashDuelLog, hashDuelLogFull,
  hashSeedText, normalizeSeed, orderCost, resolveOrder, runDuel, sha256Hex, validateBid, winningBidRange,
} from '../game/rules/sealedBidDuel.js';
import { BUILTIN_BOTS, MARGE, SPRINT, TAKTIK_V1, TAKTIK_V2, ZUFALL_FIX, botKey, defineBot } from '../game/bots/botInterface.js';

const bot = (id, fn) => defineBot({ id, name: id, version: '1', bid: fn });
test('RULES spells the brief: 30 orders, 1-5 units, ceilings 8-28, 24 units, 3 a unit, ties to seat 1', () => {
  assert.deepEqual({ ...RULES }, { orders: 30, size: [1, 5], ceiling: [8, 28], capacity: 24, unitCost: 3 });
  assert.ok(Object.isFrozen(RULES) && Object.isFrozen(RULES.size) && Object.isFrozen(RULES.ceiling));
  assert.equal(ORDERS_PER_DUEL, 30);
  assert.equal(START_CAPACITY, 24);
  assert.equal(COST_PER_UNIT, 3);
  assert.deepEqual([...ORDER_SIZE_RANGE], [1, 5]);
  assert.deepEqual([...PRICE_CEILING_RANGE], [8, 28]);
  assert.equal(TIE_PRIORITY_SEAT, 1);
});

const SEEDS = Array.from({ length: 40 }, (_, i) => `fuzz-${i}`).concat(['1', '0', '20261224', 'ä ö ü 🎲', ' spaced ', 'x'.repeat(80)]);

test('orders: 30 per seed, sizes 1-5, ceilings 8-28, same seed same orders', () => {
  for (const seed of SEEDS) {
    const orders = generateOrders(seed);
    assert.equal(orders.length, ORDERS_PER_DUEL);
    orders.forEach((o, i) => {
      assert.equal(o.order, i + 1);
      assert.ok(Number.isInteger(o.size) && o.size >= 1 && o.size <= 5);
      assert.ok(Number.isInteger(o.ceiling) && o.ceiling >= 8 && o.ceiling <= 28);
    });
    assert.deepEqual(generateOrders(seed), orders);
  }
  assert.notDeepEqual(generateOrders('a'), generateOrders('b'));
});

test('orders: every size and ceiling value occurs over many seeds', () => {
  const sizes = new Set();
  const ceilings = new Set();
  for (let i = 0; i < 200; i += 1) for (const o of generateOrders(`range-${i}`)) { sizes.add(o.size); ceilings.add(o.ceiling); }
  assert.deepEqual([...sizes].sort((a, b) => a - b), [1, 2, 3, 4, 5]);
  assert.equal(ceilings.size, 21);
});

test('seeded random is stable and seeds normalise', () => {
  assert.equal(hashSeedText('abc'), hashSeedText('abc'));
  assert.notEqual(hashSeedText('abc'), hashSeedText('abd'));
  const r1 = createSeededRandom('s');
  const r2 = createSeededRandom('s');
  for (let i = 0; i < 100; i += 1) {
    const v = r1();
    assert.equal(v, r2());
    assert.ok(v >= 0 && v < 1);
  }
  assert.equal(normalizeSeed('  7 '), '7');
  assert.equal(normalizeSeed(''), '1');
  assert.equal(normalizeSeed(null), '1');
  assert.equal(normalizeSeed('x'.repeat(100)).length, 64);
});

test('bid validity: above cost, not above ceiling, enough capacity, whole numbers', () => {
  const order = { order: 1, size: 3, ceiling: 20 };
  assert.equal(orderCost(order), 9);
  assert.equal(validateBid(9, order, 24).status, 'invalid', 'bid equal to cost is not above cost');
  assert.equal(validateBid(10, order, 24).status, 'bid', 'cost + 1 is valid');
  assert.equal(validateBid(20, order, 24).status, 'bid', 'bid equal to ceiling is valid');
  assert.equal(validateBid(21, order, 24).status, 'invalid', 'above ceiling');
  assert.equal(validateBid(15, order, 3).status, 'bid', 'exactly enough capacity');
  assert.equal(validateBid(15, order, 2).status, 'invalid', 'not enough capacity');
  for (const raw of [10.5, NaN, Infinity, -Infinity, '12', true, {}, [], 2 ** 60]) assert.equal(validateBid(raw, order, 24).status, 'invalid', `raw ${String(raw)}`);
  for (const raw of [null, undefined, 'pass']) assert.equal(validateBid(raw, order, 24).status, 'pass');
  assert.equal(validateBid(-5, order, 24).status, 'invalid');
  assert.equal(validateBid(0, order, 24).status, 'invalid');
});

test('an order whose ceiling is not above cost can have no valid bid', () => {
  const order = { order: 1, size: 5, ceiling: 15 };
  for (let b = 0; b <= 40; b += 1) assert.notEqual(validateBid(b, order, 24).status, 'bid');
});

test('resolution: lowest valid bid wins, equal bids go to seat 1, no valid bid goes to nobody', () => {
  const order = { order: 1, size: 2, ceiling: 20 };
  const v = (n) => validateBid(n, order, 24);
  assert.deepEqual(resolveOrder(order, v(12), v(10)), { winnerSeat: 2, tie: false, price: 10, gain: 4 });
  assert.deepEqual(resolveOrder(order, v(10), v(12)), { winnerSeat: 1, tie: false, price: 10, gain: 4 });
  assert.equal(TIE_PRIORITY_SEAT, 1);
  assert.deepEqual(resolveOrder(order, v(11), v(11)), { winnerSeat: 1, tie: true, price: 11, gain: 5 });
  assert.deepEqual(resolveOrder(order, v(null), v(19)), { winnerSeat: 2, tie: false, price: 19, gain: 13 });
  assert.deepEqual(resolveOrder(order, v(3), v(25)), { winnerSeat: null, tie: false, price: null, gain: 0 });
  assert.deepEqual(resolveOrder(order, v(null), v(null)), { winnerSeat: null, tie: false, price: null, gain: 0 });
  // An invalid low bid never beats a valid higher one.
  assert.equal(resolveOrder(order, v(5), v(18)).winnerSeat, 2);
});

/** Replays a log's arithmetic independently of the engine and checks every invariant of the rules. */
function assertLogFollowsRules(log, botA, botB) {
  assert.equal(log.legs.length, 2);
  assert.deepEqual(log.legs[0].seats, ['A', 'B']);
  assert.deepEqual(log.legs[1].seats, ['B', 'A']);
  assert.deepEqual(log.orders, generateOrders(log.seed));
  const totals = { A: 0, B: 0 };
  for (const leg of log.legs) {
    const cap = [START_CAPACITY, START_CAPACITY];
    const score = [0, 0];
    assert.equal(leg.rounds.length, ORDERS_PER_DUEL);
    leg.rounds.forEach((round, i) => {
      const order = log.orders[i];
      assert.equal(round.cost, order.size * COST_PER_UNIT);
      const valid = round.bids.map((b, s) => b.status === 'bid' && b.amount > round.cost && b.amount <= order.ceiling && cap[s] >= order.size);
      round.bids.forEach((b, s) => assert.equal(b.status === 'bid', valid[s], `leg ${leg.leg} order ${i + 1} seat ${s + 1} validity`));
      let w = null;
      if (valid[0] && valid[1]) w = round.bids[0].amount <= round.bids[1].amount ? 0 : 1;
      else if (valid[0]) w = 0;
      else if (valid[1]) w = 1;
      assert.equal(round.winnerSeat, w === null ? null : w + 1);
      if (w !== null) {
        assert.equal(round.gain, round.bids[w].amount - round.cost);
        assert.ok(round.gain >= 1);
        cap[w] -= order.size;
        score[w] += round.gain;
        assert.equal(round.winnerSide, leg.seats[w]);
      } else assert.equal(round.gain, 0);
      assert.deepEqual(round.capacity, cap);
      assert.deepEqual(round.score, score);
      assert.ok(cap[0] >= 0 && cap[1] >= 0);
    });
    totals[leg.seats[0]] += score[0];
    totals[leg.seats[1]] += score[1];
  }
  assert.deepEqual(log.totals, totals);
  assert.equal(log.winner, totals.A === totals.B ? 'draw' : totals.A > totals.B ? 'A' : 'B');
  assert.equal(log.bots.A.id, botA.id);
  assert.equal(log.bots.B.id, botB.id);
}

test('every built-in pairing on many seeds follows the rules exactly and is deterministic', () => {
  for (const a of BUILTIN_BOTS) {
    for (const b of BUILTIN_BOTS) {
      for (const seed of SEEDS.slice(0, 12)) {
        const log = runDuel(a, b, seed);
        assertLogFollowsRules(log, a, b);
        assert.equal(hashDuelLogFull(runDuel(a, b, seed)), hashDuelLogFull(log), `${botKey(a)} vs ${botKey(b)} seed ${seed}`);
      }
    }
  }
});

test('the same seed and bots give the same hash; another seed or bot gives another', () => {
  const h1 = hashDuelLog(runDuel(TAKTIK_V2, MARGE, '20261224'));
  assert.equal(h1, hashDuelLog(runDuel(TAKTIK_V2, MARGE, '20261224')));
  assert.equal(h1.length, 12);
  assert.notEqual(h1, hashDuelLog(runDuel(TAKTIK_V2, MARGE, '20261225')));
  assert.notEqual(h1, hashDuelLog(runDuel(TAKTIK_V1, MARGE, '20261224')));
  assert.notEqual(h1, hashDuelLog(runDuel(MARGE, TAKTIK_V2, '20261224')));
});

test('duel(B, A) is exactly duel(A, B) with its legs swapped, for every bot including seeded-random ones', () => {
  const strip = (leg) => leg.rounds.map((r) => [r.winnerSeat, r.gain, r.capacity, r.score, r.bids.map((b) => [b.raw, b.status, b.amount])]);
  for (const a of BUILTIN_BOTS) for (const b of BUILTIN_BOTS) {
    for (const seed of SEEDS.slice(0, 6)) {
      const ab = runDuel(a, b, seed);
      const ba = runDuel(b, a, seed);
      assert.deepEqual(strip(ba.legs[0]), strip(ab.legs[1]), `${botKey(a)} vs ${botKey(b)} ${seed}`);
      assert.deepEqual(strip(ba.legs[1]), strip(ab.legs[0]));
      assert.equal(ab.totals.A, ba.totals.B);
      assert.equal(ab.totals.B, ba.totals.A);
    }
  }
});

test('a mirror match of a seat-blind bot is a draw (seat priority decides each leg symmetrically)', () => {
  for (const seed of SEEDS.slice(0, 10)) {
    const log = runDuel(SPRINT, SPRINT, seed);
    assert.equal(log.winner, 'draw');
    assert.ok(duelStats(log).ties > 0);
  }
});

test('Zufall-fix is seeded: same seed same bids, different seeds different bids', () => {
  const bids = (seed) => runDuel(ZUFALL_FIX, MARGE, seed).legs.flatMap((l) => l.rounds.map((r) => r.bids[0].raw));
  assert.deepEqual(bids('z1'), bids('z1'));
  assert.notDeepEqual(bids('z1'), bids('z2'));
});

test('misbehaving bots never crash the engine: throws, promises, junk and out-of-range bids are invalid', () => {
  const bad = [
    bot('thrower', () => { throw new Error('boom'); }),
    bot('async', async () => 12),
    bot('junk', () => ({ bid: 4 })),
    bot('nan', () => NaN),
    bot('float', (v) => v.cost + 1.5),
    bot('huge', () => 1e9),
    bot('atcost', (v) => v.cost),
    bot('string', () => '15'),
    bot('greedy', (v) => v.ceiling),
  ];
  for (const b of bad) {
    const log = runDuel(b, SPRINT, 'bad');
    assertLogFollowsRules(log, b, SPRINT);
    assert.doesNotThrow(() => canonicalJson(log));
  }
  const thrower = runDuel(bad[0], SPRINT, 'bad');
  assert.match(thrower.legs[0].rounds[0].bids[0].reason, /bot threw: boom/);
  assert.equal(runDuel(bad[1], SPRINT, 'bad').legs[0].rounds[0].bids[0].status, 'invalid');
});

test('bot memory lasts one leg and capacity resets to 24 on the seat swap', () => {
  const seen = [];
  const counter = bot('counter', (view, memory) => {
    memory.n = (memory.n ?? 0) + 1;
    seen.push([view.leg, memory.n, view.capacity]);
    return null;
  });
  runDuel(counter, SPRINT, 'mem');
  assert.equal(seen.length, 60);
  assert.deepEqual(seen[30], [2, 1, 24]);
  assert.deepEqual(seen[29], [1, 30, 24]);
});

test('the view shows only the order and the bot\'s own state', () => {
  let keys = null;
  const spy = bot('spy', (view) => { keys = Object.keys(view).sort(); return null; });
  runDuel(spy, SPRINT, 'v');
  assert.deepEqual(keys, ['capacity', 'ceiling', 'cost', 'costPerUnit', 'leg', 'orderNumber', 'ordersLeft', 'random', 'score', 'seat', 'size', 'startCapacity', 'totalOrders']);
});

test('the timeline has 60 steps with running totals ending at the duel totals', () => {
  const log = runDuel(TAKTIK_V2, ZUFALL_FIX, 't');
  const steps = duelTimeline(log);
  assert.equal(steps.length, 60);
  assert.deepEqual(steps[59].totals, log.totals);
  assert.equal(steps[30].leg, 2);
});

test('explanations name the reason: lower bid, tie priority, only valid bid, no valid bid', () => {
  const names = { A: 'Alpha', B: 'Beta' };
  const seats = ['A', 'B'];
  const order = { order: 4, size: 2, ceiling: 14 };
  const mk = (b1, b2) => {
    const bids = [validateBid(b1, order, 24), validateBid(b2, order, 24)].map((b, i) => ({ ...b, seat: i + 1, side: seats[i] }));
    const out = resolveOrder(order, bids[0], bids[1]);
    return { order: 4, size: 2, ceiling: 14, cost: 6, bids, ...out };
  };
  assert.match(explainRound(mk(9, 8), seats, names), /8 is lower than 9, so Beta \(seat 2\) wins and earns 8 - 6 = 2/);
  assert.match(explainRound(mk(9, 9), seats, names), /Equal bids of 9: seat 1 has priority/);
  assert.match(explainRound(mk(null, 12), seats, names), /The only valid bid/);
  assert.match(explainRound(mk(5, 30), seats, names), /nobody wins it/);
  assert.match(explainRound(mk(5, 30), seats, names), /invalid: 5 is not above cost 6/);
});

test('SHA-256 matches the standard test vectors and canonical JSON sorts keys', () => {
  assert.equal(sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'), '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
  assert.equal(sha256Hex('a'.repeat(1000)), '41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3');
  assert.equal(canonicalJson({ b: 1, a: [true, null, 'x'] }), '{"a":[true,null,"x"],"b":1}');
  assert.throws(() => canonicalJson({ a: NaN }));
});

test('stress: 2,000 duels stay within the rules and run fast', () => {
  const started = Date.now();
  let n = 0;
  for (let i = 0; i < 80; i += 1) {
    for (const a of BUILTIN_BOTS) for (const b of BUILTIN_BOTS) {
      const log = runDuel(a, b, `stress-${i}`);
      for (const leg of log.legs) for (const r of leg.rounds) assert.ok(r.capacity[0] >= 0 && r.capacity[1] >= 0);
      n += 1;
    }
  }
  assert.equal(n, 2000);
  assert.ok(Date.now() - started < 15000, 'under 15 s');
});

test('winningBidRange: exactly the bids in its range would have won the order, the rival bid held', () => {
  let ranges = 0;
  let none = 0;
  for (const seed of SEEDS.slice(0, 12)) {
    for (const [a, b] of [[TAKTIK_V2, ZUFALL_FIX], [MARGE, SPRINT], [TAKTIK_V1, TAKTIK_V2]]) {
      for (const leg of runDuel(a, b, seed).legs) {
        for (const round of leg.rounds) {
          const order = { size: round.size, ceiling: round.ceiling };
          for (const seat of [1, 2]) {
            if (round.winnerSeat === seat) continue;
            const before = round.capacity[seat - 1];
            const r = winningBidRange(round, seat);
            const wins = (amount) => {
              const mine = validateBid(amount, order, before);
              const pair = seat === 1 ? [mine, round.bids[1]] : [round.bids[0], mine];
              return resolveOrder(order, ...pair).winnerSeat === seat;
            };
            const winning = [];
            for (let amount = 0; amount <= 40; amount += 1) if (wins(amount)) winning.push(amount);
            if (r.from === null) {
              none += 1;
              assert.deepEqual(winning, [], `${seed} leg ${leg.leg} order ${round.order} seat ${seat}: ${r.reason}`);
            } else {
              ranges += 1;
              assert.deepEqual(winning, Array.from({ length: r.to - r.from + 1 }, (_, i) => r.from + i));
            }
          }
        }
      }
    }
  }
  assert.ok(ranges > 100 && none > 20, `${ranges} ranges, ${none} without one`);
});
