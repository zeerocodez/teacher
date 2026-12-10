// Sequential step gating — regression coverage (Emmanuel, 10 Dec 2026:
// "Make all steps compulsory... They cannot jump to a step without
// completing the step in front.")
//
// The application form's seven steps must be completed in order:
// step N opens only when every step before it is complete, a
// returning teacher lands on their first incomplete step, and
// gating NEVER wipes saved progress — a step completed out of
// order (Subjects done, Location missing; this exists in
// production) keeps its data and passes once the earlier gaps are
// filled. Editing an earlier step back into incompleteness
// re-locks the later steps without deleting their data.
//
// These tests pin the gating derivation (utils/applicationSteps.js)
// and the TeacherOnboarding wiring that enforces it: the landing
// clamp, the locked step indicator, and the Continue guard.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const { getApplicationStepGating, isStepReachable, lockedStepReason } =
  await import('../src/utils/applicationSteps.js');

const LONG_ANSWER = 'When Adaeze joined my class she had decided mathematics was not for her. ' +
  'I started every lesson with one problem she could solve, then built from there. ' +
  'By the end of the term she was volunteering answers. That is how I teach every struggling student.';

// A complete application in the exact shape TeacherOnboarding feeds
// the gating (form values mapped to record fields + form-only fields).
const completeForm = (extra = {}) => ({
  name: 'Complete Teacher',
  username: 'complete-teacher',
  whatsapp: '+2348000000000',
  linkedin: 'https://www.linkedin.com/in/complete-teacher',
  socialLinks: { instagram: '', x: '', facebook: '', tiktok: '', youtube: '' },
  languages: ['English'],
  location: 'Lagos, Nigeria',
  cities: ['Lagos'],
  neighborhoods: [],
  avatar: 'https://cdn.example.com/photos/complete-teacher.jpg',
  lessonModes: ['online'],
  yearsExperience: 6,
  qualification: 'B.Ed Mathematics',
  qualificationInstitution: 'University of Lagos',
  examBodies: ['WAEC'],
  subjectQualifications: { Mathematics: 'B.Ed in Mathematics, 6 years teaching it' },
  bio: 'I am a mathematics teacher with six years of classroom experience helping students prepare for WAEC and JAMB with patience, structure and steady practice every single week.',
  rate: 500000,
  rateUsd: '',
  availability: { Monday: ['10:00 AM'] },
  subjects: ['Mathematics'],
  curricula: ['Nigerian (NERDC)'],
  interviewAnswer: LONG_ANSWER,
  introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  introVideoUploadUrl: '',
  introVideoUploadDurationSeconds: null,
  videoStandardDeclared: true,
  ...extra,
});

// ── The sequential rule ─────────────────────────────────────────────────────

test('a brand-new teacher can open step 1 and nothing else', () => {
  const g = getApplicationStepGating({});
  assert.equal(g.firstIncompleteStep, 1);
  assert.equal(isStepReachable(g, 1), true);
  for (const s of [2, 3, 4, 5, 6, 7]) {
    assert.equal(isStepReachable(g, s), false, `step ${s} must be locked`);
    assert.equal(g.steps[s - 1].locked, true);
  }
});

test('a later step stays unreachable while any earlier step is incomplete', () => {
  // Steps 1–2 complete, step 3 empty: steps 4–7 are locked even
  // though the teacher could previously work ahead into them.
  const g = getApplicationStepGating(completeForm({
    yearsExperience: null, qualification: '', qualificationInstitution: '', examBodies: [],
    bio: '', subjects: [], curricula: [], subjectQualifications: {},
    interviewAnswer: '', introVideoYoutubeUrl: '', videoStandardDeclared: false,
  }));
  assert.deepEqual(g.stepComplete, [true, true, false, false, false, false, false]);
  assert.equal(g.firstIncompleteStep, 3);
  assert.equal(isStepReachable(g, 3), true, 'the first incomplete step itself is open');
  for (const s of [4, 5, 6, 7]) assert.equal(isStepReachable(g, s), false);
  // The lock explains itself, naming the step to finish first.
  assert.match(lockedStepReason(g, 5), /"Subjects" is locked/);
  assert.match(lockedStepReason(g, 5), /complete "Qualifications" first/);
});

test('advance is blocked while the current step is incomplete', () => {
  // Standing on step 4 with the profile unfinished: step 5 does not
  // open until step 4 is complete — Continue cannot carry the
  // teacher past the gap.
  const g = getApplicationStepGating(completeForm({ bio: 'too short' }));
  assert.equal(g.stepComplete[3], false);
  assert.equal(g.firstIncompleteStep, 4);
  assert.equal(isStepReachable(g, 5), false);
  assert.equal(isStepReachable(g, 6), false);
  assert.equal(isStepReachable(g, 7), false);
});

test('step 3 does not deadlock a new teacher who has chosen no subjects yet', () => {
  // The derivation's qualifications stage also needs a basis per
  // subject (collected at step 5). Gating step 4 on that raw stage
  // would trap every new teacher at step 3 — step 3 gates on the
  // fields step 3 collects, and the bases bite at step 5.
  const g = getApplicationStepGating(completeForm({
    subjects: [], curricula: [], subjectQualifications: {},
    bio: '', interviewAnswer: '', introVideoYoutubeUrl: '', videoStandardDeclared: false,
  }));
  assert.equal(g.stepComplete[2], true, 'step 3 complete on its own fields');
  assert.equal(isStepReachable(g, 4), true);
  assert.equal(g.progress.stages.find(s => s.key === 'qualifications').met, false,
    'the derivation stage itself is still honestly incomplete until bases exist');
});

