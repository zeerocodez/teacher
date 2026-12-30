// Find Tutors page exactly like DNG (Modesayo Okeniyi, 30 Dec 2026):
// heading, filter simultaneously by country / curriculum /
// examination board / skills / USD rate / special needs support,
// all countries, all exams, all languages with countries shown,
// EduVistar colour (deep blue #104760, sky blue #33A8DC), no purple.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const {
  AFRICAN_COUNTRY_OPTIONS, WORLD_COUNTRY_OPTIONS, ALL_EXAM_OPTIONS,
  LANGUAGE_OPTIONS, matchesCountryFilter, matchesExamFilter,
  matchesCurriculumFilter, matchesLanguageOption, matchesSpecialNeedsFilter,
} = await import('../src/utils/directoryTaxonomy.js');
const { filterDirectoryTeachers } = await import('../server/lib/teacherDirectory.js');

test('countries: all 54 African countries, then the rest of the world', () => {
  assert.equal(AFRICAN_COUNTRY_OPTIONS.length, 54);
  assert.ok(AFRICAN_COUNTRY_OPTIONS.includes('Benin'));
  assert.ok(AFRICAN_COUNTRY_OPTIONS.includes('Nigeria'));
  assert.ok(WORLD_COUNTRY_OPTIONS.includes('United Kingdom'));
});

test('exams: every directory board is pickable, canonical bodies included', () => {
  for (const exam of ['BEPC', 'WAEC', 'JAMB', 'KCSE', 'NECTA', 'NESA', 'EXETAT',
    'Thanaweya Amma', 'BGCSE', 'ZIMSEC O Level', 'Cambridge IGCSE', 'IB Diploma', 'NABTEB']) {
    assert.ok(ALL_EXAM_OPTIONS.includes(exam), exam);
  }
  assert.ok(ALL_EXAM_OPTIONS.length >= 60);
});

test('languages: French Arabic Swahili Portuguese Hausa Yoruba Igbo Amharic Zulu, countries shown', () => {
  for (const name of ['French', 'Arabic', 'Swahili', 'Portuguese', 'Hausa', 'Yoruba', 'Igbo', 'Amharic', 'Zulu']) {
    const lang = LANGUAGE_OPTIONS.find((l) => l.name === name);
    assert.ok(lang, name);
    assert.ok(lang.countries.length > 0, `${name} shows its countries`);
  }
  assert.match(LANGUAGE_OPTIONS.find((l) => l.name === 'French').countries, /Benin/);
  assert.match(LANGUAGE_OPTIONS.find((l) => l.name === 'Swahili').countries, /Kenya/);
});

test('country filter: declared country, location country, legacy Nigerian city', () => {
  assert.equal(matchesCountryFilter({ country: 'Benin' }, 'Benin'), true);
  assert.equal(matchesCountryFilter({ country: 'Nigeria' }, 'Benin'), false);
  assert.equal(matchesCountryFilter({ location: 'Cotonou, Benin' }, 'Benin'), true);
  assert.equal(matchesCountryFilter({ location: 'Lagos' }, 'Nigeria'), true);
  assert.equal(matchesCountryFilter({ location: 'Lagos' }, 'Ghana'), false);
  assert.equal(matchesCountryFilter({}, 'All'), true);
});

test('exam filter: declared bodies and own words, short boards exact only', () => {
  assert.equal(matchesExamFilter({ examBodies: ['IGCSE'] }, 'Cambridge IGCSE'), true);
  assert.equal(matchesExamFilter({ curricula: ['KCSE'] }, 'KCSE'), true);
  assert.equal(matchesExamFilter({ subjects: ['BEPC Mathematics'] }, 'BEPC'), true);
  assert.equal(matchesExamFilter({ subjects: ['Science'] }, 'SC'), false);
  assert.equal(matchesExamFilter({ examBodies: ['WAEC'] }, 'KCSE'), false);
});

test('curriculum, language aliases and special needs read the record only', () => {
  assert.equal(matchesCurriculumFilter({ curricula: ['British (Cambridge)'] }, 'British (Cambridge)'), true);
  assert.equal(matchesLanguageOption({ languages: ['Kiswahili'] }, 'Swahili'), true);
  assert.equal(matchesLanguageOption({ languages: ['French'] }, 'Arabic'), false);
  assert.equal(matchesSpecialNeedsFilter({ bio: 'I support learners with dyslexia and ADHD.' }), true);
  assert.equal(matchesSpecialNeedsFilter({ bio: 'Mathematics tutor.' }), false);
});

test('server: country + exam + language + class + special needs compose', () => {
  const pool = [
    { uid: 'benin-bepc', country: 'Benin', subjects: ['Mathematics'], curricula: ['BEPC'], languages: ['French'], gradeLevels: ['7', '8', '9'], bio: 'Special needs support for every learner.' },
    { uid: 'nigeria-waec', country: 'Nigeria', subjects: ['Mathematics'], examBodies: ['WAEC'], languages: ['English'], gradeLevels: ['10'], bio: 'WAEC mathematics.' },
  ];
  const pick = (q) => filterDirectoryTeachers(pool, q).map((t) => t.uid);
  assert.deepEqual(pick({ country: 'Benin' }), ['benin-bepc']);
  assert.deepEqual(pick({ examBody: 'BEPC' }), ['benin-bepc']);
  assert.deepEqual(pick({ language: 'French' }), ['benin-bepc']);
  assert.deepEqual(pick({ class: '8' }), ['benin-bepc']);
  assert.deepEqual(pick({ specialNeeds: '1' }), ['benin-bepc']);
  assert.deepEqual(pick({ country: 'Benin', language: 'Arabic' }), []);
});

test('page: exact DNG heading, labels and second row, EduVistar colour, no purple', () => {
  const src = readSrc('src/components/TutorDirectory.jsx');
  for (const text of [
    'Meet our verified African tutors',
    'Filter simultaneously by country, curriculum, examination board, skills, USD rate, and special needs support.',
    'Indicative currency:', 'Subject or Skill', 'All Subjects &amp; Skills',
    'Tutor Country', 'Curriculum / Exam', 'Class / Grade', 'All Grades & Levels',
    'Teaching Language', 'Any Language', 'Search Tutors',
    'Search by name or keyword', 'More filters', 'AI Tutor Matchmaker',
    'Reset Filters ({activeFilterCount})', 'Sort by:', 'Our top picks',
    'Africa — all 54 countries',
  ]) {
    assert.ok(src.includes(text), text);
  }
  assert.ok(src.includes('#104760') && src.includes('#33A8DC'), 'EduVistar deep/sky blue');
  assert.ok(!/purple|violet|#7e22ce|#6b21a8/i.test(src), 'no purple anywhere on the page');
  for (const param of ["params.set('country', selectedCountry)", "params.set('curriculum', selectedCurriculum)",
    "params.set('class', selectedClass)", "params.set('specialNeeds', '1')",
    "params.set('language', selectedLanguage)", "params.set('examBody', selectedExamBody)"]) {
    assert.ok(src.includes(param), param);
  }
});
