// Application entry point — regression coverage (Emmanuel, 5 Dec 2026).
//
// The dashboard's only "Complete Your Application" entry lived inside
// the vetting banner, which renders only for UNVERIFIED teachers —
// and its condition was the retired documents model (government ID /
// degree / CV gaps), not the application the platform actually gates
// on. A verified teacher with an incomplete application saw no entry
// point at all, while the featuring gate kept their profile
// invisible: the exact dead end that blocked the re-registration
// programme.
//
// The entry is now a persistent banner on every tab, conditioned on
// the verification model's own derivation —
// utils/teacherApplication.getApplicationProgress, the same seven
// stages the server attaches to public records and the featuring
// gate reads — for ANY teacher whose application is incomplete,
// regardless of verified status, and gone on completion.
//
// These tests pin: (1) the derivation behaviour for the entry
// condition, including the verified-but-incomplete case that was
// invisible before; (2) the dashboard wiring — the banner exists,
// is not inside the unverified-only gate, carries the honest
// not-public copy, and the retired gaps model is gone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const { getApplicationProgress, isRegistrationComplete } = await import('../src/utils/teacherApplication.js');

const LONG_ANSWER = 'When Adaeze joined my class she had decided mathematics was not for her. ' +
  'I started every lesson with one problem she could solve, then built from there. ' +
  'By the end of the term she was volunteering answers. That is how I teach every struggling student.';

// A complete application under the 5 Dec model (fixture shape mirrors
// tests/verificationProgramme.test.js).
const completeTeacher = (extra = {}) => ({
  name: 'Complete Teacher',
  username: 'complete-teacher',
  whatsapp: '+2348000000000',
  languages: ['English'],
  location: 'Lagos, Nigeria',
  photoStandardMet: true,
  lessonModes: ['online'],
  cities: ['Lagos'],
  yearsExperience: 6,
  qualification: 'B.Ed Mathematics',
  qualificationInstitution: 'University of Lagos',
  subjects: ['Mathematics'],
  subjectQualifications: { Mathematics: 'B.Ed in Mathematics, 6 years teaching it' },
  bio: 'I am a mathematics teacher with six years of classroom experience helping students prepare for WAEC and JAMB with patience, structure and steady practice every single week.',
  rate: 500000,
  availability: { Monday: ['10:00 AM'] },
  interviewAnswer: LONG_ANSWER,
  examBodies: ['WAEC'],
  curricula: ['Nigerian (NERDC)'],
  introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  status: 'verified',
  verified: true,
  ...extra,
});

// ── The entry condition ─────────────────────────────────────────────────────

test('a VERIFIED teacher with an incomplete application still gets the entry', () => {
  // The live defect: verified === true, one stage missing. Under the
  // old wiring this teacher saw no entry point anywhere.
  const t = completeTeacher({ introVideoYoutubeUrl: '' });
  assert.equal(t.verified, true);
  const progress = getApplicationProgress(t);
  assert.equal(progress.complete, false);
  assert.deepEqual(progress.missing.map(s => s.label), ['Intro video']);
  assert.equal(isRegistrationComplete(t), false);
});

test('a complete application hides the entry — verified or not', () => {
  assert.equal(getApplicationProgress(completeTeacher()).complete, true);
  assert.equal(getApplicationProgress(completeTeacher({ verified: false, status: 'pending' })).complete, true);
  assert.equal(isRegistrationComplete(completeTeacher()), true);
});

test('a fresh register-shaped record is missing all seven stages', () => {
  const progress = getApplicationProgress({ subjects: [], bio: '' });
  assert.equal(progress.complete, false);
  assert.equal(progress.completedCount, 0);
  assert.equal(progress.totalCount, 7);
  assert.equal(progress.missing.length, 7);
});

test('the missing list names application stages, never retired documents', () => {
  const labels = getApplicationProgress({}).missing.map(s => s.label).join(' | ');
  assert.doesNotMatch(labels, /Government ID|Degree|CV/);
});

// ── The dashboard wiring ────────────────────────────────────────────────────

test('the dashboard derives the entry from the seven-stage application progress', () => {
  const dash = readSrc('src/components/TeacherDashboard.jsx');
  assert.match(dash, /import \{ getApplicationProgress \} from '\.\.\/utils\/teacherApplication';/);
  assert.match(dash, /getApplicationProgress\(teacherProfile\)/);
  // The retired documents model no longer drives anything here.
  assert.equal(dash.includes('teacherApplicationGaps'), false);
  assert.equal(dash.includes('applicationCompleteness'), false);
});

test('the entry banner is persistent, ungated by verified status, and honest about visibility', () => {
  const dash = readSrc('src/components/TeacherDashboard.jsx');
  const bannerIdx = dash.indexOf('Your application is incomplete');
  const vettingIdx = dash.indexOf('Verification Alert Banner');
  assert.ok(bannerIdx > -1, 'the persistent banner exists');
  assert.ok(vettingIdx > -1, 'the vetting banner still exists for unverified teachers');
  // The entry renders BEFORE (outside) the unverified-only vetting
  // banner, under its own incomplete-application condition.
  assert.ok(bannerIdx < vettingIdx, 'the entry is not inside the verified-gated banner');
  assert.match(dash, /applicationProgress && !applicationProgress\.complete/);
  // Honest copy: the profile is not public until the application is
  // complete — the featuring gate's actual behaviour.
  assert.match(dash, /Your profile is not public yet: parents can only find and book you once your application is complete\./);
  assert.match(dash, /Still to do:/);
  // Exactly one entry button remains — the persistent banner's; the
  // vetting banner no longer duplicates it.
  assert.equal((dash.match(/onClick=\{onCompleteApplication\}/g) || []).length, 1);
  const vettingBlock = dash.slice(vettingIdx, vettingIdx + 4000);
  assert.equal(vettingBlock.includes('onClick={onCompleteApplication}'), false, 'no duplicate entry inside the vetting banner');
});

test('the banner tells EVERY incomplete teacher the same truth: not public yet (9 Dec 2026)', () => {
  // Rewritten 9 Dec 2026: Emmanuel retired the 7 Dec relist override,
  // so the banner no longer branches on the record's relist flag —
  // an incomplete application is not publicly listed for ANY teacher,
  // cohort included, and the not-public wording above is once again
  // the truth for all of them. (This replaces the 7 Dec test that
  // pinned the "live in the directory while you finish" branch.)
  const dash = readSrc('src/components/TeacherDashboard.jsx');
  assert.equal(dash.includes('Your profile is live in the directory while you finish'), false, 'the retired relist wording must not return');
  assert.equal(dash.includes('teacherProfile.relisted === true'), false, 'the banner no longer branches on the relist flag');
});

test('the retired documents-gaps util is deleted', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'src/utils/applicationCompleteness.js')), false);
});
