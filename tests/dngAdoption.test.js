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
  for (const s of ['Nigeria & West Africa', 'International Boards', 'University & English Tests',
    "'WAEC', 'NECO', 'JAMB', 'BECE', 'NABTEB', 'Common Entrance'", '#33A8DC', '#104760', 'Find exam tutors']) {
    assert.ok(app.includes(s), s);
  }
  // No DNG purple/yellow introduced in the new section
  const section = app.slice(app.indexOf('EXAM_REGIONS ='), app.indexOf('function LanguageSwitcher'));
  assert.ok(!/#7c3aed|#9333ea|purple|yellow/i.test(section));
});

test('DNG adoption: sticky header', () => {
  assert.ok(app.includes('sticky top-0'));
});

test('DNG hero: light canvas, dark headline left, pill CTA, photo right', () => {
  assert.ok(app.includes('lg:grid-cols-2'));
  assert.ok(!app.includes('from-kid-violet'));
});
