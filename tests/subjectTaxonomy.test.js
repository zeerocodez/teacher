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
// Amendment (2 Dec 2026, subject expansion build): the onboarding picker,
// dashboard picker and directory defaults now read ONE canonical module
// (src/utils/subjectCatalogue.js) instead of keeping private copies, so
// those three pins scan the catalogue itself and assert each surface
// imports it. The remaining surfaces keep their own lists and are still
// scanned directly.
//   - Marketplace subject filter chips AND its standardSubjects list
//     (the chips must not fall into the "Others" bucket)
//   - RequestTutorModal commonSubjects (parent request suggestions)
//   - App.jsx homepage "Subjects our tutors teach" chips
//     (RE-PINNED 4 Dec 2026: the chip wall was removed in the
//     homepage prune — the pin now scans the catalogue plus the
//     homepage's catalogue-driven surfaces, the same pattern as
//     the picker pins above)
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

test('taxonomy: teacher onboarding picker offers the languages, religion & culture subjects', () => {
  // Since the 2 Dec 2026 expansion the picker renders the canonical
  // catalogue — the names live in src/utils/subjectCatalogue.js and the
  // component must import it.
  const catalogue = readSrc('src/utils/subjectCatalogue.js');
  const src = readSrc('src/components/TeacherOnboarding.jsx');
  assert.ok(src.includes("from '../utils/subjectCatalogue'"), 'TeacherOnboarding must import the canonical catalogue');
  for (const s of NEW_SUBJECTS) {
    assert.ok(catalogue.includes(`'${s}'`), `canonical catalogue is missing '${s}' (offered by TeacherOnboarding)`);
  }
});

test('taxonomy: teacher dashboard profile picker offers the languages, religion & culture subjects', () => {
  const catalogue = readSrc('src/utils/subjectCatalogue.js');
  const src = readSrc('src/components/TeacherDashboard.jsx');
  assert.ok(src.includes("from '../utils/subjectCatalogue'"), 'TeacherDashboard must import the canonical catalogue');
  for (const s of NEW_SUBJECTS) {
    assert.ok(catalogue.includes(`'${s}'`), `canonical catalogue is missing '${s}' (offered by TeacherDashboard)`);
  }
});

test('taxonomy: directory subject filter defaults include the new subjects', () => {
  const catalogue = readSrc('src/utils/subjectCatalogue.js');
  const src = readSrc('src/components/TutorDirectory.jsx');
  assert.ok(src.includes("from '../utils/subjectCatalogue'"), 'TutorDirectory must import the canonical catalogue');
  for (const s of NEW_SUBJECTS) {
    assert.ok(catalogue.includes(`'${s}'`), `canonical catalogue is missing '${s}' (offered by TutorDirectory defaults)`);
  }
});

test('taxonomy: marketplace filter chips include the new subjects; standardSubjects derives from the catalogue', () => {
  // RE-PINNED 7 Dec 2026 (subject taxonomy build): standardSubjects is
  // no longer a literal list inside Marketplace — it derives from the
  // canonical catalogue (ALL_SUBJECTS + legacy short forms), so the
  // "not in the Others bucket" guarantee now lives in the catalogue
  // itself plus the component's import of it. The chips stay literal.
  const src = readSrc('src/components/Marketplace.jsx');
  const catalogue = readSrc('src/utils/subjectCatalogue.js');
  assert.ok(src.includes("from '../utils/subjectCatalogue'"), 'Marketplace must import the canonical catalogue');
  assert.ok(src.includes('...ALL_SUBJECTS.filter'), 'Marketplace standardSubjects must derive from ALL_SUBJECTS');
  for (const s of NEW_SUBJECTS) {
    assert.ok(catalogue.includes(`'${s}'`), `canonical catalogue is missing '${s}' (standard in Marketplace via the import)`);
    assert.ok(src.includes(`'${s}'`), `Marketplace filter chips are missing '${s}'`);
  }
});

