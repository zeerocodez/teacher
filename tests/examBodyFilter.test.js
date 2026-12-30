// Exam-body directory filter + Early Literacy & Numeracy — tests.
// Build: subject taxonomy expansion (Emmanuel, 7 Dec 2026: "expand the
// subjects with what we already have", then "go ahead" on the spec).
// Spec: teacher-fixes/SUBJECT_TAXONOMY_EXPANSION.md.
//
// Two changes pinned here:
//   1. 'Early Literacy & Numeracy' joined the canonical catalogue
//      (School Subjects, after Quantitative Reasoning) — every surface
//      importing the catalogue inherits it, and the server's standard
//      list treats it as standard (never the 'Others' bucket).
//   2. Exam bodies became a directory FILTER. They are a separate axis
//      from subjects: the bodies a teacher declared preparation for in
//      the application (EXAM_BODIES in src/utils/teacherApplication.js,
//      stored sanitised on the record's examBodies field). The concept
//      list's "WAEC / IGCSE / SAT Prep" and "Common Entrance &
//      Checkpoint Prep" entries land HERE, not in the subject list.
//      Matching is exact per body, server-side in
//      server/lib/teacherDirectory.js (filterDirectoryTeachers reads
//      the query's examBody), with the same rule applied client-side in
//      TutorDirectory for its non-paginated mode.
//
// Amendment (8 Dec 2026, catalogue expansion): the school group is now
// level-ordered, so item 1's position pin moved — Early Literacy &
// Numeracy leads the school list (Pre-Primary first) — and NABTEB
// joined EXAM_BODIES as a thirteenth body. Both pins below re-pinned
// with the new facts; the filter behaviour is unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const { SUBJECT_GROUPS, ALL_SUBJECTS } = await import('../src/utils/subjectCatalogue.js');
const { EXAM_BODIES } = await import('../src/utils/teacherApplication.js');
const { STANDARD_SUBJECTS, matchesExamBodyFilter, filterDirectoryTeachers } = await import('../server/lib/teacherDirectory.js');

// ── The new subject ────────────────────────────────────────────────────────
// RE-PINNED 8 Dec 2026 (catalogue expansion): the school group is now
// ordered BY LEVEL at Emmanuel's direction ("Our focus at the start
// are pre primary, and primary courses. Then post primary courses,
// etc"), so Early Literacy & Numeracy — a Pre-Primary subject — LEADS
// the school list instead of sitting after Quantitative Reasoning,
// and the catalogue total moved 48 → 69.
test('catalogue: Early Literacy & Numeracy leads School Subjects (Pre-Primary first, level ordering 8 Dec 2026)', () => {
  const school = SUBJECT_GROUPS.find((g) => g.id === 'school');
  const idx = school.subjects.indexOf('Early Literacy & Numeracy');
  assert.equal(idx, 0, 'Pre-Primary leads the level-ordered school list');
  assert.ok(ALL_SUBJECTS.includes('Early Literacy & Numeracy'));
  assert.equal(ALL_SUBJECTS.length, 69);
});

test('catalogue: the new subject is standard server-side — its teachers never fall into Others', () => {
  assert.ok(STANDARD_SUBJECTS.includes('Early Literacy & Numeracy'));
});

// ── The exam-body axis ─────────────────────────────────────────────────────
test('exam bodies: the canonical list is the 13 application bodies (12 + NABTEB, 8 Dec 2026)', () => {
  // RE-PINNED 8 Dec 2026 (catalogue expansion): NABTEB appended at
  // Emmanuel's direction; the original 12 keep their order.
  assert.deepEqual(EXAM_BODIES, [
    'WAEC', 'NECO', 'JAMB', 'Common Entrance', 'BECE', 'IGCSE', 'IB',
    'SAT', 'IELTS', 'TOEFL', '11+', 'Cambridge Checkpoint', 'NABTEB',
  ]);
});

