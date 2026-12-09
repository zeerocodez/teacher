// L4-2 smart tutor matching tests.
//
// Unit tests pin the matching module's contract: hard filters
// (admin-approved only, subject, mode, city), ranking order
// (Grade A > Grade B > Provisional), Provisional flagging, budget
// behaviour and empty-pool behaviour. The HTTP test boots the real app
// and proves a submitted request persists its shortlist and creates
// admin + parent notifications, and that assignment is recorded.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'smart-matching-test-secret';
process.env.DB_ENCRYPTION_KEY = 'smart-matching-test-key';

const { matchTutorsForRequest, parseBudgetCeiling, isTeacherApproved, matchSubject } = await import('../server/lib/matching.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `sm${Date.now().toString(36)}`;
const tokenFor = (uid, role, email) => jwt.sign({ uid, role, email }, SECRET, { expiresIn: '1h' });

// ── Fixtures ────────────────────────────────────────────────────────────────
// A fully Grade-B-eligible (registration-complete) teacher; overrides
// create the other cases. Completion fields are spread first so
// fixture-specific fields still win, and subjectQualifications is
// derived from the FINAL subjects list so it covers every subject
// in the fixture, whatever a test overrides subjects to.
const LONG_ANSWER_SM = 'When a student joined my class she had decided mathematics was not for her. ' +
  'I started every lesson with one problem she could solve, then built from there. ' +
  'By the end of the term she was volunteering answers. That is how I teach every struggling student.';
const mkTeacher = (overrides = {}) => {
  const t = {
    whatsapp: '+2348000000000',
    languages: ['English'],
    yearsExperience: 6,
    qualification: 'B.Ed Mathematics',
    qualificationInstitution: 'University of Lagos',
    availability: { Monday: ['9:00 AM'] },
    interviewAnswer: LONG_ANSWER_SM,
    examBodies: ['WAEC'],
    introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    photoStandardMet: true,
    uid: 't_base',
    name: 'Base Teacher',
    subjects: ['Mathematics'],
    curricula: ['WAEC', 'Primary (Ages 6-11)'],
    rate: 600000, // ₦6,000/hr in minor units
    rating: 4.8,
    reviewsCount: 15,
    verified: true,
    status: 'verified',
    lessonModes: ['home', 'online'],
    cities: ['Lagos', 'Online'],
    neighborhoods: ['Lekki Phase 1'],
    location: 'Lagos, Nigeria',
    bio: 'Experienced teacher with a long, complete professional biography.',
    avatar: 'https://lh3.googleusercontent.com/a/teacher=s400-c',
    ...overrides,
  };
  if (!overrides.subjectQualifications) {
    const subjects = Array.isArray(t.subjects) ? t.subjects : [];
    t.subjectQualifications = Object.fromEntries(subjects.map(s => [s, `Qualified to teach ${s}`]));
  }
  return t;
};

// Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
// Grade A is Grade B + Academy completion only; the old AI-cert badge,
// Trust Shield flags and uploaded video no longer confer it.
const GRADE_A_EXTRAS = {
  academyCompleted: true,
  yearsExperience: 6,
};

const homeRequest = {
  subjects: ['Mathematics'],
  lessonMode: 'Home Tutoring (In-Person)',
  locationCity: 'Lagos',
  locationArea: 'Lekki Phase 1',
  studentClass: 'Primary (Ages 6-11)',
  budget: 'standard',
};

// ── Unit: eligibility ───────────────────────────────────────────────────────
test('pending / rejected / suspended teachers are never matched', () => {
  const pool = [
    mkTeacher({ uid: 'pending', status: 'pending_approval', verified: false }),
    mkTeacher({ uid: 'rejected', status: 'rejected', verified: false }),
    mkTeacher({ uid: 'suspended', status: 'suspended', verified: false }),
    mkTeacher({ uid: 'ok' }),
  ];
  const out = matchTutorsForRequest(homeRequest, pool);
  assert.deepEqual(out.map(m => m.teacherId), ['ok']);
  assert.equal(isTeacherApproved(pool[0]), false);
  assert.equal(isTeacherApproved(pool[3]), true);
});

// ── Unit: ranking order A > B > Provisional ─────────────────────────────────
test('ranking order is Grade A, then Grade B, then incomplete (provisional)', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  const pool = [
    mkTeacher({ uid: 'prov', name: 'Prov', avatar: '', photoStandardMet: false }),
    mkTeacher({ uid: 'b', name: 'Bee' }),
    mkTeacher({ uid: 'a', name: 'Ayo', ...GRADE_A_EXTRAS }),
  ];
  const out = matchTutorsForRequest(homeRequest, pool);
  assert.deepEqual(out.map(m => m.teacherId), ['a', 'b', 'prov']);
  assert.equal(out[0].grade, 'Grade A');
  assert.equal(out[1].grade, 'Grade B');
  assert.equal(out[2].grade, null);
  assert.ok(out[0].score > out[1].score && out[1].score > out[2].score);
});

