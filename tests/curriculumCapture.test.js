// Curriculum capture tests (Emmanuel, 3 Dec 2026: "for international
// parents, we need to specify the curriculum they are using").
//
// What this pins:
//   1. ONE canonical curriculum list (src/utils/curricula.js) — the
//      school systems a requester can state and a teacher can declare,
//      consumed by the client and the server alike.
//   2. The tutor request stores a stated curriculum + the requester's
//      own class/year-group label; an unrecognised curriculum stores
//      as 'Not sure' and NEVER rejects the request; an unstated one
//      stays unset (null) — nothing is invented.
//   3. The admin request view data carries curriculum + year group +
//      the request's stored timezone (the timezone was stored by the
//      levels/timezone build but never rendered in admin views).
//   4. The assigned teacher's notification carries one curriculum
//      summary line when the requester stated one — and no line when
//      they did not.
//   5. Teacher profile saves (dashboard editor + onboarding) store
//      canonical curricula ONLY: non-canonical values are dropped,
//      never stored.
//   6. The public/slim teacher record carries the teacher's curricula
//      so the public profile can render its "Teaches" badges; the
//      profile renders that section only when the record has any.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
const SIGNING_KEY = ['curriculum', 'capture', 'test', 'key'].join('-');
process.env.JWT_SECRET = SIGNING_KEY;
process.env.DB_ENCRYPTION_KEY = 'curriculum-capture-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SIGNING_KEY, { expiresIn: '1h' });

const {
  CURRICULA, NOT_SURE_CURRICULUM, YEAR_GROUP_LABEL_MAX,
  isKnownCurriculum, curriculumLabel, normalizeRequestCurriculum,
  sanitizeTeacherCurricula, cleanYearGroupLabel,
} = await import('../src/utils/curricula.js');

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RUN = `cc${Date.now().toString(36)}`;
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const modalSource = read('src/components/RequestTutorModal.jsx');
const adminSource = read('src/components/AdminDashboard.jsx');
const onboardingSource = read('src/components/TeacherOnboarding.jsx');
const teacherDashboardSource = read('src/components/TeacherDashboard.jsx');
const publicProfileSource = read('src/components/TeacherPublicProfile.jsx');

let server;
let base;
const api = async (method, url, { token, body } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};

const ADMIN = `${RUN}_admin`;
const TEACHER_A = `${RUN}_teacher_a`; // saves via profile + onboard
const TEACHER_B = `${RUN}_teacher_b`; // public record, with curricula
const TEACHER_C = `${RUN}_teacher_c`; // public record, without curricula
const BIO = 'Experienced mathematics tutor, ten years in Lagos classrooms.';

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  await db.insert('users', { uid: ADMIN, email: `${ADMIN}@test.local`, displayName: 'Admin', role: 'Admin', status: 'active' });

  // Completed applications (5 Dec 2026 verification redesign): the public
  // pool features only registration-complete teachers, so B and C carry
  // every application field. Re-pinned later on 5 Dec 2026 (application
  // completeness): curricula became a REQUIRED application field, so C —
  // who declared none — no longer has a complete application and is not
  // listed; B keeps her declared curricula, exactly as stored.
  const INTERVIEW_ANSWER = 'When I was in secondary school a teacher stayed after class to help me understand mathematics using examples from everyday life, and that patience changed how I saw learning. I have carried that lesson into my own tutoring: when a student loses interest, I connect the topic to their world, break it into small wins, and build confidence step by step until curiosity returns.';
  const applicationFields = (subjects) => ({
    whatsapp: '08030001122',
    languages: ['English'],
    location: 'Lagos, Nigeria',
    cities: ['Lagos'],
    lessonModes: ['online'],
    avatar: 'https://res.cloudinary.com/eduvistar/image/upload/teacher-photo.jpg',
    photoStandardMet: true,
    qualification: 'B.Ed',
    qualificationInstitution: 'University of Lagos',
    subjectQualifications: Object.fromEntries(subjects.map(s => [s, `Degree and classroom experience teaching ${s}`])),
    availability: { Monday: ['9:00 AM'] },
    interviewAnswer: INTERVIEW_ANSWER,
    examBodies: ['WAEC'],
    introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  });

  await db.insert('users', { uid: TEACHER_A, email: `${TEACHER_A}@test.local`, displayName: 'Ada Teacher', role: 'Teacher', status: 'active' });
  await db.insert('teachers', { uid: TEACHER_A, name: 'Ada Teacher', status: 'verified', verified: true, rate: 500000, subjects: ['Mathematics'], curricula: [], bio: BIO, yearsExperience: 6, ...applicationFields(['Mathematics']) });

  await db.insert('users', { uid: TEACHER_B, email: `${TEACHER_B}@test.local`, displayName: 'Bala Teacher', role: 'Teacher', status: 'active' });
  await db.insert('teachers', { uid: TEACHER_B, username: `${RUN}-bala`, name: 'Bala Teacher', status: 'verified', verified: true, rate: 500000, subjects: ['Mathematics'], curricula: ['British (Cambridge)', 'Nigerian (NERDC)'], bio: BIO, yearsExperience: 6, ...applicationFields(['Mathematics']) });

  await db.insert('users', { uid: TEACHER_C, email: `${TEACHER_C}@test.local`, displayName: 'Chika Teacher', role: 'Teacher', status: 'active' });
  await db.insert('teachers', { uid: TEACHER_C, username: `${RUN}-chika`, name: 'Chika Teacher', status: 'verified', verified: true, rate: 500000, subjects: ['English Language'], bio: BIO, yearsExperience: 6, ...applicationFields(['English Language']) });
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

