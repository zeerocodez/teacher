// Homepage design replacement (Emmanuel, 8 Dec 2026) — pins.
// Emmanuel supplied a new AI Studio concept and directed: "Let's add
// these to the homepage... No repetitions or duplication with current
// content, just replace the design" — then refined the palette
// ("Use child friendly colour pallette", superseding the concept's
// own colours), the focus ("Our focus at the start are pre primary,
// and primary courses. Then post primary courses, etc") and the
// emphasis ("They should have center attention"). The build maps the
// homepage's EXISTING sections onto the concept's seven designs in a
// new child-friendly `kid` palette scoped to the homepage body. The
// concept's invented content stays off the page — the same rule the
// 7 Dec builds held — and the hero copy, the CTA panels' corrected
// 85% copy and the as-is testimonials are untouched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const appJsx = readSrc('src/App.jsx');
const grid = readSrc('src/components/HomeTutorGrid.jsx');
const stats = readSrc('src/components/HomeStatsBand.jsx');
const tailwind = readSrc('tailwind.config.js');
const { SUBJECT_GROUPS } = await import('../src/utils/subjectCatalogue.js');

test('design replacement: kid palette tokens defined; concept tokens untouched for the rest of the site', () => {
  // The child-friendly values chosen for the homepage body.
  for (const token of [
    "violet: '#6D28F2'", // hero panel (concept violet lifted brighter/warmer)
    "sun: '#FFD600'", // sunny-yellow primary CTA
    "sky: '#2E9BFF'", // secondary buttons / tutor banner
    "leaf: '#1FA84A'", // exam-prep card green
    "coral: '#FF6B5E'", // playful accents
    "plum: '#3B1D5E'", // dark sections — warm plum, not corporate navy
    "cream: '#FFF9F0'", // warm cream canvas
    "gold: '#FFB800'", // eyebrows + ticks on dark
    "ink: '#2A2140'", // warm plum-ink on light
  ]) {
    assert.ok(tailwind.includes(token), `kid palette token missing from tailwind config: ${token}`);
  }
  // The concept palette still serves the header/footer and every
  // dashboard (Phases 2–5) — its values must not move.
  assert.ok(tailwind.includes("green: '#0B6B4F'"), 'concept green changed — dashboards depend on it');
  assert.ok(tailwind.includes("deep: '#063F2E'"), 'concept deep changed — footer/dashboards depend on it');
});

test('design replacement: hero is the violet panel with the homepage\u2019s own copy', () => {
  assert.ok(appJsx.includes('from-kid-violet to-kid-violet-deep'), 'hero violet panel missing');
  assert.ok(appJsx.includes('Learn how it works'), 'hero learn-how-it-works link missing');
  assert.ok(appJsx.includes("scrollToHomeSection('how-it-works')"), 'learn link must land on the steps');
  assert.ok(appJsx.includes('bg-kid-sun text-kid-ink'), 'hero CTA must be the sunny pill');
  // The concept's eyebrow claimed a trust in words the platform has
  // not earned; it is not carried over (the hero-copy pins in
  // homepageClaims keep the headline and CTA verbatim).
  assert.ok(!appJsx.includes('Trusted by Parents Across Africa'), 'concept eyebrow claim carried over');
});

test('design replacement: browse grids are catalogue-driven and lead with the youngest learners', () => {
  assert.ok(appJsx.includes('What subject does your child need help with?'), 'subjects grid heading missing');
  assert.ok(appJsx.includes('What do you want your child to learn?'), 'skills grid heading missing');
  // Cards derive from the canonical catalogue, never a hand list.
  assert.ok(appJsx.includes('SUBJECT_GROUPS.find'), 'subjects grid must derive from SUBJECT_GROUPS');
  assert.ok(appJsx.includes('SCHOOL_SUBJECT_CARDS'), 'subjects grid cards missing');
  // Centre attention: the school list's level order puts the
  // Pre-Primary pair first (pinned in the catalogue itself).
  const school = SUBJECT_GROUPS.find(g => g.id === 'school');
  assert.deepEqual(school.subjects.slice(0, 2), ['Early Literacy & Numeracy', 'English Phonics'],
    'Pre-Primary must lead the school list the grid renders');
  // Skills cards seed canonical subjects under shortened labels.
  for (const canonical of ["subject: 'Public Speaking & Communication'", "subject: 'French Language'", "subject: 'Coding & Programming'", "subject: 'Robotics'", "subject: 'Financial Literacy'", "subject: 'Entrepreneurship'", "subject: 'Creative Writing'", "subject: 'Graphic Design'"]) {
    assert.ok(appJsx.includes(canonical), `skills card missing canonical subject: ${canonical}`);
  }
  // Every card opens the directory on its seed.
  assert.ok(appJsx.includes('handleBrowseDirectory({ subject })'), 'subject cards must seed the directory by subject');
  assert.ok(appJsx.includes('handleBrowseDirectory({ examBody: body })'), 'exam cards must seed the directory by exam body');
});