test('provisional matches are flagged with an honest reason', () => {
  // Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
  const out = matchTutorsForRequest(homeRequest, [mkTeacher({ uid: 'prov', avatar: '', photoStandardMet: false })]);
  assert.equal(out.length, 1);
  assert.equal(out[0].provisional, true);
  assert.ok(out[0].reasons.some(r => /Application incomplete/.test(r)), `expected the application-incomplete reason, got: ${JSON.stringify(out[0].reasons)}`);
  assert.ok(out[0].reasons.some(r => /not featured publicly, review before assigning/.test(r)));
  assert.equal(out[0].gradeLabel, 'Application Incomplete');
});

test('a relisted provisional match is described as not featured (9 Dec 2026 reversal)', () => {
  // Rewritten 9 Dec 2026: Emmanuel retired the 7 Dec relist override —
  // public display follows the derived grade alone, so a relisted
  // teacher whose application is incomplete is NOT featured publicly,
  // and the provisional reason must say so. (This replaces the 7 Dec
  // test that pinned the "listed publicly" wording while the override
  // lived.) The reason still tracks the real gate via
  // isPubliclyListable, so it can never claim a listing the gate does
  // not grant.
  const out = matchTutorsForRequest(homeRequest, [mkTeacher({
    uid: '01FgVp2ka9S8Kx556FWToI0Jcv23', username: 'teachermckendra', relisted: true,
    avatar: '', photoStandardMet: false,
  })]);
  assert.equal(out.length, 1);
  assert.equal(out[0].provisional, true);
  assert.ok(out[0].reasons.some(r => /not featured publicly, review before assigning/.test(r)), `expected the not-featured wording, got: ${JSON.stringify(out[0].reasons)}`);
  assert.ok(!out[0].reasons.some(r => /listed publicly/.test(r)), 'must not claim a relisted incomplete teacher is listed');
});

// ── Unit: subject filter + synonym expansion ────────────────────────────────
test('teachers without a subject match are excluded', () => {
  const pool = [mkTeacher({ uid: 'french', subjects: ['French'] })];
  assert.deepEqual(matchTutorsForRequest(homeRequest, pool), []);
});

test('wizard categories expand: Sciences & STEM matches a Physics teacher', () => {
  const pool = [mkTeacher({ uid: 'phys', subjects: ['Physics'] })];
  const out = matchTutorsForRequest({ ...homeRequest, subjects: ['Sciences & STEM'] }, pool);
  assert.deepEqual(out.map(m => m.teacherId), ['phys']);
  assert.ok(matchSubject('Sciences & STEM', pool[0]).matched);
});

test('WAEC / JAMB Prep matches via curricula even without subject overlap', () => {
  const pool = [mkTeacher({ uid: 'waec', subjects: ['French'], curricula: ['WAEC'] })];
  const out = matchTutorsForRequest({ ...homeRequest, subjects: ['WAEC / JAMB Prep'] }, pool);
  assert.deepEqual(out.map(m => m.teacherId), ['waec']);
});

