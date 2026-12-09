// Launch Upgrade L2 regression tests.
// Covers: the shared bio rule (unit + server onboard enforcement), the
// grade-derived trust display, and source scans for the honesty fixes
// (no hard-coded verified labels, no seed-teacher fallbacks in search /
// marketplace / profile, no dead admin links or evidence anchors).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'l2-test-secret';
process.env.DB_ENCRYPTION_KEY = 'l2-test-key';

const { MIN_BIO_CHARS, bioLength, isBioValid, bioErrorMessage } = await import('../src/utils/bioRule.js');
const { getTrustDisplay } = await import('../src/utils/teacherGrade.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const ROOT = process.cwd();
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// ---------- shared bio rule ----------
test('bio rule: minimum is 25 chars (the marketplace listing threshold)', () => {
  assert.equal(MIN_BIO_CHARS, 25);
});

test('bio rule: validity is measured on trimmed length', () => {
  assert.equal(isBioValid('x'.repeat(24)), false);
  assert.equal(isBioValid('x'.repeat(25)), true);
  assert.equal(isBioValid('   ' + 'x'.repeat(25) + '   '), true);
  assert.equal(isBioValid('   ' + 'x'.repeat(22) + '   '), false);
  assert.equal(isBioValid(''), false);
  assert.equal(isBioValid(undefined), false);
  assert.equal(isBioValid(null), false);
  assert.equal(isBioValid(12345), false);
  assert.equal(bioLength('  abc  '), 3);
  assert.match(bioErrorMessage('short'), /25/);
});

test('bio rule: one shared constant — no component hardcodes the 25-char gate', () => {
  const marketplace = readSrc('src/components/Marketplace.jsx');
  assert.ok(marketplace.includes('isBioValid'), 'Marketplace must use the shared bio rule');
  assert.ok(!/bio\.trim\(\)\.length >= 25/.test(marketplace), 'Marketplace still hardcodes the bio length gate');
  const onboarding = readSrc('src/components/TeacherOnboarding.jsx');
  assert.ok(onboarding.includes('isBioValid'), 'TeacherOnboarding must use the shared bio rule');
  const dashboard = readSrc('src/components/TeacherDashboard.jsx');
  assert.ok(dashboard.includes('isBioValid'), 'TeacherDashboard must use the shared bio rule');
  const server = readSrc('server/server.js');
  assert.ok(server.includes("from '../src/utils/bioRule.js'"), 'server must import the shared bio rule');
});

// ---------- grade-derived trust display ----------
const LONG_ANSWER_L2 = 'When a student joined my class she had decided literature was not for her. ' +
  'I started every lesson with one passage she could enjoy, then built from there. ' +
  'By the end of the term she was volunteering answers. That is how I teach every struggling student.';
const vettedShape = {
  // Registration-complete fixture (spread completion first would be
  // the pattern in other files; here the fields are listed explicitly
  // and the fixture-specific fields below them still win).
  whatsapp: '+2348000000000',
  languages: ['English'],
  location: 'Lagos, Nigeria',
  cities: ['Lagos'],
  lessonModes: ['online'],
  yearsExperience: 6,
  qualification: 'B.A. Literature',
  qualificationInstitution: 'University of Lagos',
  subjectQualifications: { 'Literature-in-English': 'B.A. Literature, 6 years teaching it' },
  availability: { Monday: ['10:00 AM'] },
  interviewAnswer: LONG_ANSWER_L2,
  examBodies: ['WAEC'],
  curricula: ['Nigerian (NERDC)'],
  introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  photoStandardMet: true,
  name: 'Modesayo Okeniyi',
  bio: 'I am a Literature Educator, Creative Writing Coach, and Book Authoring Instructor passionate about developing critical thinkers.',
  subjects: ['Literature-in-English'],
  rate: 600000,
  verified: true,
  status: 'verified',
  avatar: 'https://res.cloudinary.com/example/modesayo.png',
  trustShield: { identityVerified: true, credentialsVerified: false, homeLessonCleared: true, interviewPassed: false },
};

test('trust display: a Grade B teacher gets verified wording', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  const t = getTrustDisplay(vettedShape);
  assert.equal(t.verified, true);
  assert.equal(t.grade, 'Grade B');
  assert.equal(t.vettingStatus, 'Verified Profile');
  assert.equal(t.educatorLabel, 'Verified Educator');
  assert.equal(t.credentialsLabel, 'Application Verified');
});