test('design replacement: exam-prep pathway card states only the real model', () => {
  assert.ok(appJsx.includes('Get top grades in tests &amp; exams'), 'exam-prep heading missing');
  assert.ok(appJsx.includes('Find Academic Tutors'), 'exam-prep button missing');
  assert.ok(appJsx.includes('Exam preparation across WAEC, NECO, JAMB, Common Entrance, IGCSE and Cambridge Checkpoint'),
    'exam-prep bullets must name the real collected bodies');
  assert.ok(appJsx.includes('your tutor can leave a written report of what was covered'),
    'lesson report must use capability wording');
  assert.ok(appJsx.includes('bg-gradient-to-br from-kid-leaf to-kid-leaf-deep'), 'exam-prep card must be the leaf panel');
  // The concept's claims for this card are fabrications for us.
  for (const fabrication of ['Targeted mock drills', 'past-paper mastery', 'Covers British, Nigerian, Kenyan']) {
    assert.ok(!appJsx.includes(fabrication), `exam-prep fabrication carried over: "${fabrication}"`);
  }
});

test('design replacement: featured tutors wear the plum panel; TeacherCard and checklist stay honest', () => {
  assert.ok(grid.includes('bg-kid-plum'), 'featured-tutors plum panel missing');
  for (const line of [
    'Approved tutors, honestly labelled',
    'Money held in escrow until you confirm the lesson',
    'Your tutor can leave a written lesson report',
  ]) {
    assert.ok(grid.includes(line), `featured checklist line missing: ${line}`);
  }
  assert.ok(!grid.includes('Academy-verified'), 'blanket Academy claim in the featured panel');
  assert.ok(grid.includes('TeacherCard'), 'grid must still render the shared TeacherCard');
});

test('design replacement: stats band computes real figures and renders nothing without them', () => {
  assert.ok(appJsx.includes('<HomeStatsBand'), 'stats band missing from the homepage');
  assert.ok(stats.includes("fetch('/api/teachers')"), 'stats must come from the live teacher pool');
  assert.ok(stats.includes('stats.tutorCount === 0'), 'stats band must hide on an empty pool');
  assert.ok(stats.includes('t?.country'), 'countries must derive from the records\u2019 own country fields');
  // No hard-coded count and no percentage-protection claim.
  assert.ok(!stats.includes('23'), 'stats band must not hard-code the tutor count');
  assert.ok(!stats.includes('100%'), 'stats band must not percentage the escrow mechanism');
  assert.ok(stats.includes('released only when you confirm it happened'), 'escrow cell must state the mechanism');
});

test('design replacement: closing panels re-skinned, corrected copy verbatim', () => {
  assert.ok(appJsx.includes('bg-kid-sky text-white rounded-[2rem]'), 'teacher panel must be the sky banner');
  assert.ok(appJsx.includes('bg-kid-plum text-white rounded-[2rem]'), 'parent panel must be the plum panel');
  assert.ok(appJsx.includes('85% of every lesson fee'), 'teacher panel must keep the real 85% share');
  assert.ok(!appJsx.includes('90% earnings'), 'concept earnings share carried over');
  assert.ok(!appJsx.includes('earn 90%'), 'concept earnings claim carried over');
});

test('design replacement: no concept demo content anywhere in the new surfaces', () => {
  const surfaces = { 'src/App.jsx': appJsx, 'src/components/HomeTutorGrid.jsx': grid, 'src/components/HomeStatsBand.jsx': stats };
  for (const [file, source] of Object.entries(surfaces)) {
    for (const fabrication of ['Amina Okafor', 'Kwame Mensah', '4+ Verified Tutors', 'Sample Demo Educator']) {
      assert.ok(!source.includes(fabrication), `${file} carries concept demo content: "${fabrication}"`);
    }
  }
});
