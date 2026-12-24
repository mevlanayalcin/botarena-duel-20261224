// Hand-in tests: the checks make.fun's gate makes, run locally. main.ts twice gives the same bytes,
// game/ references only its own files, every module parses, screenshots fit the caps, no network code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const game = join(root, 'game');

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    const st = lstatSync(path);
    assert.ok(!st.isSymbolicLink(), `${path} is a symlink`);
    return st.isDirectory() ? [path, ...walk(path)] : [path];
  });
}
const files = walk(game).filter((p) => lstatSync(p).isFile());
const modules = files.filter((p) => /\.(m?js)$/.test(p));

test('main.ts writes the same bytes on two runs, and a dossier with no source cut', () => {
  const runs = [mkdtempSync(join(tmpdir(), 'ba-1-')), mkdtempSync(join(tmpdir(), 'ba-2-'))];
  try {
    for (const out of runs) execFileSync(process.execPath, [join(root, 'main.ts')], { env: { ...process.env, MAKEFUN_OUTPUT_DIR: out }, stdio: 'pipe' });
    const list = (d) => walk(d).map((p) => relative(d, p)).sort();
    assert.deepEqual(list(runs[0]), list(runs[1]));
    for (const rel of list(runs[0])) {
      const a = join(runs[0], rel);
      if (lstatSync(a).isFile()) assert.ok(readFileSync(a).equals(readFileSync(join(runs[1], rel))), rel);
    }
    const dossier = readFileSync(join(runs[0], 'dossier.json'));
    assert.ok(dossier.length <= 1.5 * 1024 * 1024, 'dossier within 1.5 MiB');
    const doc = JSON.parse(dossier);
    assert.equal(doc.schema, 'makefun/dossier/v1');
    assert.ok(!doc.text.includes('[Cut at'), 'every source file fits in the dossier text');
    assert.equal(doc.images.length, 4);
    assert.ok(list(runs[0]).length <= 1000);
  } finally {
    for (const d of runs) rmSync(d, { recursive: true, force: true });
  }
});

test('game/ caps: plain files, under 993 entries and 48 MiB, index.html under 1 MiB', () => {
  const all = walk(game);
  assert.ok(all.length <= 993);
  assert.ok(files.reduce((s, p) => s + lstatSync(p).size, 0) <= 48 * 1024 * 1024);
  assert.ok(lstatSync(join(game, 'index.html')).size <= 1024 * 1024);
  for (const p of all) assert.ok(Buffer.byteLength(relative(game, p)) <= 1000);
});

test('index.html references only files inside game/', () => {
  const html = readFileSync(join(game, 'index.html'), 'utf8');
  const refs = [...html.matchAll(/<(script|link|img|source|video|audio|iframe)\b[^>]*?\b(src|href)="([^"]*)"/g)].map((m) => [m[1], m[3]]);
  assert.ok(refs.length >= 2);
  for (const [tag, ref] of refs) {
    if (tag === 'a') continue;
    if (ref.startsWith('#')) continue;
    assert.ok(!/^[a-z][a-z0-9+.-]*:|^\/\//i.test(ref), `${tag} ${ref} is not local`);
    assert.ok(existsSync(resolve(game, ref)), `${ref} exists`);
  }
});

test('every static import resolves to a file inside game/', () => {
  for (const file of modules) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/^\s*(?:import|export)\s[^'"]*?from\s+'([^']+)'/gm)) {
      const spec = m[1];
      assert.ok(spec.startsWith('./') || spec.startsWith('../'), `${relative(game, file)} imports ${spec}`);
      const target = resolve(dirname(file), spec);
      assert.ok(target.startsWith(game) && existsSync(target), `${relative(game, file)} -> ${spec}`);
    }
  }
});

test('every module parses as an ES module', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ba-parse-'));
  try {
    for (const file of modules) {
      const copy = join(dir, `${relative(game, file).replace(/[\\/]/g, '__')}.mjs`);
      copyFileSync(file, copy);
      execFileSync(process.execPath, ['--check', copy], { stdio: 'pipe' });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('no network, eval, tracking or storage code in game/', () => {
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const rel = relative(game, file);
    for (const bad of [/\bfetch\s*\(/, /XMLHttpRequest/, /WebSocket/, /EventSource/, /sendBeacon/, /\beval\s*\(/, /new Function\b/, /document\.cookie/, /localStorage/, /@import/, /url\(\s*['"]?(?:https?:)?\/\//]) {
      assert.ok(!bad.test(text), `${rel} matches ${bad}`);
    }
    const urls = [...text.matchAll(/https?:\/\/[^\s'"`)]+/g)].map((m) => m[0]).filter((u) => u !== 'http://www.w3.org/2000/svg');
    assert.deepEqual(urls, [], `${rel} names no address but the SVG namespace`);
  }
});

/** Width and height of a JPEG (SOF marker) or PNG (IHDR). */
function imageSize(bytes) {
  if (bytes[0] === 0x89 && bytes.toString('ascii', 1, 4) === 'PNG') return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  assert.ok(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff, 'JPEG magic');
  let i = 2;
  while (i < bytes.length) {
    assert.equal(bytes[i], 0xff);
    const marker = bytes[i + 1];
    const len = bytes.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [bytes.readUInt16BE(i + 7), bytes.readUInt16BE(i + 5)];
    i += 2 + len;
  }
  throw new Error('no SOF');
}

test('screenshots: 4 images named as shots.json says, each at most 256 KiB, long side <= 1280, short side >= 480', () => {
  const names = readdirSync(join(root, 'screenshots')).filter((n) => !n.startsWith('.')).sort();
  const shots = JSON.parse(readFileSync(join(root, 'shots.json'), 'utf8'));
  assert.deepEqual(names, shots.map((s) => s.name).sort());
  assert.equal(names[0], '1-arena.jpg', 'the live duel is the cover');
  assert.equal(names[1], '2-replay.jpg');
  for (const name of names) {
    assert.match(name, /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/);
    const bytes = readFileSync(join(root, 'screenshots', name));
    assert.ok(bytes.length <= 262144, `${name} is ${bytes.length} bytes`);
    const [w, h] = imageSize(bytes);
    assert.ok(Math.max(w, h) <= 1280 && Math.min(w, h) >= 480, `${name} is ${w}x${h}`);
  }
});

test('LICENSE is the MIT License text', () => {
  const text = readFileSync(join(root, 'LICENSE'), 'utf8');
  assert.match(text, /^MIT License/);
  assert.match(text, /Permission is hereby granted, free of charge/);
  assert.match(text, /THE SOFTWARE IS PROVIDED "AS IS"/);
});
