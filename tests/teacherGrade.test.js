import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getTeacherGrade } from '../src/utils/teacherGrade.js';

// Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
// Grade B = completed staged application; Grade A = Grade B + Academy.
// Old tiers (Freemium / Provisional), document criteria, background,
// experience and rating criteria are gone. Criteria keys are now
// 'application' and 'academy' only.

const LONG_ANSWER = 'When Adaeze joined my class she had decided mathematics was not for her. ' +
  'I started every lesson with one problem she could solve, then built from there. ' +
  'By the end of the term she was volunteering answers. That is how I teach every struggling student.';

// A registration-complete teacher: every application stage satisfied.
// Spread this first in fixtures so fixture-specific fields still win.
const completionFields = {
  whatsapp: '+2348000000000',
  languages: ['English'],
  location: 'Lagos, Nigeria',
  cities: ['Lagos'],
  lessonModes: ['online'],
  yearsExperience: 6,
  qualification: 'B.Ed Mathematics',
  qualificationInstitution: 'University of Lagos',
  examBodies: ['WAEC'],
  curricula: ['Nigerian (NERDC)'],
  subjectQualifications: { Mathematics: 'B.Ed in Mathematics, 6 years teaching it' },
  availability: { Monday: ['10:00 AM'] },
  interviewAnswer: LONG_ANSWER,
  introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
};

const baseVerified = {
  ...completionFields,
  name: 'Adaeze Okonkwo',
  bio: 'Experienced mathematics teacher with a passion for WAEC excellence.',
  subjects: ['Mathematics'],
  rate: 500000,
  verified: true,
  status: 'verified',
  avatar: 'https://res.cloudinary.com/example/photo.jpg',
  photoStandardMet: true,
};

test('Grade B: fully vetted teacher without Academy/background/experience extras', () => {
  const g = getTeacherGrade(baseVerified);
  assert.equal(g.grade, 'Grade B');
  assert.equal(g.verified, true);
  assert.equal(g.nextGrade, 'Grade A');
  assert.ok(g.missingForNext.some(m => m.key === 'academy'));
  assert.deepEqual(g.criteria.map(c => c.key), ['application', 'academy']);
});

test('Grade A: complete application + Academy is the only difference', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  const g = getTeacherGrade({ ...baseVerified, academyCompleted: true, yearsExperience: 7 });
  assert.equal(g.grade, 'Grade A');
  assert.equal(g.nextGrade, null);
  assert.equal(getTeacherGrade({ ...baseVerified, badges: ['badge-academy-grad'] }).grade, 'Grade A');
  // The old Academy-adjacent signals do NOT confer Grade A on their own.
  assert.equal(getTeacherGrade({ ...baseVerified, badges: ['badge-ai-cert'], backgroundCheckVerified: true, yearsExperience: 7 }).grade, 'Grade B');
});

test('No rating path: 4.9 from 12 real reviews does not produce Grade A without Academy', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  const g = getTeacherGrade({ ...baseVerified, badges: ['academy-certified'], backgroundCheckVerified: true, rating: 4.9, reviewsCount: 12 });
  assert.equal(g.grade, 'Grade B');
  assert.equal(g.criteria.find(c => c.key === 'academy').met, false);
});

test('Incomplete: pending teacher is never labelled verified', () => {
  const g = getTeacherGrade({ name: 'New Teacher', status: 'pending_approval', verified: false });
  assert.equal(g.grade, null);
  assert.equal(g.label, 'Application Incomplete');
  assert.equal(g.verified, false);
  assert.ok(g.missingForNext.length >= 3);
});

test('Incomplete: blob: URLs do not count toward a completed application', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  // Documents are no longer grade inputs at all; a blob: YouTube link
  // likewise cannot satisfy the video stage.
  const g = getTeacherGrade({ ...baseVerified, govIdUrl: 'blob:http://localhost/abc', degreeUrl: 'blob:x', cvUrl: 'data:application/pdf;base64,xx', introVideoYoutubeUrl: 'blob:http://localhost/abc' });
  assert.equal(g.grade, null);
  assert.equal(g.criteria.find(c => c.key === 'application').met, false);
});

