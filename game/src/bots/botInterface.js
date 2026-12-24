// The bot interface. A bot is a plain object (or an ES module's default export) with an id, a name,
// a version and one synchronous function, bid(view, memory), that returns a whole-number bid or null
// to pass. The engine calls it once per order, per leg, and never shows it the other bot's bid.
import { runDuel } from '../engine/duelEngine.js';
import { hashDuelLogFull, sha256Hex } from '../engine/duelLogHash.js';

/** The visible state a bot receives on every order, field by field (shown on the developer page). */
export const BOT_VIEW_FIELDS = Object.freeze([
  ['orderNumber', 'this order, 1 to 30'],
  ['ordersLeft', 'orders still to come after this one'],
  ['size', 'capacity units the order needs (1-5)'],
  ['ceiling', 'highest price allowed (8-28)'],
  ['cost', 'your cost: 3 x size; a bid must be above it'],
  ['capacity', 'your own capacity units left (starts at 24)'],
  ['score', 'your own points so far in this leg'],
  ['seat', '1 or 2 (seat 1 wins equal bids)'],
  ['leg', '1 or 2 (the orders replay with seats swapped)'],
  ['random()', 'seeded random in [0,1): same seed, same numbers'],
  ['totalOrders, costPerUnit, startCapacity', '30, 3 and 24: the rules as numbers'],
]);

export const BOT_INTERFACE_SIGNATURE = 'bid(view, memory) -> integer | null';

/** A starting point for a new bot, loaded on the developer page as an ES module. */
export const CUSTOM_BOT_TEMPLATE = `// A BotArena bot: an ES module whose default export has id, name, version and bid().
export default {
  id: 'my-bot',
  name: 'My Bot',
  version: '1',
  // view: { orderNumber, ordersLeft, size, ceiling, cost, capacity, score, seat, leg, random() }
  // memory: a plain object kept for this bot through one leg (reset when the seats swap)
  bid(view, memory) {
    if (view.capacity < view.size) return null;           // not enough capacity: pass
    const margin = view.ceiling - view.cost;              // the most this order can pay
    if (margin < 2) return null;                          // not worth the units
    const share = view.ordersLeft < 6 ? 0.25 : 0.5;       // undercut harder near the end
    return view.cost + Math.max(1, Math.round(margin * share));
  },
};
`;

/**
 * Checks and freezes a bot definition so the engine can trust its shape.
 * Throws a TypeError naming the first problem.
 */
export function defineBot(definition) {
  if (definition === null || typeof definition !== 'object') throw new TypeError('a bot is an object with id, name, version and bid()');
  const { id, name, version = '1', description = '', bid } = definition;
  if (typeof id !== 'string' || !/^[A-Za-z0-9._-]{1,40}$/.test(id)) throw new TypeError('bot.id: 1-40 letters, digits, . _ -');
  if (typeof name !== 'string' || name.trim() === '' || name.length > 40) throw new TypeError('bot.name: 1-40 characters');
  if (typeof bid !== 'function') throw new TypeError('bot.bid must be a function (view, memory) -> integer | null');
  return Object.freeze({ ...definition, id, name: name.trim(), version: String(version), description: String(description), bid });
}

/**
 * Loads a bot from ES module source text written on the developer page: the text becomes a module
 * through a local blob: URL (no network), and its default export goes through defineBot. The bot's
 * id gets a short hash of its source, so two different sources never share an id.
 */
export async function loadBotModuleFromSource(source) {
  const sourceHash = sha256Hex(source).slice(0, 8);
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  try {
    const module = await import(url);
    const exported = module.default ?? module.bot;
    if (!exported) throw new TypeError('the module has no default export');
    const base = defineBot(exported);
    const bot = defineBot({ ...base, id: `${base.id.slice(0, 31)}.${sourceHash}`, custom: true, sourceHash, source });
    assertDeterministic(bot);
    return bot;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Refuses a bot that breaks determinism: it plays the same two probe duels twice (its module stays
 * loaded in between, so module-level state, Math.random or the clock show up as different logs).
 */
export function assertDeterministic(bot) {
  const probe = defineBot({ id: 'probe', name: 'Probe', version: '1', bid: (v) => (v.capacity >= v.size && v.ceiling > v.cost ? v.cost + 1 + Math.floor(v.random() * (v.ceiling - v.cost)) : null) });
  for (const seed of ['determinism-1', 'determinism-2']) {
    const first = hashDuelLogFull(runDuel(bot, probe, seed));
    const second = hashDuelLogFull(runDuel(bot, probe, seed));
    if (first !== second) throw new Error(`not deterministic: the same seed (${seed}) gave two different duel logs. Use view.random() and memory, not Math.random, the clock or module-level state.`);
  }
}