// ── Unit: mode + city hard filters ──────────────────────────────────────────
test('online-only teacher is excluded from a home-only request', () => {
  const pool = [mkTeacher({ uid: 'onl', lessonModes: ['online'], cities: ['Online'] })];
  assert.deepEqual(matchTutorsForRequest(homeRequest, pool), []);
});

test('home teacher in the wrong city is excluded from a home-only request', () => {
  const pool = [mkTeacher({ uid: 'abj', cities: ['Abuja'], location: 'Abuja, Nigeria', neighborhoods: [] })];
  assert.deepEqual(matchTutorsForRequest(homeRequest, pool), []);
});

test('"Home or Online" request accepts an online teacher based elsewhere', () => {
  const pool = [mkTeacher({ uid: 'remote', lessonModes: ['online'], cities: ['Online'], location: 'Abuja, Nigeria' })];
  const out = matchTutorsForRequest({ ...homeRequest, lessonMode: 'Home or Online' }, pool);
  assert.deepEqual(out.map(m => m.teacherId), ['remote']);
});

test('home-only teacher in the wrong city cannot sneak into a "Home or Online" request', () => {
  const pool = [mkTeacher({ uid: 'abjhome', lessonModes: ['home'], cities: ['Abuja'], location: 'Abuja, Nigeria', neighborhoods: [] })];
  assert.deepEqual(matchTutorsForRequest({ ...homeRequest, lessonMode: 'Home or Online' }, pool), []);
});

// ── Unit: budget behaviour ──────────────────────────────────────────────────
test('budget ceilings parse tiers, band names and raw numbers', () => {
  assert.equal(parseBudgetCeiling('starter'), 5000);
  assert.equal(parseBudgetCeiling('standard'), 10000);
  assert.equal(parseBudgetCeiling('Standard'), 10000);
  assert.equal(parseBudgetCeiling('intensive'), Infinity);
  assert.equal(parseBudgetCeiling('8000'), 8000);
  assert.equal(parseBudgetCeiling('₦7,500'), 7500);
  assert.equal(parseBudgetCeiling(undefined), 10000);
});

test('a within-budget teacher outranks an identical over-budget teacher on a starter request', () => {
  const cheap = mkTeacher({ uid: 'cheap', rate: 400000 }); // ₦4,000 ≤ ₦5,000 starter ceiling
  const pricey = mkTeacher({ uid: 'pricey', rate: 900000 }); // ₦9,000 > starter ceiling
  const out = matchTutorsForRequest({ ...homeRequest, budget: 'starter' }, [pricey, cheap]);
  assert.deepEqual(out.map(m => m.teacherId), ['cheap', 'pricey']);
  assert.ok(out[0].reasons.some(r => /within budget/.test(r)));
  assert.ok(out[1].reasons.some(r => /above the requested budget band/.test(r)));
});

// ── Unit: empty pool ────────────────────────────────────────────────────────
test('empty or ineligible pools return an empty shortlist, never an error', () => {
  assert.deepEqual(matchTutorsForRequest(homeRequest, []), []);
  assert.deepEqual(matchTutorsForRequest(homeRequest, null), []);
  assert.deepEqual(matchTutorsForRequest(null, [mkTeacher()]), matchTutorsForRequest(null, [mkTeacher()]));
});

// ── HTTP: submission persists shortlist + notifications; assignment works ──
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
  return { status: res.status, json };
};

const ADMIN = `${RUN}_admin`;
const PARENT = `${RUN}_parent`;
const PARENT_EMAIL = `${RUN}_parent@test.local`;
const TEACHER = `${RUN}_teacher`;
// A single run-scoped token: the shared test DB persists across runs, and
// a multi-word subject would token-match earlier runs' fixtures.
const UNIQUE_SUBJECT = `Subj${RUN}`;

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  await db.insert('users', { uid: ADMIN, email: `${RUN}_admin@test.local`, displayName: 'Admin', role: 'Admin', status: 'active' });
  await db.insert('users', { uid: PARENT, email: PARENT_EMAIL, displayName: 'Parent', role: 'Parent', status: 'active' });
  await db.insert('teachers', mkTeacher({ id: TEACHER, uid: TEACHER, name: 'Matchable Teacher', subjects: [UNIQUE_SUBJECT] }));
});