test('exam filter: a declared body matches exactly, case-insensitively', () => {
  const t = { examBodies: ['WAEC', 'JAMB'] };
  assert.equal(matchesExamBodyFilter(t, 'JAMB'), true);
  assert.equal(matchesExamBodyFilter(t, 'jamb'), true);
  assert.equal(matchesExamBodyFilter(t, 'WAEC'), true);
  assert.equal(matchesExamBodyFilter(t, 'IGCSE'), false);
});

test('exam filter: no declared bodies matches nothing; an unknown body matches nobody', () => {
  assert.equal(matchesExamBodyFilter({ examBodies: [] }, 'JAMB'), false);
  assert.equal(matchesExamBodyFilter({}, 'JAMB'), false);
  assert.equal(matchesExamBodyFilter({ examBodies: ['JAMB'] }, 'Not A Body'), false);
  assert.equal(matchesExamBodyFilter({ examBodies: ['JAMB'] }, ''), true, 'no filter value = no filtering');
  assert.equal(matchesExamBodyFilter({ examBodies: ['JAMB'] }, 'All'), true, "'All' = no filtering");
});

const pool = [
  { uid: 'jamb-maths', subjects: ['Mathematics'], examBodies: ['WAEC', 'JAMB'] },
  { uid: 'waec-only', subjects: ['Mathematics'], examBodies: ['WAEC'] },
  { uid: 'igcse-physics', subjects: ['Physics'], examBodies: ['IGCSE'] },
  { uid: 'undeclared', subjects: ['Mathematics'], examBodies: [] },
];

test('exam filter: filterDirectoryTeachers applies examBody over the pool', () => {
  const pick = (q) => filterDirectoryTeachers(pool, q).map((t) => t.uid);
  assert.deepEqual(pick({ examBody: 'JAMB' }), ['jamb-maths']);
  assert.deepEqual(pick({ examBody: 'WAEC' }), ['jamb-maths', 'waec-only']);
  assert.deepEqual(pick({ examBody: 'TOEFL' }), [], 'a body nobody holds returns zero, not an error');
  assert.deepEqual(pick({}), ['jamb-maths', 'waec-only', 'igcse-physics', 'undeclared'], 'no examBody = unfiltered');
});

test('exam filter: composes with the subject filter (both axes must match)', () => {
  const pick = (q) => filterDirectoryTeachers(pool, q).map((t) => t.uid);
  assert.deepEqual(pick({ subject: 'Mathematics', examBody: 'JAMB' }), ['jamb-maths']);
  assert.deepEqual(pick({ subject: 'Physics', examBody: 'JAMB' }), []);
  assert.deepEqual(pick({ subject: 'Physics', examBody: 'IGCSE' }), ['igcse-physics']);
});

// ── Wiring: server route + directory control ───────────────────────────────
test('wiring: an examBody-only request engages the server-paginated directory mode', () => {
  const src = readSrc('server/server.js');
  assert.ok(src.includes("'rateCurrency', 'examBody'"), 'examBody must be one of the paginated-mode trigger params');
});

test('wiring: TutorDirectory renders the exam-body filter from EXAM_BODIES and sends it end to end', () => {
  // RE-PINNED 30 Dec 2026 (Modesayo: Find Tutors exactly like DNG,
  // all exams): the Curriculum / Exam select now renders every board
  // in the 54-country directory from directoryTaxonomy (which merges
  // the canonical EXAM_BODIES in), not only the 13 application bodies.
  const src = readSrc('src/components/TutorDirectory.jsx');
  assert.ok(src.includes("from '../utils/directoryTaxonomy'"), 'TutorDirectory must import the exam taxonomy');
  assert.ok(src.includes('EXAM_OPTION_GROUPS.map'), 'the filter control must render every examination group');
  const taxonomy = readSrc('src/utils/directoryTaxonomy.js');
  assert.ok(taxonomy.includes('EXAM_BODIES'), 'canonical application bodies stay merged into the options');
  assert.ok(src.includes("params.set('examBody', selectedExamBody)"), 'server mode must send the examBody param');
  assert.ok(src.includes('selectedExamBody'), 'the filter must be stateful like the subject filter');
});
