// Progress Passport tests (Phase 5, Emmanuel's phase programme):
//  - the aggregation counts ONLY real records: completed sessions,
//    teacher-written Communication Book entries (standalone + embedded),
//    recorded grasp scores in chronological order, homework by status;
//  - placeholder entries count as reports pending, never as reports;
//  - a learner with no completed lessons gets an honestly empty
//    passport — null averages, null attendance rate, no invented figures;
//  - access is the owning parent (incl. the self-learner's account) or
//    Admin only: another parent and any teacher get 403;
//  - the download renders the SAME aggregation as branded HTML;
//  - a tutor request filed for the parent's own learner carries the
//    compact passportContext; a foreign studentId attaches nothing; the
//    assigned teacher's notification carries exactly the summary line.
//
// Boots the real Express app against a throwaway data dir, same harness
// as tests/recurringSeries.test.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'progress-passport-test-secret';
process.env.DB_ENCRYPTION_KEY = 'progress-passport-test-key';
process.env.CRON_SECRET = 'progress-passport-test-cron';

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `p5${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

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

const PARENT_A = `${RUN}_parent_a`;
const PARENT_B = `${RUN}_parent_b`;
const TEACHER = `${RUN}_teacher`;
const ADMIN = `${RUN}_admin`;
const CHILD_A = `${RUN}_child_a`;
const CHILD_B = `${RUN}_child_b`;
const SELF_A = `student_self_${PARENT_A}`;
const CHILD_NAME = `Tunde ${RUN}`;
const EMAIL_A = `${PARENT_A}@test.local`;

const T1 = '2026-11-02T10:00:00.000Z';
const T2 = '2026-11-09T10:00:00.000Z';
const T3 = '2026-11-16T10:00:00.000Z';

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  await db.insert('users', { uid: PARENT_A, email: EMAIL_A, displayName: 'Pat A', role: 'Parent', status: 'active' });
  await db.insert('parents', { uid: PARENT_A, children: [CHILD_NAME], paymentMethods: [], preferredCurrency: 'NGN' });
  await db.insert('users', { uid: PARENT_B, email: `${PARENT_B}@test.local`, displayName: 'Pat B', role: 'Parent', status: 'active' });
  await db.insert('parents', { uid: PARENT_B, children: [], paymentMethods: [], preferredCurrency: 'NGN' });
  await db.insert('users', { uid: TEACHER, email: `${TEACHER}@test.local`, displayName: 'Teacher One', role: 'Teacher', status: 'active' });
  await db.insert('teachers', { uid: TEACHER, name: 'Teacher One', status: 'verified', verified: true });
  await db.insert('users', { uid: ADMIN, email: `${ADMIN}@test.local`, displayName: 'Admin', role: 'Admin', status: 'active' });

  await db.insert('students', { uid: CHILD_A, parentUid: PARENT_A, name: CHILD_NAME, subjects: ['Mathematics'], xp: 0, badges: [] });
  await db.insert('students', { uid: CHILD_B, parentUid: PARENT_B, name: `Bola ${RUN}`, subjects: ['English Language'], xp: 0, badges: [] });
  await db.insert('students', { uid: SELF_A, parentUid: PARENT_A, name: 'Pat A', isSelf: true, subjects: [], xp: 0, badges: [] });

  // Three completed lessons for CHILD_A: grasp 3 → 4 → 5.
  await db.insert('sessions', {
    id: `${RUN}_s1`, teacherId: TEACHER, teacherName: 'Teacher One', studentId: CHILD_A, studentName: CHILD_NAME,
    parentId: PARENT_A, status: 'Completed', completedAt: T1, subject: 'Mathematics', clockedIn: true,
    lessonNotes: { topic: 'Fractions', graspScore: 3, homework: 'Worksheet 4', loggedAt: T1 },
  });
  await db.insert('sessions', {
    id: `${RUN}_s2`, teacherId: TEACHER, teacherName: 'Teacher One', studentId: CHILD_A, studentName: CHILD_NAME,
    parentId: PARENT_A, status: 'Completed', completedAt: T2, subject: 'Mathematics', clockedIn: true,
    lessonNotes: { topic: 'Decimals', graspScore: 4, homework: '', loggedAt: T2 },
    communicationBook: {
      id: `${RUN}_cb2`, sessionId: `${RUN}_s2`, parentId: PARENT_A, teacherId: TEACHER, teacherName: 'Teacher One',
      studentName: CHILD_NAME, subject: 'Mathematics', isPlaceholder: false,
      classSummary: 'Worked through decimal place value with money examples.',
      topicsCovered: 'Decimals', homework: 'Page 12, questions 1-5', nextFocus: 'Percentages fluency',
      studentEngagement: '', createdAt: T2,
    },
  });
  await db.insert('sessions', {
    id: `${RUN}_s3`, teacherId: TEACHER, teacherName: 'Teacher One', studentId: CHILD_A, studentName: CHILD_NAME,
    parentId: PARENT_A, status: 'Completed', completedAt: T3, subject: 'English Language', clockedIn: false,
    lessonNotes: { topic: 'Percentages', graspScore: 5, homework: '', loggedAt: T3 },
    communicationBook: {
      id: `${RUN}_cb3`, sessionId: `${RUN}_s3`, parentId: PARENT_A, teacherId: TEACHER, teacherName: 'Teacher One',
      studentName: CHILD_NAME, subject: 'English Language', isPlaceholder: true,
      classSummary: '', topicsCovered: '', homework: '', nextFocus: '', studentEngagement: '', createdAt: T3,
    },
  });
  // One cancelled lesson (attendance denominator) and one still pending
  // (counted neither way).
  await db.insert('sessions', {
    id: `${RUN}_s4`, teacherId: TEACHER, teacherName: 'Teacher One', studentId: CHILD_A, studentName: CHILD_NAME,
    parentId: PARENT_A, status: 'Cancelled', subject: 'Mathematics',
  });
  await db.insert('sessions', {
    id: `${RUN}_s5`, teacherId: TEACHER, teacherName: 'Teacher One', studentId: CHILD_A, studentName: CHILD_NAME,
    parentId: PARENT_A, status: 'Pending Confirmation', subject: 'Mathematics',
  });

  // Session 1's report lives ONLY in the standalone collection.
  await db.insert('communication_books', {
    id: `${RUN}_cb1`, sessionId: `${RUN}_s1`, parentId: PARENT_A, teacherId: TEACHER, teacherName: 'Teacher One',
    studentName: CHILD_NAME, subject: 'Mathematics', isPlaceholder: false,
    classSummary: 'Introduced fractions using sharing examples; Tunde followed well.',
    topicsCovered: 'Fractions basics', homework: 'Worksheet 4', nextFocus: 'Word problems',
    studentEngagement: '', createdAt: T1,
  });

  // Homework for CHILD_A by name (the product's assignment key).
  await db.insert('assignments', { id: `${RUN}_a1`, title: 'Fractions worksheet', teacherId: TEACHER, teacherName: 'Teacher One', studentName: CHILD_NAME, status: 'Graded', grade: { score: 80, feedback: 'Good work' }, createdAt: T1, updatedAt: T1 });
  await db.insert('assignments', { id: `${RUN}_a2`, title: 'Decimals drill', teacherId: TEACHER, teacherName: 'Teacher One', studentName: CHILD_NAME, status: 'Submitted', createdAt: T2, updatedAt: T2 });
  await db.insert('assignments', { id: `${RUN}_a3`, title: 'Percentages practice', teacherId: TEACHER, teacherName: 'Teacher One', studentName: CHILD_NAME, status: 'Pending', createdAt: T3, updatedAt: T3 });
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
});

test('aggregation counts only real records, in order', async () => {
  const res = await api('GET', `/api/parents/students/${CHILD_A}/passport`, { token: tokenFor(PARENT_A, 'Parent') });
  assert.equal(res.status, 200);
  const p = res.json.passport;
  assert.equal(p.hasActivity, true);
  assert.equal(p.totals.lessonsCompleted, 3);
  assert.equal(p.totals.lessonsCancelled, 1);
  assert.equal(p.totals.reportsWritten, 2);
  assert.equal(p.totals.reportsPending, 1); // session 3's placeholder is pending, not a report

  // Grasp trend: the recorded scores, chronological, unsmoothed.
  assert.deepEqual(p.grasp.trend.map(g => g.score), [3, 4, 5]);
  assert.equal(p.grasp.average, 4);

  // Topics in the order covered; the note topic and the entry's own
  // topicsCovered are both the teacher's recorded strings.
  assert.deepEqual(p.topicsCovered, ['Fractions', 'Fractions basics', 'Decimals', 'Percentages']);

  // Attendance: 3 of 4 outcome-reached lessons took place; the pending
  // lesson is counted neither way.
  assert.equal(p.attendance.completed, 3);
  assert.equal(p.attendance.cancelled, 1);
  assert.equal(p.attendance.total, 4);
  assert.equal(p.attendance.rate, 75);
  assert.equal(p.attendance.arrivalVerified, 2);

  // Homework by status; the one graded score is real.
  assert.equal(p.homework.set, 3);
  assert.equal(p.homework.submitted, 2);
  assert.equal(p.homework.graded, 1);
  assert.equal(p.homework.awaitingSubmission, 1);
  assert.equal(p.homework.gradedWork.length, 1);
  assert.equal(p.homework.gradedWork[0].score, 80);

  // Reports in sequence — standalone row first, embedded entry second;
  // the placeholder never appears.
  assert.equal(p.reports.length, 2);
  assert.match(p.reports[0].classSummary, /Introduced fractions/);
  assert.match(p.reports[1].classSummary, /decimal place value/);
  assert.equal(p.reports[1].nextFocus, 'Percentages fluency');

  assert.deepEqual(p.subjects, ['Mathematics', 'English Language']);
  assert.equal(p.teachers.length, 1);
  assert.equal(p.teachers[0].lessonsCompleted, 3);
  assert.equal(p.period.firstLessonAt, T1);
  assert.equal(p.period.lastLessonAt, T3);
  assert.equal(p.timeline.length, 3);
  assert.equal(p.timeline[2].hasReport, false); // placeholder ≠ report
});

test('a learner with no completed lessons gets an honestly empty passport', async () => {
  const res = await api('GET', `/api/parents/students/${SELF_A}/passport`, { token: tokenFor(PARENT_A, 'Parent') });
  assert.equal(res.status, 200);
  const p = res.json.passport;
  assert.equal(p.learner.isSelf, true);
  assert.equal(p.hasActivity, false);
  assert.equal(p.totals.lessonsCompleted, 0);
  assert.equal(p.grasp.average, null); // never an invented figure
  assert.deepEqual(p.grasp.trend, []);
  assert.equal(p.attendance.rate, null);
  assert.deepEqual(p.topicsCovered, []);
  assert.deepEqual(p.reports, []);
  assert.equal(p.period.firstLessonAt, null);
});

test('access: only the owning parent (or Admin) may read a passport', async () => {
  const other = await api('GET', `/api/parents/students/${CHILD_A}/passport`, { token: tokenFor(PARENT_B, 'Parent') });
  assert.equal(other.status, 403);

  const teacher = await api('GET', `/api/parents/students/${CHILD_A}/passport`, { token: tokenFor(TEACHER, 'Teacher') });
  assert.equal(teacher.status, 403);

  const anon = await api('GET', `/api/parents/students/${CHILD_A}/passport`, {});
  assert.equal(anon.status, 401);

  const missing = await api('GET', `/api/parents/students/${RUN}_nope/passport`, { token: tokenFor(PARENT_A, 'Parent') });
  assert.equal(missing.status, 404);

  const admin = await api('GET', `/api/parents/students/${CHILD_A}/passport`, { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(admin.status, 200);
});

test('download renders the same aggregation as a branded document', async () => {
  const res = await api('GET', `/api/parents/students/${CHILD_A}/passport/download`, { token: tokenFor(PARENT_A, 'Parent') });
  assert.equal(res.status, 200);
  assert.match(res.text, /Progress Passport/);
  assert.match(res.text, new RegExp(CHILD_NAME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(res.text, /Fractions basics/);
  assert.match(res.text, /75%/);
  assert.match(res.text, /Percentages fluency/);

  const other = await api('GET', `/api/parents/students/${CHILD_A}/passport/download`, { token: tokenFor(PARENT_B, 'Parent') });
  assert.equal(other.status, 403);
});

test('tutor request for the parent\'s own learner carries the passport summary', async () => {
  const res = await api('POST', '/api/tutor-requests', {
    body: {
      parentName: 'Pat A', phone: '08030000000', email: EMAIL_A,
      studentClass: 'Primary (Ages 6–11)', subjects: ['Mathematics'],
      studentId: CHILD_A,
    },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.success, true);
  const record = db.findOne('tutor_requests', r => r.id === res.json.requestId);
  assert.ok(record.passportContext, 'passportContext attached');
  assert.equal(record.passportContext.studentId, CHILD_A);
  assert.equal(record.passportContext.lessonsCompleted, 3);
  assert.ok(record.passportContext.topicsSoFar.includes('Percentages'));
  assert.equal(record.passportContext.currentFocus, 'Percentages fluency');
  // The summary is compact: no report texts, no score series, no raw history.
  assert.equal(record.passportContext.classSummary, undefined);
  assert.equal(record.passportContext.reports, undefined);
});

test('a foreign or absent studentId attaches nothing', async () => {
  const foreign = await api('POST', '/api/tutor-requests', {
    body: {
      parentName: 'Pat A', phone: '08030000000', email: EMAIL_A,
      studentClass: 'Primary (Ages 6–11)', subjects: ['Mathematics'],
      studentId: CHILD_B, // belongs to PARENT_B
    },
  });
  assert.equal(foreign.status, 200);
  const foreignRecord = db.findOne('tutor_requests', r => r.id === foreign.json.requestId);
  assert.equal(foreignRecord.passportContext, undefined);

  const plain = await api('POST', '/api/tutor-requests', {
    body: {
      parentName: 'Pat A', phone: '08030000000', email: EMAIL_A,
      studentClass: 'Primary (Ages 6–11)', subjects: ['Mathematics'],
    },
  });
  assert.equal(plain.status, 200);
  const plainRecord = db.findOne('tutor_requests', r => r.id === plain.json.requestId);
  assert.equal(plainRecord.passportContext, undefined);
});

test('the assigned teacher receives exactly the passport summary line', async () => {
  const created = await api('POST', '/api/tutor-requests', {
    body: {
      parentName: 'Pat A', phone: '08030000000', email: EMAIL_A,
      studentClass: 'Primary (Ages 6–11)', subjects: ['Mathematics'],
      studentId: CHILD_A,
    },
  });
  assert.equal(created.status, 200);
  const patched = await api('PATCH', `/api/tutor-requests/${created.json.requestId}`, {
    token: tokenFor(ADMIN, 'Admin'),
    body: { assignedTeacherId: TEACHER },
  });
  assert.equal(patched.status, 200);
  // Home-lessons gate (4 Dec 2026): this request defaults to Home
  // Tutoring, so the assignment only proposes the match — the
  // assignment notification (with the passport line) fires on approval.
  const approved = await api('PATCH', `/api/tutor-requests/${created.json.requestId}`, {
    token: tokenFor(ADMIN, 'Admin'),
    body: { matchDecision: 'approve' },
  });
  assert.equal(approved.status, 200);
  const notes = db.find('notifications', n => n.userId === TEACHER && n.type === 'tutor_request');
  const assignment = notes.find(n => /Progress Passport/.test(n.body || ''));
  assert.ok(assignment, 'assignment notification carries the passport context');
  assert.match(assignment.body, /3 lessons completed so far/);
  assert.match(assignment.body, /Percentages fluency/);
  // And nothing beyond the summary: no report text travels.
  assert.doesNotMatch(assignment.body, /decimal place value/);
});
