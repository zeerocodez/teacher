// Experience-label honesty — Emmanuel spotted this himself on launch
// day (1 Dec): EVERY teacher card on the homepage claimed "3-5 Years
// Experience". The live records carry no experience value at all (the
// canonical yearsExperience awaits teachers declaring it in
// onboarding, or the admin backfill copying their stated history), and
// TutorDirectory's derivation INFERRED a label from grade / verified
// status when nothing could be derived — Grade B or verified meant
// "3-5 Years Experience", Grade A meant "5+ Years", everyone else
// "1-2 Years". Invented credentials on a platform whose whole pitch is
// inspectable vetting.
//
// This suite pins the fix:
//   - the derivation (src/utils/tutorExperience.js) returns null when
//     no experience can be honestly derived — no label, no level, no
//     tier — and never reads grade/tier/verified to invent one;
//   - numeric values the teacher stated keep their exact labels;
//   - the directory filter matches unknown-experience teachers to NO
//     experience bucket, and the cards render no label segment;
//   - onboarding is where the value now comes from: the numeric field
//     is prefilled from the record (canonical or parseable legacy),
//     gated as required before the application can proceed, and the
//     payload keeps the anti-clobber rule (form wins, blank never
//     overwrites a saved value).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const { getTutorExperience } = await import('../src/utils/tutorExperience.js');
const { onboardingStateFromTeacher, buildOnboardPayload } = await import('../src/utils/onboardingPrefill.js');
const { normalizeYearsExperience } = await import('../src/utils/yearsExperience.js');

// ── 1. Unknown experience derives NOTHING ─────────────────────────────
test('a verified Grade B teacher with no stated experience gets NO label', () => {
  const teacher = {
    name: 'No Statement Teacher',
    status: 'verified', verified: true, tier: 'Grade B',
    bio: 'A dedicated mathematics teacher with a strong WAEC record.',
    subjects: ['Mathematics'], rate: 500000,
  };
  assert.equal(getTutorExperience(teacher), null);
});

test('grade alone never yields an experience label (Grade A included)', () => {
  assert.equal(getTutorExperience({ tier: 'Grade A', verified: true, bio: 'Physics tutor.' }), null);
  assert.equal(getTutorExperience({ tier: 'Freemium', verified: false, bio: 'Physics tutor.' }), null);
  assert.equal(getTutorExperience({}), null);
  assert.equal(getTutorExperience(null), null);
  assert.equal(getTutorExperience(undefined), null);
});

// ── 2. Stated numeric values keep their exact labels ──────────────────
test('numeric yearsExperience produces the honest labels and levels', () => {
  assert.deepEqual(getTutorExperience({ yearsExperience: 12 }),
    { label: '12+ Years Experience', level: 'senior', tier: 'Senior / Master' });
  assert.deepEqual(getTutorExperience({ yearsExperience: 5 }),
    { label: '5+ Years Experience', level: 'senior', tier: 'Senior / Master' });
  assert.deepEqual(getTutorExperience({ yearsExperience: 7 }),
    { label: '7+ Years Experience', level: 'senior', tier: 'Senior / Master' });
  assert.deepEqual(getTutorExperience({ yearsExperience: 4 }),
    { label: '4 Years Experience', level: 'intermediate', tier: 'Senior Educator' });
  assert.deepEqual(getTutorExperience({ yearsExperience: 3 }),
    { label: '3 Years Experience', level: 'intermediate', tier: 'Senior Educator' });
  assert.deepEqual(getTutorExperience({ yearsExperience: 2 }),
    { label: '2 Year Experience', level: 'foundation', tier: 'Foundation Tutor' });
  assert.deepEqual(getTutorExperience({ yearsExperience: 1 }),
    { label: '1 Year Experience', level: 'foundation', tier: 'Foundation Tutor' });
});

test('legacy fields feed the same derivation (experienceYears, parseable experience)', () => {
  assert.deepEqual(getTutorExperience({ experienceYears: 6 }),
    { label: '6+ Years Experience', level: 'senior', tier: 'Senior / Master' });
  assert.deepEqual(getTutorExperience({ experience: '7 years' }),
    { label: '7+ Years Experience', level: 'senior', tier: 'Senior / Master' });
  assert.deepEqual(getTutorExperience({ experience: '5+' }),
    { label: '5+ Years Experience', level: 'senior', tier: 'Senior / Master' });
  // A stated range keeps the bucket label the teacher's own words imply.
  assert.deepEqual(getTutorExperience({ experience: '3-5 years' }),
    { label: '3-5 Years Experience', level: 'intermediate', tier: 'Senior Educator' });
});