// ── 1. The canonical list ─────────────────────────────────────────────────
test('canonical list: exactly the nine commissioned curricula, in order, unique', () => {
  assert.deepEqual(CURRICULA, [
    'British (Cambridge)',
    'British (England National Curriculum)',
    'American (Common Core)',
    'Canadian',
    'IB (International Baccalaureate)',
    'Nigerian (NERDC)',
    'Montessori',
    'Other',
    'Not sure',
  ]);
  assert.equal(new Set(CURRICULA).size, CURRICULA.length);
  assert.equal(NOT_SURE_CURRICULUM, 'Not sure');
  assert.ok(CURRICULA.includes(NOT_SURE_CURRICULUM));
});

test('validator: canonical values are known; legacy free text is not', () => {
  for (const c of CURRICULA) assert.ok(isKnownCurriculum(c), c);
  assert.equal(isKnownCurriculum('WAEC'), false);
  assert.equal(isKnownCurriculum('Cambridge'), false);
  assert.equal(isKnownCurriculum(''), false);
  assert.equal(isKnownCurriculum(null), false);
  assert.equal(isKnownCurriculum(undefined), false);
});

test('label lookup: canonical and legacy values render as themselves; absent renders empty', () => {
  assert.equal(curriculumLabel('British (Cambridge)'), 'British (Cambridge)');
  assert.equal(curriculumLabel('WAEC'), 'WAEC', 'legacy stored strings are never blanked or rewritten');
  assert.equal(curriculumLabel(''), '');
  assert.equal(curriculumLabel(null), '');
  assert.equal(curriculumLabel(undefined), '');
});

// ── 2. Request normalisation ──────────────────────────────────────────────
test('normalizeRequestCurriculum: canonical passes, unknown → Not sure, absent → null', () => {
  assert.equal(normalizeRequestCurriculum('Nigerian (NERDC)'), 'Nigerian (NERDC)');
  assert.equal(normalizeRequestCurriculum('  Canadian  '), 'Canadian');
  assert.equal(normalizeRequestCurriculum('Martian Standard'), 'Not sure');
  assert.equal(normalizeRequestCurriculum('WAEC'), 'Not sure');
  assert.equal(normalizeRequestCurriculum(''), null);
  assert.equal(normalizeRequestCurriculum('   '), null);
  assert.equal(normalizeRequestCurriculum(null), null);
  assert.equal(normalizeRequestCurriculum(undefined), null);
  assert.equal(normalizeRequestCurriculum(42), null);
});

