// Homepage photo-only teacher cards + checklist alignment + the
// exam-prep photo strip — tests.
// Build: Emmanuel, 8 Dec 2026, from his phone on the live homepage:
//   "Remove any teacher card from the home page without a photo"
//   "The bullets are misaligned."
//   "Add an appropriate HD images here and add to be home page"
//
// Three changes pinned here:
//   1. PHOTO-ONLY HOMEPAGE. Every teacher card on the homepage comes
//      from HomeTutorGrid (its plum panel IS the Featured Tutors
//      section since the 8 Dec design replacement; TutorShowcase is
//      pinned OFF the homepage by homepageScale). The grid now asks
//      the server-paginated directory mode for photoOnly=1: only
//      teachers whose RAW record carries a real uploaded photo — the
//      same field and the same test TeacherCard applies when it
//      decides photo vs initials fallback (isRealTeacherAvatar on
//      `avatar`). The filter runs server-side before pagination, so
//      the grid's totals and pages describe the photo-carrying set
//      exactly, and a filter combination matching only photo-less
//      teachers lands on the grid's existing honest empty state.
//      The grid also restates the rule on the served records
//      (hasServedPhoto): a photo-less teacher is served with the
//      generated monogram (a data: URI) in place of a photo, and such
//      a record never reaches a card. The standalone directory never
//      sends photoOnly and keeps listing every teacher.
//   2. CHECKLIST ALIGNMENT. The featured panel's three gold-tick
//      items rendered centre-aligned with inline icons, so wrapped
//      lines started at inconsistent x positions. Each item is now a
//      flex row: tick in a fixed h-5 slot (the text-sm line height),
//      text left-aligned, the list in a centred max-width block. The
//      exam-prep card's bullets carry the same fixed-slot treatment.
//   3. EXAM-PREP PHOTO STRIP. The design replacement omitted the
//      concept card's photo strip (its only exam-adjacent scene
//      already illustrated How It Works, and an image never repeats
//      on one page). Emmanuel reversed that the same morning: the
//      strip now runs a NEW licensed Pexels scene sourced for this
//      card (exam-prep-study — students revising at a classroom
//      desk), credited in public/images/home/CREDITS.md and used
//      nowhere else on the homepage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const { hasRealTeacherPhoto, filterDirectoryTeachers } = await import('../server/lib/teacherDirectory.js');
const { isRealTeacherAvatar } = await import('../src/utils/avatar.js');

// ── The photo test itself ─────────────────────────────────────────────
test('photo filter: a real uploaded photo passes; every fallback shape fails', () => {
  assert.equal(hasRealTeacherPhoto({ avatar: 'https://res.cloudinary.com/demo/image/upload/v1/portrait.jpg' }), true);
  assert.equal(hasRealTeacherPhoto({ avatar: 'https://lh3.googleusercontent.com/a/ACg8oc=s400-c' }), true);
  assert.equal(hasRealTeacherPhoto({}), false, 'no avatar field');
  assert.equal(hasRealTeacherPhoto({ avatar: '' }), false, 'empty avatar');
  assert.equal(hasRealTeacherPhoto({ avatar: '   ' }), false, 'blank avatar');
  assert.equal(hasRealTeacherPhoto({ avatar: null }), false, 'null avatar');
  assert.equal(hasRealTeacherPhoto({ avatar: 'https://ui-avatars.com/api/?name=A+B' }), false, 'generated initials service');
  assert.equal(hasRealTeacherPhoto({ avatar: 'https://images.unsplash.com/photo-1234' }), false, 'stock photo');
  assert.equal(hasRealTeacherPhoto(null), false, 'no record');
});

test('photo filter: the server matcher agrees with the card predicate on every shape', () => {
  // TeacherCard's decision is isRealTeacherAvatar(avatar) from
  // src/utils/avatar.js; the server copy in teacherDirectory.js must
  // never disagree with it, or the homepage would hide a teacher the
  // card would have shown with a photo (or vice versa).
  const shapes = [
    'https://res.cloudinary.com/demo/image/upload/v1/portrait.jpg',
    'https://lh3.googleusercontent.com/a/ACg8oc=s400-c',
    '',
    'https://ui-avatars.com/api/?name=A+B&background=2E4036',
    'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2',
    'https://example.com/avatar-default.png',
    undefined,
    null,
  ];
  for (const avatar of shapes) {
    assert.equal(hasRealTeacherPhoto({ avatar }), isRealTeacherAvatar(avatar), `predicate drift on: ${String(avatar)}`);
  }
});

// ── The filter over a pool ────────────────────────────────────────────
const pool = [
  { uid: 'with-photo', subjects: ['Mathematics'], avatar: 'https://res.cloudinary.com/demo/image/upload/v1/a.jpg' },
  { uid: 'google-photo', subjects: ['Physics'], avatar: 'https://lh3.googleusercontent.com/a/ACg8oc=s400-c' },
  { uid: 'no-photo', subjects: ['Mathematics'], avatar: '' },
  { uid: 'generated', subjects: ['Mathematics'], avatar: 'https://ui-avatars.com/api/?name=C+D' },
  { uid: 'missing-field', subjects: ['Mathematics'] },
];