test('a duration stated in the teacher own bio still derives a label', () => {
  const exp = getTutorExperience({ bio: 'I have taught WAEC mathematics for 9 years across Lagos.' });
  assert.deepEqual(exp, { label: '9+ Years Experience', level: 'senior', tier: 'Senior / Master' });
});

// ── 3. The fabricated fallback is gone from the sources ───────────────
test('the derivation holds exactly ONE 3-5 label — the teacher-stated text path', () => {
  const util = readSrc('src/utils/tutorExperience.js');
  assert.equal(util.split("'3-5 Years Experience'").length - 1, 1,
    'only the stated-range text parse may produce the 3-5 label');
  assert.ok(!util.includes("tutor.tier === 'Grade A'"), 'no experience inference from Grade A');
  assert.ok(!util.includes("tutor.tier === 'Grade B'"), 'no experience inference from Grade B');
  assert.ok(util.includes('return null;'), 'underivable experience returns null');
});

test('TutorDirectory renders no label for unknown experience and filters it out of every bucket', () => {
  const dir = readSrc('src/components/TutorDirectory.jsx');
  assert.ok(dir.includes("from '../utils/tutorExperience'"), 'directory uses the shared derivation');
  assert.ok(!dir.includes('Years Experience'), 'no experience label literals remain in the directory');
  assert.ok(dir.includes('if (!exp) return false;'),
    'experience filter excludes unknown-experience teachers from every bucket');
  assert.ok(dir.includes('{exp && ('), 'cards render the label segment only when a label exists');
});

// ── 4. Onboarding: prefill, payload, anti-clobber ─────────────────────
test('onboarding prefill surfaces the recorded years for confirmation', () => {
  assert.equal(onboardingStateFromTeacher({ yearsExperience: 9 }, null).yearsExperience, '9');
  assert.equal(onboardingStateFromTeacher({ experience: '6 years' }, null).yearsExperience, '6',
    'a parseable legacy stated value prefills too');
  assert.equal(onboardingStateFromTeacher({ experienceYears: 11 }, null).yearsExperience, '11');
  assert.equal(onboardingStateFromTeacher({}, null).yearsExperience, '',
    'nothing recorded → blank field, never a guessed number');
  assert.equal(onboardingStateFromTeacher(null, null).yearsExperience, '');
});

test('onboarding payload: declared value wins, blank never clobbers, absent stays null', () => {
  const persisted = { yearsExperience: 9 };
  assert.equal(buildOnboardPayload({ yearsExperience: 5 }, persisted).yearsExperience, 5,
    'the teacher explicit onboarding entry is authoritative');
  assert.equal(buildOnboardPayload({ yearsExperience: null }, persisted).yearsExperience, 9,
    'a blank form value falls back to the saved value');
  assert.equal(buildOnboardPayload({ yearsExperience: '' }, persisted).yearsExperience, 9);
  assert.equal(buildOnboardPayload({ yearsExperience: null }, {}).yearsExperience, null,
    'nothing anywhere → null, and the endpoint keeps what is on record');
  assert.equal(buildOnboardPayload({ yearsExperience: 0 }, persisted).yearsExperience, 0,
    'a declared 0 years is a real declaration and wins');
});

test('the onboarding gate values: empty and out-of-range rejected, sane values pass', () => {
  // The wizard gate is normalizeYearsExperience(...) === null → blocked.
  assert.equal(normalizeYearsExperience(''), null, 'empty is blocked');
  assert.equal(normalizeYearsExperience('61'), null, 'above the 60-year bound is blocked');
  assert.equal(normalizeYearsExperience('-1'), null, 'negative is blocked');
  assert.equal(normalizeYearsExperience('0'), 0, 'a new teacher may declare 0');
  assert.equal(normalizeYearsExperience('7'), 7);
  assert.equal(normalizeYearsExperience('60'), 60);
});

test('TeacherOnboarding wires the prefill and the required gate', () => {
  const ob = readSrc('src/components/TeacherOnboarding.jsx');
  assert.ok(ob.includes('setYearsExperience(s.yearsExperience)'),
    'the persisted value is applied to the field on load');
  assert.ok(ob.includes("'Please enter your years of teaching experience.'"),
    'step 3 cannot be passed with the field empty');
  assert.ok(ob.includes('Years of teaching experience must be a whole number between 0 and'),
    'out-of-range entries are rejected with an explanation');
  const field = ob.slice(ob.indexOf('Years of Teaching Experience'));
  assert.ok(field.slice(0, 400).includes('required'), 'the numeric input itself is marked required');
});
