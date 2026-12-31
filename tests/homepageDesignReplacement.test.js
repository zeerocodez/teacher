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

test('design replacement: ALL palette families carry the SabiTeach-setting values (9 Dec 2026)', () => {
  // REWRITTEN 9 Dec 2026, twice in one morning: first for the edX
  // two-colour unification, then superseded by Emmanuel's final
  // word — "Use the same colour setting for us using our template":
  // SabiTeach's colour SETTING (blue family in two depths, one
  // sparing warm accent, white/grey surfaces, near-black text,
  // green/red functional only) mapped onto EduVistar's logo
  // colours. Bright blue #33A8DC (logo) + DEEP BLUE #104760 derived
  // from it (hue 198.5°, sat 70.7%, lightness 22%) + its 15% sibling
  // #0B3141 + black + #DC6733 reinstated as the single sparing
  // secondary accent.
  for (const token of [
    "violet: '#111418'", // hero panel — logo black
    "sun: '#33A8DC'", // bright blue — highlights/CTAs with dark text
    "sky: '#33A8DC'", // tutor banner — logo blue
    "leaf: '#104760'", // exam-prep panel — deep blue (white text 10.04:1)
    "coral: '#33A8DC'", // accents — logo blue
    "plum: '#10161B'", // dark sections — near-black
    "cream: '#F5F9FB'", // pale blue-grey canvas
    "gold: '#33A8DC'", // ticks on dark — logo blue
    "ink: '#1A1A1A'", // ink on light
    "flame: '#DC6733'", // the ONE warm secondary accent, sparing only
  ]) {
    assert.ok(tailwind.includes(token), `kid palette token missing from tailwind config: ${token}`);
  }
  assert.ok(tailwind.includes("green: '#104760'"), 'concept green must carry the deep blue');
  assert.ok(tailwind.includes("deep: '#0B3141'"), 'concept deep must carry the deeper blue');
  assert.ok(tailwind.includes("clay: '#104760'"), 'brand clay must carry the deep blue');
  // The retired palettes must not return: no kid rainbow, no concept
  // green, no green/terracotta brand family, no interim AA shade.
  for (const retired of ['#6D28F2', '#FFD600', '#2E9BFF', '#1FA84A', '#FF6B5E', '#3B1D5E', '#FFF9F0', '#FFB800', '#2A2140', '#0B6B4F', '#063F2E', '#2E4036', '#CC5833', '#0F6CA8', '#0B5E94']) {
    assert.ok(!tailwind.includes(retired), `retired palette value back in tailwind config: ${retired}`);
  }
});

test('design replacement: hero is the violet panel with the homepage\u2019s own copy', () => {
  assert.ok(appJsx.includes('bg-white text-[#1A1A1A]'), 'light hero canvas missing (DNG style, 13 Dec)'); assert.ok(!appJsx.includes('from-kid-violet to-kid-violet-deep'), 'dark hero band must not return');
  // Emmanuel, 13 Dec 2026: "Remove learn how it works" — hero link gone.
  assert.ok(!appJsx.includes('Learn how it works'), 'hero learn-how-it-works link must stay removed');
  // 9 Dec 2026 (SabiTeach setting): the hero's primary CTA is the
  // ONE warm-accent moment on the page — flame fill, near-black
  // text (5.00:1; white on #DC6733 is only 3.48:1).
  assert.ok(appJsx.includes('bg-[#104760] text-white hover:bg-[#0B3141]'), 'hero CTA must be the deep-blue pill');
  // The concept's eyebrow claimed a trust in words the platform has
  // not earned; it is not carried over (the hero-copy pins in
  // homepageClaims keep the headline and CTA verbatim).
  assert.ok(!appJsx.includes('Trusted by Parents Across Africa'), 'concept eyebrow claim carried over');
});

test('design replacement: browse grids are catalogue-driven and lead with the youngest learners', () => {
  assert.ok(appJsx.includes('What subject does your child need help with?'), 'subjects grid heading missing');
  assert.ok(appJsx.includes('Digital Natives future-ready skills marketplace'), 'skills marketplace heading missing');
  assert.ok(appJsx.includes('Build real-world skills in AI Automation, Coding, Public Speaking'), 'skills marketplace copy missing');
  assert.ok(appJsx.includes('Explore Skills Marketplace →'), 'skills marketplace CTA missing');
  assert.ok(!appJsx.includes('PRACTICAL SKILLS'), 'old practical skills eyebrow must be replaced');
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
  assert.ok(appJsx.includes('handleBrowseDirectory({ examBody })'), 'exam cards must seed the directory by exam body'); // board-by-board removed 30 Dec; 54-countries cards seed
});

test('design replacement: exam-prep pathway card states only the real model', () => {
  // Re-pinned 31 Dec 2026: Modesayo exact examinations layout (29 Dec)
  // replaced the old exam-prep pathway card; board-by-board section
  // removed 30 Dec. The section names real boards per region and
  // routes to /exam-prep and the seeded directory, nothing more.
  assert.ok(appJsx.includes('Prepare for examinations across all 54 African countries'), 'examinations heading missing');
  assert.ok(appJsx.includes('Explore Examination Systems Across All 54 African Countries'), 'examinations Explore pill missing');
  assert.ok(appJsx.includes('handleOpenExamPrep'), 'Explore pill must route to /exam-prep');
  for (const board of ['WAEC WASSCE', 'Kenya KCSE', 'South Africa NSC Matric', 'Egypt Thanaweya Amma', 'Cambridge IGCSE']) {
    assert.ok(appJsx.includes(board), `region card board missing: ${board}`);
  }
  assert.ok(appJsx.includes('Find verified exam tutors'), 'region card CTA missing');
  // The concept's claims for this card are fabrications for us.
  for (const fabrication of ['Targeted mock drills', 'past-paper mastery', 'Covers British, Nigerian, Kenyan']) {
    assert.ok(!appJsx.includes(fabrication), `exam-prep fabrication carried over: "${fabrication}"`);
  }
});

test('design replacement: featured tutors wear the plum panel; TeacherCard and checklist stay honest', () => {
  assert.ok(grid.includes('bg-kid-plum'), 'featured-tutors plum panel missing');
  for (const line of [
    // 9 Dec 2026: "honestly labelled" described the retired
    // Application Incomplete label; under the display gate the true
    // line is that only approved, complete tutors appear at all.
    'Approved tutors only — every one completed the full application',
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
  // 9 Dec 2026: the sky banner now carries DARK text — white on
  // #33A8DC measures 2.70:1 and fails WCAG AA; #1A1A1A on it is
  // 6.44:1. The panel is still the sky banner; only its text colour
  // moved with the two-colour unification.
  assert.ok(appJsx.includes('Make a living by teaching learners across the world'), 'become tutor DNG flow 13 Dec');
  assert.ok(appJsx.includes('Create a tutor profile now'), 'become tutor CTA');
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
