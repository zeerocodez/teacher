// Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
// (yearsExperience is now a required qualifications-stage field, not a
// Grade A criterion; the wiring pins below are unchanged in substance.)
// Years-of-experience wiring — the Grade A experience criterion reads a
// numeric `yearsExperience` on the teacher record, but no flow ever wrote
// that field (onboarding and profile saves dropped it; approval never
// carried the application-stated value across), so Grade A was unreachable
// via the experience path. These tests pin the wiring end to end:
//   1. The shared normalizer (src/utils/yearsExperience.js): what counts
//      as a sane value (whole years 0-60, incl. stated shapes "7 years",
//      "5+") and what is rejected (ranges, words, out-of-range, garbage).
//   2. The grade engine awards the experience criterion at >= 5 years and
//      withholds it below 5.
//   3. Admin approval copies the application-stated value onto the record
//      in canonical numeric form — without overwriting an existing
//      canonical value and without copying garbage.
//   4. POST /api/teachers/onboard and POST /api/teachers/profile accept
//      and validate the field; invalid input never clobbers a stored value.
//   5. The public API (GET /api/teachers, GET /api/teachers/:uid) carries
//      yearsExperience — the sanitizer must not strip it.
//   6. The backfill core (server/lib/yearsExperienceBackfill.js): dry-run
//      planning changes nothing; applying a plan copies only missing
//      values, from the application-stated fields, into an in-memory fake.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['years-experience', 'test', 'secret'].join('-');
process.env.DB_ENCRYPTION_KEY = 'years-experience-test-key';
delete process.env.GEMINI_API_KEY;

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;
const { normalizeYearsExperience, applicationYearsExperience } = await import('../src/utils/yearsExperience.js');
const { getTeacherGrade } = await import('../src/utils/teacherGrade.js');
const { planYearsExperienceBackfill, executeYearsExperienceBackfill } = await import('../server/lib/yearsExperienceBackfill.js');