test('trust display: an incomplete-application teacher NEVER gets verified wording', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  const t = getTrustDisplay({ name: 'New Teacher', status: 'pending_approval', verified: false });
  assert.equal(t.verified, false);
  assert.equal(t.grade, null);
  for (const key of ['vettingStatus', 'educatorLabel', 'credentialsLabel', 'activityLabel']) {
    assert.ok(!/Verified|Vetted/.test(t[key]), `${key} must not claim verification for an incomplete teacher: ${t[key]}`);
    assert.ok(/Application/.test(t[key]), `${key} should say the application is incomplete / in progress: ${t[key]}`);
  }
});

// ---------- profile truthfulness source scans ----------
test('profile: no hard-coded trust labels, seed fallback, invented slots or stock cover remain', () => {
  const profile = readSrc('src/components/TeacherPublicProfile.jsx');
  const forbidden = [
    'SEED_TEACHERS',
    'defaultDailySlots',
    "['badge-verified']",
    'Verified Educator',
    'Vetted Credentials',
    'Verified & Active',
    'Verified Parent',
    'Great session!',
    'photo-1503676260728',
    'has not yet published an extended bio',
    'Authentic Vetted Educator Video',
    'Verified Video',
    'General Lessons (Specializations pending)',
    'National Curriculum Standards',
  ];
  for (const s of forbidden) {
    assert.ok(!profile.includes(s), `TeacherPublicProfile still contains fabricated content: ${s}`);
  }
  // 9 Dec 2026 (Emmanuel): the profile renders NO trust wording at
  // all — the vetting-status row and every derived trust label are
  // gone from the parent view, so there is no wording left to derive.
  // (These assertions replace the pins that required getTrustDisplay
  // and the vetting row.)
  assert.ok(!profile.includes('getTrustDisplay'), 'profile must not derive trust wording for parents');
  assert.ok(!profile.includes('Vetting Status'), 'the vetting status row must not return');
});

test('trust shield modal: statuses are derived, never hard-coded passes', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  const modal = readSrc('src/components/TrustShieldModal.jsx');
  assert.ok(!/status:\s*"(Verified|Audited|Passed|Cleared)/.test(modal), 'modal still hard-codes a passed status');
  assert.ok(modal.includes('Not yet'), 'modal must show honest unverified states');
  assert.ok(modal.includes('getTeacherGrade'), 'modal must derive from the shared grade criteria');
  // The modal now shows exactly the two new criteria.
  assert.ok(modal.includes('Application & Video Interview'), 'modal must show the application criterion');
  assert.ok(modal.includes('EduVistar Academy Course'), 'modal must show the Academy criterion');
  assert.ok(modal.includes('criteria.application'), 'modal must read the application criterion');
  assert.ok(modal.includes('criteria.academy'), 'modal must read the academy criterion');
});

// ---------- search honesty source scans ----------
test('search: directory and marketplace have no seed-teacher fallback and no 5-star defaults', () => {
  const directory = readSrc('src/components/TutorDirectory.jsx');
  assert.ok(!directory.includes('SEED_TEACHERS'), 'TutorDirectory still falls back to seed teachers');
  assert.ok(!directory.includes('rating || 5'), 'TutorDirectory sort still defaults a missing rating to 5');
  assert.ok(!directory.includes('rating || 5.0'), 'TutorDirectory still defaults a missing rating to 5.0');
  const marketplace = readSrc('src/components/Marketplace.jsx');
  assert.ok(!marketplace.includes('SEED_TEACHERS'), 'Marketplace still falls back to seed teachers');
  assert.ok(!marketplace.includes('rating || 5'), 'Marketplace still defaults a missing rating to 5');
  assert.ok(marketplace.includes('loadFailed'), 'Marketplace must surface a load error state with retry');
});

