// Public rate card — the rate card as a native section of the teacher's
// PUBLIC profile page (src/components/PublicRateCard.jsx), wired into
// src/components/TeacherPublicProfile.jsx (Emmanuel's decision, 2 Dec 2026:
// he looked for the rate card on the public teachers pages, where only the
// dashboard share-image generator existed).
//
// Covers, in the codebase's pattern (pure model imports + JSX source
// inspection, as in tests/teacherRateCard.test.js):
//  - the panel composes buildRateCardModel — the SAME data shaping as the
//    dashboard PNG — so the two surfaces can never disagree;
//  - grade honesty flows through the model: a Grade B badge carries the
//    verified wording; a Freemium / Provisional teacher's badge, hook and
//    why-points carry NO verified wording anywhere;
//  - the rate is the record's stored minor-unit `rate` (kobo);
//  - the component claims nothing the record doesn't prove (no scores, no
//    counts, no invented history) and invents no data path of its own
//    (no fetch — it renders the record the profile already loaded);
//  - the profile wires the panel in above the mobile tab switcher with the
//    booking hand-over, and the dashboard canvas generator is untouched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readRepo = rel => fs.readFileSync(path.join(root, rel), 'utf8');

const { buildRateCardModel } = await import('../src/utils/teacherRateCard.js');

const GRADE_B = {
  // Complete staged application (5 Dec 2026 verification redesign) —
  // the grade is derived from these fields, not from status/tier.
  whatsapp: '08030000000',
  languages: ['English'],
  yearsExperience: 7,
  qualification: 'B.Ed',
  qualificationInstitution: 'University of Lagos',
  subjectQualifications: { 'English Language': 'Degree in English', 'Literature-in-English': 'Degree in English Literature', 'Grammar & Composition': 'Degree in English' },
  availability: { Monday: ['9:00 AM'] },
  interviewAnswer: 'I started tutoring after helping a struggling student find confidence through patient, story-based lessons. That experience taught me to meet every learner where they are, build from what interests them, and keep going until the idea truly clicks for them.',
  examBodies: ['WAEC'],
  introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  photoStandardMet: true,
  name: 'Dorcas Adenigba', username: 'dorcas-english',
  subjects: ['English Language', 'Literature-in-English', 'Grammar & Composition'],
  curricula: ['WAEC', 'JAMB', 'Middle School (Ages 12-14)', 'High School (Ages 15-18)'],
  location: 'Lagos, Nigeria', cities: ['Lagos'], neighborhoods: ['Lekki'], lessonModes: ['home', 'online'],
  status: 'verified', verified: true, tier: 'Grade B', rate: 500000,
  bio: 'Secondary English and Literature tutor focusing on grammar mastery and rigorous preparation for WAEC and JAMB examinations.',
  avatar: 'https://res.cloudinary.com/demo/image/upload/dorcas.jpg',
};

const FREEMIUM = {
  name: 'New Tutor', username: 'newtutor', subjects: ['English'], rate: 400000,
  status: 'onboarding', verified: false,
};

// Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
test('public rate card: Grade B model badge carries the verified wording', () => {
  const m = buildRateCardModel(GRADE_B);
  assert.equal(m.badgeText, '✓ VERIFIED TEACHER · GRADE B');
  assert.equal(m.badgeKind, 'emerald');
  assert.equal(m.hasRealPhoto, true);
});

test('public rate card: a Freemium teacher gets NO verified wording anywhere on the card', () => {
  const m = buildRateCardModel(FREEMIUM);
  assert.equal(m.badgeKind, 'neutral');
  assert.doesNotMatch(m.badgeText, /verified/i);
  assert.doesNotMatch(m.hook, /verified/i);
  for (const point of m.whyPoints) assert.doesNotMatch(point, /verified/i);
});

test('public rate card: rate comes from the stored minor-unit rate', () => {
  assert.equal(buildRateCardModel(GRADE_B).rateNaira, 5000);
  assert.equal(buildRateCardModel({ name: 'Ada', username: 'ada' }).rateNaira, null);
});

test('public rate card: component composes the shared model and fetches nothing itself', () => {
  const src = readRepo('src/components/PublicRateCard.jsx');
  assert.match(src, /buildRateCardModel/);
  assert.match(src, /data-testid="public-rate-card"/);
  assert.doesNotMatch(src, /fetch\(/, 'the panel renders the already-loaded record — no extra reads');
  assert.doesNotMatch(src, /drawRateCard/, 'the canvas PNG stays the dashboard artefact, not the page render');
});

test('public rate card: component claims nothing the record does not prove', () => {
  const src = readRepo('src/components/PublicRateCard.jsx').toLowerCase();
  const banned = [
    'students taught', 'lessons completed', 'years of experience',
    '5-star', '5 star', 'top rated', 'best tutor', 'guaranteed',
    'matched in 4h', 'within 4 hours',
  ];
  for (const phrase of banned) {
    assert.ok(!src.includes(phrase), `invented/unapproved claim in PublicRateCard: ${phrase}`);
  }
});

test('public rate card: profile wires the panel in with the booking hand-over', () => {
  const profile = readRepo('src/components/TeacherPublicProfile.jsx');
  assert.match(profile, /import PublicRateCard from '\.\/PublicRateCard';/);
  assert.match(profile, /<PublicRateCard/);
  assert.match(profile, /handleRateCardBook/);
  // Panel sits above the mobile tab switcher so it is visible on any tab.
  const cardIdx = profile.indexOf('<PublicRateCard');
  const tabsIdx = profile.indexOf('Mobile View Navigation');
  assert.ok(cardIdx > 0 && tabsIdx > cardIdx, 'rate card renders before the mobile tab switcher');
});

test('public rate card: dashboard generator is untouched', () => {
  const dash = readRepo('src/components/TeacherRateCard.jsx');
  assert.match(dash, /drawRateCard/);
  assert.match(dash, /buildRateCardModel/);
});

test('public rate card: photo is a portrait column with object-top, never a wide banner crop', () => {
  const src = readRepo('src/components/PublicRateCard.jsx');
  assert.match(src, /object-cover object-top/, 'full face visible — top-anchored portrait crop');
  assert.doesNotMatch(src, /objectPosition/, 'no centre-22% banner positioning that cut foreheads off');
  assert.doesNotMatch(src, /h-44 sm:h-56/, 'the old wide short banner is gone');
});

test('public rate card: no grade/verified badge in the parent view (9 Dec gate)', () => {
  const src = readRepo('src/components/PublicRateCard.jsx');
  assert.doesNotMatch(src, /badgeText|badgeKind|BADGE_CLASSES/);
  assert.doesNotMatch(src, /VERIFIED TEACHER|GRADE [AB]/);
});
