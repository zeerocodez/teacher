// Poppins everywhere (4 Dec 2026, Emmanuel) — the previous brand pairing
// (a serif display face for headings + a separate sans for body) read as
// "over serious"; Emmanuel directed ONE friendlier family — Poppins —
// across the entire website "so that there is sameness". These pins keep
// the swap from silently regressing:
//   - src/index.css declares Poppins via self-hosted @font-face
//     (font-display: swap) and every font token resolves to Poppins
//   - tailwind.config.js maps sans/heading/drama/mono all to Poppins
//   - index.html carries no Google Fonts dependency and preloads the
//     self-hosted workhorse weights
//   - the self-hosted latin woff2 files exist for the weights in use
//   - no reference to the old families survives in src, server,
//     index.html or the Tailwind config
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readRepo = rel => fs.readFileSync(path.join(root, rel), 'utf8');

const css = readRepo('src/index.css');
const html = readRepo('index.html');
const tailwind = readRepo('tailwind.config.js');

const EXPECTED_FACES = [
  ['normal', 300], ['italic', 300],
  ['normal', 400], ['italic', 400],
  ['normal', 500], ['italic', 500],
  ['normal', 600], ['normal', 700], ['normal', 800], ['normal', 900],
];

test('poppins: index.css declares a self-hosted @font-face for every weight/style in use', () => {
  for (const [style, weight] of EXPECTED_FACES) {
    const file = `poppins-${weight}${style === 'italic' ? '-italic' : ''}.woff2`;
    const face = new RegExp(
      `@font-face\\s*\\{[^}]*font-family:\\s*'Poppins';[^}]*font-style:\\s*${style};[^}]*font-weight:\\s*${weight};[^}]*font-display:\\s*swap;[^}]*url\\('/fonts/${file}'\\)`,
    );
    assert.match(css, face, `missing or malformed @font-face for ${file}`);
  }
});

test('poppins: every font token in index.css resolves to Poppins', () => {
  for (const token of ['--font-sans', '--font-heading', '--font-drama', '--font-mono']) {
    assert.match(css, new RegExp(`${token}:\\s*'Poppins',`), `${token} must lead with Poppins`);
  }
});

test('poppins: tailwind maps sans/heading/drama/mono to Poppins', () => {
  for (const key of ['sans', 'heading', 'drama', 'mono']) {
    assert.match(tailwind, new RegExp(`${key}:\\s*\\['"Poppins"',`), `tailwind ${key} must lead with Poppins`);
  }
});

test('poppins: index.html has no Google Fonts dependency and preloads the self-hosted files', () => {
  assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
  assert.match(html, /rel="preload" as="font"[^>]*href="\/fonts\/poppins-400\.woff2"/);
  assert.match(html, /rel="preload" as="font"[^>]*href="\/fonts\/poppins-700\.woff2"/);
});

test('poppins: the self-hosted woff2 files exist and are real woff2', () => {
  for (const [style, weight] of EXPECTED_FACES) {
    const file = `poppins-${weight}${style === 'italic' ? '-italic' : ''}.woff2`;
    const buf = fs.readFileSync(path.join(root, 'public', 'fonts', file));
    assert.equal(buf.subarray(0, 4).toString('ascii'), 'wOF2', `${file} must be a woff2 file`);
    assert.ok(buf.length > 5000, `${file} looks truncated (${buf.length} bytes)`);
  }
});

test('poppins: no old-family references remain in src, server, index.html or tailwind config', () => {
  const banned = /Fraunces|IBM Plex|'Inter'|"Inter"|fonts\.googleapis\.com|fonts\.gstatic\.com/;
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
  const files = [
    ...walk(path.join(root, 'src')),
    ...walk(path.join(root, 'server')),
    path.join(root, 'index.html'),
    path.join(root, 'tailwind.config.js'),
  ].filter(f => /\.(js|jsx|css|html)$/.test(f));
  for (const f of files) {
    assert.doesNotMatch(fs.readFileSync(f, 'utf8'), banned, `${path.relative(root, f)} still references an old font`);
  }
});