test('Admin tier never overrides the derived grade, criteria still computed honestly', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  const g = getTeacherGrade({ ...baseVerified, tier: 'Grade A' });
  assert.equal(g.grade, 'Grade B');
  assert.equal(g.adminOverride, false);
  assert.equal(g.derivedGrade, 'Grade B');
  // Academy criterion is still shown as unmet — the WHY is never hidden.
  assert.equal(g.criteria.find(c => c.key === 'academy').met, false);
});

test('No fabricated rating: there is no rating criterion, and ratings never change the grade', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  const g = getTeacherGrade({ ...baseVerified, rating: 5.0, reviewsCount: 0 });
  assert.equal(g.criteria.find(c => c.key === 'rating'), undefined);
  assert.deepEqual(g.criteria.map(c => c.key), ['application', 'academy']);
  assert.equal(g.grade, 'Grade B');
  // A perfect rating on an incomplete application still earns no grade.
  assert.equal(getTeacherGrade({ name: 'Rated Newcomer', rating: 5.0, reviewsCount: 0 }).grade, null);
});

// Regression (28 Nov 2026, live data), re-pinned for the new model:
// a teacher as she existed in the PRODUCTION public record under the
// old model — admin-approved, Trust Shield identity verified, no
// interview answer, no YouTube intro video, no per-subject
// qualifications, no declared availability, subscription-plan tier
// 'Freemium'. Under the 5 Dec model that record is INCOMPLETE and
// holds no grade; once the same teacher completes every stage she
// grades Grade B, and the plan tier is still not a grade.
const modesayoShape = {
  name: 'Modesayo Okeniyi',
  bio: 'I am a Literature Educator, Creative Writing Coach, and Book Authoring Instructor passionate about developing critical thinkers.',
  subjects: ['Literature-in-English', 'Creative Writing and Book authoring', 'Career Guidance'],
  rate: 600000,
  verified: true,
  status: 'verified',
  videoUrl: '',
  avatar: 'https://res.cloudinary.com/example/modesayo.png',
  badges: ['badge-verified'],
  tier: 'Freemium',
  trustShield: { identityVerified: true, credentialsVerified: false, homeLessonCleared: true, interviewPassed: false },
  rating: 5,
  reviewsCount: 0,
};

test('Grade B: production-shaped legacy teacher has no grade until her application is complete, then Grade B', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  const legacy = getTeacherGrade(modesayoShape);
  assert.equal(legacy.grade, null);
  assert.equal(legacy.label, 'Application Incomplete');
  assert.equal(legacy.verified, false);

  const completed = getTeacherGrade({
    ...modesayoShape,
    whatsapp: '+2348000000000',
    languages: ['English'],
    location: 'Lagos, Nigeria',
    cities: ['Lagos'],
    lessonModes: ['online'],
    yearsExperience: 6,
    qualification: 'B.A. Literature',
    qualificationInstitution: 'University of Lagos',
    examBodies: ['WAEC'],
    curricula: ['Nigerian (NERDC)'],
    subjectQualifications: {
      'Literature-in-English': 'B.A. Literature, 6 years teaching it',
      'Creative Writing and Book authoring': 'Published author and writing coach',
      'Career Guidance': '6 years mentoring students on careers',
    },
    availability: { Monday: ['10:00 AM'] },
    interviewAnswer: LONG_ANSWER,
    introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    photoStandardMet: true,
  });
  assert.equal(completed.grade, 'Grade B');
  assert.equal(completed.verified, true);
  assert.equal(completed.adminOverride, false);
  // Her only path to Grade A is the Academy.
  assert.deepEqual(completed.missingForNext.map(m => m.key), ['academy']);
});

test('Plan tier values never override the derived grade', () => {
  assert.equal(getTeacherGrade({ ...baseVerified, tier: 'Premium' }).grade, 'Grade B');
  assert.equal(getTeacherGrade({ ...baseVerified, tier: 'Grade A' }).grade, 'Grade B');
  assert.equal(getTeacherGrade({ name: 'New Teacher', status: 'pending_approval', verified: false, tier: 'Freemium' }).grade, null);
});

test('Unapproved teacher with only a Trust Shield identity flag has no grade', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  // There is no 'status' or 'identity' criterion in the new model: a
  // Trust Shield flag alone cannot complete an application.
  const g = getTeacherGrade({ ...modesayoShape, verified: false, status: 'pending_approval' });
  assert.equal(g.grade, null);
  assert.equal(g.criteria.find(c => c.key === 'status'), undefined);
  assert.equal(g.criteria.find(c => c.key === 'identity'), undefined);
});