after(() => { if (server) server.close(); });

test('POST /api/tutor-requests persists the shortlist and notifies admin + parent', async () => {
  const res = await api('POST', '/api/tutor-requests', {
    body: {
      parentName: 'Matching Parent',
      phone: '08030000000',
      email: PARENT_EMAIL,
      studentClass: 'Primary (Ages 6-11)',
      subjects: [UNIQUE_SUBJECT],
      lessonMode: 'Online Tutoring (Global)',
      locationCity: 'Lagos',
      budget: 'standard',
    },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.success, true);
  assert.ok(res.json.matchCount >= 1, 'response reports at least one match');
  const requestId = res.json.requestId;

  // Persisted shortlist on the record (admin view).
  const adminToken = tokenFor(ADMIN, 'Admin', `${RUN}_admin@test.local`);
  const list = await api('GET', '/api/tutor-requests', { token: adminToken });
  assert.equal(list.status, 200);
  const saved = list.json.find(r => r.id === requestId);
  assert.ok(saved, 'request persisted');
  assert.ok(Array.isArray(saved.matches) && saved.matches.length >= 1, 'ranked shortlist persisted');
  assert.equal(saved.matches[0].teacherId, TEACHER);
  assert.ok(saved.matches[0].reasons.length > 0, 'match carries reasons');
  assert.deepEqual(saved.matchedTeacherIds, saved.matches.map(m => m.teacherId));
  assert.ok(saved.matchedAt, 'matchedAt recorded');
  assert.ok(saved.submittedAt, 'submittedAt recorded');

  // Admin + parent in-app notifications were created.
  const adminNotifs = db.find('notifications', n => n.userId === ADMIN && n.type === 'tutor_request');
  assert.ok(adminNotifs.length >= 1, 'admin notified');
  const parentNotifs = db.find('notifications', n => n.userId === PARENT && n.type === 'tutor_request' && /received/i.test(n.title));
  assert.ok(parentNotifs.length >= 1, 'parent acknowledged');

  // Parent sees the request as unassigned in /mine.
  const parentToken = tokenFor(PARENT, 'Parent', PARENT_EMAIL);
  const mine = await api('GET', '/api/tutor-requests/mine', { token: parentToken });
  assert.equal(mine.status, 200);
  const myReq = mine.json.find(r => r.id === requestId);
  assert.ok(myReq, 'parent can see their own request');
  assert.equal(myReq.assignedTeacherId, null);
  assert.ok(myReq.matchCount >= 1);
  assert.equal(myReq.adminNotes, undefined, 'parent shape leaks no admin fields');

  // Assignment via PATCH records assignedTeacherId/assignedAt, flips the
  // status to Matched, and notifies the teacher.
  const patch = await api('PATCH', `/api/tutor-requests/${requestId}`, {
    token: adminToken,
    body: { assignedTeacherId: TEACHER },
  });
  assert.equal(patch.status, 200);
  assert.equal(patch.json.request.assignedTeacherId, TEACHER);
  assert.ok(patch.json.request.assignedAt, 'assignedAt recorded');
  assert.equal(patch.json.request.status, 'Matched');

  const teacherNotifs = db.find('notifications', n => n.userId === TEACHER && n.type === 'tutor_request');
  assert.ok(teacherNotifs.length >= 1, 'assigned teacher notified');

  const mineAfter = await api('GET', '/api/tutor-requests/mine', { token: parentToken });
  const myReqAfter = mineAfter.json.find(r => r.id === requestId);
  assert.equal(myReqAfter.assignedTeacherId, TEACHER);
  assert.equal(myReqAfter.assignedTeacherName, 'Matchable Teacher');
});
