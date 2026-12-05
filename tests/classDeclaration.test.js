// Per-class declaration (Emmanuel, 4 Dec 2026 — the follow-up that
// makes the Grade Level filter exact: "a per-class declaration on the
// teacher's profile ('I teach Grade Levels: 3, 4, 5…'), captured at
// onboarding and editable after").
//
// What this suite pins:
//   1. The declaration vocabulary + sanitizer (src/utils/homeLevels.js):
//      'early' + '1'–'12' only; junk is dropped, never stored;
//      duplicates collapse; canonical order. Non-array input is null
//      ("not submitted"), distinct from an empty submitted array.
//   2. Filter precedence, in the one matcher: a record WITH a
//      declaration matches those classes EXACTLY (no band widening,
//      no band narrowing of other classes); a record WITHOUT one —
//      absent, empty, or junk-only — keeps the stage-band behaviour
//      byte-for-byte, so the directory never thins out before
//      teachers declare.
//   3. Save round-trips on both teacher write paths
//      (POST /api/teachers/profile, POST /api/teachers/onboard):
//      a submitted declaration stores sanitized; an absent/non-array
//      field keeps the declaration on record; an empty array
//      un-declares.
//   4. The directory end-to-end: a declared Primary teacher who
//      declared {3,4,5} appears under class=4 but NOT class=6, while
//      an undeclared Primary teacher still appears under both.
//   5. The profile rendering rule: formatGradeLevels renders ranges
//      readably and yields '' for no declaration (the public profile
//      shows the line only from a declaration — never from bands);
//      the onboarding wizard, dashboard editor and public profile
//      are wired to the shared helpers.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['class', 'declaration', 'test', 'secret'].join('-');
process.env.DB_ENCRYPTION_KEY = 'class-declaration-test-key';
delete process.env.GEMINI_API_KEY;

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;
const { filterDirectoryTeachers } = await import('../server/lib/teacherDirectory.js');
const {
  DECLARABLE_GRADE_LEVELS, sanitizeGradeLevels, declaredGradeLevels,
  matchesGradeLevel, formatGradeLevels,
} = await import('../src/utils/homeLevels.js');
const { onboardingStateFromTeacher, buildOnboardPayload } = await import('../src/utils/onboardingPrefill.js');

const SECRET = process.env.JWT_SECRET;
const RUN = `cd${Date.now().toString(36)}`;
const signFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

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