test('photo filter: filterDirectoryTeachers applies photoOnly over the pool', () => {
  const pick = (q) => filterDirectoryTeachers(pool, q).map((t) => t.uid);
  assert.deepEqual(pick({ photoOnly: '1' }), ['with-photo', 'google-photo']);
  assert.deepEqual(pick({ photoOnly: 'true' }), ['with-photo', 'google-photo']);
  assert.deepEqual(pick({}), ['with-photo', 'google-photo', 'no-photo', 'generated', 'missing-field'],
    'no photoOnly = unfiltered (the directory is unchanged)');
  assert.deepEqual(pick({ photoOnly: '0' }), ['with-photo', 'google-photo', 'no-photo', 'generated', 'missing-field'],
    "photoOnly other than '1'/'true' does not engage the filter");
});

test('photo filter: composes with the subject filter; a photo-less-only match is honestly empty', () => {
  const pick = (q) => filterDirectoryTeachers(pool, q).map((t) => t.uid);
  assert.deepEqual(pick({ photoOnly: '1', subject: 'Mathematics' }), ['with-photo']);
  assert.deepEqual(pick({ photoOnly: '1', subject: 'Physics' }), ['google-photo']);
  assert.deepEqual(pick({ photoOnly: '1', subject: 'Biology' }), [], 'no match at all returns zero, not an error');
  const photoless = [{ uid: 'x', subjects: ['Biology'], avatar: '' }];
  assert.deepEqual(filterDirectoryTeachers(photoless, { photoOnly: '1' }), [],
    'a pool with no photos filters to empty — the grid renders its honest empty state');
});

// ── Wiring ────────────────────────────────────────────────────────────
test('wiring: a photoOnly-only request engages the server-paginated directory mode', () => {
  const src = readSrc('server/server.js');
  assert.ok(src.includes("'examBody', 'photoOnly'"), 'photoOnly must be one of the paginated-mode trigger params');
});

test('wiring: the homepage grid asks for photoOnly and restates the rule on served records', () => {
  const grid = readSrc('src/components/HomeTutorGrid.jsx');
  assert.ok(grid.includes("params.set('photoOnly', '1')"), 'grid must request the photo-only set');
  assert.ok(grid.includes('hasServedPhoto(t)'), 'grid must restate the photo rule on served records');
  assert.ok(grid.includes("!a.toLowerCase().startsWith('data:')"),
    'the served monogram (a data: URI) must never count as a photo');
  assert.ok(grid.includes("import { isRealTeacherAvatar } from '../utils/avatar';"),
    'the grid restatement must use the card\u2019s own predicate');
});

test('wiring: the standalone directory never sends photoOnly', () => {
  const dir = readSrc('src/components/TutorDirectory.jsx');
  assert.ok(!dir.includes('photoOnly'), 'the directory must keep listing every teacher');
});

// ── Checklist alignment ───────────────────────────────────────────────
test('alignment: featured checklist rows use fixed tick slots and left-aligned text', () => {
  const grid = readSrc('src/components/HomeTutorGrid.jsx');
  assert.ok(grid.includes('max-w-md flex flex-col gap-2.5'), 'checklist must sit in a centred max-width block');
  assert.ok(grid.includes('flex items-start gap-2.5 text-left'), 'each item must be a top-aligned, left-aligned flex row');
  assert.ok(grid.includes('flex h-5 w-5 shrink-0 items-center justify-center'),
    'the tick must sit in a fixed h-5 slot (the text-sm line height)');
  assert.ok(!grid.includes('sm:flex-row items-center justify-center gap-x-8 gap-y-2.5'),
    'the old centre-aligned checklist row must not return');
  for (const line of [
    // 9 Dec 2026: "honestly labelled" described the retired
    // Application Incomplete label; under the display gate the true
    // line is that only approved, complete tutors appear at all.
    'Approved tutors only — every one completed the full application',
    'Money held in escrow until you confirm the lesson',
    'Your tutor can leave a written lesson report',
  ]) {
    assert.ok(grid.includes(line), `checklist copy changed: ${line}`);
  }
});

test('alignment: exam-prep bullets carry the same fixed-slot treatment', () => {
  const app = readSrc('src/App.jsx');
  assert.ok(app.includes('flex h-5 w-5 sm:h-6 sm:w-6 shrink-0 items-center justify-center'),
    'exam-prep ticks must sit in fixed slots matched to the line height');
  assert.ok(!app.includes('text-kid-gold shrink-0 mt-0.5'), 'the mt-0.5 tick fudge must not return');
});

// ── Exam-prep photo strip ─────────────────────────────────────────────
test('exam-prep strip: the card runs the new licensed scene, credited, used once', () => {
  const app = readSrc('src/App.jsx');
  assert.ok(app.includes('base="exam-prep-study"'), 'the exam-prep card must render the exam-prep-study scene');
  assert.equal(app.split('base="exam-prep-study"').length - 1, 1,
    'the scene is rendered exactly once on the homepage — no image repeats on one page');
  for (const w of [800, 1200]) {
    for (const ext of ['jpg', 'webp']) {
      assert.ok(fs.existsSync(path.join(ROOT, 'public/images/home', `exam-prep-study-${w}.${ext}`)),
        `missing derivative exam-prep-study-${w}.${ext}`);
    }
  }
  const credits = readSrc('public/images/home/CREDITS.md');
  assert.ok(credits.includes('`exam-prep-study`'), 'the scene must be credited in CREDITS.md');
  assert.ok(credits.includes('Tosin Olowoleni'), 'the credit must name the photographer');
  assert.ok(credits.includes('https://www.pexels.com/photo/african-students-focused-on-classroom-studies-34162714/'),
    'the credit must link the Pexels photo page');
});
