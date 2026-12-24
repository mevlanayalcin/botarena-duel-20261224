// BotArena's make.fun entrypoint (Node 22, standard library only). It hands in the app: copies
// game/ (static files: game/index.html and its ES modules, no build step, no network) and
// screenshots/ (4 JPEG captures of the running app, 1-arena.jpg the cover) to /output, then writes
// /output/dossier.json with the vendored make.fun library, unchanged, so the gate can rebuild it
// byte for byte. Both runs of this program write the same bytes: it copies files and builds a
// deterministic dossier, and reads no clock, randomness or environment beyond the output path.
//
// Locally: mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
// Play: node serve.ts, then open http://localhost:8080

import { cpSync, existsSync, mkdirSync, readdirSync, lstatSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// The gate's caps (best-game-01's gate.json): only text_max_bytes shapes the dossier's bytes; the
// others make this program refuse what the gate would refuse.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true, dereference: false });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  // Only the images go in: names starting with '.' are skipped, as buildDossier skips them.
  for (const name of readdirSync(join(here, 'screenshots')).sort()) {
    if (name.startsWith('.')) continue;
    const from = join(here, 'screenshots', name);
    if (lstatSync(from).isFile()) cpSync(from, join(out, 'screenshots', name));
  }
}

try {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  console.error(`main.ts: no dossier.json written: ${err.message}${err.limit ? ` (cap: ${err.limit})` : ''}`);
  process.exitCode = 1;
}