test('taxonomy: request-a-tutor suggestions include the new subjects', () => {
  const src = readSrc('src/components/RequestTutorModal.jsx');
  for (const s of NEW_SUBJECTS) {
    assert.ok(src.includes(`'${s}'`), `RequestTutorModal commonSubjects is missing '${s}'`);
  }
});

test('taxonomy: homepage offers the new subjects via the canonical catalogue (hero select + grid dropdown)', () => {
  // RE-PINNED 4 Dec 2026 (homepage prune, Emmanuel: "repeats makes
  // the place crowded"): the homepage "Subjects our tutors teach"
  // chip wall was removed — it was the subject list's third
  // rendering. The homepage now offers subjects from the ONE
  // canonical catalogue: the hero select renders ALL_SUBJECTS and
  // the tutor grid's Subject dropdown renders SUBJECT_GROUPS, so
  // the guarantee is pinned where the names live (the catalogue)
  // plus the two surfaces' catalogue wiring — the same pattern as
  // the onboarding/dashboard/directory pins above.
  const catalogue = readSrc('src/utils/subjectCatalogue.js');
  const app = readSrc('src/App.jsx');
  const grid = readSrc('src/components/HomeTutorGrid.jsx');
  assert.ok(app.includes('ALL_SUBJECTS.map'), 'hero subject select must render the canonical subjects');
  assert.ok(grid.includes('SUBJECT_GROUPS'), 'grid subject dropdown must render the canonical groups');
  for (const s of NEW_SUBJECTS) {
    assert.ok(catalogue.includes(`'${s}'`), `canonical catalogue is missing '${s}' (offered on the homepage)`);
  }
});

test('taxonomy: admin revenue subject filter offers the new subjects', () => {
  // RE-PINNED 3 Dec 2026 (admin dashboard simplification, Phase 3): the
  // admin revenue chart whose subject filter this test pinned was a
  // hard-coded drawing with invented figures and was removed with the
  // fake panels. The guarantee that matters survives where the filter
  // drew from: every new subject is a first-class entry in the
  // canonical catalogue (the same catalogue-scan pattern as the
  // no-rename test below). The chart filter itself must stay gone.
  const catalogue = readSrc('src/utils/subjectCatalogue.js');
  for (const s of NEW_SUBJECTS) {
    assert.ok(catalogue.includes(`'${s}'`), `subjectCatalogue is missing "${s}"`);
  }
  const admin = readSrc('src/components/AdminDashboard.jsx');
  assert.ok(!admin.includes('revenueSubjectFilter'), 'the removed revenue chart filter must not return');
});

test('taxonomy: no existing subject option was renamed or removed', () => {
  // Both pickers render the canonical catalogue (see the amendment note
  // in the header), so the no-rename/no-removal pin scans the catalogue.
  // RE-PINNED 8 Dec 2026 (catalogue expansion): ONE directed exception —
  // at Emmanuel's direction the combined coding entry was SPLIT into
  // 'Coding & Programming' and 'Robotics', so the pair replaces it
  // below. The combined value is not lost to stored records: it lives
  // on as a recognised legacy form in the server directory's
  // LEGACY_STANDARD_SUBJECTS and the Marketplace twin. Every other
  // entry in this list stands as the no-rename guarantee.
  const catalogue = readSrc('src/utils/subjectCatalogue.js');
  const existing = [
    'Mathematics', 'Further Mathematics', 'Physics', 'Chemistry', 'Biology',
    'English Phonics', 'English Language', 'Literature-in-English',
    'Coding & Programming', 'Robotics', 'Economics', 'Commerce', 'Government',
    'Basic Science', 'Quantitative Reasoning'
  ];
  for (const s of existing) {
    assert.ok(catalogue.includes(`'${s}'`), `canonical catalogue lost existing subject "${s}"`);
  }
});

test('taxonomy: "Islamic Studies" is not offered in any subject picker (removed at the owner\'s direction)', () => {
  const pickerFiles = [
    'src/utils/subjectCatalogue.js',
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
