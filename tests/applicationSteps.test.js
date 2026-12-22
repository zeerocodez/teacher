// Unlocked steps + field cuts (Emmanuel, 22 Dec 2026): steps 1-6 any
// order, review only when complete, display gate unchanged; cities
// online-optional, exam bodies optional, availability/curricula deferrable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const { getApplicationStepGating, isStepReachable, lockedStepReason } = await import('../src/utils/applicationSteps.js');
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


test('brand-new teacher can open steps 1-6 in any order, not review', () => {
  const g = getApplicationStepGating({});
  for (const s of [1,2,3,4,5,6]) assert.equal(isStepReachable(g,s), true);
  assert.equal(isStepReachable(g,7), false);
  assert.match(lockedStepReason(g,7), /any order/);
});
test('one remaining step is named', () => {
  const g = getApplicationStepGating(completeForm({ introVideoYoutubeUrl:'', videoStandardDeclared:false }));
  assert.deepEqual(g.incompleteSteps,[6]);
});
test('field cuts: online no cities, no exam bodies, no availability, no curricula still complete', () => {
  const g = getApplicationStepGating(completeForm({ cities:[], examBodies:[], availability:{Monday:[]}, curricula:[] }));
  assert.equal(g.allComplete, true);
  assert.equal(g.progress.complete, false, 'deferred availability/curricula still gate public listing');
});
test('home lessons still need cities and neighbourhoods', () => {
  const g = getApplicationStepGating(completeForm({ lessonModes:['home'], cities:[], neighborhoods:[] }));
  assert.equal(g.stepComplete[1], false);
});
test('out-of-order completion preserved', () => {
  const g = getApplicationStepGating(completeForm({ bio:'too short' }));
  assert.equal(g.stepComplete[4], true); assert.equal(isStepReachable(g,5), true);
});
test('onboarding wiring: expectation, save later, basis dropdown, no sequential guard', () => {
  const src = readSrc('src/components/TeacherOnboarding.jsx');
  assert.match(src, /7 steps, about 10 minutes/);
  assert.match(src, /Save &amp; continue later/);
  assert.match(src, /Degree in this subject/);
  assert.match(src, /Only your/);
  assert.doesNotMatch(src, /firstIncompleteStep < step/);
  assert.doesNotMatch(src, /examBodies\.length === 0/);
});