const SECRET = process.env.JWT_SECRET;
const RUN = `ye${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });
const ADMIN = `${RUN}admin`;

let server;
let base;
const api = async (method, url, { token, body } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};
const teacherRecord = (uid) => db.findOne('teachers', t => t.uid === uid);

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
});

// ── 1. The normalizer ───────────────────────────────────────────────────────
test('normalizeYearsExperience accepts sane numbers and stated shapes', () => {
  assert.equal(normalizeYearsExperience(7), 7);
  assert.equal(normalizeYearsExperience(0), 0);
  assert.equal(normalizeYearsExperience(60), 60);
  assert.equal(normalizeYearsExperience(7.9), 7);
  assert.equal(normalizeYearsExperience('7'), 7);
  assert.equal(normalizeYearsExperience(' 12 '), 12);
  assert.equal(normalizeYearsExperience('5+'), 5);
  assert.equal(normalizeYearsExperience('7 years'), 7);
  assert.equal(normalizeYearsExperience('10 yrs'), 10);
  assert.equal(normalizeYearsExperience('1 year'), 1);
});

test('normalizeYearsExperience rejects garbage, ranges and out-of-range values', () => {
  assert.equal(normalizeYearsExperience(61), null);
  assert.equal(normalizeYearsExperience(-1), null);
  assert.equal(normalizeYearsExperience(NaN), null);
  assert.equal(normalizeYearsExperience(Infinity), null);
  assert.equal(normalizeYearsExperience('5-10 years'), null);
  assert.equal(normalizeYearsExperience('senior'), null);
  assert.equal(normalizeYearsExperience('many years'), null);
  assert.equal(normalizeYearsExperience(''), null);
  assert.equal(normalizeYearsExperience(null), null);
  assert.equal(normalizeYearsExperience(undefined), null);
  assert.equal(normalizeYearsExperience(true), null);
  assert.equal(normalizeYearsExperience({}), null);
});

test('applicationYearsExperience reads canonical, then legacy application fields', () => {
  assert.equal(applicationYearsExperience({ yearsExperience: '8' }), 8);
  assert.equal(applicationYearsExperience({ experienceYears: 11 }), 11);
  assert.equal(applicationYearsExperience({ experience: '6 years' }), 6);
  // A garbage canonical value does not hide a usable legacy statement.
  assert.equal(applicationYearsExperience({ yearsExperience: 'abc', experience: 9 }), 9);
  assert.equal(applicationYearsExperience({}), null);
  assert.equal(applicationYearsExperience(null), null);
});

// ── 2. The grade engine ─────────────────────────────────────────────────────
// Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
// There is no experience criterion any more: yearsExperience is a
// required FIELD of the qualifications stage (it must be recorded),
// but its value never gates a grade — Grade A is Academy only.
const LONG_ANSWER_YE = 'When a student joined my class she had decided mathematics was not for her. ' +
  'I started every lesson with one problem she could solve, then built from there. ' +
  'By the end of the term she was volunteering answers. That is how I teach every struggling student.';
const gradeABase = {
  whatsapp: '+2348000000000',
  languages: ['English'],
  location: 'Lagos, Nigeria',
  cities: ['Lagos'],
  lessonModes: ['online'],
  qualification: 'B.Ed Mathematics',
  qualificationInstitution: 'University of Lagos',
  subjectQualifications: { Mathematics: 'B.Ed in Mathematics, years teaching it' },
  availability: { Monday: ['10:00 AM'] },
  interviewAnswer: LONG_ANSWER_YE,
  examBodies: ['WAEC'],
  curricula: ['Nigerian (NERDC)'],
  introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  name: 'Adaeze Okonkwo',
  bio: 'Experienced mathematics teacher with a passion for WAEC excellence.',
  subjects: ['Mathematics'],
  rate: 500000,
  verified: true,
  status: 'verified',
  avatar: 'https://res.cloudinary.com/example/photo.jpg',
  photoStandardMet: true,
};

test('grade engine: no experience criterion — 5 years alone does not award Grade A', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  const g = getTeacherGrade({ ...gradeABase, yearsExperience: 5 });
  assert.equal(g.criteria.find(c => c.key === 'experience'), undefined);
  assert.equal(g.criteria.find(c => c.key === 'application').met, true);
  assert.equal(g.grade, 'Grade B');
  // With the Academy, the same 5-year record is Grade A.
  assert.equal(getTeacherGrade({ ...gradeABase, yearsExperience: 5, academyCompleted: true }).grade, 'Grade A');
});

test('grade engine: below 5 years is still a complete Grade B application; missing years is incomplete', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  const g = getTeacherGrade({ ...gradeABase, yearsExperience: 4 });
  assert.equal(g.criteria.find(c => c.key === 'experience'), undefined);
  assert.equal(g.grade, 'Grade B');
  assert.deepEqual(g.missingForNext.map(m => m.key), ['academy']);
  // No recorded years at all fails the qualifications stage, so no grade.
  const noYears = { ...gradeABase };
  delete noYears.yearsExperience;
  assert.equal(getTeacherGrade(noYears).grade, null);
});

// ── 3. Approval copies the application-stated value ─────────────────────────
test('approval copies a stated "7 years" (legacy experience field) as numeric yearsExperience', async () => {
  const uid = `${RUN}approve-copy`;
  await db.insert('teachers', {
    uid, id: uid, name: 'Approval Copy Teacher', subjects: ['Mathematics'],
    status: 'pending_approval', verified: false, experience: '7 years',
  });
  const r = await api('POST', '/api/admin/applications/respond', {
    token: tokenFor(ADMIN, 'Admin'),
    body: { teacherUid: uid, action: 'ApproveGradeB' },
  });
  assert.equal(r.status, 200);
  assert.equal(teacherRecord(uid).yearsExperience, 7);
  assert.equal(typeof teacherRecord(uid).yearsExperience, 'number');
});

test('approval canonicalizes a string yearsExperience already on the record', async () => {
  const uid = `${RUN}approve-string`;
  await db.insert('teachers', {
    uid, id: uid, name: 'Approval String Teacher', subjects: ['Physics'],
    status: 'pending_approval', verified: false, yearsExperience: '8',
  });
  const r = await api('POST', '/api/admin/applications/respond', {
    token: tokenFor(ADMIN, 'Admin'),
    body: { teacherUid: uid, action: 'ApproveGradeB' },
  });
  assert.equal(r.status, 200);
  assert.equal(teacherRecord(uid).yearsExperience, 8);
});

test('approval never overwrites an existing canonical yearsExperience', async () => {
  const uid = `${RUN}approve-keep`;
  await db.insert('teachers', {
    uid, id: uid, name: 'Approval Keep Teacher', subjects: ['Chemistry'],
    status: 'pending_approval', verified: false, yearsExperience: 9, experience: '3',
  });
  const r = await api('POST', '/api/admin/applications/respond', {
    token: tokenFor(ADMIN, 'Admin'),
    body: { teacherUid: uid, action: 'ApproveGradeB' },
  });
  assert.equal(r.status, 200);
  assert.equal(teacherRecord(uid).yearsExperience, 9);
});

test('approval does not copy a garbage application statement', async () => {
  const uid = `${RUN}approve-garbage`;
  await db.insert('teachers', {
    uid, id: uid, name: 'Approval Garbage Teacher', subjects: ['Biology'],
    status: 'pending_approval', verified: false, experience: 'senior educator',
  });
  const r = await api('POST', '/api/admin/applications/respond', {
    token: tokenFor(ADMIN, 'Admin'),
    body: { teacherUid: uid, action: 'ApproveGradeB' },
  });
  assert.equal(r.status, 200);
  assert.equal(teacherRecord(uid).yearsExperience, undefined);
});

test('non-approval decisions do not copy the value', async () => {
  const uid = `${RUN}approve-revision`;
  await db.insert('teachers', {
    uid, id: uid, name: 'Revision Teacher', subjects: ['Economics'],
    status: 'pending_approval', verified: false, experience: '7 years',
  });
  const r = await api('POST', '/api/admin/applications/respond', {
    token: tokenFor(ADMIN, 'Admin'),
    body: { teacherUid: uid, action: 'RequestRevisions', reason: 'Clearer CV please.' },
  });
  assert.equal(r.status, 200);
  assert.equal(teacherRecord(uid).yearsExperience, undefined);
});

// ── 4a. Onboarding accepts and validates ────────────────────────────────────
const onboardBody = (uid, extra = {}) => ({
  uid,
  name: 'Onboard Teacher',
  username: `${uid}-tutor`,
  bio: 'A dedicated teacher with a strong record of WAEC results.',
  subjects: ['Mathematics'],
  rate: 400000,
  ...extra,
});

test('onboarding stores a sane yearsExperience', async () => {
  const uid = `${RUN}onboard-ok`;
  await db.insert('teachers', { uid, id: uid, name: 'Onboard Teacher', status: 'onboarding', verified: false });
  const r = await api('POST', '/api/teachers/onboard', {
    token: tokenFor(uid, 'Teacher'),
    body: onboardBody(uid, { yearsExperience: 6 }),
  });
  assert.equal(r.status, 200);
  assert.equal(teacherRecord(uid).yearsExperience, 6);
});

test('onboarding rejects an out-of-range yearsExperience (nothing stored)', async () => {
  const uid = `${RUN}onboard-bad`;
  await db.insert('teachers', { uid, id: uid, name: 'Onboard Teacher', status: 'onboarding', verified: false });
  const r = await api('POST', '/api/teachers/onboard', {
    token: tokenFor(uid, 'Teacher'),
    body: onboardBody(uid, { yearsExperience: 500 }),
  });
  // Item 10 (4 Dec 2026): years is compulsory, so an out-of-range value
  // — no sane value at all — now refuses the submit outright (400)
  // instead of silently storing nothing. The pin's intent is unchanged
  // and stronger: the bad value is never stored.
  assert.equal(r.status, 400);
  assert.match(r.json.error, /Years of experience is required/);
  assert.equal(teacherRecord(uid).yearsExperience, undefined);
});

test('onboarding without the field keeps an existing value', async () => {
  const uid = `${RUN}onboard-keep`;
  await db.insert('teachers', { uid, id: uid, name: 'Onboard Teacher', status: 'onboarding', verified: false, yearsExperience: 11 });
  const r = await api('POST', '/api/teachers/onboard', {
    token: tokenFor(uid, 'Teacher'),
    body: onboardBody(uid),
  });
  assert.equal(r.status, 200);
  assert.equal(teacherRecord(uid).yearsExperience, 11);
});

// ── 4b. Profile update accepts and validates ────────────────────────────────
test('profile update stores yearsExperience; invalid input never clobbers it', async () => {
  const uid = `${RUN}profile`;
  await db.insert('teachers', { uid, id: uid, name: 'Profile Teacher', status: 'verified', verified: true });

  let r = await api('POST', '/api/teachers/profile', {
    token: tokenFor(uid, 'Teacher'),
    body: { uid, yearsExperience: 8 },
  });
  assert.equal(r.status, 200);
  assert.equal(teacherRecord(uid).yearsExperience, 8);

  r = await api('POST', '/api/teachers/profile', {
    token: tokenFor(uid, 'Teacher'),
    body: { uid, yearsExperience: 'abc' },
  });
  assert.equal(r.status, 200);
  assert.equal(teacherRecord(uid).yearsExperience, 8);

  r = await api('POST', '/api/teachers/profile', {
    token: tokenFor(uid, 'Teacher'),
    body: { uid, yearsExperience: 61 },
  });
  assert.equal(r.status, 200);
  assert.equal(teacherRecord(uid).yearsExperience, 8);

  // A deliberate valid change by the teacher does apply.
  r = await api('POST', '/api/teachers/profile', {
    token: tokenFor(uid, 'Teacher'),
    body: { uid, yearsExperience: 3 },
  });
  assert.equal(r.status, 200);
  assert.equal(teacherRecord(uid).yearsExperience, 3);
});

test('profile create path stores yearsExperience on the new record', async () => {
  const uid = `${RUN}profile-new`;
  const r = await api('POST', '/api/teachers/profile', {
    token: tokenFor(uid, 'Teacher'),
    body: { uid, name: 'Fresh Profile Teacher', yearsExperience: 5 },
  });
  assert.equal(r.status, 200);
  assert.equal(teacherRecord(uid).yearsExperience, 5);
  assert.equal(teacherRecord(uid).status, 'pending_approval');
});

// ── 5. Public API carries the field ─────────────────────────────────────────
test('public list and profile carry yearsExperience (sanitizer does not strip it)', async () => {
  const uid = `${RUN}public`;
  await db.insert('teachers', {
    // Registration-complete fixture (spread first): the public pool now
    // features only approved + complete teachers, so the behaviour
    // under test (yearsExperience carried publicly) needs a complete
    // record; the fixture-specific yearsExperience: 7 below still wins.
    whatsapp: '+2348000000000',
    languages: ['English'],
    location: 'Lagos, Nigeria',
    cities: ['Lagos'],
    lessonModes: ['online'],
    qualification: 'B.Ed Mathematics',
    qualificationInstitution: 'University of Lagos',
    subjectQualifications: { Mathematics: 'B.Ed in Mathematics, 7 years teaching it' },
    availability: { Monday: ['10:00 AM'] },
    interviewAnswer: LONG_ANSWER_YE,
    examBodies: ['WAEC'],
    curricula: ['Nigerian (NERDC)'],
    introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    photoStandardMet: true,
    uid, id: uid, name: 'Public Years Teacher', username: `${uid}-tutor`,
    bio: 'A dedicated mathematics teacher with a strong WAEC record.',
    subjects: ['Mathematics'], rate: 500000,
    status: 'verified', verified: true, yearsExperience: 7,
    avatar: 'https://res.cloudinary.com/example/photo.jpg',
  });

  const list = await api('GET', '/api/teachers');
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.json));
  const entry = list.json.find(t => t.uid === uid);
  assert.ok(entry, 'approved teacher appears in the public list');
  assert.equal(entry.yearsExperience, 7);

  const profile = await api('GET', `/api/teachers/${uid}`);
  assert.equal(profile.status, 200);
  assert.equal(profile.json.yearsExperience, 7);
});

// ── 6. Backfill core against an in-memory fake ──────────────────────────────
test('backfill plan: only missing values with a usable statement are planned', () => {
  const fake = [
    { id: 't1', uid: 't1', name: 'Stated String', experience: '7 years' },
    { id: 't2', uid: 't2', name: 'Stated Legacy', experienceYears: '12' },
    { id: 't3', uid: 't3', name: 'Already Canonical', yearsExperience: 9, experience: '3' },
    { id: 't4', uid: 't4', name: 'Garbage Statement', experience: 'senior educator' },
    { id: 't5', uid: 't5', name: 'No Statement' },
    { id: 't6', uid: 't6', name: 'String Canonical', yearsExperience: '8' },
  ];
  const plan = planYearsExperienceBackfill(fake);

  assert.deepEqual(plan.changes.map(c => c.id).sort(), ['t1', 't2', 't6']);
  assert.equal(plan.changes.find(c => c.id === 't1').to, 7);
  assert.equal(plan.changes.find(c => c.id === 't1').from.field, 'experience');
  assert.equal(plan.changes.find(c => c.id === 't2').to, 12);
  assert.equal(plan.changes.find(c => c.id === 't6').to, 8);

  assert.deepEqual(plan.alreadyRecorded.map(c => c.id), ['t3']);
  assert.deepEqual(plan.skipped.map(c => c.id).sort(), ['t4', 't5']);
});

test('backfill dry-run changes nothing; apply copies only the planned values', async () => {
  const store = new Map([
    ['t1', { id: 't1', uid: 't1', name: 'Stated String', experience: '7 years' }],
    ['t3', { id: 't3', uid: 't3', name: 'Already Canonical', yearsExperience: 9, experience: '3' }],
    ['t5', { id: 't5', uid: 't5', name: 'No Statement' }],
  ]);
  const plan = planYearsExperienceBackfill([...store.values()]);

  // Dry-run = planning only: the store must be untouched.
  assert.equal(store.get('t1').yearsExperience, undefined);

  const applied = await executeYearsExperienceBackfill(plan, async (id, updates) => {
    store.set(id, { ...store.get(id), ...updates });
  });
  assert.equal(applied.length, 1);
  assert.equal(store.get('t1').yearsExperience, 7);
  assert.equal(store.get('t3').yearsExperience, 9);
  assert.equal(store.get('t5').yearsExperience, undefined);
});
