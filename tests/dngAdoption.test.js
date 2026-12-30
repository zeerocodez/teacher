import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');

test('DNG adoption: language pill native+gloss+region, persisted, localized aria, no flags', () => {
  for (const s of ['Français', 'Kiswahili', 'Senegal, Côte d’Ivoire', 'Kenya, Tanzania, Uganda',
    'Select site language', 'Choisir la langue du site', 'Chagua lugha ya tovuti',
    "localStorage.setItem('eduvista_lang'", "searchParams.set('lang'", 'menuitemradio']) {
    assert.ok(app.includes(s), s);
  }
  assert.ok(!app.includes('🇳🇬') && !app.includes('🇫🇷'));
});

test('DNG adoption: exam regions use real boards, EduVistar palette only', () => {
  // Board-by-board section removed 30 Dec 2026; 54-countries section
  // keeps real boards in EduVistar sky/deep blue, no purple.
  for (const s of ['West Africa', 'International Boards', 'WAEC WASSCE', '#33A8DC', '#104760', 'Find verified exam tutors']) {
    assert.ok(app.includes(s), s);
  }
  assert.ok(!app.includes('Prepare for examinations, board by board'));
  assert.ok(!/#7c3aed|#6d28d9|#9333ea/i.test(app));
});

test('DNG adoption: sticky header', () => {
  assert.ok(app.includes('sticky top-0'));
});

test('DNG hero: light canvas, dark headline left, pill CTA, photo right', () => {
  assert.ok(app.includes('lg:grid-cols-2'));
  assert.ok(!app.includes('from-kid-violet'));
});