test('cleanYearGroupLabel: trims, caps, and never invents', () => {
  assert.equal(cleanYearGroupLabel('  Year 5  '), 'Year 5');
  assert.equal(cleanYearGroupLabel('x'.repeat(200)).length, YEAR_GROUP_LABEL_MAX);
  assert.equal(cleanYearGroupLabel(''), '');
  assert.equal(cleanYearGroupLabel(null), '');
  assert.equal(cleanYearGroupLabel(undefined), '');
});

// ── 5 (unit half). Teacher-save filtering ─────────────────────────────────
test('sanitizeTeacherCurricula: canonical only, deduped, non-array → null', () => {
  assert.deepEqual(
    sanitizeTeacherCurricula(['British (Cambridge)', 'WAEC', 'Nigerian (NERDC)', 'British (Cambridge)', 'Custom standard']),
    ['British (Cambridge)', 'Nigerian (NERDC)'],
  );
  assert.deepEqual(sanitizeTeacherCurricula([]), []);
  assert.deepEqual(sanitizeTeacherCurricula(['WAEC']), []);
  assert.equal(sanitizeTeacherCurricula(undefined), null);
  assert.equal(sanitizeTeacherCurricula('British (Cambridge)'), null);
});

// ── 2 (server half). The request endpoint ─────────────────────────────────
const requestBody = (extra = {}) => ({
  parentName: 'Curriculum Parent',
  phone: '08030001122',
  email: `${RUN}_parent@test.local`,
  studentClass: 'Primary (Ages 6–11)',
  subjects: ['Mathematics'],
  ...extra,
});

test('POST /api/tutor-requests stores the stated curriculum + trimmed year group', async () => {
  const res = await api('POST', '/api/tutor-requests', {
    body: requestBody({ curriculum: 'British (Cambridge)', yearGroupLabel: '  Year 5  ', timezone: 'Europe/London' }),
  });
  assert.equal(res.status, 200, res.text);
  const record = db.findOne('tutor_requests', r => r.id === res.json.requestId);
  assert.ok(record, 'request persisted');
  assert.equal(record.curriculum, 'British (Cambridge)');
  assert.equal(record.yearGroupLabel, 'Year 5');
  assert.equal(record.timezone, 'Europe/London');
});

test('POST /api/tutor-requests maps an unknown curriculum to Not sure — never a rejection', async () => {
  const res = await api('POST', '/api/tutor-requests', {
    body: requestBody({ curriculum: 'Martian Standard' }),
  });
  assert.equal(res.status, 200, res.text);
  const record = db.findOne('tutor_requests', r => r.id === res.json.requestId);
  assert.equal(record.curriculum, 'Not sure');
});

test('POST /api/tutor-requests without the new fields stores them unset — behaviour unchanged', async () => {
  const res = await api('POST', '/api/tutor-requests', { body: requestBody() });
  assert.equal(res.status, 200, res.text);
  const record = db.findOne('tutor_requests', r => r.id === res.json.requestId);
  assert.equal(record.curriculum, null, 'no curriculum is invented for an unstated one');
  assert.equal(record.yearGroupLabel, '');
});

test('POST /api/tutor-requests caps an overlong year-group label', async () => {
  const res = await api('POST', '/api/tutor-requests', {
    body: requestBody({ curriculum: 'Canadian', yearGroupLabel: 'G'.repeat(120) }),
  });
  assert.equal(res.status, 200, res.text);
  const record = db.findOne('tutor_requests', r => r.id === res.json.requestId);
  assert.equal(record.yearGroupLabel.length, YEAR_GROUP_LABEL_MAX);
});