// ── Returning teachers: land on the first gap, lose nothing ────────────────

test('an out-of-order record lands on its first incomplete step, later completion preserved', () => {
  // The production shape (10 Dec 2026): Personal and Subjects done,
  // Location / Qualifications / Profile / Interview / video missing.
  const anna = completeForm({
    cities: [], neighborhoods: [], lessonModes: ['online'],
    yearsExperience: null, qualification: '', qualificationInstitution: '', examBodies: [],
    bio: '', availability: { Monday: [] },
    subjects: ['Early Literacy & Numeracy', 'Other'],
    subjectQualifications: {
      'Early Literacy & Numeracy': 'Five years teaching early-years literacy',
      Other: 'General primary teaching',
    },
    interviewAnswer: '', introVideoYoutubeUrl: '', videoStandardDeclared: false,
  });
  const g = getApplicationStepGating(anna);
  assert.equal(g.firstIncompleteStep, 2, 'lands on Location, the first gap');
  assert.equal(g.stepComplete[4], true, 'Subjects stays complete — nothing wiped');
  assert.equal(g.steps[4].locked, true, 'but Subjects does not open ahead of the gaps');
  assert.equal(isStepReachable(g, 2), true);
  assert.equal(isStepReachable(g, 5), false);

  // Fill the gaps in order; the already-complete Subjects step then
  // passes on its existing data — no re-entry.
  const filled = {
    ...anna,
    cities: ['Lagos'],
    yearsExperience: 5, qualification: 'NCE', qualificationInstitution: 'Adeyemi College',
    examBodies: ['Common Entrance'],
    bio: 'I teach young children to read, write and love numbers, with songs, stories and steady daily practice that builds real confidence from the very first term of school.',
    availability: { Monday: ['10:00 AM'] },
  };
  const g2 = getApplicationStepGating(filled);
  assert.deepEqual(g2.stepComplete.slice(0, 5), [true, true, true, true, true]);
  assert.equal(g2.firstIncompleteStep, 6, 'next work is the Interview step');
  assert.equal(isStepReachable(g2, 5), true, 'Subjects opens on its preserved data');
  assert.deepEqual(filled.subjects, ['Early Literacy & Numeracy', 'Other'], 'subject data untouched');
});

test('back-editing an earlier step re-locks later steps without deleting their data', () => {
  const done = completeForm();
  const g = getApplicationStepGating(done);
  assert.equal(g.allComplete, true);
  assert.equal(g.firstIncompleteStep, 7, 'a complete application lands on review');
  for (const s of [1, 2, 3, 4, 5, 6, 7]) assert.equal(isStepReachable(g, s), true);

  // The teacher goes back to Location and clears their cities.
  const edited = { ...done, cities: [] };
  const g2 = getApplicationStepGating(edited);
  assert.equal(g2.firstIncompleteStep, 2);
  for (const s of [3, 4, 5, 6, 7]) {
    assert.equal(isStepReachable(g2, s), false, `step ${s} re-locked`);
  }
  // Later steps' data is intact and their completeness is remembered.
  assert.deepEqual(edited.subjects, ['Mathematics']);
  assert.equal(g2.stepComplete[4], true);
  assert.equal(g2.stepComplete[5], true);

  // Fixing the gap reopens everything on the same data.
  const g3 = getApplicationStepGating({ ...edited, cities: ['Lagos'] });
  assert.equal(g3.allComplete, true);
  assert.equal(isStepReachable(g3, 7), true);
});

test('the review step opens only when steps 1–6 are all complete', () => {
  const g = getApplicationStepGating(completeForm({ videoStandardDeclared: false }));
  assert.equal(g.stepComplete[5], false, 'the guidelines declaration is part of step 6');
  assert.equal(g.firstIncompleteStep, 6);
  assert.equal(isStepReachable(g, 7), false);
});

// ── The form wiring ─────────────────────────────────────────────────────────

test('TeacherOnboarding gates navigation through applicationSteps', () => {
  const src = readSrc('src/components/TeacherOnboarding.jsx');
  assert.match(src, /from '\.\.\/utils\/applicationSteps'/);
  assert.match(src, /getApplicationStepGating\(formRecord\)/);
  // Landing clamp: once the record load settles, position moves to
  // the first incomplete step.
  assert.match(src, /setStep\(stepGating\.firstIncompleteStep\)/);
  // The indicator explains a locked step instead of opening it.
  assert.match(src, /lockedStepReason\(stepGating, target\)/);
  assert.match(src, /aria-disabled=\{locked \|\| undefined\}/);
  assert.match(src, /Complete the steps before this one first/);
  // Continue refuses to advance past an earlier incomplete step.
  assert.match(src, /stepGating\.firstIncompleteStep < step/);
});

test('step 1 Continue checks the same facts the gating reads', () => {
  const src = readSrc('src/components/TeacherOnboarding.jsx');
  // Name of at least 3 characters, a real photo, where they are
  // based — the derivation's personal-stage facts, so Continue and
  // the lock can never disagree about step 1.
  assert.match(src, /String\(name\)\.trim\(\)\.length < 3/);
  assert.match(src, /isRealTeacherAvatar\(avatar\)/);
  assert.match(src, /!location\.trim\(\) && parseList\(citiesText\)\.length === 0/);
});