// ---------- broken links source scans ----------
test('links: admin profile route, dispute evidence hrefs and dead anchor are fixed', () => {
  const admin = readSrc('src/components/AdminDashboard.jsx');
  assert.ok(!admin.includes('/tutors/'), 'AdminDashboard still links to the nonexistent /tutors/ route');
  assert.ok(admin.includes('/teacher/${selectedApp.username}'), 'admin application profile link must use /teacher/');
  assert.ok(admin.includes('/teacher/${teacher.username}'), 'admin teacher profile link must use /teacher/');
  assert.ok(!admin.includes('href="#evidence"'), 'dispute evidence still links to a dead anchor');
  assert.ok(admin.includes('href={dispute.evidenceUrl}'), 'parent evidence must link to the actual URL');
  assert.ok(admin.includes('href={dispute.teacherEvidenceUrl}'), 'teacher evidence must link to the actual URL');
  const directory = readSrc('src/components/TutorDirectory.jsx');
  assert.ok(!directory.includes('href="#how-it-works"'), 'dead #how-it-works anchor remains');
  const appJsx = readSrc('src/App.jsx');
  // Homepage de-duplication (owner directive: each piece of information
  // appears once): the tutor catalogue renders exactly once on the
  // homepage, via TutorDirectory inside the #marketplace anchor.
  // Marketplace — a second full listing of the same teachers, with its
  // own search/filters and count — no longer renders on the homepage;
  // it remains in use nested in the parent dashboard. This replaces the
  // earlier '<Marketplace' pin, whose underlying concern (the
  // #marketplace anchor landing on real tutor content) is still met by
  // the directory wrapper that carries that id.
  assert.ok(appJsx.includes('<TutorDirectory'), 'TutorDirectory must render on the public homepage');
  assert.ok(!appJsx.includes('<Marketplace'), 'Marketplace must not render a second tutor catalogue on the homepage');
});

// ---------- parent dashboard source scans ----------
test('parent dashboard: Your Tutors, notifications, honest billing labels, no comm-book show-all fallback', () => {
  const pd = readSrc('src/components/ParentDashboard.jsx');
  assert.ok(pd.includes('Your Tutors'), 'Your Tutors section missing');
  assert.ok(pd.includes('handleRebookTutor'), 'rebook handler missing');
  // Re-pinned 5 Dec 2026 (persona dashboard review): the dashboard
  // no longer fetches the notifications API — the header bell is the
  // single home for notifications (Emmanuel's one-home rule) and the
  // mid-page card that needed this fetch is retired.
  assert.ok(!pd.includes('/notifications/${parentUid}'), 'dashboard must not duplicate the bell’s notifications fetch');
  assert.ok(!pd.includes('"Vetted Tutor"'), 'fabricated billing teacher label remains');
  assert.ok(!pd.includes('"Mathematics Prep"'), 'fabricated billing subject label remains');
  assert.ok(pd.includes('matchesActiveChild'), 'child filtering must prefer stable IDs');
  assert.ok(!pd.includes('if (childMatches.length > 0)'), 'communication book still falls back to showing all children');
});

// ---------- server: onboard bio enforcement (HTTP) ----------
const SECRET = process.env.JWT_SECRET;
const RUN = `l2${Date.now().toString(36)}`;
const TEACHER_UID = `${RUN}_teacher`;
let server;
let base;

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  await db.insert('users', { uid: TEACHER_UID, email: `${TEACHER_UID}@test.local`, displayName: 'L2 Teacher', role: 'Teacher', status: 'active' });
  await db.insert('teachers', { uid: TEACHER_UID, name: 'L2 Teacher', status: 'onboarding', yearsExperience: 5 });
});

after(() => { if (server) server.close(); });

const onboard = async (bio) => {
  const token = jwt.sign({ uid: TEACHER_UID, role: 'Teacher', email: `${TEACHER_UID}@test.local` }, SECRET, { expiresIn: '1h' });
  const res = await fetch(`${base}/api/teachers/onboard`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ uid: TEACHER_UID, name: 'L2 Teacher', username: `${RUN}-teacher`, bio }),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
};

test('server onboard: a sub-minimum bio is rejected with a clear 400', async () => {
  const res = await onboard('Too short');
  assert.equal(res.status, 400);
  assert.match(res.json.error || '', /25/);
});

test('server onboard: a missing bio is rejected', async () => {
  const res = await onboard(undefined);
  assert.equal(res.status, 400);
});

test('server onboard: a bio meeting the shared minimum is accepted', async () => {
  const res = await onboard('Experienced WAEC mathematics teacher with ten years of classroom success.');
  assert.equal(res.status, 200);
});
