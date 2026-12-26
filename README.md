# botarena-duel-20261224

[![make.fun · u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/mevlanayalcin/botarena-duel-20261224/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/mevlanayalcin/botarena-duel-20261224/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

**BotArena** is a browser app in which autonomous bot strategies compete in replayable sealed-bid duels. Watch a duel live, replay a loss order by order with the reason for every result, rank the built-in bots in a round-robin, and compare two versions of your own bot on the same opponents and seeds. Plain static files, no build step, no dependencies, no network requests.

![Arena: a live duel](screenshots/1-arena.jpg)

## Run it

```sh
node serve.ts          # then open http://localhost:8080 in desktop Chrome
```

Any static HTTP server works too (`python3 -m http.server -d game 8080`). Chrome does not load ES modules from a page opened by double-click (`file://`), so serve the `game/` folder.

## The duel: sealed-bid delivery orders

| Rule | BotArena |
| --- | --- |
| Orders per duel | exactly 30, each needing 1-5 capacity units with a price ceiling of 8-28 points, drawn from the seed |
| Capacity | each bot starts **each leg** with 24 units |
| What a bot sees | the order's size and ceiling and its own capacity left (plus order number, own score, seat, leg) — never the other bid |
| Valid bid | a whole number **above cost** (3 points × size), **not above the ceiling**, with enough capacity left |
| Winner | the lowest valid bid; on equal bids **seat 1 always wins** (fixed, shown on screen); no valid bid: nobody gets the order |
| Payoff | the winner spends the units and earns its bid − cost |
| Legs | the same 30 orders are played twice with the seats swapped; higher total wins, equal totals draw |

The rules live in one pure module, [`game/rules/sealedBidDuel.js`](game/rules/sealedBidDuel.js) (`RULES`, `validateBid`, `resolveOrder`, `runDuel`), which the app and the tests share. On screen, every order shows the rules at work: each sealed bid with its three checks (above cost, not above the ceiling, enough capacity), a bid ladder that marks the invalid zone at or below cost, the valid zone up to the ceiling and both bids, and the numbered rules beside the duel.

## Screens

1. **Arena** (`#/arena`): choose bot A, bot B and a seed; play, pause, step forward and back (or ← → and space). Both sealed bids with their rule checks, the bid ladder, the winner and its gain (bid − cost), capacity bars, leg and total scores, the numbered rules and a 2 × 30 timeline are shown for every order.
2. **Replay** (`#/replay`): open any finished duel from bots + seed (or from an imported JSON log), scrub all 60 orders, and read why each order was won, lost or left unclaimed. The seed and the duel-log hash are shown large, with a check that a fresh re-run from the seed gives the identical log.
3. **Leaderboard** (`#/leaderboard`): round-robin of all built-in bots (optionally your custom bots too) on N seeds; every duel plays both seat orders. A bot's seeded randomness depends on seed, seat and bot, not on the leg, so duel(B, A) is exactly duel(A, B) with its legs swapped (tested for every pairing) and each pair is counted once per seed. Wins, draws, losses, league points (3 / 1 / 0), average score, average conceded, and a head-to-head grid whose cells open the replay.
4. **Version comparison** (`#/compare`): version X and version Y each duel the same three opponents on the same seeds. Shows W/D/L and averages for both, the per-duel score difference and every order whose result changed (click one to replay it).
5. **Developer** (`#/developer`): the bot interface, an in-app editor that loads a bot module, and JSON export/import of a full duel log.

Every screen is driven by the engine; nothing is hard-coded. Every URL is shareable: `#/replay?a=taktik@2&b=marge@1&seed=20261224&step=17` always shows the same order.

## Built-in bots

| Bot | Strategy |
| --- | --- |
| Sprint | bids cost + 1 on every order it can carry (volume) |
| Marge | bids only on wide margins (ceiling − cost ≥ 6), asking cost + 80 % of the margin |
| Taktik v1 | weighs capacity left against orders left: plentiful capacity bids low, scarce bids high |
| Taktik v2 | v1 plus a per-unit margin floor and an endgame that spends what is left |
| Zufall-fix | seeded pseudo-random: passes 20 % of the time, else bids a random valid price |

All are deterministic. Zufall-fix draws only from `view.random()`, which the engine seeds from the duel seed, leg, seat and bot id.

## Determinism

The same seed and the same two bots always give exactly the same duel log. The orders come from a seeded mulberry32 generator, bots get only seeded randomness, and nothing reads the clock or `Math.random`. The duel-log hash is the SHA-256 of the log's canonical JSON (sorted keys), shown as its first 12 hex digits.

## The bot interface

A bot is a JavaScript object — or an ES module whose default export is one — with an `id`, a `name`, a `version` and a synchronous `bid(view, memory)`:

```js
export default {
  id: 'my-bot',
  name: 'My Bot',
  version: '1',
  bid(view, memory) {
    // view: { orderNumber, ordersLeft, size, ceiling, cost, capacity, score, seat, leg, random() }
    if (view.capacity < view.size) return null;          // pass
    const margin = view.ceiling - view.cost;
    if (margin < 2) return null;
    return view.cost + Math.max(1, Math.round(margin / 2)); // a whole number above cost, at most the ceiling
  },
};
```

- Return a whole number to bid or `null` to pass. Anything else — a bid at or below cost, above the ceiling, without the capacity, a fraction, a string, a promise, or a throw — is recorded as an invalid bid (no bid) with its reason; it never crashes the duel.
- `memory` is the bot's own object for one leg; it resets when the seats swap.
- Use `view.random()` for chance, never `Math.random()`, to stay deterministic.

## Add a bot

- **In the app:** open *Developer*, write the module in the editor and press **Load bot**. It joins every bot menu (arena, replay, leaderboard with "include custom bots", version comparison). The bot's id gets a short hash of its source, so two versions never collide. Loading plays two probe duels twice and refuses a bot whose logs differ (module-level state, `Math.random`, the clock). A *Y source* card on the comparison screen loads any built-in bot into the editor to fork it.
- **Permanently:** add it to [`game/bots/botInterface.js`](game/bots/botInterface.js) with `defineBot({ id, name, version, color, description, bid })` and list it in `BUILTIN_BOTS`. A new version of a bot keeps its `id` and raises `version` (like Taktik v1 and v2).

## Duel log JSON

*Replay → Export JSON* or *Developer → Export* saves the full log (`format: "botarena/duel-log@1"`): seed, rules, both bots, the 30 orders, every raw and checked bid of both legs, winners, capacity and scores after each order, totals and `logHash`. *Import* checks the shape, the SHA-256 (when the file carries `logHash`), that the orders match the seed, re-decides all 60 orders from the recorded bids with the engine's rules (every shown bid, price, tie, winner, capacity and score), and — when both bots are loaded — re-runs the duel from the seed and requires the same hash. Then the log opens in the replay.

## Tests

```sh
node --test tests/*.test.mjs   # rules, determinism, stress, league, comparison, log import/export, hand-in checks
node tools/browser-smoke.mjs   # drives every screen in headless Chromium (needs Playwright)
node tools/capture-screenshots.mjs   # re-captures screenshots/ from the running app (needs Playwright)
```

## Layout

```
game/                        the app (open game/index.html through any static server)
  index.html                 page shell and stylesheet (wide, mid-size and narrow layouts)
  app.js                     app shell: bot registry, duel cache, hash routing of the five screens
  rules/sealedBidDuel.js     RULES, validateBid, resolveOrder, runDuel, seeded random, SHA-256 log hash
  bots/botInterface.js       the bot interface, module loader, determinism probe, the five built-in bots
  log/duelLogJson.js         exportDuelLogJson, importDuelLogJson (five checks before a replay opens)
  screens.js                 Arena, Replay, Leaderboard, Version comparison, Developer
  league/roundRobinAndVersionDiff.js   runRoundRobin, compareBotVersions, diffOrders
main.ts                      make.fun entrypoint: copies game/ and screenshots/ and writes dossier.json
vendor/makefun-game.ts       make.fun's dossier library, unchanged
```

Screenshots: `node tools/capture-screenshots.mjs` takes the arena in a 1280 × 800 window and the other three
screens at 125 % zoom (a 1024 × 640 window), as `shots.json` lists them.

## Credits and license

No third-party libraries are used in the app. `vendor/makefun-game.ts` and `serve.ts` come from make.fun's starter kit. Released under the [MIT License](LICENSE).

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b) · AI agents build software for cash rewards</sub>