// ── 3. Admin visibility ───────────────────────────────────────────────────
test('admin request view data carries curriculum + year group + timezone', async () => {
  const created = await api('POST', '/api/tutor-requests', {
    body: requestBody({ curriculum: 'American (Common Core)', yearGroupLabel: 'Grade 4', timezone: 'America/New_York' }),
  });
  assert.equal(created.status, 200, created.text);
  const list = await api('GET', '/api/tutor-requests', { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(list.status, 200, list.text);
  const mine = list.json.find(r => r.id === created.json.requestId);
  assert.ok(mine, 'the created request is in the admin list');
  assert.equal(mine.curriculum, 'American (Common Core)');
  assert.equal(mine.yearGroupLabel, 'Grade 4');
  assert.equal(mine.timezone, 'America/New_York');
});

test('admin dashboard renders curriculum, year group and the stored timezone on the request card', () => {
  assert.match(adminSource, /curriculumLabel\(req\.curriculum\)/, 'curriculum rendered via the canonical label lookup');
  assert.match(adminSource, /req\.yearGroupLabel/, 'year group rendered');
  assert.match(adminSource, /req\.timezone/, 'the stored request timezone is finally rendered');
});

// ── 4. Teacher assignment notification ────────────────────────────────────
test('assignment notification carries the curriculum line when the requester stated one', async () => {
  const created = await api('POST', '/api/tutor-requests', {
    body: requestBody({ curriculum: 'British (Cambridge)', yearGroupLabel: 'Year 5' }),
  });
  assert.equal(created.status, 200, created.text);
  const patched = await api('PATCH', `/api/tutor-requests/${created.json.requestId}`, {
    token: tokenFor(ADMIN, 'Admin'),
    body: { assignedTeacherId: TEACHER_B },
  });
  assert.equal(patched.status, 200, patched.text);
  // Home-lessons gate (4 Dec 2026): these requests default to Home
  // Tutoring, so the assignment only PROPOSES the match — the
  // assignment notification now fires when an admin approves it.
  const approved = await api('PATCH', `/api/tutor-requests/${created.json.requestId}`, {
    token: tokenFor(ADMIN, 'Admin'),
    body: { matchDecision: 'approve' },
  });
  assert.equal(approved.status, 200, approved.text);
  const notes = db.find('notifications', n => n.userId === TEACHER_B && n.type === 'tutor_request');
  const assignment = notes.find(n => /New Tutor Assignment/.test(n.title || '') || /assigned to a concierge request/.test(n.body || ''));
  assert.ok(assignment, 'assignment notification exists');
  assert.match(assignment.body, /Curriculum: British \(Cambridge\) — Year 5\./);
});

test('assignment notification has NO curriculum line when the requester stated none', async () => {
  const created = await api('POST', '/api/tutor-requests', { body: requestBody() });
  assert.equal(created.status, 200, created.text);
  const patched = await api('PATCH', `/api/tutor-requests/${created.json.requestId}`, {
    token: tokenFor(ADMIN, 'Admin'),
    body: { assignedTeacherId: TEACHER_C },
  });
  assert.equal(patched.status, 200, patched.text);
  // Home-lessons gate (4 Dec 2026): see the note on the TEACHER_B test
  // above — approval is what releases the assignment notification.
  const approved = await api('PATCH', `/api/tutor-requests/${created.json.requestId}`, {
    token: tokenFor(ADMIN, 'Admin'),
    body: { matchDecision: 'approve' },
  });
  assert.equal(approved.status, 200, approved.text);
  const notes = db.find('notifications', n => n.userId === TEACHER_C && n.type === 'tutor_request');
  const assignment = notes.find(n => /assigned to a concierge request/.test(n.body || ''));
  assert.ok(assignment, 'assignment notification exists');
  assert.doesNotMatch(assignment.body, /Curriculum:/);
});

// ── 5 (server half). Teacher saves drop non-canonical values ─────────────
test('POST /api/teachers/profile stores canonical curricula only', async () => {
  const res = await api('POST', '/api/teachers/profile', {
    token: tokenFor(TEACHER_A, 'Teacher'),
    body: {
      uid: TEACHER_A, name: 'Ada Teacher', bio: BIO,
      subjects: ['Mathematics'],
      curricula: ['British (Cambridge)', 'WAEC', 'Nigerian (NERDC)', 'British (Cambridge)', 'Custom standard'],
    },
  });
  assert.equal(res.status, 200, res.text);
  const stored = db.findOne('teachers', t => t.uid === TEACHER_A);
  assert.deepEqual(stored.curricula, ['British (Cambridge)', 'Nigerian (NERDC)']);
});

test('POST /api/teachers/profile without a curricula field keeps the value on record', async () => {
  const res = await api('POST', '/api/teachers/profile', {
    token: tokenFor(TEACHER_A, 'Teacher'),
    body: { uid: TEACHER_A, name: 'Ada Teacher', bio: BIO, subjects: ['Mathematics'] },
  });
  assert.equal(res.status, 200, res.text);
  const stored = db.findOne('teachers', t => t.uid === TEACHER_A);
  assert.deepEqual(stored.curricula, ['British (Cambridge)', 'Nigerian (NERDC)'], 'an absent field never wipes the record');
});

test('POST /api/teachers/onboard stores canonical curricula only', async () => {
  const res = await api('POST', '/api/teachers/onboard', {
    token: tokenFor(TEACHER_A, 'Teacher'),
    body: {
      uid: TEACHER_A, name: 'Ada Teacher', bio: BIO,
      subjects: ['Mathematics'],
      curricula: ['IB (International Baccalaureate)', 'IB Diploma', 'Nigerian'],
      rate: 5000, lessonModes: ['online'],
      availability: { Monday: ['9:00 AM'] },
    },
  });
  assert.equal(res.status, 200, res.text);
  const stored = db.findOne('teachers', t => t.uid === TEACHER_A);
  assert.deepEqual(stored.curricula, ['IB (International Baccalaureate)']);
});

// ── 6. Public record + profile rendering ──────────────────────────────────
test('public directory records carry exactly the curricula on record; a teacher with none is incomplete and unlisted', async () => {
  // Re-pinned 5 Dec 2026 (application completeness, Emmanuel): every
  // application field is required — curricula included — so teacher C,
  // who selected none, has an incomplete application and the featuring
  // gate excludes her. The honesty property this test originally
  // guarded stands: the payload never fabricates curricula — B's
  // record carries exactly what she declared, nothing implied.
  const res = await api('GET', '/api/teachers');
  assert.equal(res.status, 200, res.text);
  const list = Array.isArray(res.json) ? res.json : res.json.teachers;
  assert.ok(Array.isArray(list), 'directory list shape');
  const withC = list.find(t => t.uid === TEACHER_B);
  assert.ok(withC, 'teacher B is listed');
  assert.deepEqual(withC.curricula, ['British (Cambridge)', 'Nigerian (NERDC)']);
  const withoutC = list.find(t => t.uid === TEACHER_C);
  assert.equal(withoutC, undefined, 'teacher C selected no curricula — her application is incomplete, so she is not listed');
});

test('public profile renders the Teaches badges only when curricula are on record', () => {
  assert.match(publicProfileSource, /teacher\.curricula\.length > 0/, 'the section is gated on a non-empty selection');
  assert.match(publicProfileSource, /curriculumLabel\(curr\)/, 'badges render via the canonical label lookup');
  assert.match(publicProfileSource, />Teaches</, 'the section is headed "Teaches"');
});

// ── Client wiring pins ────────────────────────────────────────────────────
test('request modal offers the canonical list as tappable rows and persists both fields in the draft', () => {
  assert.match(modalSource, /from '..\/utils\/curricula'/, 'modal consumes the canonical module');
  assert.match(modalSource, /aria-label="Curriculum"/, 'curriculum radiogroup exists');
  assert.match(modalSource, /CURRICULA\.map/, 'rows render from the canonical list');
  assert.match(modalSource, /curriculum, yearGroupLabel/, 'both fields ride the continuity draft');
  assert.match(modalSource, /isOutsideLagos/, 'the outside-Lagos emphasis is wired to the timezone');
});

test('teacher pickers offer the canonical list and no free-text curriculum adder', () => {
  for (const [name, src] of [['onboarding', onboardingSource], ['dashboard', teacherDashboardSource]]) {
    assert.match(src, /availableCurricula = CURRICULA/, `${name} offers the canonical list`);
    assert.doesNotMatch(src, /Other curriculum/, `${name} has no free-text curriculum adder`);
    assert.doesNotMatch(src, /"IB Diploma"/, `${name} no longer offers the legacy mixed chip list`);
  }
});
