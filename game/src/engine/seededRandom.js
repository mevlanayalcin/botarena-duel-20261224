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
