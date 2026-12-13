// Full-content language switch (Emmanuel, 13 Dec 2026): a French
// reader reads the WHOLE site in French — homepage, header, footer,
// directory, dashboards, forms — not just the hero.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DICT as FR } from '../src/locales/dictionary-fr.js';
import { DICT as SW } from '../src/locales/dictionary-sw.js';
const DICTIONARY = { fr: FR, sw: SW };
import { translateText } from '../src/locales/translateDom.js';

test('dictionary covers thousands of strings in both languages', () => {
  assert.ok(Object.keys(DICTIONARY.fr).length > 3000, `fr keys: ${Object.keys(DICTIONARY.fr).length}`);
  assert.ok(Object.keys(DICTIONARY.sw).length > 3000, `sw keys: ${Object.keys(DICTIONARY.sw).length}`);
});

test('core surfaces translate: nav, auth, booking, dashboard', () => {
  for (const s of ['Find Tutors', 'Sign In', 'For Teachers', 'For Parents', 'Cancel']) {
    assert.notEqual(translateText(s, 'fr', DICTIONARY.fr), s, `fr missing: ${s}`);
    assert.notEqual(translateText(s, 'sw', DICTIONARY.sw), s, `sw missing: ${s}`);
  }
});

test('dynamic strings with numbers/names translate via patterns', () => {
  assert.equal(translateText('Showing 3 of 3', 'fr', DICTIONARY.fr), 'Affichage de 3 sur 3');
  assert.equal(translateText('Welcome back, Emmanuel', 'sw', DICTIONARY.sw), 'Karibu tena, Emmanuel');
  assert.equal(translateText('Step 2 of 7', 'fr', DICTIONARY.fr), 'Étape 2 sur 7');
});

test('proper nouns and user content are untouched', () => {
  assert.equal(translateText('Oyewola Aanu', 'fr', DICTIONARY.fr), 'Oyewola Aanu');
  assert.equal(translateText('₦4,000', 'fr', DICTIONARY.fr), '₦4,000');
});

test('App wires the whole-content switch on language change', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /setSiteLanguage\(lang\)/);
  const dom = fs.readFileSync(new URL('../src/locales/translateDom.js', import.meta.url), 'utf8');
  assert.match(dom, /MutationObserver/);
  assert.match(dom, /placeholder/);
});