// ── 1. Vocabulary + sanitizer ───────────────────────────────────────
test('unit: the declarable classes are Early Years + Grade Level 1–12', () => {
  assert.deepEqual(DECLARABLE_GRADE_LEVELS.map(o => o.id),
    ['early', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12']);
  assert.equal(DECLARABLE_GRADE_LEVELS[0].label, 'Early Years');
  assert.equal(DECLARABLE_GRADE_LEVELS[12].label, 'Grade Level 12');
});

test('unit: sanitizeGradeLevels keeps only known ids, deduped, in canonical order', () => {
  assert.deepEqual(sanitizeGradeLevels(['5', '3', '4', '3']), ['3', '4', '5']);
  assert.deepEqual(sanitizeGradeLevels(['12', 'early', '1']), ['early', '1', '12']);
  assert.deepEqual(sanitizeGradeLevels(['3', 'junk', '13', '0', '', null, 4, 'Grade Level 3']), ['3'],
    'junk, out-of-range, non-string and label-shaped values are all dropped');
  assert.deepEqual(sanitizeGradeLevels([]), [], 'an empty array is a submitted empty declaration');
  assert.equal(sanitizeGradeLevels(undefined), null, 'absent = not submitted');
  assert.equal(sanitizeGradeLevels('3'), null, 'a non-array is not a submission');
  assert.equal(sanitizeGradeLevels(null), null);
});

test('unit: declaredGradeLevels is null for absent, empty and junk-only records', () => {
  assert.equal(declaredGradeLevels({}), null);
  assert.equal(declaredGradeLevels({ gradeLevels: [] }), null, 'empty declaration = no declaration');
  assert.equal(declaredGradeLevels({ gradeLevels: ['junk'] }), null, 'junk-only = no declaration');
  assert.equal(declaredGradeLevels(null), null);
  assert.deepEqual(declaredGradeLevels({ gradeLevels: ['5', '3', 'junk'] }), ['3', '5']);
});

// ── 2. Filter precedence ────────────────────────────────────────────
test('unit: a declaration matches exactly — inside its band and beyond it', () => {
  // Primary-band teacher who declared only {3,4,5}.
  const declared = { curricula: ['Primary (Ages 6-11)'], subjects: ['Mathematics'], gradeLevels: ['3', '4', '5'] };
  for (const gl of ['3', '4', '5']) assert.equal(matchesGradeLevel(declared, gl), true, `GL${gl}`);
  for (const gl of ['1', '2', '6']) assert.equal(matchesGradeLevel(declared, gl), false, `GL${gl} is in the band but NOT declared`);
  for (const gl of ['7', '9', '10', '12', 'early']) assert.equal(matchesGradeLevel(declared, gl), false, `GL${gl}`);
  // A declaration is the teacher's own word even where it crosses the
  // band their curricula imply: phonics implies Early Years + Primary,
  // but a declaration of {2} matches Grade Level 2 ONLY.
  const phonics = { curricula: [], subjects: ['English Phonics'], gradeLevels: ['2'] };
  assert.equal(matchesGradeLevel(phonics, '2'), true);
  assert.equal(matchesGradeLevel(phonics, 'early'), false, 'the band would match Early Years; the declaration does not');
  assert.equal(matchesGradeLevel(phonics, '3'), false);
  // A nonsense class param filters nothing, declared or not.
  assert.equal(matchesGradeLevel(declared, '99'), true);
  assert.equal(matchesGradeLevel(declared, 'All'), true);
});

test('unit: no declaration — absent, empty or junk-only — keeps band behaviour byte-for-byte', () => {
  const variants = [
    { curricula: ['Primary (Ages 6-11)'], subjects: ['Mathematics'] },
    { curricula: ['Primary (Ages 6-11)'], subjects: ['Mathematics'], gradeLevels: [] },
    { curricula: ['Primary (Ages 6-11)'], subjects: ['Mathematics'], gradeLevels: ['junk', '13'] },
  ];
  for (const t of variants) {
    for (const gl of ['1', '2', '3', '4', '5', '6']) assert.equal(matchesGradeLevel(t, gl), true, `GL${gl}`);
    for (const gl of ['7', '10', 'early']) assert.equal(matchesGradeLevel(t, gl), false, `GL${gl}`);
  }
});

test('unit: filterDirectoryTeachers — declared subset vs undeclared band teacher', () => {
  const pool = [
    { uid: 'declared', curricula: ['Primary (Ages 6-11)'], subjects: ['Mathematics'], gradeLevels: ['3', '4', '5'] },
    { uid: 'undeclared', curricula: ['Primary (Ages 6-11)'], subjects: ['Mathematics'] },
  ];
  const pick = (q) => filterDirectoryTeachers(pool, q).map(t => t.uid);
  assert.deepEqual(pick({ class: '4' }), ['declared', 'undeclared'], 'both teach Grade Level 4');
  assert.deepEqual(pick({ class: '6' }), ['undeclared'], 'Grade Level 6: the declaration excludes, the band includes');
  assert.deepEqual(pick({ class: '2' }), ['undeclared']);
  assert.deepEqual(pick({}), ['declared', 'undeclared'], 'no class param = no class filtering');
});

// ── 5a. Rendering ───────────────────────────────────────────────────
test('unit: formatGradeLevels renders declarations readably, ranges collapsed', () => {
  assert.equal(formatGradeLevels(['early']), 'Early Years');
  assert.equal(formatGradeLevels(['4']), 'Grade Level 4');
  assert.equal(formatGradeLevels(['3', '4', '5']), 'Grade Levels 3–5');
  assert.equal(formatGradeLevels(['3', '5']), 'Grade Levels 3 and 5');
  assert.equal(formatGradeLevels(['early', '1', '2']), 'Early Years and Grade Levels 1–2');
  assert.equal(formatGradeLevels(['1', '2', '3', '5', '7', '8']), 'Grade Levels 1–3, 5 and 7–8');
  assert.equal(formatGradeLevels(['5', '3', '4']), 'Grade Levels 3–5', 'input order does not matter');
  assert.equal(formatGradeLevels([]), '', 'no declaration renders nothing');
  assert.equal(formatGradeLevels(undefined), '');
  assert.equal(formatGradeLevels(['junk']), '');
});

// ── Prefill / payload round-trip (onboarding contract) ─────────────
test('unit: onboarding prefill carries the sanitized declaration and the payload submits it', () => {
  const state = onboardingStateFromTeacher({ gradeLevels: ['5', '3', 'junk', '4'] }, null);
  assert.deepEqual(state.gradeLevels, ['3', '4', '5']);
  const payload = buildOnboardPayload({ uid: 'u1', gradeLevels: state.gradeLevels }, null);
  assert.deepEqual(payload.gradeLevels, ['3', '4', '5']);
  const blank = onboardingStateFromTeacher({}, null);
  assert.deepEqual(blank.gradeLevels, [], 'a record with no declaration prefills empty — never invented');
});

// ── 3a. Profile save round-trip ─────────────────────────────────────
test('profile: a submitted declaration is stored sanitized and returned', async () => {
  const uid = `${RUN}profile-save`;
  await db.insert('teachers', { uid, id: uid, name: 'Declaration Teacher', status: 'verified', verified: true, yearsExperience: 5, curricula: ['Primary (Ages 6-11)'] });
  const r = await api('POST', '/api/teachers/profile', {
    token: signFor(uid, 'Teacher'),
    body: { uid, gradeLevels: ['5', '3', '4', '3', 'junk', '13'] },
  });
  assert.equal(r.status, 200);
  assert.deepEqual(teacherRecord(uid).gradeLevels, ['3', '4', '5'], 'stored: known ids only, deduped, canonical order');
  assert.deepEqual(r.json.gradeLevels, ['3', '4', '5'], 'the response carries the stored declaration');
});

test('profile: an absent or non-array gradeLevels keeps the declaration on record', async () => {
  const uid = `${RUN}profile-keep`;
  await db.insert('teachers', { uid, id: uid, name: 'Declaration Teacher', status: 'verified', verified: true, yearsExperience: 5, gradeLevels: ['7', '8'] });
  const absent = await api('POST', '/api/teachers/profile', {
    token: signFor(uid, 'Teacher'),
    body: { uid, bio: 'A short profile save that does not mention classes at all.' },
  });
  assert.equal(absent.status, 200);
  assert.deepEqual(teacherRecord(uid).gradeLevels, ['7', '8'], 'absent field = declaration untouched');
  const junk = await api('POST', '/api/teachers/profile', {
    token: signFor(uid, 'Teacher'),
    body: { uid, gradeLevels: 'Grade Level 7' },
  });
  assert.equal(junk.status, 200);
  assert.deepEqual(teacherRecord(uid).gradeLevels, ['7', '8'], 'a non-array submission is not a declaration edit');
});

test('profile: an empty array un-declares — the record returns to band behaviour', async () => {
  const uid = `${RUN}profile-clear`;
  await db.insert('teachers', { uid, id: uid, name: 'Declaration Teacher', status: 'verified', verified: true, yearsExperience: 5, gradeLevels: ['3', '4', '5'] });
  const r = await api('POST', '/api/teachers/profile', {
    token: signFor(uid, 'Teacher'),
    body: { uid, gradeLevels: [] },
  });
  assert.equal(r.status, 200);
  assert.deepEqual(teacherRecord(uid).gradeLevels, []);
  assert.equal(declaredGradeLevels(teacherRecord(uid)), null, 'a cleared declaration is no declaration');
});

// ── 3b. Onboard save round-trip ─────────────────────────────────────
const ONBOARD_BIO = 'Dedicated tutor with a long record of helping students excel in class and in external examinations.';
const onboardBody = (uid, extra = {}) => ({
  uid,
  name: 'Declaration Teacher',
  username: `${uid}-tutor`,
  bio: ONBOARD_BIO,
  subjects: ['Mathematics'],
  curricula: ['Nigerian (NERDC)'],
  rate: 400000,
  ...extra,
});

test('onboard: a submitted declaration is stored sanitized', async () => {
  const uid = `${RUN}onboard-save`;
  await db.insert('teachers', { uid, id: uid, name: 'Declaration Teacher', status: 'onboarding', verified: false, yearsExperience: 5 });
  const r = await api('POST', '/api/teachers/onboard', {
    token: signFor(uid, 'Teacher'),
    body: onboardBody(uid, { gradeLevels: ['2', '1', 'early', 'bogus', '2'] }),
  });
  assert.equal(r.status, 200);
  assert.deepEqual(teacherRecord(uid).gradeLevels, ['early', '1', '2']);
});

test('onboard: an absent gradeLevels field keeps the declaration already on record', async () => {
  const uid = `${RUN}onboard-keep`;
  await db.insert('teachers', { uid, id: uid, name: 'Declaration Teacher', status: 'onboarding', verified: false, yearsExperience: 5, gradeLevels: ['10', '11'] });
  const r = await api('POST', '/api/teachers/onboard', {
    token: signFor(uid, 'Teacher'),
    body: onboardBody(uid),
  });
  assert.equal(r.status, 200);
  assert.deepEqual(teacherRecord(uid).gradeLevels, ['10', '11'],
    'a client that does not submit the field must not erase the declaration');
});

// ── 4. Directory end-to-end ─────────────────────────────────────────
const BIO = 'Dedicated tutor with a long record of helping students excel in class and in external examinations.';
const INTERVIEW_ANSWER = 'When I was in secondary school a teacher stayed after class to help me understand mathematics using examples from everyday life, and that patience changed how I saw learning. I have carried that lesson into my own tutoring: when a student loses interest, I connect the topic to their world, break it into small wins, and build confidence step by step until curiosity returns.';
const seedDirectoryTeacher = async (token, overrides = {}) => {
  const uid = `${RUN}${token}`;
  // Completed application (5 Dec 2026 verification redesign): the public
  // pool features only registration-complete teachers, so seeded fixtures
  // carry every application field. The field under test here — the
  // per-class declaration (gradeLevels) — is NOT an application field:
  // it stays exactly as each fixture sets it (declared for 'decl',
  // absent for 'band'), while every other completeness field is present.
  const record = {
    uid, id: uid,
    name: `Declaration ${token} Teacher ${RUN}`,
    username: `${RUN}${token}`,
    bio: BIO,
    subjects: ['Mathematics'],
    curricula: ['Primary (Ages 6-11)'],
    rate: 400000,
    status: 'verified',
    verified: true,
    cities: ['Lagos'],
    neighborhoods: ['Ikeja'],
    location: 'Lagos, Nigeria',
    lessonModes: ['online'],
    online: true,
    whatsapp: '08030001122',
    languages: ['English'],
    avatar: 'https://res.cloudinary.com/eduvistar/image/upload/teacher-photo.jpg',
    photoStandardMet: true,
    yearsExperience: 5,
    qualification: 'B.Ed Mathematics',
    qualificationInstitution: 'University of Lagos',
    availability: { Monday: ['9:00 AM'] },
    interviewAnswer: INTERVIEW_ANSWER,
    examBodies: ['WAEC'],
    introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    ...overrides,
  };
  if (!overrides.subjectQualifications) {
    record.subjectQualifications = Object.fromEntries(
      (record.subjects || []).map(s => [s, `Degree and classroom experience teaching ${s}`])
    );
  }
  await db.insert('teachers', record);
  return uid;
};

test('api: the class filter honours declarations end-to-end; undeclared teachers are unchanged', async () => {
  await seedDirectoryTeacher('decl', { gradeLevels: ['3', '4', '5'] });
  await seedDirectoryTeacher('band', {});
  const get = async (cls) => {
    const r = await api('GET', `/api/teachers?q=${RUN}&class=${cls}&page=1&pageSize=24`);
    assert.equal(r.status, 200);
    return r.json.teachers.map(t => t.username).sort();
  };
  assert.deepEqual(await get('4'), [`${RUN}band`, `${RUN}decl`], 'Grade Level 4: both teachers');
  assert.deepEqual(await get('5'), [`${RUN}band`, `${RUN}decl`], 'Grade Level 5: both teachers');
  assert.deepEqual(await get('6'), [`${RUN}band`], 'Grade Level 6: only the undeclared band teacher');
  assert.deepEqual(await get('2'), [`${RUN}band`], 'Grade Level 2: only the undeclared band teacher');
  assert.deepEqual(await get('11'), [], 'Grade Level 11: neither — the pool is unchanged for classes nobody covers');
});

// ── 5b. Client wiring pins ──────────────────────────────────────────
test('client: onboarding, dashboard editor and public profile are wired to the declaration', () => {
  const onboarding = readSrc('src/components/TeacherOnboarding.jsx');
  assert.ok(onboarding.includes('DECLARABLE_GRADE_LEVELS'), 'onboarding renders the shared chip list');
  assert.ok(onboarding.includes('selectedGradeLevels'), 'onboarding holds declaration state');
  assert.ok(onboarding.includes('gradeLevels: selectedGradeLevels'), 'onboarding submits the declaration');
  assert.ok(onboarding.includes('Classes You Teach'), 'onboarding labels the picker');

  const dashboard = readSrc('src/components/TeacherDashboard.jsx');
  assert.ok(dashboard.includes('DECLARABLE_GRADE_LEVELS'), 'dashboard renders the shared chip list');
  assert.ok(dashboard.includes('gradeLevels: selectedGradeLevels'), 'dashboard submits the declaration');
  assert.ok(dashboard.includes('Classes You Teach'), 'dashboard labels the picker');

  const profile = readSrc('src/components/TeacherPublicProfile.jsx');
  assert.ok(profile.includes('declaredGradeLevels(teacher)'), 'public profile gates the line on a real declaration');
  assert.ok(profile.includes('formatGradeLevels(teacher.gradeLevels)'), 'public profile renders the declaration readably');
});
