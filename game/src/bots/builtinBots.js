// The built-in reference bots. Each is deterministic: its bid depends only on the visible view and
// its own memory, and Zufall-fix draws only from view.random(), which the engine seeds from the duel seed.
import { defineBot } from './botInterface.js';

/** Sprint: bids one point above cost on every order it can carry, to win volume. */
export const SPRINT = defineBot({
  id: 'sprint',
  name: 'Sprint',
  version: '1',
  color: '#4cc9f0',
  description: 'Bids cost + 1 on every order it can carry: wins volume, earns 1 point an order.',
  bid(view) {
    if (view.capacity < view.size || view.ceiling <= view.cost) return null;
    return view.cost + 1;
  },
});

/** Marge: only bids on orders with a wide margin, and asks for most of it. */
export const MARGE = defineBot({
  id: 'marge',
  name: 'Marge',
  version: '1',
  color: '#f72585',
  description: 'Bids only when ceiling - cost is 6 or more, asking cost + 80% of that margin.',
  bid(view) {
    const margin = view.ceiling - view.cost;
    if (view.capacity < view.size || margin < 6) return null;
    return view.cost + Math.ceil(margin * 0.8);
  },
});

/** Taktik v1: weighs capacity left against the orders left and bids harder when capacity is plentiful. */
export const TAKTIK_V1 = defineBot({
  id: 'taktik',
  name: 'Taktik',
  version: '1',
  color: '#ffd166',
  description: 'Compares capacity left with the units it expects to win; plentiful capacity bids low, scarce bids high.',
  bid(view) {
    const margin = view.ceiling - view.cost;
    if (view.capacity < view.size || margin < 1) return null;
    const expectedUnits = (view.ordersLeft + 1) * 1.5;
    const pressure = view.capacity / Math.max(1, expectedUnits);
    const share = pressure > 1.2 ? 0.2 : pressure > 0.7 ? 0.45 : 0.7;
    if (pressure < 0.7 && margin / view.size < 2) return null;
    return view.cost + Math.max(1, Math.round(margin * share));
  },
});

/**
 * Taktik v2: v1 plus a per-unit value floor that rises as capacity runs short, and an endgame that
 * spends the units left. The version comparison screen pits it against v1.
 */
export const TAKTIK_V2 = defineBot({
  id: 'taktik',
  name: 'Taktik',
  version: '2',
  color: '#06d6a0',
  description: 'v1 plus a per-unit margin floor that rises when capacity is short, and an endgame that spends what is left.',
  bid(view) {
    const margin = view.ceiling - view.cost;
    if (view.capacity < view.size || margin < 1) return null;
    const perUnit = margin / view.size;
    const expectedUnits = (view.ordersLeft + 1) * 1.5;
    const pressure = view.capacity / Math.max(1, expectedUnits);
    if (view.ordersLeft < 4) return view.cost + Math.max(1, Math.floor(margin * 0.3));
    const floor = pressure > 1.2 ? 0.5 : pressure > 0.7 ? 1.5 : 2.5;
    if (perUnit < floor) return null;
    const share = pressure > 1.2 ? 0.3 : pressure > 0.7 ? 0.5 : 0.65;
    return view.cost + Math.max(1, Math.round(margin * share));
  },
});

/** Zufall-fix: seeded pseudo-random bids, the same for the same seed every time. */
export const ZUFALL_FIX = defineBot({
  id: 'zufall-fix',
  name: 'Zufall-fix',
  version: '1',
  color: '#b392f0',
  description: 'Passes 20% of the time, else bids a seeded random price between cost + 1 and the ceiling.',
  bid(view) {
    const roll = view.random();
    const price = view.random();
    if (view.capacity < view.size || view.ceiling <= view.cost || roll < 0.2) return null;
    return view.cost + 1 + Math.floor(price * (view.ceiling - view.cost));
  },
});

/** Every built-in bot, in the order the menus list them. */
export const BUILTIN_BOTS = Object.freeze([SPRINT, MARGE, TAKTIK_V1, TAKTIK_V2, ZUFALL_FIX]);

/** A bot's key in menus and links: id@version (Taktik v1 and v2 share an id). */
export function botKey(bot) {
  return `${bot.id}@${bot.version}`;
}

/** The label shown everywhere: name plus version when it is not 1, or always for bots with several versions. */
export function botLabel(bot) {
  return bot.id === 'taktik' || bot.version !== '1' ? `${bot.name} v${bot.version}` : bot.name;
}
