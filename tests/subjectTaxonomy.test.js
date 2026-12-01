// Subject taxonomy extension tests.
// Owner directive (Emmanuel, 1 Dec 2026): "add an option for others. Like
// Nigerian languages, Religious knowledge, culture etc". The offered subject
// options now include a languages / religion / culture set alongside the
// existing academic subjects:
//   Yoruba Language, Igbo Language, Hausa Language, Efik Language,
//   Ibibio Language, Christian Religious Studies,
//   Nigerian Culture & Heritage
// Amendment (Emmanuel, 1 Dec 2026): "Islamic Studies" was initially in the
// set and was removed at his direction — a pin below asserts it does not
// appear in any picker list.
// There is no shared subjects constant in this repo — every picker keeps
// its own list — so these source scans pin the new options in EVERY list
// that offers or filters by teaching subjects, so no surface can silently
// lose them:
//   - TeacherOnboarding availableSubjects (teacher sign-up follow-on picker)
//   - TeacherDashboard availableSubjects (profile editor picker)
//   - TutorDirectory filter defaults (merged with subjects from live data)
//   - Marketplace subject filter chips AND its standardSubjects list
//     (the chips must not fall into the "Others" bucket)
//   - RequestTutorModal commonSubjects (parent request suggestions)
//   - App.jsx homepage "Subjects our tutors teach" chips
//   - AdminDashboard revenue "Filter by Subject" select options
// Stored teacher subjects are free-form and untouched — this only extends
// the OFFERED options; no existing option is renamed or removed (pinned).
// The TeacherDashboard spoken-languages picker also gains Efik and Ibibio
// (Yoruba/Igbo/Hausa were already there) — pinned separately below.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const NEW_SUBJECTS = [
  'Yoruba Language',
  'Igbo Language',
  'Hausa Language',
  'Efik Language',
  'Ibibio Language',
  'Christian Religious Studies',
  'Nigerian Culture & Heritage'
];

const countOccurrences = (haystack, needle) => haystack.split(needle).length - 1;

test('taxonomy: teacher onboarding picker offers the languages, religion & culture subjects', () => {
  const src = readSrc('src/components/TeacherOnboarding.jsx');
  for (const s of NEW_SUBJECTS) {
    assert.ok(src.includes(`"${s}"`), `TeacherOnboarding availableSubjects is missing "${s}"`);
  }
});

test('taxonomy: teacher dashboard profile picker offers the languages, religion & culture subjects', () => {
  const src = readSrc('src/components/TeacherDashboard.jsx');
  for (const s of NEW_SUBJECTS) {
    assert.ok(src.includes(`"${s}"`), `TeacherDashboard availableSubjects is missing "${s}"`);
  }
});

test('taxonomy: directory subject filter defaults include the new subjects', () => {
  const src = readSrc('src/components/TutorDirectory.jsx');
  for (const s of NEW_SUBJECTS) {
    assert.ok(src.includes(`'${s}'`), `TutorDirectory defaultList is missing '${s}'`);
  }
});

test('taxonomy: marketplace filter chips AND standardSubjects both include the new subjects', () => {
  const src = readSrc('src/components/Marketplace.jsx');
  for (const s of NEW_SUBJECTS) {
    // Once in standardSubjects (so they do not fall into the "Others"
    // bucket) and once in the rendered filter chips.
    assert.ok(countOccurrences(src, `'${s}'`) >= 2, `Marketplace must list '${s}' in both standardSubjects and the filter chips`);
  }
});

test('taxonomy: request-a-tutor suggestions include the new subjects', () => {
  const src = readSrc('src/components/RequestTutorModal.jsx');
  for (const s of NEW_SUBJECTS) {
    assert.ok(src.includes(`'${s}'`), `RequestTutorModal commonSubjects is missing '${s}'`);
  }
});

test('taxonomy: homepage "Subjects our tutors teach" chips include the new subjects', () => {
  const src = readSrc('src/App.jsx');
  for (const s of NEW_SUBJECTS) {
    assert.ok(src.includes(`'${s}'`), `App.jsx homepage subject chips are missing '${s}'`);
  }
});

test('taxonomy: admin revenue subject filter offers the new subjects', () => {
  const src = readSrc('src/components/AdminDashboard.jsx');
  for (const s of NEW_SUBJECTS) {
    assert.ok(src.includes(`<option value="${s}">`), `AdminDashboard revenue subject filter is missing an option for "${s}"`);
  }
});

test('taxonomy: no existing subject option was renamed or removed', () => {
  const onboarding = readSrc('src/components/TeacherOnboarding.jsx');
  const dashboard = readSrc('src/components/TeacherDashboard.jsx');
  const existing = [
    'Mathematics', 'Further Mathematics', 'Physics', 'Chemistry', 'Biology',
    'English Phonics', 'English Language', 'Literature-in-English',
    'Coding & Robotics', 'Economics', 'Commerce', 'Government',
    'Basic Science', 'Quantitative Reasoning'
  ];
  for (const s of existing) {
    assert.ok(onboarding.includes(`"${s}"`), `TeacherOnboarding lost existing subject "${s}"`);
    assert.ok(dashboard.includes(`"${s}"`), `TeacherDashboard lost existing subject "${s}"`);
  }
});

test('taxonomy: "Islamic Studies" is not offered in any subject picker (removed at the owner\'s direction)', () => {
  const pickerFiles = [
    'src/components/TeacherOnboarding.jsx',
    'src/components/TeacherDashboard.jsx',
    'src/components/TutorDirectory.jsx',
    'src/components/Marketplace.jsx',
    'src/components/RequestTutorModal.jsx',
    'src/App.jsx',
    'src/components/AdminDashboard.jsx'
  ];
  for (const rel of pickerFiles) {
    const src = readSrc(rel);
    assert.ok(!src.includes('Islamic Studies'), `${rel} must not offer "Islamic Studies" as a subject`);
  }
});

test('taxonomy: spoken-languages picker gains Efik and Ibibio alongside the existing Nigerian languages', () => {
  const src = readSrc('src/components/TeacherDashboard.jsx');
  assert.ok(
    src.includes('const availableLanguages = ["English", "Yoruba", "Igbo", "Hausa", "Efik", "Ibibio", "French", "Swahili"];'),
    'TeacherDashboard availableLanguages must include Efik and Ibibio with the other Nigerian languages'
  );
});
